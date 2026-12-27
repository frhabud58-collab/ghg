import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CreditCard,
  History,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  Usb,
  UserCheck,
  XCircle,
  Loader2,
  Banknote,
  Wallet,
  Building2,
  Clock,
} from 'lucide-react';
import { apiPost, fmtDateTime, fmtMoney } from '../../lib/api.ts';
import { printReceiptViaActiveUsb, type PrinterPrefs } from '../../lib/hardwarePrinters.ts';
import { matchProductByBarcode, normalizeBarcodeText } from '../../hooks/useUsbBarcodeScanner.ts';
import { PAYMENT_METHOD_LABELS, PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import type {
  AuthUser,
  Customer,
  Employee,
  Product,
  Sale,
  StoreSettings,
  UsbScanEvent,
} from '../../types/erp.ts';
import { ProductThumb } from '../ui/ProductThumb.tsx';
import { CameraScannerModal } from '../ui/CameraScannerModal.tsx';
import { InvoiceModal } from '../ui/InvoiceModal.tsx';

interface PosViewProps {
  user: AuthUser;
  products: Product[];
  employees: Employee[];
  customers: Customer[];
  sales: Sale[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
  pendingUsbScans?: UsbScanEvent[];
  onConsumeUsbScans?: (ids: number[]) => void;
  usbScannerActive?: boolean;
  onOpenUsbScanner?: () => void;
  printerPrefs?: PrinterPrefs;
}

interface CartLine {
  product: Product;
  quantity: number;
  unitPrice: number;
  discount: number;
}

export function PosView({
  user,
  products,
  employees,
  customers,
  sales,
  settings,
  onRefresh,
  notify,
  pendingUsbScans = [],
  onConsumeUsbScans,
  usbScannerActive = false,
  onOpenUsbScanner,
  printerPrefs,
}: PosViewProps) {
  const [subTab, setSubTab] = useState<'register' | 'history'>('register');
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('الكل');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    user.employeeId ? String(user.employeeId) : employees[0] ? String(employees[0].id) : '',
  );
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [invoiceDiscount, setInvoiceDiscount] = useState<string>('0');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'wallet' | 'transfer' | 'card' | 'credit'>('cash');
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [activeInvoice, setActiveInvoice] = useState<Sale | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const consumedScanIdsRef = useRef<Set<number>>(new Set());

  const canEditPrice = user.role === 'owner' || user.permissionsJson?.editSalePrice;
  const canReturn = user.role === 'owner' || user.permissionsJson?.cancelOrReturnSale;
  const canSellOutOfStock = user.role === 'owner' || user.permissionsJson?.sellOutOfStock;

  // Filtered products
  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'الكل' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q)
      );
    });
  }, [products, search, selectedCategory]);

  // Add product to cart
  const addToCart = (prod: Product) => {
    if (!canSellOutOfStock && prod.quantity <= 0) {
      notify(`المنتج "${prod.name}" غير متوفر بالمخزون.`, 'error');
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === prod.id);
      if (idx >= 0) {
        const nextQty = prev[idx].quantity + 1;
        if (!canSellOutOfStock && nextQty > prod.quantity) {
          notify(`أقصى كمية متاحة للمنتج "${prod.name}" هي ${prod.quantity}.`, 'error');
          return prev;
        }
        return prev.map((c, i) => (i === idx ? { ...c, quantity: nextQty } : c));
      }
      return [...prev, { product: prod, quantity: 1, unitPrice: Number(prod.salePrice), discount: 0 }];
    });
  };

  // Handle Barcode scan (USB/Bluetooth keyboard Enter OR Camera)
  const handleBarcodeHit = (code: string) => {
    const trimmed = normalizeBarcodeText(code);
    if (!trimmed) return;
    const match = matchProductByBarcode(products, trimmed);
    if (match) {
      addToCart(match);
      setSearch('');
      notify(`تمت إضافة: ${match.name}`);
    } else {
      notify(`لم يتم العثور على باركود: ${trimmed}`, 'error');
    }
  };

  // Drain incoming global USB barcode scanner events straight into the cart (idempotent!)
  useEffect(() => {
    if (!pendingUsbScans || pendingUsbScans.length === 0) return;
    const fresh = pendingUsbScans.filter((ev) => !consumedScanIdsRef.current.has(ev.id));
    if (fresh.length === 0) return;

    const idsToConsume: number[] = [];
    for (const ev of fresh) {
      consumedScanIdsRef.current.add(ev.id);
      idsToConsume.push(ev.id);
      const match =
        (ev.productId ? products.find((p) => p.id === ev.productId) : undefined) ??
        matchProductByBarcode(products, ev.barcode);
      if (match) {
        addToCart(match);
        setSubTab('register');
      } else {
        notify(`لم يتم العثور على باركود: ${ev.barcode}`, 'error');
      }
    }
    if (onConsumeUsbScans && idsToConsume.length > 0) {
      onConsumeUsbScans(idsToConsume);
    }
  }, [pendingUsbScans, products, onConsumeUsbScans]);

  const updateLine = (productId: number, patch: Partial<CartLine>) => {
    setCart((prev) =>
      prev.map((c) => {
        if (c.product.id !== productId) return c;
        const nextQty = patch.quantity !== undefined ? Math.max(1, patch.quantity) : c.quantity;
        if (!canSellOutOfStock && nextQty > c.product.quantity) {
          notify(`الكمية المتاحة فقط ${c.product.quantity}.`, 'error');
          return c;
        }
        return { ...c, ...patch, quantity: nextQty };
      }),
    );
  };

  const subtotal = useMemo(
    () => cart.reduce((acc, c) => acc + Math.max(0, c.unitPrice * c.quantity - c.discount), 0),
    [cart],
  );
  const invDisc = Math.min(Number(invoiceDiscount) || 0, subtotal);
  const finalTotal = Math.max(0, subtotal - invDisc);

  const handleCompleteSale = async () => {
    if (!selectedEmployeeId) {
      notify('يرجى تحديد الموظف المسؤول عن البيع أولاً.', 'error');
      return;
    }
    if (cart.length === 0) {
      notify('السلة فارغة، أضف منتجات أولاً.', 'error');
      return;
    }
    if (paymentMethod === 'credit' && !selectedCustomerId) {
      notify('للبيع الآجل يرجى اختيار عميل مسجل.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiPost<{ sale: Sale }>('/api/sales', {
        employeeId: Number(selectedEmployeeId),
        customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
        paymentMethod,
        invoiceDiscount: invDisc,
        paidAmount:
          paymentMethod === 'credit'
            ? Number(paidAmount) || 0
            : paidAmount !== ''
              ? Number(paidAmount)
              : finalTotal,
        notes,
        items: cart.map((c) => ({
          productId: c.product.id,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
          discount: c.discount,
        })),
      });
      setCart([]);
      setInvoiceDiscount('0');
      setPaidAmount('');
      setNotes('');
      setActiveInvoice(res.sale);
      notify(`تمت عملية البيع بنجاح — فاتورة ${res.sale.invoiceNumber}`);
      if (printerPrefs?.autoPrintReceipt) {
        void printReceiptViaActiveUsb(
          res.sale,
          settings,
          printerPrefs.receiptWidth,
          printerPrefs.autoCutReceipt,
        )
          .then((ok) => {
            if (ok) notify('تمت طباعة الفاتورة تلقائياً على طابعة USB!');
          })
          .catch((err) => {
            notify(err instanceof Error ? err.message : 'تعذرت الطباعة التلقائية.', 'error');
          });
      }
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إتمام عملية البيع.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReverseSale = async (saleId: number, status: 'returned' | 'cancelled') => {
    try {
      await apiPost(`/api/sales/${saleId}/status`, { status });
      notify(status === 'returned' ? 'تم تسجيل المرتجع واستعادة المخزون.' : 'تم إلغاء الفاتورة.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تنفيذ العملية.', 'error');
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            onClick={() => setSubTab('register')}
            className={`h-9 px-4 rounded-lg text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${
              subTab === 'register' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ShoppingCart className="w-4 h-4" />
            شاشة الكاشير
          </button>
          <button
            onClick={() => setSubTab('history')}
            className={`h-9 px-4 rounded-lg text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap ${
              subTab === 'history' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-4 h-4" />
            سجل الفواتير ({sales.length})
          </button>
        </div>

        {employees.length === 0 && subTab === 'register' && (
          <p className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
            أضف موظفاً واحداً على الأقل من قسم الموظفين لتسجيل المبيعات والعمولات باسمه.
          </p>
        )}
      </div>

      {subTab === 'register' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Right Panel (RTL): Products Grid & Search */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            {/* Search & Scanner Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
                      e.preventDefault();
                      handleBarcodeHit(search);
                    } else if (e.key === 'Tab' && search.trim().length >= 4) {
                      const found = matchProductByBarcode(products, search);
                      if (found) {
                        e.preventDefault();
                        addToCart(found);
                        setSearch('');
                        notify(`تمت إضافة: ${found.name}`);
                      }
                    }
                  }}
                  placeholder="امسح الباركود (USB/Bluetooth) أو ابحث بالاسم أو الكود..."
                  className="w-full h-11 pr-10 pl-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                />
              </div>
              <button
                onClick={() => setCameraOpen(true)}
                className="h-11 px-4 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
              >
                <Camera className="w-4 h-4 text-blue-400" />
                مسح بالكاميرا
              </button>
              {onOpenUsbScanner && (
                <button
                  onClick={onOpenUsbScanner}
                  className={`h-11 px-3.5 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0 transition-colors ${
                    usbScannerActive
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                      : 'bg-blue-50 border-blue-200 text-[#1D63DC] hover:bg-blue-100'
                  }`}
                  title="إعداد واختبار جهاز قارئ الباركود USB"
                >
                  <Usb className="w-4 h-4" />
                  <span>{usbScannerActive ? 'قارئ USB جاهز' : 'قارئ USB'}</span>
                  {usbScannerActive && (
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981]" />
                  )}
                </button>
              )}
            </div>

            {/* Category Bar */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                onClick={() => setSelectedCategory('الكل')}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border cursor-pointer transition-colors ${
                  selectedCategory === 'الكل'
                    ? 'bg-[#1D63DC] text-white border-[#1D63DC]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                الكل ({products.length})
              </button>
              {PRODUCT_CATEGORIES.map((c) => {
                const cnt = products.filter((p) => p.category === c.nameAr).length;
                if (cnt === 0) return null;
                return (
                  <button
                    key={c.slug}
                    onClick={() => setSelectedCategory(c.nameAr)}
                    className={`h-9 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 border cursor-pointer transition-colors ${
                      selectedCategory === c.nameAr
                        ? 'bg-[#1D63DC] text-white border-[#1D63DC]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {c.nameAr} ({cnt})
                  </button>
                );
              })}
            </div>

            {/* Products Cards Grid */}
            {filteredProducts.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
                <p className="font-bold text-slate-700 mb-1">لا توجد منتجات مطابقة</p>
                <p className="text-sm text-slate-500">أضف منتجاتك من قسم المخزون أو امسح باركود منتج جديد.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                {filteredProducts.map((p) => {
                  const out = p.quantity <= 0;
                  return (
                    <button
                      key={p.id}
                      onClick={() => addToCart(p)}
                      disabled={out && !canSellOutOfStock}
                      className={`group text-right bg-white rounded-2xl border border-slate-200 overflow-hidden transition-all flex flex-col cursor-pointer ${
                        out && !canSellOutOfStock
                          ? 'opacity-55 cursor-not-allowed'
                          : 'hover:border-[#1D63DC] hover:shadow-md active:scale-[0.98]'
                      }`}
                    >
                      <div className="relative aspect-square bg-white overflow-hidden border-b border-slate-100">
                        <ProductThumb
                          src={p.imageUrl}
                          alt={p.name}
                          category={p.category}
                          className="w-full h-full border-0 rounded-none group-hover:scale-[1.03] transition-transform duration-200"
                        />
                        {out && (
                          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 bg-rose-600/95 text-white text-xs font-bold py-1 text-center">
                            نفدت الكمية
                          </div>
                        )}
                      </div>
                      <div className="p-3 flex-1 flex flex-col justify-between gap-1.5">
                        <div>
                          <p className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">{p.name}</p>
                          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            المتاح: {p.quantity}
                          </p>
                        </div>
                        <p className="font-mono font-extrabold text-sm text-[#1D63DC] tabular-nums">
                          {fmtMoney(p.salePrice, settings.currency)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Left Panel (RTL): Checkout Cart */}
          <div id="pos-cart-panel" className="lg:col-span-5 xl:col-span-4 bg-white rounded-2xl border border-slate-200 overflow-hidden lg:sticky lg:top-4 flex flex-col lg:max-h-[calc(100vh-110px)]">
            <div className="px-4 py-3.5 bg-[#0B192C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-blue-400" />
                <h3 className="font-bold text-sm">الفاتورة الحالية ({cart.reduce((a, c) => a + c.quantity, 0)})</h3>
              </div>
              {cart.length > 0 && (
                <button
                  onClick={() => setCart([])}
                  className="text-xs text-rose-300 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  إفراغ
                </button>
              )}
            </div>

            <div className="p-4 space-y-3 border-b border-slate-100">
              {/* Responsible Employee (CRITICAL for Commissions!) */}
              <div>
                <label className="text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[#1D63DC]" />
                  الموظف المسؤول عن البيع (للعمولة) *
                </label>
                <select
                  value={selectedEmployeeId}
                  onChange={(e) => setSelectedEmployeeId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-blue-200 bg-blue-50/50 text-sm font-semibold text-[#0B192C] focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                >
                  <option value="">— اختر الموظف —</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.jobTitle})
                    </option>
                  ))}
                </select>
              </div>

              {/* Customer */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">العميل (اختياري / مطلوب للآجل)</label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
                >
                  <option value="">عميل نقدي عام</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `· ${c.phone}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-[140px]">
              {cart.length === 0 ? (
                <div className="py-10 text-center text-slate-400 text-sm">
                  اختر منتجاً أو امسح الباركود لإضافته إلى الفاتورة
                </div>
              ) : (
                cart.map((line) => {
                  const lineTotal = Math.max(0, line.unitPrice * line.quantity - line.discount);
                  return (
                    <div
                      key={line.product.id}
                      className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900 leading-snug">{line.product.name}</p>
                        <button
                          onClick={() => setCart((p) => p.filter((x) => x.product.id !== line.product.id))}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          aria-label="حذف"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
                          <button
                            onClick={() => updateLine(line.product.id, { quantity: line.quantity + 1 })}
                            className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center font-mono text-xs font-bold tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            onClick={() => updateLine(line.product.id, { quantity: line.quantity - 1 })}
                            className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {canEditPrice ? (
                          <input
                            type="number"
                            step="0.01"
                            value={line.unitPrice}
                            onChange={(e) =>
                              updateLine(line.product.id, { unitPrice: Number(e.target.value) || 0 })
                            }
                            className="w-20 h-8 px-2 rounded border border-slate-200 bg-white font-mono text-xs text-center tabular-nums"
                            title="تعديل السعر"
                          />
                        ) : (
                          <span className="text-xs font-mono text-slate-600 tabular-nums">
                            {line.unitPrice}
                          </span>
                        )}

                        <span className="font-mono font-bold text-xs text-[#0B192C] tabular-nums">
                          {fmtMoney(lineTotal, settings.currency)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Totals & Payment */}
            <div className="p-4 border-t border-slate-200 bg-slate-50/70 space-y-3">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <label className="text-slate-500 block mb-1">خصم الفاتورة</label>
                  <input
                    type="number"
                    min="0"
                    value={invoiceDiscount}
                    onChange={(e) => setInvoiceDiscount(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-slate-500 block mb-1">
                    {paymentMethod === 'credit' ? 'المدفوع مقدماً' : 'المبلغ المدفوع'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder={String(finalTotal)}
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white font-mono tabular-nums"
                  />
                </div>
              </div>

              {/* Payment Method Selector */}
              <div className="grid grid-cols-5 gap-1">
                {[
                  { id: 'cash', label: 'نقدي', icon: Banknote },
                  { id: 'wallet', label: 'محفظة', icon: Wallet },
                  { id: 'transfer', label: 'تحويل', icon: Building2 },
                  { id: 'card', label: 'بطاقة', icon: CreditCard },
                  { id: 'credit', label: 'آجل', icon: Clock },
                ].map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentMethod(m.id as typeof paymentMethod)}
                      className={`py-2 px-1 rounded-lg border text-[10px] font-bold flex flex-col items-center gap-1 cursor-pointer transition-colors ${
                        paymentMethod === m.id
                          ? 'bg-[#1D63DC] text-white border-[#1D63DC]'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                <span className="text-sm font-bold text-slate-700">الإجمالي المطلوب</span>
                <span className="font-mono font-extrabold text-xl text-[#0B192C] tabular-nums">
                  {fmtMoney(finalTotal, settings.currency)}
                </span>
              </div>

              <button
                onClick={handleCompleteSale}
                disabled={submitting || cart.length === 0}
                className="w-full h-12 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:bg-slate-300 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                إتمام البيع وإصدار الفاتورة
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* Sales History Tab */
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">الفاتورة</th>
                  <th className="py-3 px-4 text-right font-semibold">التاريخ</th>
                  <th className="py-3 px-4 text-right font-semibold">الموظف</th>
                  <th className="py-3 px-4 text-right font-semibold">العميل</th>
                  <th className="py-3 px-4 text-right font-semibold">الدفع</th>
                  <th className="py-3 px-4 text-left font-semibold">الإجمالي</th>
                  <th className="py-3 px-4 text-left font-semibold">الربح</th>
                  <th className="py-3 px-4 text-left font-semibold">العمولة</th>
                  <th className="py-3 px-4 text-center font-semibold">الحالة</th>
                  <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sales.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-400">
                      لا توجد فواتير مسجلة حتى الآن.
                    </td>
                  </tr>
                ) : (
                  sales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-[#0B192C]">
                        {s.invoiceNumber}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                        {fmtDateTime(s.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium">{s.employeeName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">{s.customerName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {PAYMENT_METHOD_LABELS[s.paymentMethod] ?? s.paymentMethod}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs font-bold tabular-nums">
                        {fmtMoney(s.total, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs text-emerald-700 tabular-nums">
                        {fmtMoney(s.profitTotal, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs text-[#1D63DC] tabular-nums">
                        {fmtMoney(s.commissionTotal, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-center text-xs font-semibold">
                        <span
                          className={
                            s.status === 'completed'
                              ? 'text-emerald-700'
                              : s.status === 'returned'
                                ? 'text-amber-700'
                                : 'text-rose-700'
                          }
                        >
                          {s.status === 'completed' ? 'مكتملة' : s.status === 'returned' ? 'مرتجع' : 'ملغاة'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => setActiveInvoice(s)}
                            className="p-1.5 rounded-lg hover:bg-blue-50 text-[#1D63DC] cursor-pointer"
                            title="طباعة / عرض الفاتورة"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          {canReturn && s.status === 'completed' && (
                            <button
                              onClick={() => handleReverseSale(s.id, 'returned')}
                              className="p-1.5 rounded-lg hover:bg-amber-50 text-amber-700 cursor-pointer"
                              title="إرجاع الفاتورة واستعادة المخزون"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(code) => {
          setCameraOpen(false);
          handleBarcodeHit(code);
        }}
        title="مسح باركود منتج للبيع"
      />

      <InvoiceModal
        sale={activeInvoice}
        settings={settings}
        onClose={() => setActiveInvoice(null)}
        defaultSize={printerPrefs?.receiptWidth ?? '80mm'}
        autoCut={printerPrefs?.autoCutReceipt ?? true}
        notify={notify}
      />
    </div>
  );
}
