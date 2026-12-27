import { useEffect, useState } from 'react';
import { Loader2, ShieldCheck, Smartphone, ScanLine, BarChart3 } from 'lucide-react';
import {
  completeRedirectSignIn,
  signInWithGoogle,
  signInWithGoogleRedirect,
} from '../../lib/firebase.ts';

function formatAuthErrorAr(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية. اضغط مرة أخرى للمتابعة.';
  }
  if (code === 'auth/popup-blocked') {
    return 'قام المتصفح بحظر النافذة المنبثقة. اضغط خيار "الدخول المباشر للموبايل" أدناه.';
  }
  if (code === 'auth/unauthorized-domain') {
    return `هذا الرابط (${window.location.hostname}) غير مضاف ضمن النطاقات المصرح بها في إعدادات تسجيل الدخول.`;
  }
  if (code === 'auth/network-request-failed') {
    return 'تعذر الاتصال بخدمة تسجيل الدخول. تحقق من الإنترنت وأعد المحاولة.';
  }
  return 'تعذر إتمام تسجيل الدخول. تأكد من فتح الرابط في Chrome أو Safari وأعد المحاولة.';
}

export function LoginScreen() {
  const [loading, setLoading] = useState(false);
  const [checkingRedirect, setCheckingRedirect] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    completeRedirectSignIn()
      .catch((err) => {
        if (active) setError(formatAuthErrorAr(err));
      })
      .finally(() => {
        if (active) setCheckingRedirect(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(formatAuthErrorAr(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRedirectLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogleRedirect();
    } catch (err) {
      setError(formatAuthErrorAr(err));
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#0B192C] flex items-center justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-4xl bg-white rounded-3xl overflow-hidden shadow-2xl grid grid-cols-1 md:grid-cols-12">
        {/* Right side (RTL): Executive Navy Brand Column */}
        <div className="md:col-span-6 bg-[#0F2342] text-white p-7 sm:p-10 flex flex-col justify-between gap-6">
          <div className="space-y-3">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#1D63DC] text-white font-extrabold text-2xl">
              م
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight">
              موبايل ميدو العبور
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              منصة ERP و POS متكاملة لإدارة محلات الموبايلات والإكسسوارات والصيانة وخدمات الطباعة بقاعدة بيانات سحابية مشتركة بين الكمبيوتر والموبايل.
            </p>
          </div>

          <div className="hidden sm:block space-y-3 text-xs text-slate-200">
            <div className="flex items-center gap-3">
              <ScanLine className="w-4.5 h-4.5 text-blue-400 shrink-0" />
              <span>التعرف الذكي على المنتجات بالباركود وصورة العلبة</span>
            </div>
            <div className="flex items-center gap-3">
              <Smartphone className="w-4.5 h-4.5 text-blue-400 shrink-0" />
              <span>مزامنة فورية بين الهاتف والكمبيوتر والتابلت</span>
            </div>
            <div className="flex items-center gap-3">
              <BarChart3 className="w-4.5 h-4.5 text-blue-400 shrink-0" />
              <span>عمولات الموظفين، المرتبات، الصيانة، والربح الحقيقي</span>
            </div>
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-4.5 h-4.5 text-blue-400 shrink-0" />
              <span>حماية كاملة للبيانات وسجل عمليات وصلاحيات دقيقة</span>
            </div>
          </div>
        </div>

        {/* Left side (RTL): Sign-In Action */}
        <div className="md:col-span-6 p-7 sm:p-10 flex flex-col justify-center gap-4 bg-white">
          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#0B192C]">تسجيل الدخول للنظام</h2>
            <p className="text-sm text-slate-500">
              سجّل الدخول بحساب Google للمتابعة إلى لوحة التحكم والكاشير.
            </p>
          </div>

          {checkingRedirect && (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-[#1D63DC] text-xs font-semibold flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>جاري التحقق من جلسة تسجيل الدخول...</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs leading-relaxed">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleLogin}
            disabled={loading || checkingRedirect}
            className="w-full h-12 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:bg-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-md shadow-blue-600/15"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            تسجيل الدخول باستخدام Google
          </button>

          <button
            type="button"
            onClick={handleRedirectLogin}
            disabled={loading || checkingRedirect}
            className="w-full h-11 rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-700 font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Smartphone className="w-4 h-4 text-[#1D63DC]" />
            الدخول المباشر للموبايل (بدون نافذة منبثقة)
          </button>

          <p className="text-xs text-slate-400 text-center leading-relaxed pt-1">
            الحساب الأول المسجّل يحصل تلقائياً على صلاحية المدير الرئيسي لإدارة المتجر وباقي الحسابات.
          </p>
        </div>
      </div>
    </div>
  );
}
