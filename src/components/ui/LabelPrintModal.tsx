import { useMemo } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  ImageDown,
  Printer,
  X,
} from 'lucide-react';
import {
  downloadBarcodeLabelPng,
  downloadBarcodeLabelsHtml,
  downloadBarcodeRawPrn,
  printBarcodeLabelsViaDriver,
  renderLabelPreviewList,
  type BarcodeProtocol,
  type LabelPaperSize,
} from '../../lib/hardwarePrinters.ts';
import type { Product, StoreSettings } from '../../types/erp.ts';

interface LabelPrintModalProps {
  open: boolean;
  items: { product: Product; copies: number }[];
  settings: StoreSettings;
  labelSize: LabelPaperSize;
  protocol: BarcodeProtocol;
  onClose: () => void;
  onPrinted?: (items: { product: Product; copies: number }[]) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function LabelPrintModal({
  open,
  items,
  settings,
  labelSize,
  protocol,
  onClose,
  onPrinted,
  notify,
}: LabelPrintModalProps) {
  const previews = useMemo(
    () => (open && items.length > 0 ? renderLabelPreviewList(items, settings, labelSize) : []),
    [open, items, settings, labelSize],
  );

  if (!open || items.length === 0) return null;

  const totalCount = previews.reduce((a, b) => a + b.copies, 0);
  const [wMm, hMm] = labelSize === '40x25' ? [40, 25] : labelSize === '60x40' ? [60, 40] : [50, 30];

  const handlePrintNow = () => {
    printBarcodeLabelsViaDriver(items, settings, labelSize);
    onPrinted?.(items);
    notify(`تم فتح نافذة الطباعة لـ ${totalCount} ملصق بمقاس ${wMm}×${hMm}mm.`);
  };

  const handleDownloadHtml = () => {
    downloadBarcodeLabelsHtml(items, settings, labelSize);
    onPrinted?.(items);
    notify(`تم تحميل ملف الطباعة (${wMm}×${hMm}mm) — افتحه واضغط Ctrl+P للطباعة مباشرة.`);
  };

  const handleDownloadPng = () => {
    downloadBarcodeLabelPng(items[0].product, settings, labelSize);
    onPrinted?.([items[0]]);
    notify(`تم تحميل صورة الملصق (${wMm}×${hMm}mm) بجودة الطباعة 203 DPI.`);
  };

  const handleDownloadPrn = () => {
    downloadBarcodeRawPrn(items, settings, labelSize, protocol);
    onPrinted?.(items);
    notify(`تم تحميل ملف الطابعة الخام (.PRN - ${protocol.toUpperCase()}) لإرساله مباشرة لماكينة الباركود.`);
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto">
        <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between gap-3">
          <div>
            <h3 className="font-extrabold text-sm sm:text-base">
              جاهز للطباعة — {totalCount} ملصق ({wMm} × {hMm} mm)
            </h3>
            <p className="text-[11px] text-slate-300 mt-0.5">
              تم توليد الملصقات بصورة حرارية حادة 203 DPI مطابقة 100% للورقة الفعلية
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Exact Raster Previews */}
          <div className="bg-slate-100 rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-center gap-4 max-h-[240px] overflow-y-auto">
            {previews.map((p) => (
              <div key={p.key} className="flex flex-col items-center gap-1.5">
                <img
                  src={p.dataUrl}
                  alt={p.name}
                  className="bg-white border border-slate-300 rounded shadow-sm max-w-[260px] w-full h-auto"
                />
                <span className="text-[11px] font-mono text-slate-600">
                  {p.barcode} × {p.copies}
                </span>
              </div>
            ))}
          </div>

          {/* Primary Action */}
          <button
            type="button"
            onClick={handlePrintNow}
            className="w-full h-11 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer shadow-sm"
          >
            <Printer className="w-4 h-4" />
            اطبع الآن عبر تعريف الطابعة (Ctrl+P)
          </button>

          {/* Alternative Print Methods */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleDownloadHtml}
              className="h-10 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              ملف طباعة (HTML)
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              className="h-10 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ImageDown className="w-3.5 h-3.5" />
              صورة (PNG)
            </button>
            <button
              type="button"
              onClick={handleDownloadPrn}
              className="h-10 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              title={`ملف خام جاهز لبروتوكول ${protocol.toUpperCase()}`}
            >
              <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
              ملف خام (.PRN)
            </button>
          </div>

          {/* Practical 3-Step Checklist if machine stays blank */}
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-1.5 text-[11px] text-amber-950 leading-relaxed">
            <p className="font-extrabold text-xs">لو الماكينة لسه مش بتطبع أو بتطلع ورق فاضي، راجع الـ 3 خطوات دول:</p>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <span>
                في نافذة الطباعة: اختر <strong>طابعة الباركود</strong> (مش PDF)، واضبط الهوامش <strong>بدون (None)</strong> والمقياس <strong>100%</strong> وحجم الورق <strong>{wMm}×{hMm}mm</strong>.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <span>
                اضغط زر <strong>ملف طباعة (HTML)</strong> أو <strong>صورة (PNG)</strong> لو نافذة الطباعة مش بتظهر من المتصفح، واطبعه مباشرةً من الويندوز أو برنامج الطابعة (Diagnostic Tool باستخدام ملف <strong>.PRN</strong>).
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              <span>
                تأكد إن اللفة مركبة والورق الحراري <strong>وشه لفوق</strong> (خدش بسيط بالظفر يعمل خط أسود) وإن الماكينة متعايرة على ورق الملصقات (اضغط زر <strong>FEED</strong> مرتين لو بتنور أحمر).
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
