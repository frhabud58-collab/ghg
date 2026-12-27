import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  History,
  Plus,
  ScanLine,
  Search,
  Sparkles,
  Store,
  Trash2,
  X,
  Loader2,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPut, fileToBase64, fmtDateTime, fmtMoney } from '../../lib/api.ts';
import { PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import type { AuthUser, Product, StoreSettings } from '../../types/erp.ts';
import { ProductThumb } from '../ui/ProductThumb.tsx';
import { TalabatImportModal } from '../ui/TalabatImportModal.tsx';

interface ProductsViewProps {
  user: AuthUser;
  products: Product[];
  settings: StoreSettings;
  onRefresh: () => void;
  onOpenScanner: () => void;
  onImportedAndPrint?: (createdProducts: Product[]) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function ProductsView({
  user,
  products,
  settings,
  onRefresh,
  onOpenScanner,
  onImportedAndPrint,
  notify,
}: ProductsViewProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('الكل');
  const [lowOnly, setLowOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [clearAllOpen, setClearAllOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [talabatOpen, setTalabatOpen] = useState(false);
  const [movementsProduct, setMovementsProduct] = useState<Product | null>(null);
  const [movements, setMovements] = useState<
    { id: number; type: string; qtyChange: number; prevQty: number; newQty: number; note: string; createdAt: string }[]
  >([]);

  // Form state
  const [form, setForm] = useState({
    name: '',
    brand: '',
    model: '',
    category: 'إكسسوارات أخرى',
    description: '',
    imageUrl: '',
    costPrice: '',
    salePrice: '',
    wholesalePrice: '',
    quantity: '0',
    minStock: '5',
    barcode: '',
    sku: '',
    storageLocation: 'المخزن الرئيسي',
  });

  const canEdit = user.role === 'owner' || user.permissionsJson?.editStockAndCost;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (lowOnly && p.quantity > p.minStock) return false;
      if (category !== 'الكل' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.model.toLowerCase().includes(q)
      );
    });
  }, [products, search, category, lowOnly]);

  const openAdd = () => {
    setEditing(null);
    setForm({
      name: '',
      brand: '',
      model: '',
      category: 'شواحن',
      description: '',
      imageUrl: '',
      costPrice: '',
      salePrice: '',
      wholesalePrice: '',
      quantity: '1',
      minStock: '5',
      barcode: '',
      sku: '',
      storageLocation: 'المخزن الرئيسي',
    });
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setForm({
      name: p.name,
      brand: p.brand,
      model: p.model,
      category: p.category,
      description: p.description,
      imageUrl: p.imageUrl,
      costPrice: String(p.costPrice),
      salePrice: String(p.salePrice),
      wholesalePrice: String(p.wholesalePrice),
      quantity: String(p.quantity),
      minStock: String(p.minStock),
      barcode: p.barcode,
      sku: p.sku,
      storageLocation: p.storageLocation,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        costPrice: Number(form.costPrice) || 0,
        salePrice: Number(form.salePrice) || 0,
        wholesalePrice: Number(form.wholesalePrice) || Number(form.salePrice) || 0,
        quantity: Number(form.quantity) || 0,
        minStock: Number(form.minStock) || 5,
      };
      if (editing) {
        await apiPut(`/api/products/${editing.id}`, payload);
        notify('تم تحديث بيانات المنتج بنجاح.');
      } else {
        await apiPost('/api/products', payload);
        notify('تمت إضافة المنتج الجديد إلى المخزون.');
      }
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ المنتج.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p: Product) => {
    if (!window.confirm(`هل تريد حذف المنتج "${p.name}"؟`)) return;
    try {
      await apiDelete(`/api/products/${p.id}`);
      notify('تم حذف المنتج.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الحذف.', 'error');
    }
  };

  const openMovements = async (p: Product) => {
    setMovementsProduct(p);
    try {
      const res = await apiGet<{ movements: typeof movements }>(`/api/products/${p.id}/movements`);
      setMovements(res.movements);
    } catch {
      setMovements([]);
    }
  };

  const handleSeedStarter = async () => {
    setSeeding(true);
    try {
      await apiPost('/api/products/seed-starter', {});
      notify('تمت إضافة 6 أصناف بداية حقيقية بصورها الاحترافية.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة الأصناف.', 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleClearAllProducts = async () => {
    setClearingAll(true);
    try {
      const res = await apiPost<{ message?: string }>('/api/admin/clear-products', {});
      setClearAllOpen(false);
      notify(res.message || 'تم حذف جميع المنتجات بنجاح.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حذف المنتجات.', 'error');
    } finally {
      setClearingAll(false);
    }
  };

  const lowCount = products.filter((p) => p.quantity <= p.minStock).length;

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const p of products) {
      const cat = p.category || 'إكسسوارات أخرى';
      counts[cat] = (counts[cat] ?? 0) + 1;
    }
    return counts;
  }, [products]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم، الماركة، الموديل، الباركود..."
              className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="الكل">كل التصنيفات ({products.length})</option>
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c.slug} value={c.nameAr}>
                {c.nameAr} ({categoryCounts[c.nameAr] ?? 0})
              </option>
            ))}
          </select>
          <button
            onClick={() => setLowOnly((v) => !v)}
            className={`h-10 px-3 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              lowOnly
                ? 'bg-amber-50 border-amber-300 text-amber-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            نواقص المخزون ({lowCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canEdit && products.length > 0 && (
            <button
              type="button"
              onClick={() => setClearAllOpen(true)}
              className="h-10 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4" />
              حذف كل المنتجات
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setTalabatOpen(true)}
              className="h-10 px-3.5 rounded-xl bg-[#FF5A00] hover:bg-[#e04f00] text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Store className="w-4 h-4" />
              استيراد من طلبات
            </button>
          )}
          <button
            onClick={onOpenScanner}
            className="flex-1 md:flex-none h-10 px-3.5 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <ScanLine className="w-4 h-4 text-blue-400" />
            إضافة بالباركود
          </button>
          <button
            onClick={openAdd}
            className="flex-1 md:flex-none h-10 px-3.5 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            منتج جديد
          </button>
        </div>
      </div>

      {/* Category Sections Strip */}
      {products.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setCategory('الكل')}
            className={`h-8 px-3 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
              category === 'الكل'
                ? 'bg-[#0B192C] border-[#0B192C] text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            الكل ({products.length})
          </button>
          {PRODUCT_CATEGORIES.filter((c) => (categoryCounts[c.nameAr] ?? 0) > 0).map((c) => (
            <button
              key={c.slug}
              type="button"
              onClick={() => setCategory(c.nameAr)}
              className={`h-8 px-3 rounded-lg border text-xs font-semibold cursor-pointer transition-colors ${
                category === c.nameAr
                  ? 'bg-[#1D63DC] border-[#1D63DC] text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {c.nameAr} ({categoryCounts[c.nameAr] ?? 0})
            </button>
          ))}
        </div>
      )}

      {/* Empty State with optional Starter Catalog */}
      {products.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-blue-50 text-[#1D63DC] flex items-center justify-center mx-auto">
            <Sparkles className="w-7 h-7" />
          </div>
          <div>
            <h3 className="font-bold text-lg text-[#0B192C]">ابدأ بإضافة منتجات المحل</h3>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              يمكنك إضافة منتجاتك عبر مسح الباركود بالكاميرا (مع التعرف الذكي على العلبة)، أو يدوياً، أو تحميل 6 أصناف بداية جاهزة بصورها لتجربة النظام فوراً.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={onOpenScanner}
              className="h-11 px-5 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-semibold text-sm flex items-center gap-2 cursor-pointer"
            >
              <ScanLine className="w-4 h-4" />
              مسح باركود منتج
            </button>
            <button
              onClick={handleSeedStarter}
              disabled={seeding}
              className="h-11 px-5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B192C] font-semibold text-sm flex items-center gap-2 cursor-pointer"
            >
              {seeding && <Loader2 className="w-4 h-4 animate-spin" />}
              تحميل 6 أصناف بداية بصورها
            </button>
          </div>
        </div>
      ) : (
        /* Products Table */
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs">
                <tr>
                  <th className="py-3 px-4 text-right font-semibold">المنتج</th>
                  <th className="py-3 px-4 text-right font-semibold">التصنيف</th>
                  <th className="py-3 px-4 text-right font-semibold">الباركود / SKU</th>
                  <th className="py-3 px-4 text-left font-semibold">الشراء</th>
                  <th className="py-3 px-4 text-left font-semibold">البيع</th>
                  <th className="py-3 px-4 text-left font-semibold">الجملة</th>
                  <th className="py-3 px-4 text-center font-semibold">الكمية</th>
                  <th className="py-3 px-4 text-right font-semibold">المكان</th>
                  <th className="py-3 px-4 text-center font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((p) => {
                  const isLow = p.quantity <= p.minStock;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <ProductThumb
                            src={p.imageUrl}
                            alt={p.name}
                            category={p.category}
                            className="w-11 h-11 rounded-lg shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 text-xs truncate max-w-[220px]">{p.name}</p>
                            <p className="text-[11px] text-slate-500">
                              {[p.brand, p.model].filter(Boolean).join(' · ') || '—'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">{p.category}</td>
                      <td className="py-3 px-4">
                        <p className="font-mono text-xs text-slate-800 tabular-nums" dir="ltr">
                          {p.barcode}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400" dir="ltr">
                          {p.sku}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs text-slate-600 tabular-nums">
                        {fmtMoney(p.costPrice, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs font-bold text-[#1D63DC] tabular-nums">
                        {fmtMoney(p.salePrice, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono text-xs text-slate-600 tabular-nums">
                        {fmtMoney(p.wholesalePrice, settings.currency)}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`font-mono text-xs font-bold tabular-nums ${
                            p.quantity === 0
                              ? 'text-rose-700'
                              : isLow
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {p.quantity}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">{p.storageLocation}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() => openMovements(p)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="حركة المخزون"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => openEdit(p)}
                            className="p-1.5 rounded-lg hover:bg-blue-50 text-[#1D63DC] cursor-pointer"
                            title="تعديل"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              onClick={() => handleDelete(p)}
                              className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                              title="حذف"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-base">{editing ? 'تعديل بيانات المنتج' : 'إضافة منتج جديد'}</h3>
              <button onClick={() => setModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3.5 max-h-[80vh] overflow-y-auto">
              <div className="flex items-center gap-3">
                <ProductThumb src={form.imageUrl} alt={form.name || 'صورة'} category={form.category} className="w-16 h-16 rounded-xl" />
                <label className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 flex items-center cursor-pointer">
                  رفع صورة المنتج
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const res = await fileToBase64(f);
                      setForm((prev) => ({ ...prev, imageUrl: res.dataUrl }));
                    }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-slate-700 block mb-1">اسم المنتج *</label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الماركة / الشركة</label>
                  <input
                    value={form.brand}
                    onChange={(e) => setForm({ ...form, brand: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الموديل</label>
                  <input
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">التصنيف</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    {PRODUCT_CATEGORIES.map((c) => (
                      <option key={c.slug} value={c.nameAr}>
                        {c.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">مكان التخزين</label>
                  <input
                    value={form.storageLocation}
                    onChange={(e) => setForm({ ...form, storageLocation: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">رقم الباركود (يُولد تلقائياً إذا تُرك فارغاً)</label>
                  <input
                    dir="ltr"
                    value={form.barcode}
                    onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">رقم المنتج الداخلي SKU</label>
                  <input
                    dir="ltr"
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">سعر الشراء</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.costPrice}
                    onChange={(e) => setForm({ ...form, costPrice: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">سعر البيع</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.salePrice}
                    onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-blue-400 font-mono text-sm font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">سعر الجملة</label>
                  <input
                    type="number"
                    step="0.01"
                    value={form.wholesalePrice}
                    onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })}
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">الكمية</label>
                    <input
                      type="number"
                      value={form.quantity}
                      onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1">الحد الأدنى</label>
                    <input
                      type="number"
                      value={form.minStock}
                      onChange={(e) => setForm({ ...form, minStock: e.target.value })}
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">وصف تفصيلي</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-6 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-semibold text-sm flex items-center gap-2 cursor-pointer"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {editing ? 'حفظ التعديلات' : 'إضافة المنتج'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Movements Drawer */}
      {movementsProduct && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <div>
                <h3 className="font-bold text-sm">سجل حركة المخزون</h3>
                <p className="text-xs text-slate-300">{movementsProduct.name}</p>
              </div>
              <button onClick={() => setMovementsProduct(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 max-h-[65vh] overflow-y-auto divide-y divide-slate-100">
              {movements.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">لا توجد حركات مسجلة.</p>
              ) : (
                movements.map((m) => (
                  <div key={m.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold text-slate-800">{m.note || m.type}</p>
                      <p className="text-slate-400 mt-0.5 tabular-nums">{fmtDateTime(m.createdAt)}</p>
                    </div>
                    <div className="text-left font-mono tabular-nums">
                      <span
                        className={`font-bold ${m.qtyChange > 0 ? 'text-emerald-700' : 'text-rose-700'}`}
                      >
                        {m.qtyChange > 0 ? `+${m.qtyChange}` : m.qtyChange}
                      </span>
                      <p className="text-[11px] text-slate-400">
                        {m.prevQty} ← {m.newQty}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clear All Products Confirmation Modal */}
      {clearAllOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-rose-900 text-white">
              <h3 className="font-bold text-sm">حذف جميع المنتجات ({products.length})</h3>
              <button onClick={() => setClearAllOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                هل أنت متأكد من حذف جميع المنتجات الحالية في المخزون ({products.length} منتج) لتبدأ بإضافة منتجاتك الجديدة من الصفر؟ لا يمكن التراجع عن هذه الخطوة.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setClearAllOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearAllProducts()}
                  disabled={clearingAll}
                  className="h-10 px-5 rounded-xl bg-rose-700 hover:bg-rose-600 disabled:opacity-60 text-white font-bold flex items-center gap-2 cursor-pointer"
                >
                  {clearingAll && <Loader2 className="w-4 h-4 animate-spin" />}
                  تأكيد حذف الكل
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <TalabatImportModal
        open={talabatOpen}
        currency={settings.currency}
        onClose={() => setTalabatOpen(false)}
        onImported={onRefresh}
        onImportedAndPrint={onImportedAndPrint}
        notify={notify}
      />
    </div>
  );
}
