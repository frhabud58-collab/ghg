import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ImageDown,
  Loader2,
  PackagePlus,
  Printer,
  ReceiptText,
  ScanBarcode,
  ShoppingCart,
  Tag,
  Trash2,
  Unplug,
  Usb,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { fmtDateTime, fmtMoney } from '../../lib/api.ts';
import { normalizeBarcodeText } from '../../hooks/useUsbBarcodeScanner.ts';
import {
  clearUsbDriverLockFlag,
  createTestBarcodeProduct,
  downloadBarcodeLabelPng,
  downloadBarcodeLabelsHtml,
  hasUsbDriverLockDetected,
  isFeatureBlockedByPolicy,
  isRunningInIframe,
  isWebSerialSupported,
  isWebUsbSupported,
  printBarcodeLabelsViaDriver,
  printTestBarcodeLabelUsb,
  printTestReceiptUsb,
  sendRawFeedTestUsb,
  type BarcodeProtocol,
  type LabelPaperSize,
  type PrinterPrefs,
  type ReceiptPaperWidth,
} from '../../lib/hardwarePrinters.ts';
import type { StoreSettings, UsbScanEvent, UsbScannerSettings } from '../../types/erp.ts';
import { LabelPrintModal } from '../ui/LabelPrintModal.tsx';
import { WindowsUsbHelpCard } from '../ui/WindowsUsbHelpCard.tsx';

interface UsbScannerViewProps {
  usbSettings: UsbScannerSettings;
  onUpdateSettings: (patch: Partial<UsbScannerSettings>) => void;
  events: UsbScanEvent[];
  onClearEvents: () => void;
  onManualScan: (barcode: string) => void;
  onAddEventToPos: (ev: UsbScanEvent) => void;
  onOpenPos: () => void;
  onAddUnknownBarcode: () => void;
  settings: StoreSettings;
  serialSupported: boolean;
  serialConnected: boolean;
  serialPortLabel: string;
  serialError: string | null;
  serialBusy: boolean;
  onConnectSerial: (baudRate: number) => Promise<boolean>;
  onDisconnectSerial: () => Promise<void>;
  // Printers state
  printerPrefs: PrinterPrefs;
  onUpdatePrinterPrefs: (patch: Partial<PrinterPrefs>) => void;
  receiptPrinterLabel: string | null;
  barcodePrinterLabel: string | null;
  onConnectReceiptPrinter: (kind: 'webusb' | 'serial') => Promise<void>;
  onDisconnectReceiptPrinter: () => Promise<void>;
  onConnectBarcodePrinter: (kind: 'webusb' | 'serial') => Promise<void>;
  onDisconnectBarcodePrinter: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function UsbScannerView({
  usbSettings,
  onUpdateSettings,
  events,
  onClearEvents,
  onManualScan,
  onAddEventToPos,
  onOpenPos,
  onAddUnknownBarcode,
  settings,
  serialSupported,
  serialConnected,
  serialPortLabel,
  serialError,
  serialBusy,
  onConnectSerial,
  onDisconnectSerial,
  printerPrefs,
  onUpdatePrinterPrefs,
  receiptPrinterLabel,
  barcodePrinterLabel,
  onConnectReceiptPrinter,
  onDisconnectReceiptPrinter,
  onConnectBarcodePrinter,
  onDisconnectBarcodePrinter,
  notify,
}: UsbScannerViewProps) {
  const [section, setSection] = useState<'all' | 'scanner' | 'receipt' | 'barcode'>('all');
  const [testCode, setTestCode] = useState('');
  const [baudRate, setBaudRate] = useState(9600);
  const [testingReceipt, setTestingReceipt] = useState(false);
  const [testingBarcode, setTestingBarcode] = useState(false);
  const [policyRefresh, setPolicyRefresh] = useState(0);
  const [showTestLabelModal, setShowTestLabelModal] = useState(false);
  const [showDriverLockHelp, setShowDriverLockHelp] = useState(() => hasUsbDriverLockDetected());
  const testInputRef = useRef<HTMLInputElement | null>(null);

  const webUsbOk = isWebUsbSupported();
  const webSerialOk = isWebSerialSupported();
  const usbPolicyBlocked = policyRefresh >= 0 && isFeatureBlockedByPolicy('usb');
  const serialPolicyBlocked = policyRefresh >= 0 && isFeatureBlockedByPolicy('serial');
  const inIframe = isRunningInIframe();
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      notify('تم نسخ رابط النظام — افتحه في Chrome/Edge لتفعيل ربط USB المباشر.');
    } catch {
      notify('تعذر النسخ التلقائي — انسخ الرابط من شريط المتصفح بالأعلى.', 'error');
    }
  };

  const connectReceipt = async (kind: 'webusb' | 'serial') => {
    clearUsbDriverLockFlag();
    await onConnectReceiptPrinter(kind);
    setPolicyRefresh((k) => k + 1);
    setShowDriverLockHelp(hasUsbDriverLockDetected());
  };

  const connectBarcode = async (kind: 'webusb' | 'serial') => {
    clearUsbDriverLockFlag();
    await onConnectBarcodePrinter(kind);
    setPolicyRefresh((k) => k + 1);
    setShowDriverLockHelp(hasUsbDriverLockDetected());
  };

  useEffect(() => {
    const t = window.setTimeout(() => {
      testInputRef.current?.focus({ preventScroll: true });
    }, 150);
    return () => window.clearTimeout(t);
  }, []);

  const handleTestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normalizeBarcodeText(testCode);
    if (!clean) return;
    setTestCode('');
    onManualScan(clean);
  };

  const handleTestReceipt = async () => {
    setTestingReceipt(true);
    try {
      await printTestReceiptUsb(settings, printerPrefs);
      notify('تم إرسال فاتورة الاختبار إلى طابعة الفواتير الحرارية بنجاح!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت الطباعة التجريبية.', 'error');
    } finally {
      setTestingReceipt(false);
    }
  };

  const handleTestBarcode = async () => {
    setTestingBarcode(true);
    try {
      await printTestBarcodeLabelUsb(settings, printerPrefs);
      notify('تم إرسال ملصق الاختبار إلى طابعة الباركود بنجاح!');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت طباعة ملصق الاختبار.', 'error');
    } finally {
      setTestingBarcode(false);
    }
  };

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header Banner */}
      <div className="bg-[#0B192C] text-white rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#1D63DC] flex items-center justify-center shrink-0">
            <Usb className="w-6 h-6 text-white" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              الأجهزة والطابعات USB — {settings.storeName}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
              وصّل وشغّل قارئ الباركود، طابعة الفواتير الحرارية (80mm / 58mm)، وطابعة ملصقات الباركود مباشرةً عبر الـ USB أو عبر تعريف الطابعة على الكمبيوتر.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenPos}
          className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer shrink-0"
        >
          <ShoppingCart className="w-4 h-4" />
          فتح الكاشير
        </button>
      </div>

      {/* Iframe / Permissions Policy Guidance Banner */}
      {(usbPolicyBlocked || serialPolicyBlocked || inIframe) && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 space-y-1 leading-relaxed">
              <p className="font-extrabold text-sm">
                تنبيه مهم بخصوص ربط USB المباشر (WebUSB / Serial)
              </p>
              <p>
                نافذة المعاينة المدمجة تمنع المتصفح من فتح منفذ USB مباشرةً (<strong>permissions policy</strong>). لربط الطابعة بـ USB مباشر افتح النظام في تبويب مستقل بمتصفح Chrome أو Edge. <strong>أما الطباعة عبر تعريف الطابعة أو تحميل ملف الملصقات فتعملان هنا فوراً!</strong>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <a
              href={currentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              فتح في تبويب مستقل
            </a>
            <button
              type="button"
              onClick={() => void handleCopyLink()}
              className="h-9 px-3.5 rounded-xl bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              نسخ الرابط
            </button>
          </div>
        </div>
      )}

      {showDriverLockHelp && (
        <WindowsUsbHelpCard
          labelSize={printerPrefs.labelSize}
          notify={notify}
          onPrintTest={() => {
            setShowTestLabelModal(true);
            printBarcodeLabelsViaDriver([{ product: createTestBarcodeProduct(), copies: 1 }], settings, printerPrefs.labelSize);
            notify(`تم تجهيز ملصق اختبار بمقاس ${printerPrefs.labelSize}mm.`);
          }}
          onDismiss={() => {
            clearUsbDriverLockFlag();
            setShowDriverLockHelp(false);
          }}
        />
      )}

      {/* Live Status Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setSection(section === 'scanner' ? 'all' : 'scanner')}
          className={`text-right rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer transition-all ${
            section === 'scanner'
              ? 'border-[#1D63DC] bg-blue-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="font-extrabold text-sm text-[#0B192C]">قارئ الباركود USB</p>
              <p className="text-[11px] text-slate-500 truncate">
                {serialConnected
                  ? serialPortLabel
                  : usbSettings.enabled
                  ? 'جاهز (توصيل مباشر HID)'
                  : 'متوقف'}
              </p>
            </div>
          </div>
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              usbSettings.enabled || serialConnected
                ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]'
                : 'bg-slate-300'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => setSection(section === 'receipt' ? 'all' : 'receipt')}
          className={`text-right rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer transition-all ${
            section === 'receipt'
              ? 'border-[#1D63DC] bg-blue-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-[#1D63DC] flex items-center justify-center shrink-0">
              <ReceiptText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="font-extrabold text-sm text-[#0B192C]">طابعة الفواتير USB</p>
              <p className="text-[11px] text-slate-500 truncate">
                {receiptPrinterLabel ? receiptPrinterLabel : `طباعة حرارية (${printerPrefs.receiptWidth})`}
              </p>
            </div>
          </div>
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              receiptPrinterLabel ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-amber-400'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => setSection(section === 'barcode' ? 'all' : 'barcode')}
          className={`text-right rounded-2xl border p-4 flex items-center justify-between gap-3 cursor-pointer transition-all ${
            section === 'barcode'
              ? 'border-[#1D63DC] bg-blue-50/70'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
              <Tag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="font-extrabold text-sm text-[#0B192C]">طابعة الباركود USB</p>
              <p className="text-[11px] text-slate-500 truncate">
                {barcodePrinterLabel ? barcodePrinterLabel : `مقاس ${printerPrefs.labelSize} مم (TSPL)`}
              </p>
            </div>
          </div>
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              barcodePrinterLabel ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-amber-400'
            }`}
          />
        </button>
      </div>

      {/* Printers Section (Receipt + Barcode Thermal Printers) */}
      {(section === 'all' || section === 'receipt' || section === 'barcode') && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Receipt Thermal Printer Card */}
          {(section === 'all' || section === 'receipt') && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#0B192C] text-white flex items-center justify-center shrink-0">
                    <ReceiptText className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-[#0B192C]">
                      طابعة الفواتير الحرارية (ESC/POS)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      تطبع عربي واضح 100% باسم «{settings.storeName}» على ورق 80mm و 58mm.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">مقاس الورق</label>
                  <select
                    value={printerPrefs.receiptWidth}
                    onChange={(e) =>
                      onUpdatePrinterPrefs({ receiptWidth: e.target.value as ReceiptPaperWidth })
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono font-bold text-slate-800"
                  >
                    <option value="80mm">80mm (كبير قياسي)</option>
                    <option value="58mm">58mm (صغير محمول)</option>
                  </select>
                </div>
                <div className="flex flex-col justify-end">
                  <label className="flex items-center justify-between gap-2 h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                    <span className="text-xs font-semibold text-slate-700">قص تلقائي للورق</span>
                    <input
                      type="checkbox"
                      checked={printerPrefs.autoCutReceipt}
                      onChange={(e) => onUpdatePrinterPrefs({ autoCutReceipt: e.target.checked })}
                      className="w-4 h-4 accent-[#1D63DC]"
                    />
                  </label>
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 cursor-pointer p-3 rounded-xl bg-blue-50/60 border border-blue-100">
                <div>
                  <p className="text-xs font-bold text-[#0B192C]">طباعة الفاتورة تلقائياً بعد البيع</p>
                  <p className="text-[11px] text-slate-600">
                    فور الضغط على «إتمام البيع» تُطبع الفاتورة مباشرةً على طابعة الـ USB المتصلة.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={printerPrefs.autoPrintReceipt}
                  onChange={(e) => onUpdatePrinterPrefs({ autoPrintReceipt: e.target.checked })}
                  className="w-4.5 h-4.5 accent-[#1D63DC] cursor-pointer shrink-0"
                />
              </label>

              {receiptPrinterLabel ? (
                <div className="space-y-2.5">
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-emerald-900 text-xs font-bold">
                    <span className="truncate flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      متصلة: {receiptPrinterLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onDisconnectReceiptPrinter()}
                      className="text-rose-700 hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Unplug className="w-3.5 h-3.5" />
                      فصل
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleTestReceipt()}
                    disabled={testingReceipt}
                    className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {testingReceipt ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
                    طباعة فاتورة تجريبية الآن على طابعة USB
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void connectReceipt('webusb')}
                    disabled={!webUsbOk || usbPolicyBlocked}
                    className="h-10 px-3 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-4 h-4" />
                    {usbPolicyBlocked ? 'محظور داخل المعاينة' : 'ربط مباشر WebUSB'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void connectReceipt('serial')}
                    disabled={!webSerialOk || serialPolicyBlocked}
                    className="h-10 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-4 h-4 text-blue-400" />
                    {serialPolicyBlocked ? 'محظور داخل المعاينة' : 'ربط USB Serial (COM)'}
                  </button>
                </div>
              )}

              {!webUsbOk && !webSerialOk && (
                <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-2.5 leading-relaxed">
                  للربط المباشر بدون نافذة طباعة استخدم متصفح Chrome أو Edge على الكمبيوتر. أما في أي متصفح آخر فتعمل الطباعة الحرارية فوراً عبر تعريف الطابعة بالضغط على «طباعة» داخل الفاتورة.
                </p>
              )}
            </div>
          )}

          {/* Barcode Thermal Printer Card */}
          {(section === 'all' || section === 'barcode') && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#0B192C] text-white flex items-center justify-center shrink-0">
                    <Tag className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-sm text-[#0B192C]">
                      طابعة ملصقات الباركود USB (TSPL)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      مناسبة لطابعات Xprinter XP-365B و TSC و Gprinter و Rongta مع دعم عربي كامل.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    مقاس ملصق الباركود
                  </label>
                  <select
                    value={printerPrefs.labelSize}
                    onChange={(e) => onUpdatePrinterPrefs({ labelSize: e.target.value as LabelPaperSize })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono font-bold text-slate-800"
                  >
                    <option value="40x25">40 × 25 mm (صغير للإكسسوارات)</option>
                    <option value="50x30">50 × 30 mm (قياسي للمحلات)</option>
                    <option value="60x40">60 × 40 mm (كبير للموبايلات)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                    لغة الطابعة (للربط المباشر USB)
                  </label>
                  <select
                    value={printerPrefs.barcodeProtocol}
                    onChange={(e) => onUpdatePrinterPrefs({ barcodeProtocol: e.target.value as BarcodeProtocol })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono font-bold text-slate-800"
                  >
                    <option value="tspl">TSPL (Xprinter XP-365B / TSC / Gprinter)</option>
                    <option value="escpos">ESC/POS (وضع الفواتير / حرارية)</option>
                    <option value="zpl">ZPL (Zebra)</option>
                  </select>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-100 text-[11px] text-amber-900 leading-relaxed">
                <strong>الأسرع والأضمن على Windows:</strong> إذا كانت طابعة الباركود متعرفة على الويندوز، استخدم زر <strong>«طباعة عبر تعريف الطابعة»</strong> أسفل أو داخل شاشة «طباعة الباركود» — تطبع كل ملصق بمقاسه الدقيق بدون أي إعدادات إضافية.
              </div>

              {barcodePrinterLabel ? (
                <div className="space-y-2.5">
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-emerald-900 text-xs font-bold">
                    <span className="truncate flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      متصلة: {barcodePrinterLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onDisconnectBarcodePrinter()}
                      className="text-rose-700 hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Unplug className="w-3.5 h-3.5" />
                      فصل
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleTestBarcode()}
                      disabled={testingBarcode}
                      className="h-10 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {testingBarcode ? <Loader2 className="w-4 h-4 animate-spin" /> : <Tag className="w-4 h-4" />}
                      اختبار صورة ({printerPrefs.barcodeProtocol.toUpperCase()})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void sendRawFeedTestUsb(printerPrefs.labelSize, printerPrefs.barcodeProtocol)
                          .then(() => notify(`تم إرسال اختبار نصي (${printerPrefs.barcodeProtocol.toUpperCase()}) بنجاح!`))
                          .catch((e) => notify(e instanceof Error ? e.message : 'تعذر الإرسال.', 'error'));
                      }}
                      className="h-10 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Zap className="w-4 h-4" />
                      اختبار نص بسيط ({printerPrefs.barcodeProtocol.toUpperCase()})
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTestLabelModal(true);
                      printBarcodeLabelsViaDriver([{ product: createTestBarcodeProduct(), copies: 1 }], settings, printerPrefs.labelSize);
                      notify(`تم تجهيز ملصق اختبار بمقاس ${printerPrefs.labelSize}mm.`);
                    }}
                    className="w-full h-10 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    اختبار بتعريف الطابعة (Windows)
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTestLabelModal(true);
                      printBarcodeLabelsViaDriver([{ product: createTestBarcodeProduct(), copies: 1 }], settings, printerPrefs.labelSize);
                      notify(`تم تجهيز ملصق اختبار بمقاس ${printerPrefs.labelSize}mm — اختر طابعة الباركود في نافذة الطباعة.`);
                    }}
                    className="w-full h-10 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    طباعة ملصق تجريبي (عبر تعريف الطابعة)
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        downloadBarcodeLabelsHtml([{ product: createTestBarcodeProduct(), copies: 1 }], settings, printerPrefs.labelSize);
                        notify(`تم تحميل ملف الملصق التجريبي (${printerPrefs.labelSize}mm) — افتحه واضغط طباعة.`);
                      }}
                      className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      تحميل ملف للطباعة
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadBarcodeLabelPng(createTestBarcodeProduct(), settings, printerPrefs.labelSize);
                        notify(`تم تحميل صورة الملصق (${printerPrefs.labelSize}mm) بدقة 203 DPI.`);
                      }}
                      className="h-9 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ImageDown className="w-3.5 h-3.5" />
                      تحميل صورة PNG
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void connectBarcode('webusb')}
                      disabled={!webUsbOk || usbPolicyBlocked}
                      className="h-10 px-3 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Usb className="w-4 h-4" />
                      {usbPolicyBlocked ? 'محظور داخل المعاينة' : 'ربط مباشر WebUSB'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void connectBarcode('serial')}
                      disabled={!webSerialOk || serialPolicyBlocked}
                      className="h-10 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Usb className="w-4 h-4 text-amber-400" />
                      {serialPolicyBlocked ? 'محظور داخل المعاينة' : 'ربط USB Serial (COM)'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* USB Barcode Scanner Section */}
      {(section === 'all' || section === 'scanner') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Scanner test & calibration */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <ScanBarcode className="w-5 h-5 text-emerald-600" />
                <h3 className="font-extrabold text-sm text-[#0B192C]">اختبار وإعداد قارئ الباركود USB</h3>
              </div>

              <form onSubmit={handleTestSubmit} className="space-y-2">
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  اضغط الزناد على أي باركود الآن للتأكد من سرعة القراءة ومطابقة المنتج (تعمل حتى خارج خانة البحث).
                </p>
                <div className="flex gap-2">
                  <input
                    ref={testInputRef}
                    type="text"
                    dir="ltr"
                    value={testCode}
                    onChange={(e) => setTestCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Tab' && testCode.trim().length >= 3) {
                        e.preventDefault();
                        const clean = normalizeBarcodeText(testCode);
                        if (clean) {
                          setTestCode('');
                          onManualScan(clean);
                        }
                      }
                    }}
                    placeholder="امسح الباركود هنا للاختبار..."
                    className="flex-1 h-11 px-3 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                  />
                  <button
                    type="submit"
                    className="h-11 px-4 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white text-sm font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Zap className="w-4 h-4 text-amber-400" />
                    فحص
                  </button>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-[11px] text-slate-600 leading-relaxed space-y-0.5">
                  <p className="font-bold text-slate-800">لو ضربت بالقارئ ولم يظهر أي شيء:</p>
                  <p>1) افتح «المفكرة Notepad» واضرب باركود: لو ما كتبش أرقام يبقى القارئ محتاج تفعيل وضع <strong>USB HID Keyboard</strong> من الكتيّب أو إعادة توصيل الكابل.</p>
                  <p>2) لو كتب أرقام في المفكرة، اضغط ضغطة واحدة داخل خانة الاختبار بالأعلى واضرب الباركود — النظام يلتقطه تلقائياً حتى مع الكيبورد العربي أو بدون زر Enter.</p>
                </div>
              </form>

              {/* Optional Serial port for Virtual COM scanners */}
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <span className="text-xs font-bold text-slate-700 block">
                  منفذ USB Serial للقارئ (اختياري — لأوضاع COM)
                </span>
                {serialError && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 flex items-start gap-2 text-amber-900 text-xs">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{serialError}</span>
                  </div>
                )}
                {!serialSupported ? (
                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    قارئات الباركود USB القياسية (HID) تعمل مباشرةً بمجرد توصيل الكابل!
                  </p>
                ) : serialConnected ? (
                  <button
                    type="button"
                    onClick={() => void onDisconnectSerial()}
                    className="w-full h-10 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Unplug className="w-4 h-4" />
                    قطع اتصال قارئ USB Serial
                  </button>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={baudRate}
                      onChange={(e) => setBaudRate(Number(e.target.value))}
                      className="h-10 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono font-semibold text-slate-700"
                    >
                      <option value={9600}>9600</option>
                      <option value={19200}>19200</option>
                      <option value={38400}>38400</option>
                      <option value={115200}>115200</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => void onConnectSerial(baudRate)}
                      disabled={serialBusy}
                      className="flex-1 h-10 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {serialBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Usb className="w-4 h-4" />}
                      ربط قارئ USB Serial
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <p className="text-xs font-bold text-slate-800">تفعيل القراءة التلقائية خارج خانة البحث</p>
                </div>
                <input
                  type="checkbox"
                  checked={usbSettings.enabled}
                  onChange={(e) => onUpdateSettings({ enabled: e.target.checked })}
                  className="w-4.5 h-4.5 accent-[#1D63DC] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  {usbSettings.beepEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#1D63DC]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-400" />
                  )}
                  <span className="text-xs font-bold text-slate-800">صوت تأكيد (Beep)</span>
                </div>
                <input
                  type="checkbox"
                  checked={usbSettings.beepEnabled}
                  onChange={(e) => onUpdateSettings({ beepEnabled: e.target.checked })}
                  className="w-4.5 h-4.5 accent-[#1D63DC] cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer pt-2 border-t border-slate-100">
                <span className="text-xs font-bold text-slate-800">فتح الكاشير تلقائياً عند المسح</span>
                <input
                  type="checkbox"
                  checked={usbSettings.autoSwitchToPos}
                  onChange={(e) => onUpdateSettings({ autoSwitchToPos: e.target.checked })}
                  className="w-4.5 h-4.5 accent-[#1D63DC] cursor-pointer"
                />
              </label>

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">النهاية</label>
                  <select
                    value={usbSettings.suffix}
                    onChange={(e) =>
                      onUpdateSettings({ suffix: e.target.value as UsbScannerSettings['suffix'] })
                    }
                    className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-semibold"
                  >
                    <option value="enter">Enter</option>
                    <option value="tab">Tab</option>
                    <option value="none">تلقائي</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">السرعة</label>
                  <select
                    value={usbSettings.maxGapMs}
                    onChange={(e) => onUpdateSettings({ maxGapMs: Number(e.target.value) })}
                    className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold"
                  >
                    <option value={65}>65ms</option>
                    <option value={100}>100ms</option>
                    <option value={120}>120ms</option>
                    <option value={150}>150ms</option>
                    <option value={180}>180ms</option>
                    <option value={250}>250ms</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-600 block mb-1">أقل طول</label>
                  <select
                    value={usbSettings.minLength}
                    onChange={(e) => onUpdateSettings({ minLength: Number(e.target.value) })}
                    className="w-full h-9 px-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono font-semibold"
                  >
                    <option value={3}>3</option>
                    <option value={4}>4</option>
                    <option value={6}>6</option>
                    <option value={8}>8</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Live Scan Log */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 overflow-hidden flex flex-col">
            <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-extrabold text-sm text-[#0B192C]">سجل قراءات جهاز الـ USB</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  كل باركود يُقرأ هنا يُضاف تلقائياً لسلة الكاشير عند وجوده بالمخزون.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {events.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearEvents}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    مسح
                  </button>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-[#0B192C] text-white text-xs font-mono font-bold tabular-nums">
                  {events.length}
                </span>
              </div>
            </div>

            <div className="p-4 sm:p-5 flex-1">
              {events.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <ScanBarcode className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-bold text-slate-600">بانتظار أول قراءة من جهاز الـ USB</p>
                  <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
                    وصّل قارئ الباركود بمنفذ USB في الكمبيوتر، ثم وجّهه نحو باركود أي منتج ليظهر فوراً هنا وفي فاتورة الكاشير.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[380px] overflow-y-auto">
                  {events.map((ev) => (
                    <div
                      key={ev.id}
                      className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                        ev.found ? 'bg-emerald-50/50 border-emerald-200' : 'bg-amber-50/60 border-amber-200'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {ev.found ? (
                          <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4.5 h-4.5 text-amber-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">
                            {ev.found ? ev.productName : `باركود غير مسجل: ${ev.barcode}`}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums font-mono">
                            {ev.barcode} • {ev.source === 'serial' ? 'USB Serial' : ev.source === 'hid' ? `USB HID${ev.avgGapMs !== null ? ` (${ev.avgGapMs}ms)` : ''}` : 'يدوي'} • {fmtDateTime(ev.createdAt)}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-2">
                        {ev.found ? (
                          <>
                            <span className="font-mono font-extrabold text-sm text-[#1D63DC] tabular-nums">
                              {fmtMoney(ev.salePrice, settings.currency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onAddEventToPos(ev)}
                              className="h-8 px-2.5 rounded-lg bg-[#0B192C] text-white text-xs font-bold cursor-pointer"
                            >
                              +1
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={onAddUnknownBarcode}
                            className="h-8 px-2.5 rounded-lg bg-amber-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                          >
                            <PackagePlus className="w-3.5 h-3.5" />
                            إضافة
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <LabelPrintModal
        open={showTestLabelModal}
        items={[{ product: createTestBarcodeProduct(), copies: 1 }]}
        settings={settings}
        labelSize={printerPrefs.labelSize}
        protocol={printerPrefs.barcodeProtocol}
        onClose={() => setShowTestLabelModal(false)}
        notify={notify}
      />
    </div>
  );
}
