import { useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import {
  AlertTriangle,
  Archive,
  ArrowUpLeft,
  Banknote,
  CalendarCheck2,
  Loader2,
  Package,
  RotateCcw,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { apiGet, apiPost, fmtMoney, todayIso } from '../../lib/api.ts';
import type { ActiveTab, AuthUser, StoreSettings } from '../../types/erp.ts';

interface DashboardPayload {
  kpis: {
    todaySales: number;
    todayNetProfit?: number;
    weekSales: number;
    monthSales: number;
    monthSalesProfit: number;
    monthPrintingProfit: number;
    monthRepairProfit: number;
    monthCommissions: number;
    totalExpenses: number;
    netProfit: number;
    productsCount: number;
    lowStockCount: number;
    salesCountMonth: number;
    salesCountToday: number;
    customersCount: number;
    employeesCount: number;
    totalCustomerDebts: number;
    totalSupplierDebts: number;
    pendingRepairsCount: number;
    readyRepairsCount: number;
  };
  monthlyArchive?: {
    month: string;
    daysCount: number;
    totalRevenue: number;
    totalNetProfit: number;
    recentDays: {
      id: number;
      businessDate: string;
      salesCount: number;
      grossRevenue: number;
      expensesTotal: number;
      netProfit: number;
      closedAt: string;
    }[];
  };
  lowStockProducts: { id: number; name: string; quantity: number; minStock: number; barcode: string }[];
  topProducts: { name: string; qty: number; revenue: number; profit: number }[];
  stagnantProducts: { id: number; name: string; quantity: number; stockValue: number }[];
  employeePerformance: {
    employeeId: number;
    name: string;
    jobTitle: string;
    salesCountMonth: number;
    totalSalesMonth: number;
    totalProfitMonth: number;
    totalCommissionMonth: number;
    totalSalesToday: number;
    salesCountToday: number;
  }[];
  chartData: { label: string; sales: number; profit: number; expenses: number }[];
  inventoryValue: number;
}

interface DashboardViewProps {
  user?: AuthUser | null;
  settings: StoreSettings;
  refreshKey: number;
  onNavigate: (tab: ActiveTab) => void;
  onRefresh?: () => void;
  notify?: (msg: string, type?: 'success' | 'error') => void;
}

export function DashboardView({
  user,
  settings,
  refreshKey,
  onNavigate,
  onRefresh,
  notify,
}: DashboardViewProps) {
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('month');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);

  // Close Day Modal
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeNotes, setCloseNotes] = useState('');
  const [closingDay, setClosingDay] = useState(false);

  // Reset System Modal
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetClearProducts, setResetClearProducts] = useState(true);
  const [resetClearArchive, setResetClearArchive] = useState(true);
  const [resetting, setResetting] = useState(false);

  const canReset = user?.role === 'owner' || Boolean(user?.permissionsJson?.settings);
  const canCloseDay = user?.role === 'owner' || Boolean(user?.permissionsJson?.pos || user?.permissionsJson?.reports);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiGet<DashboardPayload>(`/api/dashboard?period=${period}`)
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [period, refreshKey]);

  const handleCloseDay = async () => {
    setClosingDay(true);
    try {
      const today = todayIso();
      await apiPost('/api/daily-closures/close', {
        date: today,
        notes: closeNotes,
        allowEmpty: false,
      });
      setCloseModalOpen(false);
      setCloseNotes('');
      notify?.(`تم تقفيل يوم ${today} وحفظ الأرباح في سجل الأرباح الشهرية وتصفير عداد اليوم.`);
      onRefresh?.();
    } catch (err) {
      notify?.(err instanceof Error ? err.message : 'تعذر تقفيل اليوم.', 'error');
    } finally {
      setClosingDay(false);
    }
  };

  const handleResetDashboard = async () => {
    setResetting(true);
    try {
      const res = await apiPost<{ message?: string }>('/api/admin/reset-dashboard', {
        clearProducts: resetClearProducts,
        clearArchive: resetClearArchive,
      });
      setResetModalOpen(false);
      notify?.(res.message || 'تم تصفير النظام بنجاح.');
      onRefresh?.();
    } catch (err) {
      notify?.(err instanceof Error ? err.message : 'تعذر تصفير النظام.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const k = data?.kpis;
  const archive = data?.monthlyArchive;
  const cur = settings.currency;

  const statCards = [
    {
      label: 'مبيعات اليوم',
      value: fmtMoney(k?.todaySales ?? 0, cur),
      sub: `${k?.salesCountToday ?? 0} عملية اليوم · صافي ربح اليوم: ${fmtMoney(k?.todayNetProfit ?? 0, cur)}`,
      icon: ShoppingBag,
      accent: 'text-[#1D63DC] bg-blue-50',
    },
    {
      label: 'مبيعات الشهر',
      value: fmtMoney(k?.monthSales ?? 0, cur),
      sub: `${k?.salesCountMonth ?? 0} فاتورة (شاملة الأيام المقفلة)`,
      icon: TrendingUp,
      accent: 'text-[#0B192C] bg-slate-100',
    },
    {
      label: 'صافي أرباح الشهر',
      value: fmtMoney(k?.netProfit ?? 0, cur),
      sub: 'بعد خصم التكلفة والمصروفات والعمولات',
      icon: Banknote,
      accent: (k?.netProfit ?? 0) >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50',
    },
    {
      label: 'إجمالي المصروفات',
      value: fmtMoney(k?.totalExpenses ?? 0, cur),
      sub: `العمولات: ${fmtMoney(k?.monthCommissions ?? 0, cur)}`,
      icon: Wallet,
      accent: 'text-amber-700 bg-amber-50',
    },
    {
      label: 'عدد المنتجات',
      value: String(k?.productsCount ?? 0),
      sub: `قيمة المخزون: ${fmtMoney(data?.inventoryValue ?? 0, cur)}`,
      icon: Package,
      accent: 'text-slate-700 bg-slate-100',
    },
    {
      label: 'قاربت على النفاد',
      value: String(k?.lowStockCount ?? 0),
      sub: 'تحتاج إعادة تعبئة قريباً',
      icon: AlertTriangle,
      accent: (k?.lowStockCount ?? 0) > 0 ? 'text-rose-700 bg-rose-50' : 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'الديون المستحقة',
      value: fmtMoney(k?.totalCustomerDebts ?? 0, cur),
      sub: `${k?.customersCount ?? 0} عميل · للموردين: ${fmtMoney(k?.totalSupplierDebts ?? 0, cur)}`,
      icon: Users,
      accent: 'text-sky-700 bg-sky-50',
    },
    {
      label: 'أجهزة الصيانة',
      value: String(k?.pendingRepairsCount ?? 0),
      sub: `${k?.readyRepairsCount ?? 0} جاهز للتسليم · ${k?.employeesCount ?? 0} موظف`,
      icon: Wrench,
      accent: 'text-[#0B192C] bg-slate-100',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Period Selector & Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-[#0B192C]">الملخص التنفيذي والمالي</h2>
          <p className="text-xs text-slate-500">
            أرقام حقيقية محدثة مباشرة — استخدم «تقفيل اليوم» لحفظ أرباح اليوم في السجل الشهري وبدء يوم جديد
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
            {[
              { id: 'day', label: 'اليوم' },
              { id: 'week', label: 'أسبوع' },
              { id: 'month', label: 'شهر' },
            ].map((p) => (
              <button
                key={p.id}
                onClick={() => setPeriod(p.id as typeof period)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  period === p.id ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {canCloseDay && (
            <button
              type="button"
              onClick={() => setCloseModalOpen(true)}
              className="h-10 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CalendarCheck2 className="w-4 h-4" />
              تقفيل اليوم
            </button>
          )}

          {canReset && (
            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="h-10 px-3.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              تصفير النظام
            </button>
          )}

          <button
            onClick={() => onNavigate('pos')}
            className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            فتح الكاشير
            <ArrowUpLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {statCards.map((c) => {
          const Icon = c.icon;
          return (
            <div
              key={c.label}
              className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col justify-between gap-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">{c.label}</span>
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${c.accent}`}>
                  <Icon className="w-4.5 h-4.5" />
                </div>
              </div>
              <div>
                <p
                  className={`font-mono text-xl font-extrabold text-[#0B192C] tabular-nums ${
                    loading ? 'opacity-50' : ''
                  }`}
                >
                  {c.value}
                </p>
                <p className="text-[11px] text-slate-500 mt-1">{c.sub}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Monthly Profit Archive Preview Card */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#0B192C] text-white flex items-center justify-center">
              <Archive className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="font-extrabold text-sm text-[#0B192C]">
                سجل الأرباح الشهرية المحفوظة ({archive?.month || todayIso().slice(0, 7)}) — يوم بيوم
              </h3>
              <p className="text-[11px] text-slate-500">
                {archive?.daysCount ?? 0} يوم مقفّل · إجمالي المبيعات المحفوظة:{' '}
                <strong className="font-mono text-[#0B192C]">
                  {fmtMoney(archive?.totalRevenue ?? 0, cur)}
                </strong>{' '}
                · صافي الأرباح المحفوظة:{' '}
                <strong className="font-mono text-emerald-700">
                  {fmtMoney(archive?.totalNetProfit ?? 0, cur)}
                </strong>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('daily-closure')}
            className="h-9 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B192C] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            عرض السجل الكامل وتقفيل اليوم
            <ArrowUpLeft className="w-3.5 h-3.5" />
          </button>
        </div>

        {(archive?.recentDays ?? []).length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">
            لا توجد أيام مقفّلة بعد في هذا الشهر. عند الضغط على «تقفيل اليوم» يُحفظ صافي ربح اليوم هنا تلقائياً ويُصفّر عداد اليوم.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 text-right font-semibold">التاريخ</th>
                  <th className="py-2.5 px-3 text-center font-semibold">الفواتير</th>
                  <th className="py-2.5 px-3 text-left font-semibold">إجمالي المبيعات</th>
                  <th className="py-2.5 px-3 text-left font-semibold">المصروفات</th>
                  <th className="py-2.5 px-3 text-left font-semibold">صافي الربح المحفوظ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {archive?.recentDays.map((day) => (
                  <tr key={day.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 font-mono font-bold text-[#0B192C] tabular-nums">
                      {day.businessDate}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-600">
                      {day.salesCount}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono font-semibold tabular-nums text-slate-800">
                      {fmtMoney(day.grossRevenue, cur)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono tabular-nums text-rose-700">
                      {fmtMoney(day.expensesTotal, cur)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono font-extrabold tabular-nums text-emerald-700">
                      {fmtMoney(day.netProfit, cur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-[#0B192C]">المبيعات والأرباح والمصروفات</h3>
            <div className="flex items-center gap-4 text-[11px] text-slate-500">
              <span>المبيعات (أزرق)</span>
              <span>الربح (أخضر)</span>
              <span>المصروفات (أحمر)</span>
            </div>
          </div>
          <div className="h-[260px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <AreaChart data={data?.chartData ?? []}>
                <defs>
                  <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1D63DC" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#1D63DC" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Area type="monotone" dataKey="sales" name="المبيعات" stroke="#1D63DC" strokeWidth={2.5} fill="url(#salesGrad)" />
                <Area type="monotone" dataKey="profit" name="الربح" stroke="#15803D" strokeWidth={2} fill="transparent" />
                <Area type="monotone" dataKey="expenses" name="المصروفات" stroke="#DC2626" strokeWidth={1.8} fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Employee Performance Bar Chart */}
        <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-sm text-[#0B192C]">أداء الموظفين (الشهر)</h3>
            <button
              onClick={() => onNavigate('commissions')}
              className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
            >
              التفاصيل
            </button>
          </div>
          {(data?.employeePerformance ?? []).length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
              أضف موظفين لعرض مقارنة المبيعات
            </div>
          ) : (
            <div className="h-[260px] w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <BarChart data={data?.employeePerformance ?? []} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis dataKey="name" type="category" width={85} tick={{ fontSize: 11, fill: '#0B192C' }} axisLine={false} tickLine={false} />
                  <Tooltip />
                  <Bar dataKey="totalSalesMonth" name="مبيعات الشهر" fill="#0B192C" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Operational Tables */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Top Products */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <h3 className="font-bold text-sm text-[#0B192C] mb-3">الأكثر مبيعاً</h3>
          {(data?.topProducts ?? []).length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">لا توجد مبيعات مسجلة بعد.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data?.topProducts.map((p, i) => (
                <div key={p.name} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <span className="truncate font-semibold text-slate-800">
                    {i + 1}. {p.name}
                  </span>
                  <span className="font-mono text-slate-600 shrink-0 tabular-nums">
                    {p.qty} قطعة · {fmtMoney(p.revenue, cur)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Low Stock Alert */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm text-[#0B192C]">منتجات قاربت على النفاد</h3>
            <button
              onClick={() => onNavigate('products')}
              className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
            >
              المخزون
            </button>
          </div>
          {(data?.lowStockProducts ?? []).length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">المخزون بحالة ممتازة.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data?.lowStockProducts.map((p) => (
                <div key={p.id} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <span className="truncate font-semibold text-slate-800">{p.name}</span>
                  <span className="font-mono font-bold text-rose-700 shrink-0 tabular-nums">
                    المتبقي {p.quantity} / الحد {p.minStock}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Employee Sales Today */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm text-[#0B192C]">مبيعات الموظفين اليوم</h3>
            <button
              onClick={() => onNavigate('commissions')}
              className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
            >
              العمولات
            </button>
          </div>
          {(data?.employeePerformance ?? []).length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">لا يوجد موظفون مضافون.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {data?.employeePerformance.map((e) => (
                <div key={e.employeeId} className="py-2.5 flex items-center justify-between text-xs gap-2">
                  <div>
                    <p className="font-semibold text-slate-800">{e.name}</p>
                    <p className="text-[11px] text-slate-500">{e.salesCountToday} عملية اليوم</p>
                  </div>
                  <div className="text-left font-mono tabular-nums">
                    <p className="font-bold text-[#0B192C]">{fmtMoney(e.totalSalesToday, cur)}</p>
                    <p className="text-[10px] text-emerald-700">
                      عمولة الشهر: {fmtMoney(e.totalCommissionMonth, cur)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Close Day Confirmation Modal */}
      {closeModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm">تقفيل اليوم وحفظ الربح الشهري</h3>
              </div>
              <button onClick={() => setCloseModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-sm">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-950 space-y-1">
                <p className="font-bold">ماذا سيحدث عند الضغط على «تقفيل اليوم»؟</p>
                <p>1. يُحفظ إجمالي مبيعات وصافي ربح يوم <strong>{todayIso()}</strong> في قسم «سجل الأرباح الشهرية».</p>
                <p>2. تُصفّر أرقام مبيعات وحركات اليوم في لوحة التحكم لتبدأ يوم جديد نظيف من الصفر.</p>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">مبيعات اليوم الحالية</span>
                  <strong className="font-mono text-base text-[#0B192C] tabular-nums">
                    {fmtMoney(k?.todaySales ?? 0, cur)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-emerald-700 block">صافي ربح اليوم</span>
                  <strong className="font-mono text-base text-emerald-800 tabular-nums">
                    {fmtMoney(k?.todayNetProfit ?? 0, cur)}
                  </strong>
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  ملاحظة التقفيل (اختياري)
                </label>
                <input
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="مثال: تم تسليم الدرج بالكامل"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCloseModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleCloseDay()}
                  disabled={closingDay}
                  className="h-10 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  {closingDay && <Loader2 className="w-4 h-4 animate-spin" />}
                  تأكيد تقفيل اليوم وحفظ الربح
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fresh-Start Reset Modal */}
      {resetModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-rose-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-5 h-5 text-rose-200" />
                <h3 className="font-bold text-sm">تصفير النظام (بداية جديدة)</h3>
              </div>
              <button onClick={() => setResetModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                سيتم حذف جميع المبيعات والأرباح والمصروفات وحركات الصيانة والطباعة والمحافظ وفوري الحالية وتصفير الديون ليبدأ النظام كأنه جديد تماماً (مع الاحتفاظ بحسابات الموظفين والإعدادات باسم <strong>موبايل ميدو العبور</strong>).
              </p>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetClearProducts}
                  onChange={(e) => setResetClearProducts(e.target.checked)}
                  className="mt-0.5 accent-rose-600"
                />
                <span>
                  <strong className="text-slate-900 block">حذف جميع المنتجات الحالية أيضاً</strong>
                  <span className="text-slate-500">لتتمكن من إضافة منتجاتك الجديدة من الصفر</span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resetClearArchive}
                  onChange={(e) => setResetClearArchive(e.target.checked)}
                  className="mt-0.5 accent-rose-600"
                />
                <span>
                  <strong className="text-slate-900 block">حذف سجل الأرباح الشهرية القديم (التقفيلات)</strong>
                  <span className="text-slate-500">اجعل الأرشيف يبدأ من الصفر أيضاً</span>
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setResetModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleResetDashboard()}
                  disabled={resetting}
                  className="h-10 px-5 rounded-xl bg-rose-700 hover:bg-rose-600 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  {resetting && <Loader2 className="w-4 h-4 animate-spin" />}
                  تصفير الآن
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
