import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Printer,
  Wrench,
  X,
} from 'lucide-react';
import { getLastUsbDiagnostic } from '../../lib/hardwarePrinters.ts';

interface WindowsUsbHelpCardProps {
  onPrintTest: () => void;
  onDismiss: () => void;
  labelSize: string;
  notify?: (msg: string, type?: 'success' | 'error') => void;
}

export function WindowsUsbHelpCard({ onPrintTest, onDismiss, labelSize, notify }: WindowsUsbHelpCardProps) {
  const [showAdvanced, setShowAdvanced] = useState(true);
  const diagnostic = getLastUsbDiagnostic();

  const handleCopyDiag = async () => {
    if (!diagnostic) return;
    try {
      await navigator.clipboard.writeText(diagnostic);
      notify?.('تم نسخ تفاصيل الخطأ.');
    } catch {
      // ignore
    }
  };

  const isNoOut = diagnostic.startsWith('no-out(');

  return (
    <div className="no-print rounded-2xl bg-sky-50 border border-sky-200 p-4 space-y-3 text-slate-900">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0 mt-0.5">
            <Wrench className="w-4 h-4" />
          </div>
          <div>
            <h4 className="font-extrabold text-sm text-[#0B192C]">
              {isNoOut
                ? 'تم فتح الجهاز لكنه ليس طابعة (لا يحتوي على منفذ OUT)'
                : 'تعذر ربط WebUSB — إليك السبب والحل الأكيد على Windows'}
            </h4>
            <p className="text-xs text-slate-700 mt-0.5 leading-relaxed">
              {isNoOut
                ? 'غالباً اخترت بالخطأ الماوس أو الكيبورد أو قارئ الباركود أو Hub من نافذة Chrome. اضغط «ربط WebUSB» واختر اسم طابعة الباركود (أو انسخ السطر الأسود بالأسفل وأرسله لي لنحدد الجهاز فوراً).'
                : <>إذا نفذت خطوات <strong>Zadig</strong> وما زالت الرسالة تظهر، غالباً Windows ما زال يستخدم تعريف <code>usbprint</code> القديم أو تحتاج فصل كابل USB وإعادة فتح المتصفح.</>}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="p-1 rounded-lg hover:bg-sky-100 text-slate-500 cursor-pointer shrink-0"
          title="إغلاق"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Diagnostic Code Box */}
      {diagnostic && (
        <div className="bg-slate-900 text-slate-100 rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-[11px] font-mono">
          <span className="truncate" dir="ltr">
            {diagnostic}
          </span>
          <button
            type="button"
            onClick={() => void handleCopyDiag()}
            className="px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-white flex items-center gap-1 cursor-pointer shrink-0 font-sans text-[11px]"
          >
            <Copy className="w-3 h-3" />
            نسخ
          </button>
        </div>
      )}

      {/* Option 1: Easiest reliable Windows print */}
      <div className="bg-white rounded-xl border border-emerald-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1 text-xs">
          <p className="font-extrabold text-emerald-800 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            الأسهل (يعمل بدون Zadig): اطبع عبر تعريف Windows
          </p>
          <p className="text-slate-600 leading-relaxed">
            لا تحتاج ربط WebUSB! اضغط زر الطباعة واختر طابعة الباركود (مقاس <strong>{labelSize}mm</strong> • الهوامش: <strong>بدون</strong> • المقياس: <strong>100%</strong>). لو حولت التعريف في Zadig وعايز ترجّعه لطبيعته: افتح <strong>Device Manager</strong> ← احذف الجهاز ← افصل وركّب كابل USB.
          </p>
        </div>
        <button
          type="button"
          onClick={onPrintTest}
          className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Printer className="w-3.5 h-3.5" />
          اطبع ملصق تجريبي
        </button>
      </div>

      {/* Option 2: Exact Zadig fix checklist */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-right cursor-pointer hover:bg-slate-50"
        >
          <span className="font-bold text-xs text-[#0B192C]">
            راجع 4 نقاط أساسية لو عملت خطوات Zadig ولم تضبط معك
          </span>
          {showAdvanced ? (
            <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>
        {showAdvanced && (
          <div className="px-3.5 pb-3.5 pt-1 text-xs text-slate-700 space-y-1.5 border-t border-slate-100 leading-relaxed">
            <ol className="list-decimal list-inside space-y-1.5">
              <li>
                تأكد إنك <strong>شغّلت Zadig كمسؤول (Run as Administrator)</strong> واخترت الطابعة الصح (تأكد إن <strong>Driver</strong> الأيمن مكتوب عليه <strong>WinUSB</strong> بعد الاستبدال — وليس فقط الأيسر).
              </li>
              <li>
                لو ظهر عندك اسمين لنفس الطابعة (مثلاً <code>Interface 0</code> و <code>Interface 1</code>)، اختار <strong>Interface 0</strong> أو الجهاز الرئيسي اللي مكتوب جنبه <strong>usbprint</strong> وحوّله إلى <strong>WinUSB</strong>.
              </li>
              <li>
                <strong>خطوة ضرورية جداً:</strong> بعد نجاح الاستبدال، <strong>افصل كابل USB وركّبه تاني</strong> وأغلق <strong>كل نوافذ Chrome</strong> وافتحها من جديد (لأن Chrome يحتفظ بالتعريف القديم في الذاكرة).
              </li>
              <li>
                إذا ما زال يظهر خطأ <code>Access denied</code> أو <code>Unable to claim</code>: انسخ سطر التفاصيل الأسود بالأعلى وأرسله لي أو اعمل <strong>Uninstall device</strong> من Device Manager لاسترجاع تعريف الويندوز العادي واطبع عبر زر الطباعة.
              </li>
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
