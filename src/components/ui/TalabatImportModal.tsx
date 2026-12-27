import { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckSquare,
  ClipboardPaste,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  ImagePlus,
  Loader2,
  Printer,
  Square,
  Store,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { apiPost, fileToBase64, fmtMoney } from '../../lib/api.ts';
import { PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import { MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS } from '../../shared/midoPhoneTalabatCatalog.ts';
import type { Product } from '../../types/erp.ts';

interface TalabatImportModalProps {
  open: boolean;
  currency: string;
  onClose: () => void;
  onImported: () => void;
  onImportedAndPrint?: (createdProducts: Product[]) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

type ImportTab = 'paste' | 'url' | 'screenshot' | 'excel';

interface RawExtractedProduct {
  name: string;
  brand?: string;
  category?: string;
  description?: string;
  salePrice: number;
  costPrice?: number;
  quantity?: number;
  barcode?: string;
  imageUrl?: string;
}

interface ReviewRow {
  uid: string;
  selected: boolean;
  name: string;
  brand: string;
  category: string;
  description: string;
  costPrice: string;
  salePrice: string;
  quantity: string;
  barcode: string;
  imageUrl: string;
}

interface ImagePreview {
  name: string;
  base64: string;
  mimeType: string;
  dataUrl: string;
}

const CATEGORY_NAMES: string[] = PRODUCT_CATEGORIES.map((c) => c.nameAr);

function resolveCategory(raw: string | undefined, name: string): string {
  const clean = String(raw ?? '').trim();
  if (CATEGORY_NAMES.includes(clean)) return clean;
  const hay = `${clean} ${name}`.toLowerCase();
  if (/سماعة|ايربودز|هيدفون|earbud|airpod|headphone|tws|earphone|سبيكر|speaker/.test(hay)) return 'سماعات';
  if (/كابل|كبل|سلك|cable|type-c|type c|lightning|usb/.test(hay)) return 'كابلات';
  if (/شاحن|ادابتور|أدابتور|راس شاحن|رأس شاحن|charger|adapter|gan|pd|power/.test(hay)) return 'شواحن';
  if (/باور بانك|باور بنك|باوربنك|power bank|powerbank/.test(hay)) return 'باور بانك';
  if (/جراب|كفر|case|cover/.test(hay)) return 'جرابات';
  if (/اسكرين|سكرين|حماية شاشة|زجاج|screen|glass|protector/.test(hay)) return 'اسكرينات';
  if (/ساعة|watch|band|باند/.test(hay)) return 'ساعات ذكية';
  if (/قطع غيار|بطارية|شاشة|فلاتة|سوكيت|part|battery|lcd/.test(hay)) return 'قطع غيار';
  if (/موبايل|هاتف|phone|iphone|samsung|xiaomi|oppo|realme|redmi/.test(hay)) return 'موبايلات';
  return 'إكسسوارات أخرى';
}

function parseLooseNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const normalized = String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[^\d.]/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

export function TalabatImportModal({
  open,
  currency,
  onClose,
  onImported,
  onImportedAndPrint,
  notify,
}: TalabatImportModalProps) {
  const [tab, setTab] = useState<ImportTab>('paste');
  const [url, setUrl] = useState('');
  const [rawText, setRawText] = useState('');
  const [images, setImages] = useState<ImagePreview[]>([]);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [blockedHint, setBlockedHint] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [defaultQty, setDefaultQty] = useState('1');
  const [costRatio, setCostRatio] = useState('75');

  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  const selectedRows = useMemo(() => rows.filter((r) => r.selected && r.name.trim().length > 0), [rows]);
  const allSelected = rows.length > 0 && rows.every((r) => r.selected);

  if (!open) return null;

  const appendExtracted = (items: RawExtractedProduct[], defaultQuantity = defaultQty) => {
    const existingNames = new Set(rows.map((r) => r.name.trim().toLowerCase()));
    const fresh: ReviewRow[] = [];
    for (const item of items) {
      const name = String(item.name ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (existingNames.has(key)) continue;
      existingNames.add(key);
      const sale = parseLooseNumber(item.salePrice);
      const cost = item.costPrice !== undefined ? parseLooseNumber(item.costPrice) : 0;
      const qty =
        item.quantity !== undefined && Number.isFinite(Number(item.quantity)) && Number(item.quantity) >= 0
          ? String(Math.round(Number(item.quantity)))
          : defaultQuantity || '1';
      fresh.push({
        uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        selected: true,
        name,
        brand: String(item.brand ?? '').trim(),
        category: resolveCategory(item.category, name),
        description: String(item.description ?? '').trim(),
        costPrice: cost > 0 ? String(cost) : '',
        salePrice: String(sale),
        quantity: qty,
        barcode: String(item.barcode ?? '').trim(),
        imageUrl: String(item.imageUrl ?? '').trim(),
      });
    }
    if (fresh.length === 0) {
      setErrorMsg('لم تظهر منتجات جديدة غير مضافة بالفعل في قائمة المراجعة.');
      return;
    }
    setRows((prev) => [...prev, ...fresh]);
    notify(`تم استخراج ${fresh.length} منتج جاهز للمراجعة والإضافة.`);
  };

  const handleFetchUrl = async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setErrorMsg('الصق رابط متجر ميدو فون من موقع طلبات أولاً (يبدأ بـ https://www.talabat.com).');
      return;
    }
    setErrorMsg('');
    setBlockedHint('');
    setLoading(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        blocked?: boolean;
        products?: RawExtractedProduct[];
        error?: string;
      }>('/api/import/talabat', { url: trimmed });

      if (!res.ok) {
        if (res.blocked) {
          setBlockedHint(
            res.error ||
              'موقع طلبات يمنع السحب التلقائي من الخادم بسبب حماية Cloudflare. استخدم «لصق نص الصفحة» أو «سكرين شوت من طلبات».',
          );
        } else {
          setErrorMsg(res.error || 'تعذر جلب البيانات من الرابط.');
        }
        return;
      }
      if (Array.isArray(res.products) && res.products.length > 0) {
        appendExtracted(res.products);
      } else {
        setBlockedHint('لم تظهر قائمة المنتجات تلقائياً. استخدم تبويب «لصق نص الصفحة» أو «سكرين شوت من طلبات».');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم لجلب الرابط.');
    } finally {
      setLoading(false);
    }
  };

  const handleParseText = async () => {
    const trimmed = rawText.trim();
    if (trimmed.length < 10) {
      setErrorMsg('الصق نص قائمة منتجات ميدو فون من صفحة طلبات أولاً.');
      return;
    }
    setErrorMsg('');
    setBlockedHint('');
    setLoading(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        products?: RawExtractedProduct[];
        error?: string;
      }>('/api/import/parse-menu', { rawText: trimmed });

      if (!res.ok || !Array.isArray(res.products) || res.products.length === 0) {
        setErrorMsg(res.error || 'لم يتم العثور على منتجات واضحة في النص.');
        return;
      }
      appendExtracted(res.products);
      setRawText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل استخراج المنتجات من النص.');
    } finally {
      setLoading(false);
    }
  };

  const handlePickImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const picked = Array.from(files).slice(0, Math.max(0, 5 - images.length));
    if (picked.length === 0) {
      setErrorMsg('يمكنك رفع حتى 5 صور في المرة الواحدة.');
      return;
    }
    try {
      const converted = await Promise.all(
        picked.map(async (file) => {
          const data = await fileToBase64(file);
          return {
            name: file.name,
            base64: data.base64,
            mimeType: data.mimeType,
            dataUrl: data.dataUrl,
          };
        }),
      );
      setImages((prev) => [...prev, ...converted].slice(0, 5));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر قراءة الصور المختارة.');
    }
  };

  const handleParseImages = async () => {
    if (images.length === 0) {
      setErrorMsg('اختر صورة أو سكرين شوت من صفحة ميدو فون على تطبيق طلبات أولاً.');
      return;
    }
    setErrorMsg('');
    setBlockedHint('');
    setLoading(true);
    try {
      const res = await apiPost<{
        ok: boolean;
        products?: RawExtractedProduct[];
        error?: string;
      }>('/api/import/parse-menu', {
        images: images.map((img) => ({ base64: img.base64, mimeType: img.mimeType })),
      });
      if (!res.ok || !Array.isArray(res.products) || res.products.length === 0) {
        setErrorMsg(res.error || 'لم يتم العثور على منتجات واضحة في الصور.');
        return;
      }
      appendExtracted(res.products);
      setImages([]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل قراءة الصور واستخراج المنتجات.');
    } finally {
      setLoading(false);
    }
  };

  const handleExcelFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setErrorMsg('');
    setLoading(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheetName = wb.SheetNames[0];
      if (!sheetName) {
        setErrorMsg('الملف لا يحتوي على أي ورقة بيانات.');
        return;
      }
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[sheetName], { defval: '' });
      if (jsonRows.length === 0) {
        setErrorMsg('الملف فارغ.');
        return;
      }
      const getVal = (row: Record<string, unknown>, keys: string[]) => {
        for (const k of Object.keys(row)) {
          const norm = k.trim().toLowerCase();
          if (keys.some((candidate) => norm === candidate || norm.includes(candidate))) {
            return row[k];
          }
        }
        return '';
      };
      const extracted: RawExtractedProduct[] = [];
      for (const r of jsonRows) {
        const name = String(getVal(r, ['name', 'product', 'title', 'الاسم', 'اسم المنتج', 'المنتج', 'الصنف']) ?? '').trim();
        if (!name) continue;
        extracted.push({
          name,
          brand: String(getVal(r, ['brand', 'الماركة', 'الشركة']) ?? '').trim(),
          category: String(getVal(r, ['category', 'التصنيف', 'الفئة', 'القسم']) ?? '').trim(),
          description: String(getVal(r, ['description', 'desc', 'الوصف']) ?? '').trim(),
          salePrice: parseLooseNumber(getVal(r, ['saleprice', 'sale_price', 'price', 'سعر البيع', 'السعر'])),
          costPrice: parseLooseNumber(getVal(r, ['costprice', 'cost_price', 'cost', 'سعر التكلفة', 'التكلفة', 'الشراء'])),
          quantity: parseLooseNumber(getVal(r, ['quantity', 'qty', 'stock', 'الكمية', 'العدد', 'المخزون'])) || Number(defaultQty || 1),
          barcode: String(getVal(r, ['barcode', 'باركود', 'الباركود', 'code']) ?? '').trim(),
        });
      }
      if (extracted.length === 0) {
        setErrorMsg('لم نتمكن من قراءة عمود اسم المنتج. تأكد من وجود عمود باسم «الاسم» أو «name».');
        return;
      }
      appendExtracted(extracted);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر قراءة ملف Excel / CSV.');
    } finally {
      setLoading(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const applyDefaultQtyToAll = () => {
    const qty = Math.max(0, Math.round(Number(defaultQty) || 0));
    setRows((prev) => prev.map((r) => ({ ...r, quantity: String(qty) })));
  };

  const applyCostRatioToEmpty = () => {
    const ratio = Math.min(100, Math.max(0, Number(costRatio) || 0)) / 100;
    setRows((prev) =>
      prev.map((r) => {
        if (Number(r.costPrice) > 0) return r;
        const sale = parseLooseNumber(r.salePrice);
        if (sale <= 0) return r;
        return { ...r, costPrice: String(Math.round(sale * ratio)) };
      }),
    );
  };

  const updateRow = (uid: string, patch: Partial<ReviewRow>) => {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  };

  const removeRow = (uid: string) => {
    setRows((prev) => prev.filter((r) => r.uid !== uid));
  };

  const handlePasteFromClipboard = async () => {
    setErrorMsg('');
    try {
      const text = await navigator.clipboard.readText();
      if (!text || text.trim().length < 5) {
        setErrorMsg('الحافظة فارغة — افتح متجر ميدو فون في طلبات واضغط Ctrl+A ثم Ctrl+C أولاً.');
        return;
      }
      setRawText(text);
      notify('تم لصق النص من الحافظة — جاري استخراج المنتجات...');
      setLoading(true);
      try {
        const res = await apiPost<{
          ok: boolean;
          products?: RawExtractedProduct[];
          error?: string;
        }>('/api/import/parse-menu', { rawText: text.trim() });
        if (!res.ok || !Array.isArray(res.products) || res.products.length === 0) {
          setErrorMsg(res.error || 'لم يتم العثور على منتجات واضحة في النص المنسوخ.');
          return;
        }
        appendExtracted(res.products);
        setRawText('');
      } finally {
        setLoading(false);
      }
    } catch {
      setErrorMsg('المتصفح لم يسمح بقراءة الحافظة تلقائياً — اضغط داخل المربع ثم Ctrl+V.');
    }
  };

  const handleBulkSave = async (openPrint = false) => {
    if (selectedRows.length === 0) {
      setErrorMsg('حدد منتجاً واحداً على الأقل لإضافته للسيستم.');
      return;
    }
    setErrorMsg('');
    setSaving(true);
    try {
      const items = selectedRows.map((r) => ({
        name: r.name.trim(),
        brand: r.brand.trim(),
        category: r.category,
        description: r.description.trim(),
        costPrice: parseLooseNumber(r.costPrice),
        salePrice: parseLooseNumber(r.salePrice),
        quantity: Math.max(0, Math.round(Number(r.quantity) || 0)),
        barcode: r.barcode.trim(),
        imageUrl: r.imageUrl.trim(),
      }));
      const res = await apiPost<{ products?: Product[]; added: number; skipped: number }>('/api/products/bulk', {
        items,
        skipDuplicates: true,
      });
      notify(
        `تمت إضافة ${res.added} منتج للسيستم بباركود جاهز${res.skipped > 0 ? ` (تم تخطي ${res.skipped} مكرر)` : ''}!`,
      );
      const created = Array.isArray(res.products) ? res.products : [];
      setRows([]);
      onClose();
      if (openPrint && created.length > 0 && onImportedAndPrint) {
        onImportedAndPrint(created);
      } else {
        onImported();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ المنتجات في قاعدة البيانات.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-gradient-to-l from-[#FF5A00] to-[#0B192C] text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="font-bold text-sm sm:text-base">استيراد منتجات ميدو فون من طلبات</h3>
              <p className="text-[11px] text-white/80">
                استخراج المنتجات الحقيقية وإضافتها دفعة واحدة مع توليد باركود تلقائي لكل منتج
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* Ready-to-Import Real Talabat Items Banner */}
          <div className="rounded-2xl border border-emerald-300 bg-gradient-to-l from-emerald-50 to-white p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-emerald-900 font-bold text-sm">
                <Zap className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>جاهز الآن: {MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS.length} منتجاً حقيقياً من ميدو فون بالأقسام (طلبات + المتجر الرسمي بالعبور)</span>
              </div>
              <p className="text-[11px] text-emerald-800/80 leading-relaxed">
                {Object.entries(
                  MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS.reduce<Record<string, number>>((acc, item) => {
                    acc[item.category] = (acc[item.category] ?? 0) + 1;
                    return acc;
                  }, {}),
                )
                  .map(([cat, count]) => `${cat} (${count})`)
                  .join(' · ')}{' '}
                — تُضاف دفعة واحدة منظمة بالأقسام مع باركود تلقائي لكل منتج وصور حقيقية للأصناف المتاحة.
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setErrorMsg('');
                  setBlockedHint('');
                  appendExtracted(MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS);
                }}
                className="h-10 px-4 rounded-xl bg-white border border-emerald-400 text-emerald-800 hover:bg-emerald-50 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                عرض للمراجعة وتعديل الكميات
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  void (async () => {
                    setErrorMsg('');
                    setSaving(true);
                    try {
                      const items = MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS.map((p) => ({
                        name: p.name,
                        brand: p.brand,
                        category: p.category,
                        description: p.description,
                        costPrice: 0,
                        salePrice: p.salePrice,
                        quantity: Math.max(1, Math.round(Number(defaultQty) || 1)),
                        barcode: '',
                        imageUrl: p.imageUrl ?? '',
                      }));
                      const res = await apiPost<{ products?: Product[]; added: number; skipped: number }>(
                        '/api/products/bulk',
                        { items, skipDuplicates: true },
                      );
                      if (res.added === 0) {
                        notify(
                          `كل الـ ${MIDO_PHONE_TALABAT_VERIFIED_PRODUCTS.length} منتجاً موجودة بالفعل في النظام — لم يتم تكرار أي منتج.`,
                        );
                      } else {
                        notify(
                          `تمت إضافة ${res.added} منتج جديد من ميدو فون بباركود جاهز${res.skipped > 0 ? ` (تم تخطي ${res.skipped} مكرر)` : ''}!`,
                        );
                      }
                      const created = Array.isArray(res.products) ? res.products : [];
                      setRows([]);
                      onClose();
                      if (created.length > 0 && onImportedAndPrint) {
                        onImportedAndPrint(created);
                      } else {
                        onImported();
                      }
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'تعذر إضافة منتجات ميدو فون.');
                    } finally {
                      setSaving(false);
                    }
                  })();
                }}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                إضافة الكل + طباعة الباركود فوراً
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { id: 'url' as const, label: 'رابط طلبات', icon: Globe },
              { id: 'paste' as const, label: 'لصق نص الصفحة (الأسرع)', icon: ClipboardPaste },
              { id: 'screenshot' as const, label: 'سكرين شوت من طلبات', icon: ImagePlus },
              { id: 'excel' as const, label: 'ملف Excel / CSV', icon: FileSpreadsheet },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setErrorMsg('');
                  }}
                  className={`h-11 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#FFF3EC] border-[#FF5A00] text-[#CC4800]'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Alerts */}
          {blockedHint && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">{blockedHint}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTab('paste');
                    setBlockedHint('');
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#FF5A00] hover:bg-[#e04f00] text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  افتح تبويب لصق النص الآن
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('screenshot');
                    setBlockedHint('');
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  افتح تبويب السكرين شوت
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Tab: URL */}
          {tab === 'url' && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                انسخ رابط صفحة متجر <strong>ميدو فون</strong> من موقع طلبات (<span dir="ltr">talabat.com</span>) والصقه هنا ليحاول السيستم سحب المنتجات تلقائياً.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://www.talabat.com/egypt/..."
                  className="flex-1 h-11 px-3.5 rounded-xl border border-slate-300 bg-white text-sm outline-none focus:border-[#FF5A00]"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleFetchUrl()}
                  className="h-11 px-5 rounded-xl bg-[#FF5A00] hover:bg-[#e04f00] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Globe className="w-4 h-4" />}
                  جلب المنتجات من الرابط
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                ملاحظة: أحياناً يمنع موقع طلبات السحب الآلي عبر Cloudflare؛ في تلك الحالة استخدم «لصق نص الصفحة» أو «سكرين شوت من طلبات» وسنستخرج كل المنتجات في ثوانٍ.
              </p>
            </div>
          )}

          {/* Tab: Paste Text */}
          {tab === 'paste' && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="rounded-xl bg-white border border-slate-200 p-3 text-xs text-slate-700 leading-relaxed flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-bold text-[#0B192C]">لماذا هذه الطريقة الأسرع؟ لأن طلبات يحمي صفحاته من السحب الآلي بـ Cloudflare.</p>
                  <p>
                    1) افتح متجر <strong>ميدو فون</strong> على طلبات ← اضغط <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-[10px]">Ctrl + A</kbd> ثم <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-[10px]">Ctrl + C</kbd>.
                  </p>
                  <p>2) اضغط <strong>«لصق واستخراج فوري»</strong> ثم <strong>«حفظ وطباعة الباركود فوراً»</strong>.</p>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  <a
                    href="https://www.talabat.com/egypt"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3.5 rounded-lg bg-[#FFF3EC] border border-[#FF5A00]/40 text-[#CC4800] hover:bg-[#ffe5d6] font-bold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    افتح موقع طلبات
                  </a>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handlePasteFromClipboard()}
                    className="h-9 px-3.5 rounded-lg bg-[#0B192C] hover:bg-[#132945] disabled:opacity-60 text-white font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-amber-400" />
                    لصق واستخراج فوري
                  </button>
                </div>
              </div>
              <textarea
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                rows={6}
                placeholder="أو الصق هنا نص قائمة المنتجات وأسعارها من صفحة متجر ميدو فون على طلبات..."
                className="w-full p-3.5 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm outline-none focus:border-[#FF5A00] resize-y"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  {rawText.trim().length > 0 ? `تم لصق ${rawText.length.toLocaleString('en-US')} حرف` : 'الاستخراج يلتقط المنتجات الحقيقية فقط بدون أي بيانات وهمية.'}
                </span>
                <button
                  type="button"
                  disabled={loading || rawText.trim().length < 5}
                  onClick={() => void handleParseText()}
                  className="h-10 px-5 rounded-xl bg-[#FF5A00] hover:bg-[#e04f00] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ClipboardPaste className="w-4 h-4" />}
                  استخراج المنتجات من النص
                </button>
              </div>
            </div>
          )}

          {/* Tab: Screenshots */}
          {tab === 'screenshot' && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                التقط حتى <strong>5 سكرين شوت</strong> لمنتجات متجر <strong>ميدو فون</strong> من تطبيق طلبات (الموبايل أو الكمبيوتر)، وسيتم قراءة الأسماء والأسعار تلقائياً.
              </p>
              <input
                ref={imgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handlePickImages(e.target.files);
                  if (imgInputRef.current) imgInputRef.current.value = '';
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => imgInputRef.current?.click()}
                  disabled={images.length >= 5}
                  className="h-10 px-4 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 text-xs font-bold text-slate-700 flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[#FF5A00]" />
                  اختيار صور / سكرين شوت ({images.length}/5)
                </button>
                <button
                  type="button"
                  disabled={loading || images.length === 0}
                  onClick={() => void handleParseImages()}
                  className="h-10 px-5 rounded-xl bg-[#FF5A00] hover:bg-[#e04f00] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
                  استخراج المنتجات من الصور
                </button>
              </div>
              {images.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                  {images.map((img, idx) => (
                    <div key={`${img.name}-${idx}`} className="relative rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <img src={img.dataUrl} alt={img.name} className="w-full h-24 object-cover" />
                      <button
                        type="button"
                        onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                        className="absolute top-1 left-1 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab: Excel / CSV */}
          {tab === 'excel' && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <p className="text-xs text-slate-600 leading-relaxed">
                ارفع ملف Excel (`.xlsx` / `.xls`) أو CSV يحتوي على أعمدة مثل: <strong>الاسم</strong>، <strong>السعر</strong>، <strong>التكلفة</strong>، <strong>التصنيف</strong>، <strong>الكمية</strong>، <strong>الباركود</strong>.
              </p>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => void handleExcelFile(e.target.files)}
              />
              <button
                type="button"
                disabled={loading}
                onClick={() => excelInputRef.current?.click()}
                className="h-11 px-5 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSpreadsheet className="w-4 h-4 text-emerald-400" />}
                اختيار ملف Excel أو CSV
              </button>
            </div>
          )}

          {/* Review Table */}
          {rows.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 rounded-xl p-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: !allSelected })))}
                    className="flex items-center gap-1.5 text-xs font-bold text-[#0B192C] cursor-pointer"
                  >
                    {allSelected ? <CheckSquare className="w-4 h-4 text-[#1D63DC]" /> : <Square className="w-4 h-4 text-slate-500" />}
                    تحديد الكل ({selectedRows.length}/{rows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRows([])}
                    className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                  >
                    مسح القائمة
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-200 px-2 h-8">
                    <span className="text-slate-500">كمية موحدة:</span>
                    <input
                      type="number"
                      min={0}
                      value={defaultQty}
                      onChange={(e) => setDefaultQty(e.target.value)}
                      className="w-12 text-center font-bold outline-none"
                    />
                    <button
                      type="button"
                      onClick={applyDefaultQtyToAll}
                      className="text-[#1D63DC] font-bold hover:underline cursor-pointer"
                    >
                      تطبيق
                    </button>
                  </div>
                  <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-200 px-2 h-8">
                    <span className="text-slate-500">تكلفة % من البيع:</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={costRatio}
                      onChange={(e) => setCostRatio(e.target.value)}
                      className="w-11 text-center font-bold outline-none"
                    />
                    <button
                      type="button"
                      onClick={applyCostRatioToEmpty}
                      className="text-[#1D63DC] font-bold hover:underline cursor-pointer"
                    >
                      حساب
                    </button>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto max-h-[340px]">
                  <table className="w-full text-xs text-right min-w-[760px]">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5 w-10 text-center">#</th>
                        <th className="p-2.5">اسم المنتج</th>
                        <th className="p-2.5 w-36">التصنيف</th>
                        <th className="p-2.5 w-24">سعر التكلفة</th>
                        <th className="p-2.5 w-24">سعر البيع ({currency})</th>
                        <th className="p-2.5 w-20">الكمية</th>
                        <th className="p-2.5 w-12 text-center">حذف</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((row) => (
                        <tr key={row.uid} className={row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-60'}>
                          <td className="p-2 text-center">
                            <input
                              type="checkbox"
                              checked={row.selected}
                              onChange={(e) => updateRow(row.uid, { selected: e.target.checked })}
                              className="w-4 h-4 accent-[#1D63DC] cursor-pointer"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.name}
                              onChange={(e) => updateRow(row.uid, { name: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-semibold outline-none focus:border-[#1D63DC]"
                            />
                          </td>
                          <td className="p-2">
                            <select
                              value={row.category}
                              onChange={(e) => updateRow(row.uid, { category: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white outline-none focus:border-[#1D63DC]"
                            >
                              {PRODUCT_CATEGORIES.map((c) => (
                                <option key={c.slug} value={c.nameAr}>
                                  {c.nameAr}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.costPrice}
                              onChange={(e) => updateRow(row.uid, { costPrice: e.target.value })}
                              placeholder="0"
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white outline-none focus:border-[#1D63DC]"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.salePrice}
                              onChange={(e) => updateRow(row.uid, { salePrice: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold text-[#1D63DC] outline-none focus:border-[#1D63DC]"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={0}
                              value={row.quantity}
                              onChange={(e) => updateRow(row.uid, { quantity: e.target.value })}
                              className="w-full h-8 px-2 rounded-lg border border-slate-200 bg-white text-center font-bold outline-none focus:border-[#1D63DC]"
                            />
                          </td>
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeRow(row.uid)}
                              className="w-8 h-8 rounded-lg hover:bg-rose-50 text-rose-600 inline-flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                إجمالي قيمة البيع للمحدد:{' '}
                <strong className="text-[#0B192C]">
                  {fmtMoney(
                    selectedRows.reduce(
                      (sum, r) => sum + parseLooseNumber(r.salePrice) * Math.max(0, Number(r.quantity) || 0),
                      0,
                    ),
                    currency,
                  )}
                </strong>{' '}
                — سيتم تخطي أي منتج موجود بنفس الاسم تلقائياً وتوليد باركود EAN-13 فريد لكل منتج جديد.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs sm:text-sm font-semibold cursor-pointer"
          >
            إغلاق
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving || selectedRows.length === 0}
              onClick={() => void handleBulkSave(false)}
              className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              إضافة ({selectedRows.length}) منتج فقط
            </button>
            {onImportedAndPrint && (
              <button
                type="button"
                disabled={saving || selectedRows.length === 0}
                onClick={() => void handleBulkSave(true)}
                className="h-10 px-5 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-50 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4 text-emerald-400" />}
                حفظ وطباعة الباركود فوراً ({selectedRows.length})
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
