import { useState } from 'react';
import { Download, Share2, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  const buttonClass =
    variant === 'sidebar'
      ? 'w-full h-10 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-400/30 text-blue-100 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors'
      : 'h-9 px-3 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-[#1D63DC] text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors';

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={buttonClass}
        title="تثبيت النظام كتطبيق على الكمبيوتر أو الهاتف"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={variant === 'header' ? 'hidden sm:inline' : ''}>
          {variant === 'sidebar' ? 'تثبيت كتطبيق على الجهاز' : 'تثبيت التطبيق'}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-4 no-print">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-blue-400" />
                <h3 className="font-bold text-sm">تثبيت موبايل ميدو العبور كتطبيق</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-sm text-slate-700 leading-relaxed">
              {isIOS ? (
                <div className="space-y-2.5">
                  <p className="font-bold text-[#0B192C]">للتثبيت على آيفون أو آيباد (Safari):</p>
                  <div className="flex items-start gap-2.5 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <Share2 className="w-4 h-4 text-[#1D63DC] shrink-0 mt-0.5" />
                    <p>
                      1. اضغط على زر <strong>المشاركة (Share)</strong> أسفل المتصفح.
                      <br />
                      2. اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                      <br />
                      3. اضغط <strong>إضافة (Add)</strong> وسيعمل مثل التطبيق الأصلي تماماً.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="font-bold text-[#0B192C]">للتثبيت على أندرويد أو الكمبيوتر:</p>
                  <div className="text-xs bg-slate-50 p-3 rounded-xl border border-slate-200 space-y-1.5">
                    <p>• على الموبايل (Chrome): اضغط القائمة <strong>⋮</strong> ثم <strong>تثبيت التطبيق / إضافة إلى الشاشة الرئيسية</strong>.</p>
                    <p>• على اللابتوب (Chrome / Edge): اضغط أيقونة <strong>التثبيت ⊕</strong> في شريط العنوان أعلى المتصفح.</p>
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full h-10 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold cursor-pointer"
              >
                حسناً
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
