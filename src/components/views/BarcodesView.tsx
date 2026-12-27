import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  ExternalLink,
  ImageDown,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Unplug,
  Usb,
} from 'lucide-react';
import { apiGet, fmtMoney } from '../../lib/api.ts';
import {
  clearUsbDriverLockFlag,
  createTestBarcodeProduct,
  downloadBarcodeLabelPng,
  downloadBarcodeLabelsHtml,
  getActiveBarcodePrinter,
  hasUsbDriverLockDetected,
  isFeatureBlockedByPolicy,
  isRunningInIframe,
  isWebSerialSupported,
  isWebUsbSupported,
  printBarcodeLabelsViaActiveUsb,
  printBarcodeLabelsViaDriver,
  printTestBarcodeLabelUsb,
  sendRawFeedTestUsb,
  type BarcodeProtocol,
  type LabelPaperSize,
  type PrinterPrefs,
} from '../../lib/hardwarePrinters.ts';
import type { Product, StoreSettings } from '../../types/erp.ts';
import { BarcodeSvg } from '../ui/BarcodeSvg.tsx';
import { LabelPrintModal } from '../ui/LabelPrintModal.tsx';
import { WindowsUsbHelpCard } from '../ui/WindowsUsbHelpCard.tsx';

interface BarcodesViewProps {
  products: Product[];
  settings: StoreSettings;
  notify: (msg: string, type?: 'success' | 'error') => void;
  barcodePrinterConnected?: boolean;
  barcodePrinterLabel?: string | null;
  defaultLabelSize?: LabelPaperSize;
  printerPrefs?: PrinterPrefs;
  onUpdatePrinterPrefs?: (patch: Partial<PrinterPrefs>) => void;
  onConnectBarcodePrinter?: (kind: 'webusb' | 'serial') => Promise<void>;
  onDisconnectBarcodePrinter?: () => Promise<void>;
  initialPrintProducts?: Product[] | null;
  onConsumeInitialPrint?: () => void;
}

interface LabelItem {
  product: Product;
  copies: number;
}

interface RegistryRow {
  id: number;
  barcode: string;
  name: string;
  brand: string;
  model: string;
  category: string;
  source: string;
}

const PRINTED_BARCODES_KEY = 'medo_printed_barcodes_v1';

function getPrintedKey(p: Product): string {
  return `${p.id}:${(p.barcode || p.sku || '').trim()}`;
}

function loadPrintedMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PRINTED_BARCODES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function savePrintedMap(map: Record<string, string>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PRINTED_BARCODES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function formatPrintedTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ar-EG', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function BarcodesView({
  products,
  settings,
  notify,
  barcodePrinterConnected = false,
  barcodePrinterLabel = null,
  defaultLabelSize,
  printerPrefs,
  onUpdatePrinterPrefs,
  onConnectBarcodePrinter,
  onDisconnectBarcodePrinter,
  initialPrintProducts,
  onConsumeInitialPrint,
}: BarcodesViewProps) {
  const [search, setSearch] = useState('');
  const [labelSize, setLabelSize] = useState<LabelPaperSize>(
    defaultLabelSize || (settings.defaultLabelSize as LabelPaperSize) || '50x30',
  );
  const [protocol, setProtocol] = useState<BarcodeProtocol>(printerPrefs?.barcodeProtocol ?? 'tspl');
  const [queue, setQueue] = useState<LabelItem[]>([]);
  const [generatedCode, setGeneratedCode] = useState('');
  const [registry, setRegistry] = useState<RegistryRow[]>([]);
  const [usbPrinting, setUsbPrinting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [policyRefresh, setPolicyRefresh] = useState(0);
  const [printModalItems, setPrintModalItems] = useState<LabelItem[] | null>(null);
  const [showDriverLockHelp, setShowDriverLockHelp] = useState(() => hasUsbDriverLockDetected());
  const [printedMap, setPrintedMap] = useState<Record<string, string>>(() => loadPrintedMap());
  const [showPrintedSection, setShowPrintedSection] = useState(true);

  useEffect(() => {
    if (defaultLabelSize) setLabelSize(defaultLabelSize);
  }, [defaultLabelSize]);

  useEffect(() => {
    if (printerPrefs?.barcodeProtocol) setProtocol(printerPrefs.barcodeProtocol);
  }, [printerPrefs?.barcodeProtocol]);

  useEffect(() => {
    if (!initialPrintProducts || initialPrintProducts.length === 0) return;
    const preloaded: LabelItem[] = initialPrintProducts.map((product) => ({
      product,
      copies: Math.max(1, Math.min(50, Number(product.quantity) || 1)),
    }));
    setQueue(preloaded);
    setPrintModalItems(preloaded);
    onConsumeInitialPrint?.();
  }, [initialPrintProducts, onConsumeInitialPrint]);

  const activeHandle = getActiveBarcodePrinter();
  const hasUsbBarcodePrinter = barcodePrinterConnected || Boolean(activeHandle);
  const activeLabel = barcodePrinterLabel ?? activeHandle?.label ?? null;
  const webUsbOk = isWebUsbSupported();
  const webSerialOk = isWebSerialSupported();
  const usbPolicyBlocked = policyRefresh >= 0 && isFeatureBlockedByPolicy('usb');
  const serialPolicyBlocked = policyRefresh >= 0 && isFeatureBlockedByPolicy('serial');
  const inIframe = isRunningInIframe();
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  const totalLabels = queue.reduce((a, b) => a + b.copies, 0);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      notify('تم نسخ رابط النظام — افتحه في Chrome/Edge لتفعيل ربط USB المباشر.');
    } catch {
      notify('تعذر النسخ التلقائي — انسخ الرابط من شريط المتصفح بالأعلى.', 'error');
    }
  };

  const handleConnect = async (kind: 'webusb' | 'serial') => {
    if (!onConnectBarcodePrinter) return;
    clearUsbDriverLockFlag();
    await onConnectBarcodePrinter(kind);
    setPolicyRefresh((k) => k + 1);
    setShowDriverLockHelp(hasUsbDriverLockDetected());
  };

  const markItemsPrinted = (printedItems: LabelItem[], removeFromQueue = true) => {
    const realItems = printedItems.filter((i) => i.product.id > 0);
    if (realItems.length === 0) return 0;
    const now = new Date().toISOString();
    const realIds = new Set(realItems.map((i) => i.product.id));
    setPrintedMap((prev) => {
      const next = { ...prev };
      for (const item of realItems) {
        next[getPrintedKey(item.product)] = now;
      }
      savePrintedMap(next);
      return next;
    });
    if (removeFromQueue) {
      setQueue((prev) => prev.filter((q) => !realIds.has(q.product.id)));
    }
    return realItems.length;
  };

  const unmarkPrinted = (p: Product) => {
    const key = getPrintedKey(p);
    setPrintedMap((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      savePrintedMap(next);
      return next;
    });
    notify(`تم إرجاع «${p.name}» إلى قائمة غير المطبوع بالأعلى.`);
  };

  const clearAllPrinted = () => {
    setPrintedMap({});
    savePrintedMap({});
    notify('تمت إعادة جميع المنتجات إلى قائمة غير المطبوع.');
  };

  const handleDownloadHtml = (itemsToExport: LabelItem[] = queue) => {
    if (itemsToExport.length === 0) return;
    downloadBarcodeLabelsHtml(itemsToExport, settings, labelSize);
    const movedCount = markItemsPrinted(itemsToExport, true);
    notify(
      `تم تحميل ملف الطباعة (${labelSize}mm) — افتحه واضغط Ctrl+P.${movedCount > 0 ? ` تم نقل ${movedCount} منتج لقسم تمت طباعته مسبقاً.` : ''}`,
    );
  };

  const handleDownloadTestPng = () => {
    const target = queue[0]?.product ?? createTestBarcodeProduct();
    downloadBarcodeLabelPng(target, settings, labelSize);
    if (queue[0]) {
      markItemsPrinted([queue[0]], true);
    }
    notify(`تم تحميل صورة الملصق (${labelSize}mm) بجودة الطباعة 203 DPI.`);
  };

  const handleLabelSizeChange = (next: LabelPaperSize) => {
    setLabelSize(next);
    onUpdatePrinterPrefs?.({ labelSize: next });
  };

  const handleProtocolChange = (next: BarcodeProtocol) => {
    setProtocol(next);
    onUpdatePrinterPrefs?.({ barcodeProtocol: next });
  };

  const handleDriverPrint = () => {
    if (queue.length === 0) return;
    const snapshot = [...queue];
    setPrintModalItems(snapshot);
    try {
      printBarcodeLabelsViaDriver(snapshot, settings, labelSize);
      const movedCount = markItemsPrinted(snapshot, true);
      notify(
        `تم تجهيز ${totalLabels} ملصق بمقاس ${labelSize}mm${movedCount > 0 ? ` ونقل ${movedCount} منتج إلى تمت طباعته مسبقاً` : ''}.`,
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت الطباعة.', 'error');
    }
  };

  const handleUsbBarcodePrint = async () => {
    if (queue.length === 0) return;
    const snapshot = [...queue];
    setUsbPrinting(true);
    try {
      const ok = await printBarcodeLabelsViaActiveUsb(snapshot, settings, labelSize, protocol);
      if (ok) {
        const movedCount = markItemsPrinted(snapshot, true);
        notify(
          `تم إرسال ${totalLabels} ملصق مباشرة إلى طابعة الباركود (${protocol.toUpperCase()})${movedCount > 0 ? ` ونقل ${movedCount} منتج للأسفل` : ''}!`,
        );
      } else {
        setPrintModalItems(snapshot);
        printBarcodeLabelsViaDriver(snapshot, settings, labelSize);
        markItemsPrinted(snapshot, true);
        notify('لا توجد طابعة USB مرتبطة مباشرة — تم فتح خيارات الطباعة عبر تعريف الطابعة.');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت الطباعة المباشرة على طابعة الباركود.', 'error');
    } finally {
      setUsbPrinting(false);
    }
  };

  const handleTestLabel = async () => {
    setTesting(true);
    try {
      if (hasUsbBarcodePrinter) {
        await printTestBarcodeLabelUsb(settings, {
          ...(printerPrefs ?? {
            receiptWidth: '80mm',
            receiptTransport: 'system',
            autoPrintReceipt: false,
            labelSize,
            barcodeTransport: 'webusb',
            barcodeProtocol: protocol,
            autoCutReceipt: true,
          }),
          labelSize,
          barcodeProtocol: protocol,
        });
        notify(`تم إرسال ملصق اختبار (${protocol.toUpperCase()}) إلى طابعة الباركود!`);
      } else {
        const testItems = [{ product: createTestBarcodeProduct(), copies: 1 }];
        setPrintModalItems(testItems);
        printBarcodeLabelsViaDriver(testItems, settings, labelSize);
        notify(`تم تجهيز ملصق اختبار بمقاس ${labelSize}mm للطباعة.`);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت طباعة ملصق الاختبار.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const loadRegistry = async () => {
    try {
      const res = await apiGet<{ registry: RegistryRow[] }>('/api/barcode/registry');
      setRegistry(res.registry);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    loadRegistry();
  }, []);

  const filtered = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
  });

  const unprintedProducts = filtered.filter((p) => !printedMap[getPrintedKey(p)]);
  const printedProducts = filtered
    .filter((p) => Boolean(printedMap[getPrintedKey(p)]))
    .sort((a, b) => (printedMap[getPrintedKey(b)] || '').localeCompare(printedMap[getPrintedKey(a)] || ''));

  const addToQueue = (p: Product) => {
    setQueue((prev) => {
      const idx = prev.findIndex((i) => i.product.id === p.id);
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, copies: i.copies + 1 } : i));
      }
      return [...prev, { product: p, copies: 1 }];
    });
  };

  const addAllUnprintedToQueue = () => {
    if (unprintedProducts.length === 0) return;
    let addedCount = 0;
    setQueue((prev) => {
      const existingIds = new Set(prev.map((i) => i.product.id));
      const newItems = unprintedProducts
        .filter((p) => !existingIds.has(p.id))
        .map((product) => ({ product, copies: 1 }));
      addedCount = newItems.length;
      return newItems.length > 0 ? [...prev, ...newItems] : prev;
    });
    if (addedCount > 0) {
      notify(`تمت إضافة ${addedCount} منتج غير مطبوع إلى قائمة الطباعة (نسخة لكل منتج).`);
    } else {
      notify('كل المنتجات غير المطبوعة مضافة بالفعل داخل قائمة الطباعة.');
    }
  };

  const handleGen = async () => {
    try {
      const res = await apiGet<{ barcode: string }>('/api/products/generate-codes');
      setGeneratedCode(res.barcode);
      notify(`تم توليد باركود جديد: ${res.barcode}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر التوليد.', 'error');
    }
  };

  const handlePrintGenerated = () => {
    if (!generatedCode) return;
    const sample: Product = {
      ...createTestBarcodeProduct(),
      name: settings.storeName?.trim() || 'موبايل ميدو العبور',
      barcode: generatedCode,
      salePrice: '0',
    };
    if (hasUsbBarcodePrinter) {
      void printBarcodeLabelsViaActiveUsb([{ product: sample, copies: 1 }], settings, labelSize, protocol)
        .then(() => notify('تم إرسال الباركود المولّد للطابعة!'))
        .catch(() => {
          setPrintModalItems([{ product: sample, copies: 1 }]);
          printBarcodeLabelsViaDriver([{ product: sample, copies: 1 }], settings, labelSize);
        });
    } else {
      setPrintModalItems([{ product: sample, copies: 1 }]);
      printBarcodeLabelsViaDriver([{ product: sample, copies: 1 }], settings, labelSize);
    }
  };

  const sizeDim =
    labelSize === '40x25'
      ? { w: 'w-[155px]', h: 28, barW: 1.15 }
      : labelSize === '50x30'
        ? { w: 'w-[195px]', h: 36, barW: 1.35 }
        : { w: 'w-[235px]', h: 46, barW: 1.6 };

  return (
    <div className="space-y-4">
      {/* Printer Control Bar */}
      <div className="no-print bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                hasUsbBarcodePrinter ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-[#1D63DC]'
              }`}
            >
              <Tag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-extrabold text-sm text-[#0B192C]">
                  {hasUsbBarcodePrinter ? `طابعة متصلة: ${activeLabel}` : 'الطباعة عبر تعريف الطابعة (Windows / Mac)'}
                </h3>
                {hasUsbBarcodePrinter && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                {hasUsbBarcodePrinter
                  ? 'اضغط «طباعة USB» للإرسال المباشر أو «طباعة» لاستخدام تعريف الويندوز بمقاس الملصق الدقيق.'
                  : 'تعمل فوراً على كل طابعات الباركود (Xprinter / TSC / Zebra / Gprinter). اختر مقاس الملصق واضغط «طباعة» أو «ملف جاهز للطباعة».'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={protocol}
              onChange={(e) => handleProtocolChange(e.target.value as BarcodeProtocol)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-bold text-slate-700"
              title="لغة طابعة الباركود USB"
            >
              <option value="tspl">TSPL (Xprinter/TSC)</option>
              <option value="escpos">ESC/POS (حرارية)</option>
              <option value="zpl">ZPL (Zebra)</option>
            </select>

            <button
              type="button"
              onClick={() => void handleTestLabel()}
              disabled={testing}
              className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
              ملصق تجريبي
            </button>

            <button
              type="button"
              onClick={() => handleDownloadHtml([{ product: createTestBarcodeProduct(), copies: 1 }])}
              className="h-9 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              title="تحميل ملف اختبار جاهز للطباعة المباشرة من Windows"
            >
              <Download className="w-3.5 h-3.5" />
              ملف اختبار
            </button>

            {hasUsbBarcodePrinter ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    void sendRawFeedTestUsb(labelSize, protocol)
                      .then(() => notify(`تم إرسال اختبار نصي (${protocol.toUpperCase()}) للطابعة!`))
                      .catch((e) => notify(e instanceof Error ? e.message : 'تعذر الإرسال.', 'error'));
                  }}
                  className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  title="اختبار بسيط بدون صورة للتأكد من لغة الطابعة"
                >
                  <Tag className="w-3.5 h-3.5" />
                  اختبار نصي ({protocol.toUpperCase()})
                </button>
                {onDisconnectBarcodePrinter && (
                  <button
                    type="button"
                    onClick={() => void onDisconnectBarcodePrinter()}
                    className="h-9 px-3 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    فصل
                  </button>
                )}
              </>
            ) : (
              <>
                {onConnectBarcodePrinter && webUsbOk && !usbPolicyBlocked && (
                  <button
                    type="button"
                    onClick={() => void handleConnect('webusb')}
                    className="h-9 px-3 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    ربط WebUSB
                  </button>
                )}
                {onConnectBarcodePrinter && webSerialOk && !serialPolicyBlocked && (
                  <button
                    type="button"
                    onClick={() => void handleConnect('serial')}
                    className="h-9 px-3 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-3.5 h-3.5 text-amber-400" />
                    Serial
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {(usbPolicyBlocked || serialPolicyBlocked || (inIframe && !hasUsbBarcodePrinter)) && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                <strong>لماذا لا يعمل ربط WebUSB هنا؟</strong> المتصفح يمنع الربط المباشر بـ USB داخل نافذة المعاينة المدمجة (Permissions Policy). افتح النظام في تبويب مستقل لتفعيل الربط المباشر، أو اطبع الآن فوراً عبر زر <strong>«ملصق تجريبي»</strong> أو <strong>«ملف اختبار»</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={currentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                فتح في تبويب مستقل
              </a>
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="h-8 px-3 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                نسخ الرابط
              </button>
            </div>
          </div>
        )}
      </div>

      {showDriverLockHelp && !hasUsbBarcodePrinter && (
        <WindowsUsbHelpCard
          labelSize={labelSize}
          notify={notify}
          onPrintTest={() => void handleTestLabel()}
          onDismiss={() => {
            clearUsbDriverLockFlag();
            setShowDriverLockHelp(false);
          }}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start no-print">
        {/* Product picker: Unprinted (Top) + Printed Archive (Bottom) */}
        <div className="lg:col-span-5 space-y-4">
          {/* Top: Unprinted Only */}
          <div className="bg-white rounded-2xl border border-emerald-200 overflow-hidden shadow-xs">
            <div className="p-4 border-b border-emerald-100 bg-emerald-50/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="font-extrabold text-sm text-[#0B192C]">جديد لم يُطبع بعد</h3>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold tabular-nums">
                    {unprintedProducts.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={addAllUnprintedToQueue}
                  disabled={unprintedProducts.length === 0}
                  className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة الكل غير المطبوع
                </button>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالاسم أو الباركود..."
                  className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-200 text-sm bg-white"
                />
              </div>
            </div>
            <div className="max-h-[340px] overflow-y-auto divide-y divide-slate-100">
              {products.length === 0 ? (
                <p className="py-10 px-4 text-center text-xs text-slate-400">
                  لا توجد منتجات بعد. أضف منتجات من صفحة المنتجات أو اختبر الطباعة بـ «ملصق تجريبي» بالأعلى.
                </p>
              ) : unprintedProducts.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-1.5">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                  <p className="text-xs font-bold text-emerald-900">
                    {search.trim()
                      ? 'لا توجد منتجات غير مطبوعة تطابق البحث.'
                      : 'ممتاز! تمت طباعة باركود جميع المنتجات الحالية.'}
                  </p>
                  {!search.trim() && printedProducts.length > 0 && (
                    <p className="text-[11px] text-slate-500">
                      كل المنتجات المطبوعة نُقلت للأسفل في قسم «تمت طباعته مسبقاً» لطباعة نسخ زيادة.
                    </p>
                  )}
                </div>
              ) : (
                unprintedProducts.map((p) => {
                  const inQueue = queue.some((q) => q.product.id === p.id);
                  return (
                    <div
                      key={p.id}
                      className={`p-3 flex items-center justify-between gap-2 hover:bg-emerald-50/40 ${inQueue ? 'bg-blue-50/40' : ''}`}
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-xs text-slate-900 truncate">{p.name}</p>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums" dir="ltr">
                          {p.barcode || p.sku} · {fmtMoney(p.salePrice, settings.currency)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => addToQueue(p)}
                        className={`h-8 px-3 rounded-lg text-white text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0 ${
                          inQueue ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#1D63DC] hover:bg-[#154FB5]'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {inQueue ? 'زيادة' : 'إضافة'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Bottom: Printed Archive (for extra reprints) */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowPrintedSection((v) => !v)}
                className="flex items-center gap-2 text-right cursor-pointer min-w-0"
              >
                <CheckCheck className="w-4 h-4 text-slate-500 shrink-0" />
                <span className="font-bold text-xs text-slate-700 truncate">
                  تمت طباعته مسبقاً ({printedProducts.length}) — لطباعة نسخ زيادة
                </span>
                {showPrintedSection ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>
              {printedProducts.length > 0 && (
                <button
                  type="button"
                  onClick={clearAllPrinted}
                  className="text-[11px] font-bold text-slate-500 hover:text-[#1D63DC] flex items-center gap-1 cursor-pointer shrink-0"
                  title="إرجاع جميع المنتجات إلى قائمة غير المطبوع بالأعلى"
                >
                  <RotateCcw className="w-3 h-3" />
                  إعادة الكل
                </button>
              )}
            </div>

            {showPrintedSection && (
              <div className="max-h-[280px] overflow-y-auto divide-y divide-slate-100">
                {printedProducts.length === 0 ? (
                  <p className="py-6 px-4 text-center text-[11px] text-slate-400">
                    أي منتج تطبع باركوده أو تحمل ملف طباعته سينتقل هنا تلقائياً حتى لا تختلط المنتجات الجديدة بالقديمة.
                  </p>
                ) : (
                  printedProducts.map((p) => {
                    const printedAt = formatPrintedTime(printedMap[getPrintedKey(p)]);
                    return (
                      <div
                        key={p.id}
                        className="p-3 flex items-center justify-between gap-2 bg-slate-50/40 hover:bg-slate-50"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-xs text-slate-600 truncate">{p.name}</p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-400">
                            <span className="font-mono tabular-nums" dir="ltr">
                              {p.barcode || p.sku} · {fmtMoney(p.salePrice, settings.currency)}
                            </span>
                            {printedAt && <span className="text-emerald-700 font-medium">✓ طُبع: {printedAt}</span>}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => unmarkPrinted(p)}
                            className="h-8 w-8 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-500 hover:text-[#1D63DC] flex items-center justify-center cursor-pointer"
                            title="إرجاع لغير المطبوع بالأعلى"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => addToQueue(p)}
                            className="h-8 px-2.5 rounded-lg bg-slate-700 hover:bg-[#0B192C] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            نسخة زيادة
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* Queue & Generator */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-[#0B192C]">استوديو طباعة الملصقات</h3>
                <p className="text-xs text-slate-500">مقاس دقيق ملصق واحد لكل صفحة بدون هوامش زائدة</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={labelSize}
                  onChange={(e) => handleLabelSizeChange(e.target.value as LabelPaperSize)}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-mono font-bold bg-white"
                >
                  <option value="40x25">40 × 25 mm</option>
                  <option value="50x30">50 × 30 mm</option>
                  <option value="60x40">60 × 40 mm</option>
                </select>
                {hasUsbBarcodePrinter && (
                  <button
                    type="button"
                    onClick={() => void handleUsbBarcodePrint()}
                    disabled={queue.length === 0 || usbPrinting}
                    className="h-9 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:bg-slate-300 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    {usbPrinting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Usb className="w-4 h-4" />}
                    طباعة USB ({totalLabels})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDownloadHtml(queue)}
                  disabled={queue.length === 0}
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  title="تحميل ملف جاهز للطباعة مباشرة من أي جهاز"
                >
                  <Download className="w-4 h-4" />
                  ملف ({totalLabels})
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTestPng}
                  disabled={queue.length === 0}
                  className="h-9 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  title="تحميل صورة الملصق PNG بجودة 203 DPI"
                >
                  <ImageDown className="w-4 h-4" />
                  PNG
                </button>
                <button
                  type="button"
                  onClick={handleDriverPrint}
                  disabled={queue.length === 0}
                  className="h-9 px-4 rounded-lg bg-[#0B192C] hover:bg-[#132945] disabled:bg-slate-300 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  طباعة ({totalLabels})
                </button>
              </div>
            </div>

            {queue.length === 0 ? (
              <p className="text-center text-sm text-slate-400 py-8 border border-dashed border-slate-200 rounded-xl">
                أضف منتجاً واحداً أو اضغط «إضافة الكل غير المطبوع» لمعاينة وطباعة الباركود الجديد فقط.
              </p>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-600">
                    القائمة الحالية: {queue.length} صنف ({totalLabels} ملصق)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const moved = markItemsPrinted(queue, true);
                        if (moved > 0) {
                          notify(`تم نقل ${moved} منتج إلى قسم «تمت طباعته مسبقاً» بالأسفل.`);
                        } else {
                          setQueue([]);
                        }
                      }}
                      className="h-7 px-2.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      تمت طباعتهم ونقلهم للأسفل
                    </button>
                    <button
                      type="button"
                      onClick={() => setQueue([])}
                      className="h-7 px-2.5 rounded-lg bg-white hover:bg-rose-50 border border-slate-200 text-rose-600 text-[11px] font-bold cursor-pointer"
                    >
                      مسح القائمة
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
                  {queue.map((q) => (
                    <div key={q.product.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">{q.product.name}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <label className="text-slate-500">العدد:</label>
                        <input
                          type="number"
                          min={1}
                          max={200}
                          value={q.copies}
                          onChange={(e) =>
                            setQueue((prev) =>
                              prev.map((x) =>
                                x.product.id === q.product.id
                                  ? { ...x, copies: Math.max(1, Number(e.target.value) || 1) }
                                  : x,
                              ),
                            )
                          }
                          className="w-16 h-8 px-2 rounded border border-slate-200 text-center font-mono tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => setQueue((prev) => prev.filter((x) => x.product.id !== q.product.id))}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Standalone Barcode Generator */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1">
              <h4 className="font-bold text-sm text-[#0B192C]">مولّد باركود EAN-13 تلقائي</h4>
              <p className="text-xs text-slate-500">ولّد رقماً فريداً غير مكرر لإضافته على منتج جديد أو طباعته.</p>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleGen}
                  className="h-9 px-3.5 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  توليد باركود جديد
                </button>
                {generatedCode && (
                  <button
                    type="button"
                    onClick={handlePrintGenerated}
                    className="h-9 px-3.5 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    طباعة الملصق
                  </button>
                )}
              </div>
            </div>
            {generatedCode && (
              <div className="p-3 bg-white border border-slate-200 rounded-xl flex flex-col items-center">
                <BarcodeSvg value={generatedCode} height={42} width={1.5} />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Preview Sheet (on-screen preview) */}
      {queue.length > 0 && (
        <div className="print-sheet bg-white rounded-2xl border border-slate-200 p-5">
          <p className="no-print text-xs font-bold text-slate-500 mb-3">
            معاينة الملصقات الجاهزة للطباعة ({labelSize} mm)
          </p>
          <div className="flex flex-wrap gap-3">
            {queue.flatMap((q) =>
              Array.from({ length: q.copies }).map((_, idx) => (
                <div
                  key={`${q.product.id}-${idx}`}
                  className={`${sizeDim.w} border border-dashed border-slate-400 rounded-md p-2 flex flex-col items-center justify-center text-center bg-white break-inside-avoid`}
                >
                  <p className="text-[10px] font-bold text-[#0B192C] leading-tight line-clamp-1">
                    {settings.storeName || 'موبايل ميدو العبور'}
                  </p>
                  <p className="text-[10px] text-slate-700 leading-tight line-clamp-1 mt-0.5">
                    {q.product.name}
                  </p>
                  <BarcodeSvg
                    value={q.product.barcode || q.product.sku || '100001'}
                    height={sizeDim.h}
                    width={sizeDim.barW}
                    fontSize={9}
                  />
                  <p className="text-[11px] font-mono font-extrabold text-[#0B192C] tabular-nums">
                    {fmtMoney(q.product.salePrice, settings.currency)}
                  </p>
                </div>
              )),
            )}
          </div>
        </div>
      )}

      {/* Smart Barcode Registry Cache */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden no-print">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#1D63DC]" />
            <h3 className="font-bold text-sm text-[#0B192C]">
              ذاكرة الباركود الذكية ({registry.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            يتم حفظ كل باركود تم التعرف عليه هنا ليكون المسح التالي فورياً
          </span>
        </div>
        <div className="overflow-x-auto max-h-[260px]">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="py-2.5 px-4 text-right">الباركود</th>
                <th className="py-2.5 px-4 text-right">الاسم</th>
                <th className="py-2.5 px-4 text-right">الماركة</th>
                <th className="py-2.5 px-4 text-right">التصنيف</th>
                <th className="py-2.5 px-4 text-right">المصدر</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {registry.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-400">
                    لا توجد منتجات محفوظة في الذاكرة بعد.
                  </td>
                </tr>
              ) : (
                registry.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums" dir="ltr">
                      {r.barcode}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-800">{r.name || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-600">{r.brand || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-600">{r.category}</td>
                    <td className="py-2.5 px-4 text-slate-500">{r.source}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <LabelPrintModal
        open={Boolean(printModalItems && printModalItems.length > 0)}
        items={printModalItems ?? []}
        settings={settings}
        labelSize={labelSize}
        protocol={protocol}
        onPrinted={(printed) => markItemsPrinted(printed, true)}
        onClose={() => setPrintModalItems(null)}
        notify={notify}
      />
    </div>
  );
}
