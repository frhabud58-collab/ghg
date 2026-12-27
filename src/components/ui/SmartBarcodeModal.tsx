import { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Plus,
  Minus,
  ScanLine,
  Search,
  Sparkles,
  X,
  AlertTriangle,
} from 'lucide-react';
import { apiGet, apiPost, apiPut, fileToBase64, fmtMoney } from '../../lib/api.ts';
import { PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import type { Product } from '../../types/erp.ts';
import { CameraScannerModal } from './CameraScannerModal.tsx';
import { ProductThumb } from './ProductThumb.tsx';

interface SmartBarcodeModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (product: Product, message: string) => void;
  currency: string;
  initialBarcode?: string;
}

type LookupResponse = {
  foundInInventory: boolean;
  existingProduct?: Product;
  foundInRegistry: boolean;
  source: string;
  barcode: string;
  suggestion: {
    name: string;
    brand: string;
    model: string;
    manufacturer: string;
    category: string;
    description: string;
    imageUrl: string;
    specs: Record<string, string | undefined>;
  };
  externalSourcesChecked: string[];
};

const SOURCE_LABELS: Record<string, string> = {
  local_inventory: 'مسجل بالفعل في المخزون',
  barcode_registry: 'من ذاكرة الباركود المحلية (تعرف فوري)',
  upcitemdb: 'تم التعرف عليه من قاعدة UPCitemdb العالمية',
  openfoodfacts: 'تم التعرف عليه من قاعدة Open Food Facts',
  gemini_vision: 'تم التعرف عليه بصرياً من الصورة',
  not_found: 'باركود جديد غير مسجل خارجياً — يمكنك تصوير العلبة لاقتراح البيانات تلقائياً',
};

export function SmartBarcodeModal({
  open,
  onClose,
  onSaved,
  currency,
  initialBarcode = '',
}: SmartBarcodeModalProps) {
  const [step, setStep] = useState<'scan' | 'existing' | 'new'>('scan');
  const [barcodeInput, setBarcodeInput] = useState(initialBarcode);
  const [loading, setLoading] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [lookupSource, setLookupSource] = useState<string>('');
  const [sourcesChecked, setSourcesChecked] = useState<string[]>([]);

  // Existing product quick update state
  const [existing, setExisting] = useState<Product | null>(null);
  const [stockDelta, setStockDelta] = useState(1);
  const [editCost, setEditCost] = useState('');
  const [editSale, setEditSale] = useState('');

  // New product form state
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState('');
  const [category, setCategory] = useState('إكسسوارات أخرى');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [salePrice, setSalePrice] = useState('');
  const [wholesalePrice, setWholesalePrice] = useState('');
  const [marginPct, setMarginPct] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [minStock, setMinStock] = useState('5');
  const [storageLocation, setStorageLocation] = useState('المخزن الرئيسي');
  const [specs, setSpecs] = useState<Record<string, string | undefined>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const resetAll = () => {
    setStep('scan');
    setBarcodeInput('');
    setExisting(null);
    setError(null);
    setLookupSource('');
    setSourcesChecked([]);
    setName('');
    setBrand('');
    setModel('');
    setCategory('إكسسوارات أخرى');
    setDescription('');
    setImageUrl('');
    setCostPrice('');
    setSalePrice('');
    setWholesalePrice('');
    setMarginPct('');
    setQuantity('1');
    setMinStock('5');
    setSpecs({});
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const performLookup = async (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    setBarcodeInput(code);
    setLoading(true);
    setError(null);
    try {
      const res = await apiPost<LookupResponse>('/api/barcode/lookup', { barcode: code });
      setLookupSource(res.source);
      setSourcesChecked(res.externalSourcesChecked ?? []);

      if (res.foundInInventory && res.existingProduct) {
        setExisting(res.existingProduct);
        setEditCost(String(res.existingProduct.costPrice));
        setEditSale(String(res.existingProduct.salePrice));
        setStockDelta(1);
        setStep('existing');
      } else {
        setName(res.suggestion.name || '');
        setBrand(res.suggestion.brand || '');
        setModel(res.suggestion.model || '');
        setCategory(res.suggestion.category || 'إكسسوارات أخرى');
        setDescription(res.suggestion.description || '');
        setImageUrl(res.suggestion.imageUrl || '');
        setSpecs(res.suggestion.specs || {});
        setStep('new');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر البحث عن الباركود.');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateBarcode = async () => {
    setLoading(true);
    setError(null);
    try {
      const { barcode } = await apiGet<{ barcode: string; sku: string }>('/api/products/generate-codes');
      setBarcodeInput(barcode);
      setLookupSource('not_found');
      setStep('new');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر توليد باركود تلقائي.');
    } finally {
      setLoading(false);
    }
  };

  const handlePhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setRecognizing(true);
    setError(null);
    try {
      const { base64, mimeType, dataUrl } = await fileToBase64(file);
      // Save captured photo immediately as product image
      setImageUrl(dataUrl);
      const res = await apiPost<{
        name: string;
        brand: string;
        model: string;
        manufacturer: string;
        category: string;
        description: string;
        detectedBarcode: string;
        specs: Record<string, string | undefined>;
      }>('/api/barcode/recognize', {
        imageBase64: base64,
        mimeType,
        hintBarcode: barcodeInput.trim() || undefined,
      });

      if (res.name) setName(res.name);
      if (res.brand) setBrand(res.brand);
      if (res.model) setModel(res.model);
      if (res.category) setCategory(res.category);
      if (res.description) setDescription(res.description);
      if (!barcodeInput.trim() && res.detectedBarcode) setBarcodeInput(res.detectedBarcode);
      if (res.specs) setSpecs((prev) => ({ ...prev, ...res.specs }));
      setLookupSource('gemini_vision');
      setStep('new');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تم إرفاق الصورة ولكن تعذر التعرف التلقائي.');
      setStep('new');
    } finally {
      setRecognizing(false);
    }
  };

  const handleMarginChange = (val: string) => {
    setMarginPct(val);
    const c = Number(costPrice);
    const m = Number(val);
    if (Number.isFinite(c) && c > 0 && Number.isFinite(m)) {
      setSalePrice((c * (1 + m / 100)).toFixed(2).replace(/\.00$/, ''));
    }
  };

  const handleCostOrSaleChange = (newCost: string, newSale: string) => {
    setCostPrice(newCost);
    setSalePrice(newSale);
    const c = Number(newCost);
    const s = Number(newSale);
    if (c > 0 && s > 0) {
      setMarginPct((((s - c) / c) * 100).toFixed(1));
    }
  };

  const handleAdjustExisting = async (delta: number) => {
    if (!existing) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiPost<{ product: Product }>(`/api/products/${existing.id}/stock`, {
        qtyChange: delta,
        note: 'تعديل كمية من ماسح الباركود',
      });
      setExisting(res.product);
      onSaved(res.product, `تم تحديث كمية "${res.product.name}" إلى ${res.product.quantity}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تعديل الكمية.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateExistingPrices = async () => {
    if (!existing) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiPut<{ product: Product }>(`/api/products/${existing.id}`, {
        costPrice: Number(editCost) || 0,
        salePrice: Number(editSale) || 0,
      });
      setExisting(res.product);
      onSaved(res.product, `تم تحديث أسعار "${res.product.name}" بنجاح`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحديث الأسعار.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('يرجى إدخال اسم المنتج.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiPost<{ product: Product }>('/api/products', {
        name: name.trim(),
        brand: brand.trim(),
        model: model.trim(),
        category,
        description: description.trim(),
        imageUrl,
        specsJson: specs,
        costPrice: Number(costPrice) || 0,
        salePrice: Number(salePrice) || 0,
        wholesalePrice: Number(wholesalePrice) || Number(salePrice) || 0,
        quantity: Number(quantity) || 0,
        minStock: Number(minStock) || 5,
        barcode: barcodeInput.trim(),
        storageLocation: storageLocation.trim() || 'المخزن الرئيسي',
      });
      onSaved(res.product, `تم حفظ "${res.product.name}" في المخزون بنجاح`);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المنتج.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto no-print">
        <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white shrink-0">
            <div className="flex items-center gap-2.5">
              <ScanLine className="w-5 h-5 text-blue-400" />
              <div>
                <h3 className="font-bold text-base leading-tight">التعرف الذكي بالباركود</h3>
                <p className="text-[11px] text-slate-300">
                  بحث فوري في المخزون والقواعد العالمية والتعرف البصري على الصور
                </p>
              </div>
            </div>
            <button
              onClick={handleClose}
              className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto space-y-4">
            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Hidden File Input for camera/gallery photo */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoSelected}
              className="hidden"
            />

            {/* Step 1: Scan or enter barcode */}
            {step === 'scan' && (
              <div className="space-y-4">
                <button
                  onClick={() => setCameraOpen(true)}
                  className="w-full py-6 px-4 rounded-2xl bg-[#1D63DC] hover:bg-[#154FB5] text-white flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-9 h-9" />
                  <span className="font-bold text-base">تصوير ومسح الباركود بالكاميرا</span>
                  <span className="text-xs text-blue-100">متوافق مع كاميرا الموبايل والتابلت</span>
                </button>

                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={recognizing}
                  className="w-full py-3.5 px-4 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[#0B192C] font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  {recognizing ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#1D63DC]" />
                  ) : (
                    <Sparkles className="w-4 h-4 text-[#1D63DC]" />
                  )}
                  أو صوّر علبة المنتج مباشرة للتعرف التلقائي عليه
                </button>

                <div className="relative flex items-center gap-3 py-1">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span className="text-xs text-slate-400">أو أدخل الرقم / قارئ USB</span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    performLookup(barcodeInput);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    dir="ltr"
                    value={barcodeInput}
                    onChange={(e) => setBarcodeInput(e.target.value)}
                    placeholder="مثال: 6941487209123"
                    autoFocus
                    className="flex-1 h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                  />
                  <button
                    type="submit"
                    disabled={loading}
                    className="h-11 px-5 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white font-semibold text-sm flex items-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    فحص
                  </button>
                </form>

                <div className="flex justify-center pt-1">
                  <button
                    onClick={handleGenerateBarcode}
                    className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
                  >
                    المنتج بدون باركود؟ توليد باركود تلقائي وإضافته
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Existing Product (Duplicate Prevention!) */}
            {step === 'existing' && existing && (
              <div className="space-y-4">
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>هذا الباركود موجود بالفعل في المخزون — لن يتم إنشاء صنف مكرر.</span>
                </div>

                <div className="flex items-start gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <ProductThumb
                    src={existing.imageUrl}
                    alt={existing.name}
                    category={existing.category}
                    className="w-20 h-20 rounded-xl shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-mono text-slate-500 tabular-nums" dir="ltr">
                      {existing.barcode} · {existing.sku}
                    </p>
                    <h4 className="font-bold text-slate-900 text-base mt-0.5">{existing.name}</h4>
                    <p className="text-xs text-slate-600 mt-1">
                      {existing.category} {existing.brand ? `· ${existing.brand}` : ''}{' '}
                      {existing.model ? `· ${existing.model}` : ''}
                    </p>
                    <div className="flex items-center gap-4 mt-2.5 text-sm">
                      <span className="font-bold text-[#1D63DC] font-mono tabular-nums">
                        {fmtMoney(existing.salePrice, currency)}
                      </span>
                      <span className="text-slate-600">
                        المتاح: <strong className="font-mono tabular-nums">{existing.quantity}</strong>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Stock In/Out */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                  <h5 className="font-bold text-sm text-slate-800">تعديل الكمية سريعاً</h5>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      value={stockDelta}
                      onChange={(e) => setStockDelta(Math.max(1, Number(e.target.value) || 1))}
                      className="w-24 h-11 px-3 rounded-lg border border-slate-300 font-mono text-center text-base font-semibold tabular-nums"
                    />
                    <button
                      onClick={() => handleAdjustExisting(stockDelta)}
                      disabled={saving}
                      className="flex-1 h-11 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      إضافة (+{stockDelta})
                    </button>
                    <button
                      onClick={() => handleAdjustExisting(-stockDelta)}
                      disabled={saving}
                      className="flex-1 h-11 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                      سحب (-{stockDelta})
                    </button>
                  </div>
                </div>

                {/* Quick Price Edit */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                  <h5 className="font-bold text-sm text-slate-800">تعديل السعر</h5>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">سعر الشراء</label>
                      <input
                        type="number"
                        step="0.01"
                        value={editCost}
                        onChange={(e) => setEditCost(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">سعر البيع</label>
                      <input
                        type="number"
                        step="0.01"
                        value={editSale}
                        onChange={(e) => setEditSale(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono tabular-nums"
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleUpdateExistingPrices}
                    disabled={saving}
                    className="w-full h-10 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white font-semibold text-sm cursor-pointer"
                  >
                    حفظ الأسعار الجديدة
                  </button>
                </div>

                <button
                  onClick={resetAll}
                  className="w-full h-10 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                >
                  مسح باركود آخر
                </button>
              </div>
            )}

            {/* Step 3: Add New Product (pre-filled from external DB or Gemini Vision!) */}
            {step === 'new' && (
              <form onSubmit={handleSaveNewProduct} className="space-y-4">
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex flex-col gap-1">
                  <span className="font-semibold">{SOURCE_LABELS[lookupSource] ?? 'منتج جديد'}</span>
                  {sourcesChecked.length > 0 && (
                    <span className="text-blue-700/80">المصادر المفحوصة: {sourcesChecked.join(' · ')}</span>
                  )}
                </div>

                {/* Image + Vision Recognize Button */}
                <div className="flex items-center gap-4">
                  <ProductThumb
                    src={imageUrl}
                    alt={name || 'صورة المنتج'}
                    category={category}
                    className="w-20 h-20 rounded-xl shrink-0"
                  />
                  <div className="flex-1 space-y-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={recognizing}
                      className="w-full h-10 px-3 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {recognizing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ImagePlus className="w-4 h-4" />
                      )}
                      {recognizing ? 'جاري تحليل صورة المنتج...' : 'تصوير العلبة / المنتج للتعرف التلقائي'}
                    </button>
                    <input
                      type="text"
                      dir="ltr"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      placeholder="رقم الباركود"
                      className="w-full h-9 px-3 rounded-lg border border-slate-300 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">اسم المنتج *</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="مثال: شاحن أنكر 65W GaN سريع"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-[#1D63DC] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الماركة / الشركة</label>
                    <input
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      placeholder="Anker / Samsung / Apple"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الموديل</label>
                    <input
                      value={model}
                      onChange={(e) => setModel(e.target.value)}
                      placeholder="مثال: A2663"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">القسم</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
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
                    <label className="block text-xs font-semibold text-slate-700 mb-1">مكان التخزين</label>
                    <input
                      value={storageLocation}
                      onChange={(e) => setStorageLocation(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                    />
                  </div>
                </div>

                {/* Pricing + Margin Calculator */}
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">سعر الشراء *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={costPrice}
                      onChange={(e) => handleCostOrSaleChange(e.target.value, salePrice)}
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">نسبة الربح %</label>
                    <input
                      type="number"
                      step="0.1"
                      value={marginPct}
                      onChange={(e) => handleMarginChange(e.target.value)}
                      placeholder="30"
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">سعر البيع *</label>
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={salePrice}
                      onChange={(e) => handleCostOrSaleChange(costPrice, e.target.value)}
                      className="w-full h-10 px-2.5 rounded-lg border border-blue-400 bg-white font-mono text-sm font-bold text-[#1D63DC] tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">سعر الجملة</label>
                    <input
                      type="number"
                      step="0.01"
                      value={wholesalePrice}
                      onChange={(e) => setWholesalePrice(e.target.value)}
                      className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الكمية المتوفرة</label>
                    <input
                      type="number"
                      min="0"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الحد الأدنى للمخزون</label>
                    <input
                      type="number"
                      min="0"
                      value={minStock}
                      onChange={(e) => setMinStock(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الوصف والمواصفات</label>
                  <textarea
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="وصف تفصيلي أو مواصفات فنية..."
                    className="w-full p-2.5 rounded-lg border border-slate-300 text-sm"
                  />
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={resetAll}
                    className="h-11 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm cursor-pointer"
                  >
                    مسح آخر
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 h-11 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    حفظ المنتج في المخزون
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>

      <CameraScannerModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onDetected={(code) => {
          setCameraOpen(false);
          performLookup(code);
        }}
      />
    </>
  );
}
