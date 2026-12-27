import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Banknote,
  Calendar,
  CheckCircle2,
  Droplets,
  FileSpreadsheet,
  FileText,
  Flame,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
  Trash2,
  Wifi,
  Zap,
  LayoutGrid,
  ArrowDownCircle,
  X,
} from 'lucide-react';
import {
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  exportToExcel,
  fmtDateTime,
  fmtMoney,
  todayIso,
} from '../../lib/api.ts';
import type {
  Employee,
  FawryDaySummary,
  FawryServiceType,
  StoreSettings,
} from '../../types/erp.ts';

interface FawryViewProps {
  employees: Employee[];
  settings: StoreSettings;
  onOpenDailyClosure: (date: string) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

interface ServiceMeta {
  type: FawryServiceType;
  label: string;
  shortLabel: string;
  refPlaceholder: string;
  providers: string[];
  icon: typeof Smartphone;
  badgeClass: string;
  activeClass: string;
}

const SERVICE_LIST: ServiceMeta[] = [
  {
    type: 'mobile_balance',
    label: 'شحن رصيد',
    shortLabel: 'رصيد',
    refPlaceholder: 'رقم الموبايل (010...)',
    providers: ['فودافون', 'أورانج', 'اتصالات', 'وي WE'],
    icon: Smartphone,
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
    activeClass: 'bg-[#1D63DC] text-white border-[#1D63DC]',
  },
  {
    type: 'electricity',
    label: 'شحن كهرباء',
    shortLabel: 'كهرباء',
    refPlaceholder: 'رقم العداد / الكارت',
    providers: ['شمال القاهرة', 'جنوب القاهرة', 'القناة', 'مصر الوسطى', 'أخرى'],
    icon: Zap,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    activeClass: 'bg-amber-500 text-white border-amber-500',
  },
  {
    type: 'gas',
    label: 'شحن غاز',
    shortLabel: 'غاز',
    refPlaceholder: 'رقم عداد الغاز / المشترك',
    providers: ['بتروتريد', 'ناتجاس', 'تاون جاس', 'غاز مصر', 'أخرى'],
    icon: Flame,
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
    activeClass: 'bg-orange-500 text-white border-orange-500',
  },
  {
    type: 'water',
    label: 'شحن مياه',
    shortLabel: 'مياه',
    refPlaceholder: 'رقم عداد المياه / الكارت',
    providers: ['كارت مياه', 'شركة المياه', 'فاتورة مياه', 'أخرى'],
    icon: Droplets,
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    activeClass: 'bg-cyan-600 text-white border-cyan-600',
  },
  {
    type: 'internet',
    label: 'شحن إنترنت',
    shortLabel: 'إنترنت',
    refPlaceholder: 'رقم الأرضي / حساب النت',
    providers: ['WE إنترنت', 'WE أرضي', 'فودافون DSL', 'أورانج DSL', 'اتصالات DSL'],
    icon: Wifi,
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    activeClass: 'bg-indigo-600 text-white border-indigo-600',
  },
  {
    type: 'other',
    label: 'خدمات أخرى',
    shortLabel: 'أخرى',
    refPlaceholder: 'كود الدفع / الرقم المرجعي',
    providers: ['فوري باي', 'تأمينات', 'مصاريف تعليم', 'خدمة عامة'],
    icon: LayoutGrid,
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    activeClass: 'bg-slate-700 text-white border-slate-700',
  },
  {
    type: 'topup',
    label: 'تغذية الماكينة',
    shortLabel: 'تغذية',
    refPlaceholder: 'رقم الإيصال / البنك (اختياري)',
    providers: ['إيداع بنكي', 'تحويل وكيل', 'فودافون كاش', 'خزينة المحل'],
    icon: ArrowDownCircle,
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    activeClass: 'bg-emerald-600 text-white border-emerald-600',
  },
];

const SERVICE_MAP = new Map(SERVICE_LIST.map((s) => [s.type, s]));

export function FawryView({
  employees,
  settings,
  onOpenDailyClosure,
  notify,
}: FawryViewProps) {
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<FawryDaySummary | null>(null);
  const [loading, setLoading] = useState(true);

  // Transaction form state
  const [serviceType, setServiceType] = useState<FawryServiceType>('mobile_balance');
  const [provider, setProvider] = useState('فودافون');
  const [customerRef, setCustomerRef] = useState('');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [employeeId, setEmployeeId] = useState<string>('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Table filter
  const [filterType, setFilterType] = useState<FawryServiceType | 'all'>('all');

  // Opening / Closing modal
  const [balanceModalOpen, setBalanceModalOpen] = useState(false);
  const [openingInput, setOpeningInput] = useState('0');
  const [closingInput, setClosingInput] = useState('');
  const [openingNotes, setOpeningNotes] = useState('');
  const [savingBalance, setSavingBalance] = useState(false);

  const loadDay = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<FawryDaySummary>(`/api/fawry/day?date=${date}`);
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحميل بيانات ماكينة فوري.', 'error');
    } finally {
      setLoading(false);
    }
  }, [date, notify]);

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  const activeMeta = SERVICE_MAP.get(serviceType) ?? SERVICE_LIST[0];

  const handleSelectService = (type: FawryServiceType) => {
    setServiceType(type);
    const meta = SERVICE_MAP.get(type);
    if (meta && meta.providers.length > 0) {
      setProvider(meta.providers[0]);
    }
    if (type === 'topup') setFee('0');
  };

  const openBalanceModal = () => {
    setOpeningInput(data ? String(data.openingBalance) : '0');
    setClosingInput(
      data && data.actualClosingBalance !== null ? String(data.actualClosingBalance) : '',
    );
    setOpeningNotes(data?.openingNotes ?? '');
    setBalanceModalOpen(true);
  };

  const handleSaveBalance = async (e: FormEvent) => {
    e.preventDefault();
    setSavingBalance(true);
    try {
      await apiPut('/api/fawry/opening', {
        businessDate: date,
        openingBalance: Number(openingInput || 0),
        actualClosingBalance: closingInput.trim() === '' ? null : Number(closingInput),
        notes: openingNotes,
      });
      notify('تم حفظ رصيد ماكينة فوري بنجاح.');
      setBalanceModalOpen(false);
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ الرصيد.', 'error');
    } finally {
      setSavingBalance(false);
    }
  };

  const handleAddTx = async (e: FormEvent) => {
    e.preventDefault();
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      notify('يرجى إدخال مبلغ صحيح أكبر من صفر.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiPost('/api/fawry/transactions', {
        businessDate: date,
        serviceType,
        provider: provider.trim(),
        customerRef: customerRef.trim(),
        amount: amt,
        fee: serviceType === 'topup' ? 0 : Number(fee || 0),
        employeeId: employeeId ? Number(employeeId) : null,
        note: note.trim(),
      });
      notify(`تم تسجيل عملية ${activeMeta.label} بنجاح.`);
      setAmount('');
      setFee('');
      setCustomerRef('');
      setNote('');
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل عملية فوري.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTx = async (id: number) => {
    try {
      await apiDelete(`/api/fawry/transactions/${id}`);
      notify('تم حذف العملية.');
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حذف العملية.', 'error');
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    exportToExcel(
      `فوري-${date}`,
      'عمليات فوري',
      data.transactions.map((tx) => ({
        الوقت: fmtDateTime(tx.createdAt),
        الخدمة: SERVICE_MAP.get(tx.serviceType)?.label ?? tx.serviceType,
        الشركة: tx.provider || '-',
        'الرقم / العداد': tx.customerRef || '-',
        المبلغ: Number(tx.amount),
        العمولة: Number(tx.fee),
        الموظف: tx.employeeName,
        ملاحظة: tx.note || '-',
      })),
    );
  };

  const filteredTxs = (data?.transactions ?? []).filter((tx) =>
    filterType === 'all' ? true : tx.serviceType === filterType,
  );

  const previewAmount = Number(amount || 0);
  const previewFee = serviceType === 'topup' ? 0 : Number(fee || 0);
  const previewTotalFromCustomer = previewAmount + previewFee;

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-[#0B192C] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-amber-400 text-[#0B192C] font-black text-sm">
              ف
            </span>
            <h2 className="font-extrabold text-base sm:text-lg">
              ماكينة فوري — شحن رصيد، كهرباء، غاز، مياه، وإنترنت
            </h2>
          </div>
          <p className="text-xs text-slate-300 mt-1">
            سجل رصيد بداية اليوم، كل عمليات الشحن والمدفوعات، والعمولات، وتقفيل الماكينة آخر اليوم مربوط تلقائياً بدرج الكاشير.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-white/10 rounded-xl px-3 h-9 border border-white/15">
            <Calendar className="w-4 h-4 text-amber-300" />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-transparent text-white text-xs font-mono font-bold focus:outline-none [color-scheme:dark]"
            />
          </div>

          <button
            type="button"
            onClick={openBalanceModal}
            className="h-9 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0B192C] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
          >
            <Banknote className="w-4 h-4" />
            رصيد البداية / التقفيل
          </button>

          <button
            type="button"
            onClick={() => void loadDay()}
            className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center cursor-pointer"
            title="تحديث"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!data || data.transactions.length === 0}
            className="h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Excel
          </button>

          <button
            type="button"
            onClick={() => onOpenDailyClosure(date)}
            className="h-9 px-3.5 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            فاتورة تقفيل اليوم
          </button>
        </div>
      </div>

      {/* Warning if opening balance not set yet */}
      {data && !data.hasOpening && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-amber-900">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
            <AlertCircle className="w-4.5 h-4.5 text-amber-600 shrink-0" />
            لم يتم تسجيل رصيد أول اليوم لماكينة فوري لتاريخ {date}.
          </div>
          <button
            type="button"
            onClick={openBalanceModal}
            className="h-8 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
          >
            إدخال الرصيد الآن
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold text-slate-500">رصيد بداية اليوم</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-[#0B192C] tabular-nums mt-1">
            {fmtMoney(data?.openingBalance ?? 0, settings.currency)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold text-slate-500">إجمالي الشحن ({data?.serviceTxCount ?? 0})</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-rose-700 tabular-nums mt-1">
            {fmtMoney(data?.totalServicesAmount ?? 0, settings.currency)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
          <p className="text-[11px] font-bold text-slate-500">التغذيات</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-emerald-700 tabular-nums mt-1">
            {fmtMoney(data?.totalTopups ?? 0, settings.currency)}
          </p>
        </div>
        <div className="bg-[#0B192C] text-white rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-slate-300">الرصيد المتوقع بالماكينة</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-amber-300 tabular-nums mt-1">
            {fmtMoney(data?.expectedBalance ?? 0, settings.currency)}
          </p>
        </div>
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-blue-800">عمولات / ربح فوري</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-[#1D63DC] tabular-nums mt-1">
            {fmtMoney(data?.totalFees ?? 0, settings.currency)}
          </p>
        </div>
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-emerald-800">كاش داخل الدرج</p>
          <p className="font-mono font-extrabold text-base sm:text-lg text-emerald-900 tabular-nums mt-1">
            {fmtMoney(data?.netCashDrawerFromFawry ?? 0, settings.currency)}
          </p>
        </div>
      </div>

      {/* Reconciliation Status Banner (if actual closing balance entered) */}
      {data && data.actualClosingBalance !== null && (
        <div
          className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold ${
            data.discrepancy === 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : (data.discrepancy ?? 0) > 0
              ? 'bg-blue-50 border-blue-200 text-blue-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {data.discrepancy === 0 ? (
              <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4.5 h-4.5" />
            )}
            <span>
              مطابقة آخر اليوم: الرصيد الفعلي {fmtMoney(data.actualClosingBalance, settings.currency)} •
              المتوقع {fmtMoney(data.expectedBalance, settings.currency)}
            </span>
          </div>
          <span className="font-mono">
            {data.discrepancy === 0
              ? 'مطابق تماماً ✓'
              : (data.discrepancy ?? 0) > 0
              ? `زيادة: +${fmtMoney(data.discrepancy, settings.currency)}`
              : `عجز: ${fmtMoney(data.discrepancy, settings.currency)}`}
          </span>
        </div>
      )}

      {/* Main Workspace: New Transaction Form + Service Breakdown */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* New Operation Card */}
        <form
          onSubmit={handleAddTx}
          className="xl:col-span-2 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-extrabold text-sm sm:text-base text-[#0B192C] flex items-center gap-2">
              <Plus className="w-4.5 h-4.5 text-[#1D63DC]" />
              تسجيل عملية فوري جديدة
            </h3>
            {previewAmount > 0 && serviceType !== 'topup' && (
              <span className="text-xs font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-lg">
                المطلوب من العميل: {fmtMoney(previewTotalFromCustomer, settings.currency)}
              </span>
            )}
          </div>

          {/* Service Type Picker */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
            {SERVICE_LIST.map((srv) => {
              const Icon = srv.icon;
              const isSelected = serviceType === srv.type;
              return (
                <button
                  key={srv.type}
                  type="button"
                  onClick={() => handleSelectService(srv.type)}
                  className={`h-14 sm:h-16 px-2 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                    isSelected
                      ? srv.activeClass
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4.5 h-4.5 shrink-0" />
                  <span className="truncate">{srv.shortLabel}</span>
                </button>
              );
            })}
          </div>

          {/* Quick Provider Chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 ml-1">الشركة / الجهة:</span>
            {activeMeta.providers.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProvider(p)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                  provider === p
                    ? 'bg-[#0B192C] text-white border-[#0B192C]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                {serviceType === 'topup' ? 'مبلغ التغذية' : 'مبلغ الشحن / الفاتورة'}
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-sm focus:outline-none focus:border-[#1D63DC]"
              />
            </div>

            {serviceType !== 'topup' && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  العمولة / الخدمة (ربح المحل)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  placeholder="0.00"
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-sm focus:outline-none focus:border-[#1D63DC]"
                />
              </div>
            )}

            <div className={serviceType === 'topup' ? 'sm:col-span-2' : ''}>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                المرجع / الرقم
              </label>
              <input
                type="text"
                value={customerRef}
                onChange={(e) => setCustomerRef(e.target.value)}
                placeholder={activeMeta.refPlaceholder}
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#1D63DC]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                اسم الشركة (قابل للتعديل)
              </label>
              <input
                type="text"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                placeholder="الشركة..."
                className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#1D63DC]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">الموظف (اختياري)</label>
              <select
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs font-semibold bg-white focus:outline-none focus:border-[#1D63DC]"
              >
                <option value="">بدون تحديد</option>
                {employees.filter((em) => em.isActive).map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">ملاحظة</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="ملاحظة اختيارية..."
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:border-[#1D63DC]"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={submitting}
                className="w-full h-10 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-60 text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                تسجيل {activeMeta.label}
              </button>
            </div>
          </div>
        </form>

        {/* Breakdown by Service Type */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-3">
          <h3 className="font-extrabold text-sm text-[#0B192C]">ملخص خدمات اليوم</h3>
          <div className="space-y-2">
            {SERVICE_LIST.map((srv) => {
              const Icon = srv.icon;
              const row = data?.breakdown.find((b) => b.serviceType === srv.type);
              const count = row?.count ?? 0;
              const amt = row?.amount ?? 0;
              const fees = row?.fees ?? 0;
              return (
                <button
                  key={srv.type}
                  type="button"
                  onClick={() => setFilterType((prev) => (prev === srv.type ? 'all' : srv.type))}
                  className={`w-full rounded-xl border p-2.5 flex items-center justify-between gap-2 text-right transition-colors cursor-pointer ${
                    filterType === srv.type
                      ? 'border-[#1D63DC] bg-blue-50/70'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${srv.badgeClass}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#0B192C] truncate">{srv.label}</p>
                      <p className="text-[10px] text-slate-500">{count} عملية</p>
                    </div>
                  </div>
                  <div className="text-left shrink-0">
                    <p className="font-mono text-xs font-extrabold text-[#0B192C] tabular-nums">
                      {fmtMoney(amt, settings.currency)}
                    </p>
                    {srv.type !== 'topup' && (
                      <p className="font-mono text-[10px] font-bold text-[#1D63DC] tabular-nums">
                        عمولة {fees.toLocaleString('en-US')}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-extrabold text-sm text-[#0B192C]">
            سجل عمليات ماكينة فوري ({filteredTxs.length})
          </h3>
          {filterType !== 'all' && (
            <button
              type="button"
              onClick={() => setFilterType('all')}
              className="text-xs font-bold text-[#1D63DC] hover:underline cursor-pointer"
            >
              عرض كل الخدمات
            </button>
          )}
        </div>

        {loading && !data ? (
          <div className="py-12 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-[#1D63DC]" />
            جاري التحميل...
          </div>
        ) : filteredTxs.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            لا توجد عمليات مسجلة في هذا اليوم حتى الآن.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 text-right">الوقت</th>
                  <th className="py-2.5 px-3 text-right">الخدمة</th>
                  <th className="py-2.5 px-3 text-right">الشركة</th>
                  <th className="py-2.5 px-3 text-right">الرقم / العداد</th>
                  <th className="py-2.5 px-3 text-left">المبلغ</th>
                  <th className="py-2.5 px-3 text-left">العمولة</th>
                  <th className="py-2.5 px-3 text-right">الموظف</th>
                  <th className="py-2.5 px-3 text-right">ملاحظة</th>
                  <th className="py-2.5 px-3 text-center">حذف</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTxs.map((tx) => {
                  const meta = SERVICE_MAP.get(tx.serviceType);
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600 tabular-nums">
                        {fmtDateTime(tx.createdAt)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className={`inline-block px-2 py-0.5 rounded-md border font-bold text-[11px] ${meta?.badgeClass ?? 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {meta?.label ?? tx.serviceType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                        {tx.provider || '-'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap" dir="ltr">
                        {tx.customerRef || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono font-extrabold tabular-nums whitespace-nowrap">
                        {fmtMoney(tx.amount, settings.currency)}
                      </td>
                      <td className="py-2.5 px-3 text-left font-mono font-bold text-[#1D63DC] tabular-nums whitespace-nowrap">
                        {tx.serviceType === 'topup' ? '-' : fmtMoney(tx.fee, settings.currency)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        {tx.employeeName}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 max-w-[180px] truncate">
                        {tx.note || '-'}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => void handleDeleteTx(tx.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="حذف العملية"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Opening / Closing Balance Reconciliation Modal */}
      {balanceModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBalance}
            className="bg-white w-full max-w-md rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="bg-[#0B192C] text-white px-5 py-4 flex items-center justify-between">
              <h3 className="font-extrabold text-sm sm:text-base">
                رصيد ومطابقة ماكينة فوري — {date}
              </h3>
              <button
                type="button"
                onClick={() => setBalanceModalOpen(false)}
                className="text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  رصيد الماكينة أول اليوم ({settings.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-sm focus:outline-none focus:border-[#1D63DC]"
                />
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-600">الرصيد المتوقع حالياً:</span>
                  <span className="font-mono font-extrabold text-[#0B192C]">
                    {fmtMoney(data?.expectedBalance ?? 0, settings.currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">إجمالي الشحن اليوم:</span>
                  <span className="font-mono font-bold text-rose-700">
                    - {fmtMoney(data?.totalServicesAmount ?? 0, settings.currency)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">التغذيات اليوم:</span>
                  <span className="font-mono font-bold text-emerald-700">
                    + {fmtMoney(data?.totalTopups ?? 0, settings.currency)}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  الرصيد الفعلي في الماكينة آخر اليوم (اختياري للمطابقة)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={closingInput}
                  onChange={(e) => setClosingInput(e.target.value)}
                  placeholder="اتركه فارغاً إذا لم تقفل اليوم بعد"
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-sm focus:outline-none focus:border-[#1D63DC]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">ملاحظات</label>
                <textarea
                  rows={2}
                  value={openingNotes}
                  onChange={(e) => setOpeningNotes(e.target.value)}
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs focus:outline-none focus:border-[#1D63DC]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBalanceModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={savingBalance}
                  className="h-10 px-5 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  {savingBalance ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  حفظ الرصيد
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
