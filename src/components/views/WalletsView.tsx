import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Wallet,
  X,
  AlertCircle,
  Banknote,
} from 'lucide-react';
import { apiDelete, apiGet, apiPost, apiPut, exportToExcel, fmtDateTime, fmtMoney, todayIso } from '../../lib/api.ts';
import type {
  Employee,
  StoreSettings,
  WalletAccount,
  WalletProvider,
  WalletSummaryRow,
  WalletTransactionRow,
  WalletTxType,
} from '../../types/erp.ts';

interface WalletsViewProps {
  employees: Employee[];
  settings: StoreSettings;
  onOpenDailyClosure: (date: string) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

interface WalletDayResponse {
  date: string;
  accounts: WalletAccount[];
  summaries: WalletSummaryRow[];
  transactions: WalletTransactionRow[];
  totals: {
    txCount: number;
    totalOpeningBalance: number;
    totalExpectedBalance: number;
    totalSentToCustomer: number;
    totalReceivedFromCustomer: number;
    totalTopups: number;
    totalOwnerWithdraws: number;
    totalFees: number;
    netCashDrawerFromWallets: number;
  };
}

const PROVIDER_LABELS: Record<WalletProvider, string> = {
  vodafone_cash: 'فودافون كاش',
  instapay: 'إنستاباي',
  orange_cash: 'أورانج كاش',
  etisalat_cash: 'اتصالات كاش',
  we_pay: 'وي باي',
  other: 'محفظة أخرى',
};

const PROVIDER_STYLES: Record<WalletProvider, string> = {
  vodafone_cash: 'border-rose-200 bg-rose-50/40',
  instapay: 'border-purple-200 bg-purple-50/40',
  orange_cash: 'border-orange-200 bg-orange-50/40',
  etisalat_cash: 'border-emerald-200 bg-emerald-50/40',
  we_pay: 'border-indigo-200 bg-indigo-50/40',
  other: 'border-slate-200 bg-slate-50/40',
};

const TX_TYPE_META: Record<
  WalletTxType,
  { label: string; short: string; color: string; hint: string }
> = {
  send_to_customer: {
    label: 'تحويل / إرسال للعميل',
    short: 'تحويل لعميل',
    color: 'bg-rose-600 text-white border-rose-600',
    hint: 'المحفظة تنقص بالمبلغ • الدرج يزيد كاش (+ المبلغ والعمولة)',
  },
  receive_from_customer: {
    label: 'سحب / استلام من عميل',
    short: 'سحب لعميل',
    color: 'bg-emerald-600 text-white border-emerald-600',
    hint: 'المحفظة تزيد بالمبلغ • الدرج ينقص كاش (− المبلغ + العمولة)',
  },
  topup: {
    label: 'تغذية رصيد المحفظة',
    short: 'تغذية محفظة',
    color: 'bg-[#1D63DC] text-white border-[#1D63DC]',
    hint: 'تزويد المحفظة برصيد من البنك/المالك (لا يؤثر على درج المبيعات)',
  },
  withdraw_owner: {
    label: 'سحب شخصي / تصفية',
    short: 'تصفية',
    color: 'bg-slate-800 text-white border-slate-800',
    hint: 'خصم رصيد من المحفظة للبنك أو للمالك',
  },
};

export function WalletsView({
  employees,
  settings,
  onOpenDailyClosure,
  notify,
}: WalletsViewProps) {
  const [date, setDate] = useState(todayIso());
  const [data, setData] = useState<WalletDayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Transaction form state
  const [selectedWalletId, setSelectedWalletId] = useState<number>(0);
  const [txType, setTxType] = useState<WalletTxType>('send_to_customer');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [employeeId, setEmployeeId] = useState<string>(employees[0] ? String(employees[0].id) : '');
  const [note, setNote] = useState('');

  // Opening / Closing modal
  const [editingOpening, setEditingOpening] = useState<WalletSummaryRow | null>(null);
  const [openBalanceInput, setOpenBalanceInput] = useState('');
  const [openCashInput, setOpenCashInput] = useState('');
  const [actualCloseInput, setActualCloseInput] = useState('');
  const [openNotesInput, setOpenNotesInput] = useState('');
  const [savingOpening, setSavingOpening] = useState(false);

  // Add wallet modal
  const [showAddWallet, setShowAddWallet] = useState(false);
  const [newWalletName, setNewWalletName] = useState('');
  const [newWalletProvider, setNewWalletProvider] = useState<WalletProvider>('vodafone_cash');
  const [newWalletNumber, setNewWalletNumber] = useState('');

  const loadDay = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<WalletDayResponse>(`/api/wallets/day?date=${date}`);
      setData(res);
      if (res.accounts.length > 0) {
        setSelectedWalletId((cur) =>
          res.accounts.some((a) => a.id === cur) ? cur : res.accounts[0].id,
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحميل بيانات المحافظ.', 'error');
    } finally {
      setLoading(false);
    }
  }, [date, notify]);

  useEffect(() => {
    void loadDay();
  }, [loadDay]);

  const openOpeningModal = (row: WalletSummaryRow) => {
    setEditingOpening(row);
    setOpenBalanceInput(String(row.openingBalance));
    setOpenCashInput(String(row.openingCashDrawer));
    setActualCloseInput(row.actualClosingBalance !== null ? String(row.actualClosingBalance) : '');
    setOpenNotesInput(row.openingNotes || '');
  };

  const handleSaveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingOpening) return;
    setSavingOpening(true);
    try {
      await apiPut('/api/wallets/opening', {
        walletId: editingOpening.wallet.id,
        businessDate: date,
        openingBalance: Number(openBalanceInput) || 0,
        openingCashDrawer: Number(openCashInput) || 0,
        actualClosingBalance: actualCloseInput.trim() === '' ? null : Number(actualCloseInput),
        notes: openNotesInput.trim(),
      });
      notify(`تم حفظ رصيد ${editingOpening.wallet.name} بنجاح.`);
      setEditingOpening(null);
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ الرصيد.', 'error');
    } finally {
      setSavingOpening(false);
    }
  };

  const handleAddTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWalletId) {
      notify('اختر المحفظة أولاً.', 'error');
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      notify('أدخل مبلغاً صحيحاً أكبر من صفر.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await apiPost('/api/wallets/transactions', {
        walletId: selectedWalletId,
        businessDate: date,
        txType,
        amount: amt,
        fee: Number(fee) || 0,
        counterparty: counterparty.trim(),
        employeeId: employeeId ? Number(employeeId) : null,
        note: note.trim(),
      });
      setAmount('');
      setFee('');
      setCounterparty('');
      setNote('');
      notify(`تم تسجيل عملية ${TX_TYPE_META[txType].short} بنجاح.`);
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل العملية.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTx = async (id: number) => {
    try {
      await apiDelete(`/api/wallets/transactions/${id}`);
      notify('تم حذف العملية.');
      await loadDay();
    } catch {
      notify('تعذر حذف العملية.', 'error');
    }
  };

  const handleAddWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWalletName.trim()) {
      notify('أدخل اسم المحفظة.', 'error');
      return;
    }
    try {
      await apiPost('/api/wallets/accounts', {
        name: newWalletName.trim(),
        provider: newWalletProvider,
        accountNumber: newWalletNumber.trim(),
      });
      setShowAddWallet(false);
      setNewWalletName('');
      setNewWalletNumber('');
      notify('تمت إضافة المحفظة بنجاح.');
      await loadDay();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر إضافة المحفظة.', 'error');
    }
  };

  const handleExportExcel = () => {
    if (!data) return;
    exportToExcel(
      `تحويلات-المحافظ-${date}`,
      'العمليات',
      data.transactions.map((t) => ({
        المحفظة: t.walletName,
        النوع: TX_TYPE_META[t.txType]?.label ?? t.txType,
        المبلغ: Number(t.amount),
        العمولة: Number(t.fee),
        'الرقم / الحساب': t.counterparty,
        الموظف: t.employeeName,
        ملاحظة: t.note,
        الوقت: fmtDateTime(t.createdAt),
      })),
    );
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Header Toolbar */}
      <div className="bg-[#0B192C] text-white rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#1D63DC] flex items-center justify-center shrink-0">
            <Wallet className="w-6 h-6 text-white" />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              المحافظ والتحويلات (فودافون كاش وإنستاباي)
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              سجّل رصيد بداية اليوم، نفّذ عمليات السحب والإيداع والتحويل لحظياً، وجرّد آخر اليوم مع تقارير العمولات.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 bg-white/10 rounded-xl px-3 h-10 border border-white/15">
            <Calendar className="w-4 h-4 text-blue-300" />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-transparent text-white text-xs font-mono font-bold focus:outline-none [color-scheme:dark]"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowAddWallet(true)}
            className="h-10 px-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            محفظة جديدة
          </button>
          <button
            type="button"
            onClick={() => onOpenDailyClosure(date)}
            className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-4 h-4" />
            فاتورة تقفيل اليوم
          </button>
        </div>
      </div>

      {/* Wallet Cards (Opening / Live Balance / End-of-Day Reconciliation) */}
      {loading && !data ? (
        <div className="py-12 flex items-center justify-center gap-2 text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#1D63DC]" />
          <span className="font-semibold text-sm">جاري تحميل أرصدة المحافظ...</span>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {data?.summaries.map((row) => (
              <div
                key={row.wallet.id}
                className={`rounded-2xl border p-4 sm:p-5 space-y-3 bg-white ${
                  PROVIDER_STYLES[row.wallet.provider] ?? 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-extrabold text-base text-[#0B192C] truncate">
                      {row.wallet.name}
                    </h3>
                    <p className="text-[11px] text-slate-500 font-mono" dir="ltr">
                      {row.wallet.accountNumber || PROVIDER_LABELS[row.wallet.provider]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openOpeningModal(row)}
                    className={`h-8 px-3 rounded-lg text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                      row.hasOpening
                        ? 'bg-[#0B192C] hover:bg-[#132945] text-white'
                        : 'bg-amber-500 hover:bg-amber-600 text-white'
                    }`}
                  >
                    {row.hasOpening ? 'تعديل / جرد اليوم' : 'ضع رصيد البداية'}
                  </button>
                </div>

                {/* Main Live Balance */}
                <div className="bg-white rounded-xl border border-slate-200/80 p-3 flex items-center justify-between">
                  <div>
                    <p className="text-[11px] text-slate-500 font-semibold">الرصيد المتوقع بالمحفظة الآن</p>
                    <p className="font-mono font-extrabold text-xl text-[#0B192C] tabular-nums mt-0.5">
                      {fmtMoney(row.expectedWalletBalance, settings.currency)}
                    </p>
                  </div>
                  <div className="text-left">
                    <p className="text-[10px] text-slate-500">رصيد البداية</p>
                    <p className="font-mono font-bold text-xs text-slate-700 tabular-nums">
                      {fmtMoney(row.openingBalance, settings.currency)}
                    </p>
                  </div>
                </div>

                {/* Compact Flow Stats */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-white/90 rounded-lg border border-slate-200/70 p-2">
                    <p className="text-[10px] text-rose-600 font-bold">تحويل لعميل</p>
                    <p className="font-mono text-xs font-extrabold text-slate-800 tabular-nums mt-0.5">
                      {Number(row.sentToCustomer).toLocaleString('en-US')}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-lg border border-slate-200/70 p-2">
                    <p className="text-[10px] text-emerald-700 font-bold">سحب من عميل</p>
                    <p className="font-mono text-xs font-extrabold text-slate-800 tabular-nums mt-0.5">
                      {Number(row.receivedFromCustomer).toLocaleString('en-US')}
                    </p>
                  </div>
                  <div className="bg-white/90 rounded-lg border border-slate-200/70 p-2">
                    <p className="text-[10px] text-[#1D63DC] font-bold">عمولة المحل</p>
                    <p className="font-mono text-xs font-extrabold text-[#1D63DC] tabular-nums mt-0.5">
                      {Number(row.totalFees).toLocaleString('en-US')}
                    </p>
                  </div>
                </div>

                {/* Cash Drawer Impact & Reconciliation */}
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-200/70">
                  <span className="text-slate-600 flex items-center gap-1">
                    <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                    صافي كاش الدرج:
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900">
                    {fmtMoney(row.expectedCashDrawer, settings.currency)}
                  </span>
                </div>

                {row.discrepancy !== null && (
                  <div
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold flex items-center justify-between ${
                      row.discrepancy === 0
                        ? 'bg-emerald-100 text-emerald-900'
                        : row.discrepancy > 0
                        ? 'bg-blue-100 text-blue-900'
                        : 'bg-rose-100 text-rose-900'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      {row.discrepancy === 0 ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5" />
                      )}
                      {row.discrepancy === 0
                        ? 'الجرد مطابق تماماً'
                        : row.discrepancy > 0
                        ? 'زيادة في المحفظة'
                        : 'عجز في المحفظة'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {row.discrepancy === 0 ? '0' : fmtMoney(row.discrepancy, settings.currency)}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Totals Summary Strip */}
          {data && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white rounded-xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">إجمالي أرصدة المحافظ المتوقعة</p>
                <p className="font-mono font-extrabold text-lg text-[#0B192C] tabular-nums mt-0.5">
                  {fmtMoney(data.totals.totalExpectedBalance, settings.currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">إجمالي التحويلات للعملاء</p>
                <p className="font-mono font-extrabold text-lg text-rose-700 tabular-nums mt-0.5">
                  {fmtMoney(data.totals.totalSentToCustomer, settings.currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">إجمالي السحب / الاستلام</p>
                <p className="font-mono font-extrabold text-lg text-emerald-700 tabular-nums mt-0.5">
                  {fmtMoney(data.totals.totalReceivedFromCustomer, settings.currency)}
                </p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3.5">
                <p className="text-[11px] font-semibold text-slate-500">صافي أرباح العمولات اليوم</p>
                <p className="font-mono font-extrabold text-lg text-[#1D63DC] tabular-nums mt-0.5">
                  {fmtMoney(data.totals.totalFees, settings.currency)}
                </p>
              </div>
            </div>
          )}

          {/* New Operation Form + Today's Transactions Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Operation Entry Form */}
            <form
              onSubmit={handleAddTx}
              className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
            >
              <h3 className="font-extrabold text-sm text-[#0B192C]">تسجيل عملية تحويل / سحب / إيداع</h3>

              {/* 4-button type selector */}
              <div className="grid grid-cols-2 gap-2">
                {(['send_to_customer', 'receive_from_customer', 'topup', 'withdraw_owner'] as WalletTxType[]).map(
                  (t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTxType(t)}
                      className={`h-10 px-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                        txType === t
                          ? TX_TYPE_META[t].color
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {TX_TYPE_META[t].short}
                    </button>
                  ),
                )}
              </div>
              <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 leading-relaxed">
                {TX_TYPE_META[txType].hint}
              </p>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">المحفظة *</label>
                <select
                  value={selectedWalletId}
                  onChange={(e) => setSelectedWalletId(Number(e.target.value))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-bold text-[#0B192C]"
                >
                  {data?.accounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} {acc.accountNumber ? `(${acc.accountNumber})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">المبلغ ({settings.currency}) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    dir="ltr"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="1000"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">عمولة المحل ({settings.currency})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={fee}
                    onChange={(e) => setFee(e.target.value)}
                    placeholder="10"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">
                  رقم الموبايل / عنوان إنستاباي (اختياري)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={counterparty}
                  onChange={(e) => setCounterparty(e.target.value)}
                  placeholder="010... أو user@instapay"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">الموظف</label>
                  <select
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold"
                  >
                    <option value="">— غير محدد —</option>
                    {employees.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">ملاحظة</label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="اختياري..."
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-xs"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-blue-400" />}
                حفظ العملية
              </button>
            </form>

            {/* Transactions History */}
            <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-sm text-[#0B192C]">
                    حركات المحافظ بتاريخ {date} ({data?.transactions.length ?? 0})
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadDay()}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    تحديث
                  </button>
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    disabled={!data || data.transactions.length === 0}
                    className="h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Excel
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 text-right">المحفظة</th>
                      <th className="py-2.5 px-3 text-right">نوع العملية</th>
                      <th className="py-2.5 px-3 text-left">المبلغ</th>
                      <th className="py-2.5 px-3 text-left">العمولة</th>
                      <th className="py-2.5 px-3 text-right">الرقم / الحساب</th>
                      <th className="py-2.5 px-3 text-right">الوقت</th>
                      <th className="py-2.5 px-3 text-center">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {!data || data.transactions.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-400">
                          لا توجد عمليات تحويل أو سحب مسجلة في هذا اليوم بعد.
                        </td>
                      </tr>
                    ) : (
                      data.transactions.map((tx) => {
                        const isOut = tx.txType === 'send_to_customer' || tx.txType === 'withdraw_owner';
                        return (
                          <tr key={tx.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                              {tx.walletName}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  isOut ? 'text-rose-700' : 'text-emerald-700'
                                }`}
                              >
                                {isOut ? (
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                ) : (
                                  <ArrowDownLeft className="w-3.5 h-3.5" />
                                )}
                                {TX_TYPE_META[tx.txType]?.short ?? tx.txType}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-left font-mono font-bold tabular-nums">
                              {fmtMoney(tx.amount, settings.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-left font-mono font-bold text-[#1D63DC] tabular-nums">
                              {Number(tx.fee) > 0 ? fmtMoney(tx.fee, settings.currency) : '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-600" dir="ltr">
                              {tx.counterparty || tx.note || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">
                              {fmtDateTime(tx.createdAt)}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={() => void handleDeleteTx(tx.id)}
                                className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                                title="حذف العملية"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Opening / Closing Balance Modal */}
      {editingOpening && (
        <div className="fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveOpening}
            className="bg-white rounded-2xl w-full max-w-md overflow-hidden shadow-2xl border border-slate-200"
          >
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">
                رصيد وجرد {editingOpening.wallet.name} ({date})
              </h3>
              <button type="button" onClick={() => setEditingOpening(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  الرصيد داخل المحفظة أول اليوم ({settings.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  dir="ltr"
                  value={openBalanceInput}
                  onChange={(e) => setOpenBalanceInput(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-base focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  الكاش المخصص في الدرج للتحويلات أول اليوم ({settings.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  dir="ltr"
                  value={openCashInput}
                  onChange={(e) => setOpenCashInput(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-slate-300 font-mono font-bold text-base focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
                />
              </div>
              <div className="pt-2 border-t border-slate-100">
                <label className="text-xs font-bold text-emerald-800 block mb-1">
                  الرصيد الفعلي في المحفظة آخر اليوم — للجرد (اختياري)
                </label>
                <p className="text-[11px] text-slate-500 mb-1.5">
                  المتوقع حسب العمليات: <strong className="font-mono">{fmtMoney(editingOpening.expectedWalletBalance, settings.currency)}</strong>
                </p>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  dir="ltr"
                  value={actualCloseInput}
                  onChange={(e) => setActualCloseInput(e.target.value)}
                  placeholder="اتركه فارغاً قبل نهاية اليوم"
                  className="w-full h-11 px-3 rounded-xl border border-emerald-300 bg-emerald-50/40 font-mono font-bold text-base focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600 block mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={openNotesInput}
                  onChange={(e) => setOpenNotesInput(e.target.value)}
                  placeholder="ملاحظة عن اليوم أو الجرد..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={savingOpening}
                className="w-full h-11 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                {savingOpening ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                حفظ الرصيد والجرد
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add New Wallet Account Modal */}
      {showAddWallet && (
        <div className="fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAddWallet}
            className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl border border-slate-200"
          >
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <h3 className="font-bold text-sm">إضافة خط / محفظة جديدة</h3>
              <button type="button" onClick={() => setShowAddWallet(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-3.5">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">نوع الخدمة</label>
                <select
                  value={newWalletProvider}
                  onChange={(e) => {
                    const p = e.target.value as WalletProvider;
                    setNewWalletProvider(p);
                    if (!newWalletName.trim()) setNewWalletName(PROVIDER_LABELS[p]);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm font-semibold"
                >
                  {(Object.keys(PROVIDER_LABELS) as WalletProvider[]).map((k) => (
                    <option key={k} value={k}>
                      {PROVIDER_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">اسم المحفظة *</label>
                <input
                  type="text"
                  required
                  value={newWalletName}
                  onChange={(e) => setNewWalletName(e.target.value)}
                  placeholder="مثلاً: فودافون كاش خط 2"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">رقم الخط / عنوان إنستاباي</label>
                <input
                  type="text"
                  dir="ltr"
                  value={newWalletNumber}
                  onChange={(e) => setNewWalletNumber(e.target.value)}
                  placeholder="010... أو shop@instapay"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                />
              </div>
              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-bold text-sm cursor-pointer"
              >
                إضافة المحفظة
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
