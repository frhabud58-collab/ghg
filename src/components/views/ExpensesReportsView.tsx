import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Plus, Printer, Trash2, Loader2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost, currentMonthIso, exportToExcel, fmtMoney, todayIso } from '../../lib/api.ts';
import { EXPENSE_CATEGORIES, PAYMENT_METHOD_LABELS, REPAIR_STATUS_LABELS } from '../../shared/constants.ts';
import type {
  Customer,
  Expense,
  PrintingService,
  Product,
  RepairTicket,
  Sale,
  StoreSettings,
} from '../../types/erp.ts';

interface ExpensesReportsViewProps {
  initialSection: 'expenses' | 'reports';
  expenses: Expense[];
  sales: Sale[];
  products: Product[];
  customers: Customer[];
  repairs: RepairTicket[];
  printing: PrintingService[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

interface FinancialReport {
  month: string;
  salesRevenue: number;
  salesGrossProfit: number;
  commissionsTotal: number;
  printingRevenue: number;
  printingProfit: number;
  repairsRevenue: number;
  repairsProfit: number;
  totalExpenses: number;
  totalRevenue: number;
  totalGrossProfit: number;
  netProfit: number;
}

export function ExpensesReportsView({
  initialSection,
  expenses,
  sales,
  products,
  customers,
  repairs,
  printing,
  settings,
  onRefresh,
  notify,
}: ExpensesReportsViewProps) {
  const [section, setSection] = useState(initialSection);
  const [month, setMonth] = useState(currentMonthIso());
  const [financial, setFinancial] = useState<FinancialReport | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    category: EXPENSE_CATEGORIES[0] as string,
    title: '',
    amount: '',
    expenseDate: todayIso(),
    note: '',
  });

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadFinancial = async () => {
    try {
      const res = await apiGet<FinancialReport>(`/api/reports/financial?month=${month}`);
      setFinancial(res);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    loadFinancial();
  }, [month, expenses.length, sales.length]);

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPost('/api/expenses', {
        ...form,
        amount: Number(form.amount) || 0,
      });
      setForm({ category: EXPENSE_CATEGORIES[0], title: '', amount: '', expenseDate: todayIso(), note: '' });
      notify('تم تسجيل المصروف.');
      onRefresh();
      loadFinancial();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل المصروف.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiDelete(`/api/expenses/${id}`);
      notify('تم حذف المصروف.');
      onRefresh();
      loadFinancial();
    } catch {
      notify('تعذر الحذف.', 'error');
    }
  };

  const monthExpenses = expenses.filter((e) => e.expenseDate.startsWith(month));

  const exportReports = [
    {
      title: 'تقرير المبيعات اليومية',
      onClick: () =>
        exportToExcel(
          `sales-daily-${todayIso()}`,
          'المبيعات اليومية',
          sales
            .filter((s) => s.createdAt.startsWith(todayIso()))
            .map((s) => ({
              رقم_الفاتورة: s.invoiceNumber,
              الموظف: s.employeeName,
              العميل: s.customerName,
              الإجمالي: Number(s.total),
              الربح: Number(s.profitTotal),
              العمولة: Number(s.commissionTotal),
              طريقة_الدفع: PAYMENT_METHOD_LABELS[s.paymentMethod] ?? s.paymentMethod,
            })),
        ),
    },
    {
      title: 'تقرير المبيعات الشهرية',
      onClick: () =>
        exportToExcel(
          `sales-month-${month}`,
          'المبيعات الشهرية',
          sales
            .filter((s) => s.createdAt.startsWith(month))
            .map((s) => ({
              رقم_الفاتورة: s.invoiceNumber,
              التاريخ: s.createdAt.slice(0, 10),
              الموظف: s.employeeName,
              العميل: s.customerName,
              الإجمالي: Number(s.total),
              الربح: Number(s.profitTotal),
              العمولة: Number(s.commissionTotal),
              الحالة: s.status,
            })),
        ),
    },
    {
      title: 'تقرير المخزون والكميات',
      onClick: () =>
        exportToExcel(
          `inventory-${todayIso()}`,
          'المخزون',
          products.map((p) => ({
            الاسم: p.name,
            الماركة: p.brand,
            الموديل: p.model,
            القسم: p.category,
            الباركود: p.barcode,
            سعر_الشراء: Number(p.costPrice),
            سعر_البيع: Number(p.salePrice),
            الكمية: p.quantity,
            المكان: p.storageLocation,
          })),
        ),
    },
    {
      title: 'تقرير المصروفات',
      onClick: () =>
        exportToExcel(
          `expenses-${month}`,
          'المصروفات',
          monthExpenses.map((e) => ({
            التاريخ: e.expenseDate,
            التصنيف: e.category,
            البند: e.title,
            المبلغ: Number(e.amount),
            ملاحظات: e.note,
          })),
        ),
    },
    {
      title: 'تقرير الديون والعملاء',
      onClick: () =>
        exportToExcel(
          `debts-${todayIso()}`,
          'الديون',
          customers.map((c) => ({
            العميل: c.name,
            الهاتف: c.phone,
            إجمالي_المشتريات: Number(c.totalPurchases),
            المستحق: Number(c.balanceDue),
          })),
        ),
    },
    {
      title: 'تقرير الصيانة',
      onClick: () =>
        exportToExcel(
          `repairs-${month}`,
          'الصيانة',
          repairs.map((r) => ({
            التذكرة: r.ticketNumber,
            العميل: r.customerName,
            الهاتف: r.customerPhone,
            الجهاز: `${r.deviceType} ${r.deviceModel}`,
            العطل: r.issueDescription,
            التكلفة: Number(r.repairCost),
            تكلفة_القطع: Number(r.partsCost),
            الفني: r.technicianName,
            الحالة: REPAIR_STATUS_LABELS[r.status] ?? r.status,
          })),
        ),
    },
    {
      title: 'تقرير خدمات الطباعة',
      onClick: () =>
        exportToExcel(
          `printing-${month}`,
          'خدمات الطباعة',
          printing.map((p) => ({
            الخدمة: p.serviceType,
            التفاصيل: p.description,
            الموظف: p.employeeName,
            العدد: p.quantity,
            الإجمالي: Number(p.total),
            الربح: Number(p.profit),
          })),
        ),
    },
    {
      title: 'تقرير الأرباح والخسائر',
      onClick: () =>
        financial
          ? exportToExcel(`profit-loss-${month}`, 'الأرباح والخسائر', [
              { البند: 'إيرادات المبيعات', المبلغ: financial.salesRevenue },
              { البند: 'إيرادات الطباعة', المبلغ: financial.printingRevenue },
              { البند: 'إيرادات الصيانة', المبلغ: financial.repairsRevenue },
              { البند: 'إجمالي الربح قبل المصروفات', المبلغ: financial.totalGrossProfit },
              { البند: 'عمولات الموظفين', المبلغ: -financial.commissionsTotal },
              { البند: 'المصروفات والمرتبات', المبلغ: -financial.totalExpenses },
              { البند: 'صافي الربح الحقيقي', المبلغ: financial.netProfit },
            ])
          : undefined,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button onClick={() => setSection('expenses')} className={`h-9 px-4 rounded-lg text-xs font-semibold cursor-pointer ${section === 'expenses' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600'}`}>
            المصروفات اليومية
          </button>
          <button onClick={() => setSection('reports')} className={`h-9 px-4 rounded-lg text-xs font-semibold cursor-pointer ${section === 'reports' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600'}`}>
            الأرباح والتقارير والتصدير
          </button>
        </div>

        <div className="flex items-center gap-2">
          <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 bg-white font-mono text-xs" />
          <button onClick={() => window.print()} className="h-9 px-3.5 rounded-lg bg-[#0B192C] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
            <Printer className="w-4 h-4" /> طباعة PDF
          </button>
        </div>
      </div>

      {/* Profit & Loss Live Banner */}
      {financial && (
        <div className="print-sheet bg-white rounded-2xl border border-slate-200 p-5">
          <h3 className="font-bold text-sm text-[#0B192C] mb-3">
            ملخص الإيرادات والمصروفات وصافي الربح الحقيقي ({month})
          </h3>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-100">
              <span className="text-slate-500 block">إجمالي الإيرادات</span>
              <strong className="font-mono text-base text-[#0B192C] tabular-nums">
                {fmtMoney(financial.totalRevenue, settings.currency)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-100">
              <span className="text-blue-700 block">ربح المبيعات + الطباعة + الصيانة</span>
              <strong className="font-mono text-base text-[#1D63DC] tabular-nums">
                {fmtMoney(financial.totalGrossProfit, settings.currency)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-100">
              <span className="text-amber-700 block">عمولات الموظفين</span>
              <strong className="font-mono text-base text-amber-800 tabular-nums">
                {fmtMoney(financial.commissionsTotal, settings.currency)}
              </strong>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-100">
              <span className="text-rose-700 block">المصروفات والمرتبات</span>
              <strong className="font-mono text-base text-rose-800 tabular-nums">
                {fmtMoney(financial.totalExpenses, settings.currency)}
              </strong>
            </div>
            <div className={`p-3 rounded-xl border ${financial.netProfit >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
              <span className={`${financial.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'} block font-bold`}>صافي الربح الحقيقي</span>
              <strong className={`font-mono text-lg font-extrabold tabular-nums ${financial.netProfit >= 0 ? 'text-emerald-800' : 'text-rose-800'}`}>
                {fmtMoney(financial.netProfit, settings.currency)}
              </strong>
            </div>
          </div>
        </div>
      )}

      {section === 'expenses' ? (
        <div className="space-y-4">
          <form onSubmit={handleAddExpense} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 no-print">
            <h3 className="font-bold text-sm text-[#0B192C]">تسجيل مصروف جديد</h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-xs">
                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input required placeholder="بيان المصروف *" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-10 px-3 rounded-lg border border-slate-300 text-xs sm:col-span-2" />
              <input required type="number" step="0.01" placeholder="المبلغ" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className="h-10 px-3 rounded-lg border border-slate-300 font-mono text-xs" />
              <button type="submit" disabled={saving} className="h-10 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                تسجيل
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} className="h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs" />
              <input placeholder="ملاحظات اختيارية" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="h-9 px-3 rounded-lg border border-slate-200 text-xs sm:col-span-2" />
            </div>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">التاريخ</th>
                    <th className="py-3 px-4 text-right">التصنيف</th>
                    <th className="py-3 px-4 text-right">البيان</th>
                    <th className="py-3 px-4 text-left">المبلغ</th>
                    <th className="py-3 px-4 text-right">ملاحظات</th>
                    <th className="py-3 px-4 text-center no-print">حذف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthExpenses.length === 0 ? (
                    <tr><td colSpan={6} className="py-10 text-center text-slate-400">لا توجد مصروفات مسجلة لهذا الشهر.</td></tr>
                  ) : (
                    monthExpenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-3 px-4 font-mono tabular-nums">{ex.expenseDate}</td>
                        <td className="py-3 px-4 text-slate-600">{ex.category}</td>
                        <td className="py-3 px-4 font-bold text-slate-900">{ex.title}</td>
                        <td className="py-3 px-4 text-left font-mono font-bold text-rose-700 tabular-nums">{fmtMoney(ex.amount, settings.currency)}</td>
                        <td className="py-3 px-4 text-slate-500">{ex.note || '—'}</td>
                        <td className="py-3 px-4 text-center no-print">
                          <button onClick={() => handleDelete(ex.id)} className="p-1.5 rounded hover:bg-rose-50 text-rose-600 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* Exportable Reports Grid */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
          {exportReports.map((r) => (
            <button
              key={r.title}
              onClick={r.onClick}
              className="bg-white hover:border-[#1D63DC] border border-slate-200 rounded-2xl p-4 text-right flex flex-col justify-between gap-3 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <FileSpreadsheet className="w-6 h-6 text-emerald-700" />
                <Download className="w-4 h-4 text-slate-400" />
              </div>
              <div>
                <p className="font-bold text-sm text-[#0B192C]">{r.title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">تصدير Excel (.xlsx) فوري</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
