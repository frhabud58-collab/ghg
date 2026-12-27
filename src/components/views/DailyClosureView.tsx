import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  Calendar,
  CalendarCheck2,
  Eye,
  FileSpreadsheet,
  Loader2,
  MessageCircle,
  Printer,
  RefreshCw,
  Smartphone,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import {
  apiDelete,
  apiGet,
  apiPost,
  currentMonthIso,
  exportToExcel,
  fmtDateTime,
  fmtMoney,
  formatWhatsAppUrl,
  todayIso,
} from '../../lib/api.ts';
import {
  getActiveReceiptPrinter,
  printReceiptViaActiveUsb,
  type PrinterPrefs,
} from '../../lib/hardwarePrinters.ts';
import { PAYMENT_METHOD_LABELS } from '../../shared/constants.ts';
import type {
  AuthUser,
  DailyClosureArchiveRow,
  DailyClosureReport,
  MonthlyClosuresResponse,
  Sale,
  StoreSettings,
} from '../../types/erp.ts';

interface DailyClosureViewProps {
  user?: AuthUser | null;
  initialDate?: string;
  settings: StoreSettings;
  printerPrefs?: PrinterPrefs;
  onRefresh?: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

const TX_LABELS: Record<string, string> = {
  send_to_customer: 'تحويل لعميل',
  receive_from_customer: 'سحب من عميل',
  topup: 'تغذية محفظة',
  withdraw_owner: 'سحب شخصي',
};

const FAWRY_LABELS: Record<string, string> = {
  mobile_balance: 'شحن رصيد',
  electricity: 'شحن كهرباء',
  gas: 'شحن غاز',
  water: 'شحن مياه',
  internet: 'شحن إنترنت',
  other: 'خدمات أخرى',
  topup: 'تغذية الماكينة',
};

export function DailyClosureView({
  user,
  initialDate,
  settings,
  printerPrefs,
  onRefresh,
  notify,
}: DailyClosureViewProps) {
  const [section, setSection] = useState<'today' | 'archive'>('today');
  const [date, setDate] = useState(initialDate || todayIso());
  const [month, setMonth] = useState(currentMonthIso());
  const [size, setSize] = useState<'A4' | '80mm' | '58mm'>('A4');
  const [report, setReport] = useState<DailyClosureReport | null>(null);
  const [archive, setArchive] = useState<MonthlyClosuresResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [usbPrinting, setUsbPrinting] = useState(false);

  // Close Day Modal
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [closeNotes, setCloseNotes] = useState('');
  const [closing, setClosing] = useState(false);

  // Archive Snapshot Details Modal
  const [selectedRow, setSelectedRow] = useState<DailyClosureArchiveRow | null>(null);

  const storeTitle = settings.storeName?.trim() || 'موبايل ميدو العبور';
  const cur = settings.currency || 'ج.م';
  const canDeleteArchive = user?.role === 'owner' || Boolean(user?.permissionsJson?.settings);

  useEffect(() => {
    if (initialDate) setDate(initialDate);
  }, [initialDate]);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<DailyClosureReport>(`/api/reports/daily-closure?date=${date}`);
      setReport(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحميل فاتورة تقفيل اليوم.', 'error');
    } finally {
      setLoading(false);
    }
  }, [date, notify]);

  const loadArchive = useCallback(async () => {
    setArchiveLoading(true);
    try {
      const res = await apiGet<MonthlyClosuresResponse>(`/api/daily-closures?month=${month}`);
      setArchive(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تحميل سجل الأرباح الشهرية.', 'error');
    } finally {
      setArchiveLoading(false);
    }
  }, [month, notify]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    void loadArchive();
  }, [loadArchive]);

  const hasUsbPrinter = Boolean(getActiveReceiptPrinter());

  const handleCloseDay = async () => {
    setClosing(true);
    try {
      await apiPost('/api/daily-closures/close', {
        date,
        notes: closeNotes,
        allowEmpty: false,
      });
      setCloseModalOpen(false);
      setCloseNotes('');
      notify(`تم تقفيل يوم ${date} وحفظ الأرباح في سجل الأرباح الشهرية وتصفير عداد اليوم.`);
      setMonth(date.slice(0, 7));
      await Promise.all([loadReport(), loadArchive()]);
      onRefresh?.();
      setSection('archive');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تقفيل اليوم.', 'error');
    } finally {
      setClosing(false);
    }
  };

  const handleDeleteArchiveRow = async (row: DailyClosureArchiveRow) => {
    if (!window.confirm(`هل تريد حذف سجل يوم ${row.businessDate} من الأرشيف الشهري؟`)) return;
    try {
      await apiDelete(`/api/daily-closures/${row.id}`);
      notify(`تم حذف سجل يوم ${row.businessDate}.`);
      await loadArchive();
      onRefresh?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حذف السجل.', 'error');
    }
  };

  const handleUsbPrintSummary = async () => {
    if (!report) return;
    setUsbPrinting(true);
    try {
      const syntheticSale: Sale = {
        id: 0,
        invoiceNumber: `Z-${report.date}`,
        employeeId: null,
        employeeName: 'تقفيل اليوم',
        customerId: null,
        customerName: `${report.salesCount} فاتورة بيع`,
        customerPhone: '',
        subtotal: String(report.totals.grossRevenue),
        discountAmount: String(report.expensesTotal),
        total: String(report.totals.netProfit),
        paidAmount: String(report.totals.expectedStoreCash),
        remainingAmount: '0',
        profitTotal: String(report.totals.netProfit),
        commissionTotal: String(report.salesCommissions),
        paymentMethod: 'cash',
        status: 'completed',
        notes: '',
        createdAt: new Date().toISOString(),
        items: [
          ...report.soldItemsSummary.slice(0, 40).map((it) => ({
            productId: null,
            productName: it.productName,
            category: it.category,
            quantity: it.quantity,
            unitCost: '0',
            unitPrice: String(it.quantity > 0 ? it.revenue / it.quantity : 0),
            discount: '0',
            lineTotal: String(it.revenue),
            lineProfit: String(it.profit),
            commissionAmount: '0',
          })),
          ...(report.printingRevenue > 0
            ? [
                {
                  productId: null,
                  productName: 'خدمات الطباعة اليوم',
                  category: 'طباعة',
                  quantity: report.printingCount,
                  unitCost: '0',
                  unitPrice: String(report.printingRevenue),
                  discount: '0',
                  lineTotal: String(report.printingRevenue),
                  lineProfit: String(report.printingProfit),
                  commissionAmount: '0',
                },
              ]
            : []),
          ...(report.repairsRevenue > 0
            ? [
                {
                  productId: null,
                  productName: 'صيانة موبايلات',
                  category: 'صيانة',
                  quantity: report.repairsCount,
                  unitCost: '0',
                  unitPrice: String(report.repairsRevenue),
                  discount: '0',
                  lineTotal: String(report.repairsRevenue),
                  lineProfit: String(report.repairsProfit),
                  commissionAmount: '0',
                },
              ]
            : []),
          ...(report.wallets.totalFees > 0
            ? [
                {
                  productId: null,
                  productName: 'عمولات المحافظ والتحويلات',
                  category: 'محافظ',
                  quantity: report.wallets.txCount,
                  unitCost: '0',
                  unitPrice: String(report.wallets.totalFees),
                  discount: '0',
                  lineTotal: String(report.wallets.totalFees),
                  lineProfit: String(report.wallets.totalFees),
                  commissionAmount: '0',
                },
              ]
            : []),
          ...(report.fawry && report.fawry.totalFees > 0
            ? [
                {
                  productId: null,
                  productName: 'عمولات ماكينة فوري',
                  category: 'فوري',
                  quantity: report.fawry.serviceTxCount,
                  unitCost: '0',
                  unitPrice: String(report.fawry.totalFees),
                  discount: '0',
                  lineTotal: String(report.fawry.totalFees),
                  lineProfit: String(report.fawry.totalFees),
                  commissionAmount: '0',
                },
              ]
            : []),
        ],
      };

      const ok = await printReceiptViaActiveUsb(
        syntheticSale,
        {
          ...settings,
          storeName: storeTitle,
          receiptFooter: `تقفيل يوم ${report.date} • الكاش المتوقع: ${fmtMoney(
            report.totals.expectedStoreCash,
            cur,
          )} • صافي الربح: ${fmtMoney(report.totals.netProfit, cur)}`,
        },
        size === '58mm' ? '58mm' : printerPrefs?.receiptWidth ?? '80mm',
        printerPrefs?.autoCutReceipt ?? true,
      );
      if (ok) {
        notify('تمت طباعة فاتورة تقفيل اليوم على طابعة الـ USB الحرارية!');
      } else {
        window.print();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذرت الطباعة على USB.', 'error');
    } finally {
      setUsbPrinting(false);
    }
  };

  const handleExportExcel = () => {
    if (!report) return;
    exportToExcel(
      `تقفيل-اليوم-${report.date}`,
      'الأصناف المباعة',
      report.soldItemsSummary.map((i) => ({
        الصنف: i.productName,
        التصنيف: i.category,
        الكمية: i.quantity,
        الإجمالي: i.revenue,
        الربح: i.profit,
      })),
    );
  };

  const handleExportArchiveExcel = () => {
    if (!archive) return;
    exportToExcel(
      `أرباح-شهر-${archive.month}`,
      'الأرباح الشهرية',
      archive.closures.map((c) => ({
        التاريخ: c.businessDate,
        عدد_الفواتير: c.salesCount,
        إيراد_المبيعات: Number(c.salesRevenue),
        إيراد_الطباعة: Number(c.printingRevenue),
        إيراد_الصيانة: Number(c.repairsRevenue),
        عمولات_المحافظ: Number(c.walletFees),
        عمولات_فوري: Number(c.fawryFees),
        إجمالي_الإيراد: Number(c.grossRevenue),
        عمولات_الموظفين: Number(c.salesCommissions),
        المصروفات: Number(c.expensesTotal),
        صافي_الربح: Number(c.netProfit),
        الكاش_المتوقع: Number(c.expectedCash),
      })),
    );
  };

  const waText = report
    ? `تقفيل يوم ${report.date} — ${storeTitle}\n` +
      `• المبيعات (${report.salesCount} فاتورة): ${fmtMoney(report.salesRevenue, cur)}\n` +
      `• خدمات الطباعة: ${fmtMoney(report.printingRevenue, cur)}\n` +
      `• الصيانة: ${fmtMoney(report.repairsRevenue, cur)}\n` +
      `• عمولات المحافظ (${report.wallets.txCount} حركة): ${fmtMoney(report.wallets.totalFees, cur)}\n` +
      `• ماكينة فوري (${report.fawry?.serviceTxCount ?? 0} عملية): شحن ${fmtMoney(report.fawry?.totalServicesAmount ?? 0, cur)} / عمولة ${fmtMoney(report.fawry?.totalFees ?? 0, cur)}\n` +
      `• المصروفات: ${fmtMoney(report.expensesTotal, cur)}\n` +
      `• الكاش المتوقع في الدرج: ${fmtMoney(report.totals.expectedStoreCash, cur)}\n` +
      `• صافي الربح اليومي: ${fmtMoney(report.totals.netProfit, cur)}`
    : '';

  const sheetClass =
    size === '58mm'
      ? 'print-thermal-58 max-w-[270px] mx-auto'
      : size === '80mm'
        ? 'print-thermal-80 max-w-[360px] mx-auto'
        : 'print-a4 max-w-4xl mx-auto';

  const hasTodayData = Boolean(
    report &&
      (report.salesCount > 0 ||
        report.printingCount > 0 ||
        report.repairsCount > 0 ||
        report.expensesCount > 0 ||
        report.wallets.txCount > 0 ||
        (report.fawry?.txCount ?? 0) > 0),
  );

  return (
    <div className="space-y-4">
      {/* Section Switcher */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/80 rounded-xl">
          <button
            type="button"
            onClick={() => setSection('today')}
            className={`h-9 px-4 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              section === 'today' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarCheck2 className="w-4 h-4" />
            تقفيل اليوم (Z-Report)
          </button>
          <button
            type="button"
            onClick={() => setSection('archive')}
            className={`h-9 px-4 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
              section === 'archive' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Archive className="w-4 h-4" />
            سجل الأرباح الشهرية (يوم بيوم)
            {(archive?.totals.daysCount ?? 0) > 0 && (
              <span className="font-mono text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                {archive?.totals.daysCount}
              </span>
            )}
          </button>
        </div>

        {section === 'today' && (
          <button
            type="button"
            onClick={() => setCloseModalOpen(true)}
            disabled={!hasTodayData}
            className="h-10 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer shadow-sm"
          >
            <CalendarCheck2 className="w-4 h-4" />
            تقفيل اليوم وحفظ الربح وتصفير العداد
          </button>
        )}
      </div>

      {section === 'archive' ? (
        /* ==================== MONTHLY PROFIT ARCHIVE TAB ==================== */
        <div className="space-y-4">
          <div className="no-print bg-[#0B192C] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-base sm:text-lg">
                سجل الأرباح الشهرية المحفوظة — يوم بيوم
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                كل يوم تضغط فيه «تقفيل اليوم» يُحفظ هنا تلقائياً بصافي ربحه ومبيعاته ومصروفاته لمتابعة ربح الشهر بالكامل.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="h-9 px-3 rounded-xl bg-white/10 border border-white/20 text-white text-xs font-mono font-bold [color-scheme:dark]"
              />
              <button
                type="button"
                onClick={() => void loadArchive()}
                className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${archiveLoading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleExportArchiveExcel}
                disabled={!archive || archive.closures.length === 0}
                className="h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Excel
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                disabled={!archive}
                className="h-9 px-4 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                طباعة التقرير
              </button>
            </div>
          </div>

          <div className="print-sheet print-a4 bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="bg-[#0B192C] text-white px-6 py-4 text-center border-b-4 border-[#1D63DC]">
              <h1 className="font-extrabold text-xl">{storeTitle}</h1>
              <p className="text-xs text-blue-200 mt-0.5">
                تقرير الأرباح الشهرية (يوم بيوم) — شهر {month}
              </p>
            </div>

            <div className="p-5 space-y-5">
              {/* Monthly Summary KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 p-3 bg-slate-50">
                  <span className="text-[11px] text-slate-500 font-semibold block">عدد الأيام المقفلة</span>
                  <strong className="font-mono text-lg font-extrabold text-[#0B192C] tabular-nums">
                    {archive?.totals.daysCount ?? 0} يوم
                  </strong>
                </div>
                <div className="rounded-xl border border-slate-200 p-3 bg-blue-50/60">
                  <span className="text-[11px] text-blue-700 font-semibold block">إجمالي إيرادات الشهر</span>
                  <strong className="font-mono text-lg font-extrabold text-[#1D63DC] tabular-nums">
                    {fmtMoney(archive?.totals.grossRevenue ?? 0, cur)}
                  </strong>
                </div>
                <div className="rounded-xl border border-rose-200 p-3 bg-rose-50/60">
                  <span className="text-[11px] text-rose-700 font-semibold block">إجمالي المصروفات والعمولات</span>
                  <strong className="font-mono text-lg font-extrabold text-rose-700 tabular-nums">
                    {fmtMoney(
                      (archive?.totals.expensesTotal ?? 0) + (archive?.totals.salesCommissions ?? 0),
                      cur,
                    )}
                  </strong>
                </div>
                <div className="rounded-xl border-2 border-[#0B192C] p-3 bg-[#0B192C] text-white">
                  <span className="text-[11px] text-blue-200 font-semibold block">صافي ربح الشهر المحفوظ</span>
                  <strong className="font-mono text-xl font-extrabold text-emerald-400 tabular-nums">
                    {fmtMoney(archive?.totals.netProfit ?? 0, cur)}
                  </strong>
                </div>
              </div>

              {/* Day-by-Day Table */}
              {archiveLoading && !archive ? (
                <div className="py-12 flex items-center justify-center gap-2 text-slate-500 text-xs">
                  <Loader2 className="w-5 h-5 animate-spin text-[#1D63DC]" />
                  جاري تحميل أرباح الشهر...
                </div>
              ) : (archive?.closures ?? []).length === 0 ? (
                <div className="py-12 text-center border border-dashed border-slate-200 rounded-2xl bg-slate-50/60 space-y-2">
                  <Archive className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="font-bold text-sm text-slate-700">لا توجد أيام مقفلة في شهر {month}</p>
                  <p className="text-xs text-slate-500">
                    بعد إنهاء مبيعات اليوم اضغط «تقفيل اليوم» ليتم حفظ الربح هنا يوم بيوم.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs">
                    <thead className="bg-[#0B192C] text-white">
                      <tr>
                        <th className="py-2.5 px-3 text-right">اليوم / التاريخ</th>
                        <th className="py-2.5 px-2 text-center">الفواتير</th>
                        <th className="py-2.5 px-3 text-left">مبيعات</th>
                        <th className="py-2.5 px-3 text-left">طباعة + صيانة</th>
                        <th className="py-2.5 px-3 text-left">محافظ + فوري</th>
                        <th className="py-2.5 px-3 text-left">المصروفات</th>
                        <th className="py-2.5 px-3 text-left">صافي الربح</th>
                        <th className="py-2.5 px-3 text-left">الكاش بالدرج</th>
                        <th className="py-2.5 px-2 text-center no-print">إجراء</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {archive?.closures.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/80">
                          <td className="py-2.5 px-3">
                            <p className="font-mono font-bold text-[#0B192C] tabular-nums">
                              {row.businessDate}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              أغلقها: {row.closedByName} · {fmtDateTime(row.closedAt)}
                            </p>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono font-semibold tabular-nums">
                            {row.salesCount}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono font-semibold tabular-nums">
                            {fmtMoney(row.salesRevenue, cur)}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-700">
                            {fmtMoney(Number(row.printingRevenue) + Number(row.repairsRevenue), cur)}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono tabular-nums text-[#1D63DC]">
                            {fmtMoney(Number(row.walletFees) + Number(row.fawryFees), cur)}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono tabular-nums text-rose-700">
                            - {fmtMoney(row.expensesTotal, cur)}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono font-extrabold tabular-nums text-emerald-700">
                            {fmtMoney(row.netProfit, cur)}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono font-semibold tabular-nums text-[#0B192C]">
                            {fmtMoney(row.expectedCash, cur)}
                          </td>
                          <td className="py-2.5 px-2 no-print">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedRow(row)}
                                className="p-1.5 rounded-lg hover:bg-blue-50 text-[#1D63DC] cursor-pointer"
                                title="تفاصيل الأصناف"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {canDeleteArchive && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteArchiveRow(row)}
                                  className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                                  title="حذف السجل"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-100 border-t-2 border-[#0B192C] font-extrabold text-[#0B192C]">
                      <tr>
                        <td className="py-2.5 px-3">إجمالي شهر {month}</td>
                        <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                          {archive?.totals.salesCount ?? 0}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums">
                          {fmtMoney(archive?.totals.salesRevenue ?? 0, cur)}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums">
                          {fmtMoney(
                            (archive?.totals.printingRevenue ?? 0) + (archive?.totals.repairsRevenue ?? 0),
                            cur,
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums text-[#1D63DC]">
                          {fmtMoney(
                            (archive?.totals.walletFees ?? 0) + (archive?.totals.fawryFees ?? 0),
                            cur,
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums text-rose-700">
                          - {fmtMoney(archive?.totals.expensesTotal ?? 0, cur)}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums text-emerald-700">
                          {fmtMoney(archive?.totals.netProfit ?? 0, cur)}
                        </td>
                        <td className="py-2.5 px-3 text-left font-mono tabular-nums">
                          {fmtMoney(archive?.totals.expectedCash ?? 0, cur)}
                        </td>
                        <td className="no-print" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* ==================== TODAY'S Z-REPORT TAB ==================== */
        <>
          {/* Toolbar (No Print) */}
          <div className="no-print bg-[#0B192C] text-white rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-extrabold text-base sm:text-lg">
                فاتورة تقفيل اليوم الشاملة ({date})
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                تجمع المبيعات، الأصناف، المحافظ، ماكينة فوري، الطباعة، الصيانة، والمصروفات في تقرير واحد جاهز للطباعة أو التقفيل والحفظ الشهري.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-white/10 rounded-xl px-3 h-9 border border-white/15">
                <Calendar className="w-4 h-4 text-blue-300" />
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="bg-transparent text-white text-xs font-mono font-bold focus:outline-none [color-scheme:dark]"
                />
              </div>

              <div className="flex items-center gap-1 bg-white/10 p-1 rounded-lg">
                {(['A4', '80mm', '58mm'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSize(s)}
                    className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                      size === s ? 'bg-[#1D63DC] text-white' : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void loadReport()}
                className="h-9 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={!report}
                className="h-9 px-3 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Excel
              </button>

              {report && (
                <a
                  href={formatWhatsAppUrl(settings.storePhone || '', waText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <MessageCircle className="w-4 h-4" />
                  واتساب
                </a>
              )}

              {hasUsbPrinter && (
                <button
                  type="button"
                  onClick={() => void handleUsbPrintSummary()}
                  disabled={!report || usbPrinting}
                  className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {usbPrinting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Usb className="w-4 h-4" />}
                  طباعة USB
                </button>
              )}

              <button
                type="button"
                onClick={() => window.print()}
                disabled={!report}
                className="h-9 px-4 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                طباعة الفاتورة
              </button>
            </div>
          </div>

          {loading && !report ? (
            <div className="py-16 flex items-center justify-center gap-2 text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-[#1D63DC]" />
              <span className="font-semibold">جاري تجهيز فاتورة تقفيل اليوم...</span>
            </div>
          ) : report ? (
            <div
              className={`print-sheet bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden text-slate-900 ${sheetClass}`}
            >
              {/* Branded Printable Header */}
              <div className="bg-[#0B192C] text-white text-center px-5 py-5 border-b-4 border-[#1D63DC]">
                <div className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#1D63DC] mb-2">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h1 className="font-extrabold text-xl sm:text-2xl">{storeTitle}</h1>
                <p className="text-xs text-blue-200 mt-0.5">
                  {settings.storeAddress} {settings.storePhone ? `• ${settings.storePhone}` : ''}
                </p>
                <p className="text-xs font-extrabold text-white mt-2 tracking-wide">
                  فاتورة وتقرير تقفيل اليوم (Z-Report) — {report.date}
                </p>
              </div>

              <div className="p-5 sm:p-7 space-y-5">
                {/* Executive Summary Grid */}
                <div className={`grid gap-2.5 ${size === 'A4' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
                  <div className="rounded-xl border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500 font-semibold">إجمالي المبيعات ({report.salesCount})</p>
                    <p className="font-mono font-extrabold text-sm sm:text-base text-[#0B192C] tabular-nums mt-0.5">
                      {fmtMoney(report.salesRevenue, cur)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500 font-semibold">الطباعة + الصيانة</p>
                    <p className="font-mono font-extrabold text-sm sm:text-base text-[#0B192C] tabular-nums mt-0.5">
                      {fmtMoney(report.printingRevenue + report.repairsRevenue, cur)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500 font-semibold">عمولات المحافظ وفوري</p>
                    <p className="font-mono font-extrabold text-sm sm:text-base text-[#1D63DC] tabular-nums mt-0.5">
                      {fmtMoney(report.wallets.totalFees + (report.fawry?.totalFees ?? 0), cur)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3">
                    <p className="text-[11px] text-slate-500 font-semibold">المصروفات ({report.expensesCount})</p>
                    <p className="font-mono font-extrabold text-sm sm:text-base text-rose-700 tabular-nums mt-0.5">
                      - {fmtMoney(report.expensesTotal, cur)}
                    </p>
                  </div>
                </div>

                {/* Highlighted Drawer Cash & Net Profit */}
                <div className={`grid gap-3 ${size === 'A4' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-extrabold text-emerald-900">
                      الكاش المفروض في الدرج الآن
                    </span>
                    <span className="font-mono font-extrabold text-base sm:text-lg text-emerald-900 tabular-nums">
                      {fmtMoney(report.totals.expectedStoreCash, cur)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#0B192C] text-white p-3.5 flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-extrabold">صافي الربح اليومي الحقيقي</span>
                    <span className="font-mono font-extrabold text-base sm:text-lg text-emerald-400 tabular-nums">
                      {fmtMoney(report.totals.netProfit, cur)}
                    </span>
                  </div>
                </div>

                {/* Sales by Payment Method */}
                <div className="border-t border-dashed border-slate-300 pt-3">
                  <h3 className="font-extrabold text-xs text-[#0B192C] mb-2">توزيع المبيعات حسب طريقة الدفع</h3>
                  <div className={`grid gap-2 text-xs ${size === 'A4' ? 'grid-cols-5' : 'grid-cols-2'}`}>
                    {(Object.entries(report.salesByPayment) as [string, number][]).map(([k, v]) => (
                      <div key={k} className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2 flex justify-between gap-1">
                        <span className="text-slate-600">{PAYMENT_METHOD_LABELS[k] ?? k}</span>
                        <span className="font-mono font-bold tabular-nums">{Number(v).toLocaleString('en-US')}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Sold Items Aggregated Table */}
                <div className="border-t border-dashed border-slate-300 pt-3">
                  <h3 className="font-extrabold text-xs text-[#0B192C] mb-2">
                    ملخص كل الأصناف المباعة اليوم ({report.soldItemsSummary.length} صنف)
                  </h3>
                  {report.soldItemsSummary.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 text-center">لا توجد مبيعات مسجلة في هذا اليوم.</p>
                  ) : (
                    <table className="w-full text-xs border border-slate-200">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-2.5 text-right">الصنف</th>
                          <th className="py-2 px-2 text-center">الكمية</th>
                          <th className="py-2 px-2.5 text-left">الإجمالي</th>
                          {size === 'A4' && <th className="py-2 px-2.5 text-left">الربح</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.soldItemsSummary.map((it, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 px-2.5 font-semibold">{it.productName}</td>
                            <td className="py-1.5 px-2 text-center font-mono tabular-nums">{it.quantity}</td>
                            <td className="py-1.5 px-2.5 text-left font-mono font-bold tabular-nums">
                              {fmtMoney(it.revenue, cur)}
                            </td>
                            {size === 'A4' && (
                              <td className="py-1.5 px-2.5 text-left font-mono text-emerald-700 tabular-nums">
                                {fmtMoney(it.profit, cur)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Wallets Summary & Transactions */}
                <div className="border-t border-dashed border-slate-300 pt-3 space-y-2">
                  <h3 className="font-extrabold text-xs text-[#0B192C]">
                    تقفيل المحافظ والتحويلات (فودافون كاش وإنستاباي)
                  </h3>
                  <table className="w-full text-xs border border-slate-200">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2 text-right">المحفظة</th>
                        <th className="py-2 px-2 text-left">البداية</th>
                        <th className="py-2 px-2 text-left">تحويل</th>
                        <th className="py-2 px-2 text-left">سحب</th>
                        <th className="py-2 px-2 text-left">العمولة</th>
                        <th className="py-2 px-2 text-left">المتوقع</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.wallets.summaries.map((ws) => (
                        <tr key={ws.wallet.id}>
                          <td className="py-1.5 px-2 font-bold">{ws.wallet.name}</td>
                          <td className="py-1.5 px-2 text-left font-mono tabular-nums">
                            {ws.openingBalance.toLocaleString('en-US')}
                          </td>
                          <td className="py-1.5 px-2 text-left font-mono tabular-nums text-rose-700">
                            {ws.sentToCustomer.toLocaleString('en-US')}
                          </td>
                          <td className="py-1.5 px-2 text-left font-mono tabular-nums text-emerald-700">
                            {ws.receivedFromCustomer.toLocaleString('en-US')}
                          </td>
                          <td className="py-1.5 px-2 text-left font-mono tabular-nums font-bold text-[#1D63DC]">
                            {ws.totalFees.toLocaleString('en-US')}
                          </td>
                          <td className="py-1.5 px-2 text-left font-mono tabular-nums font-extrabold">
                            {ws.expectedWalletBalance.toLocaleString('en-US')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {size === 'A4' && report.wallets.transactions.length > 0 && (
                    <div className="pt-1">
                      <p className="text-[11px] font-bold text-slate-500 mb-1">تفاصيل عمليات المحافظ اليوم:</p>
                      <table className="w-full text-[11px] border border-slate-200">
                        <tbody className="divide-y divide-slate-100">
                          {report.wallets.transactions.map((tx) => (
                            <tr key={tx.id}>
                              <td className="py-1 px-2 font-semibold">{tx.walletName}</td>
                              <td className="py-1 px-2">{TX_LABELS[tx.txType] ?? tx.txType}</td>
                              <td className="py-1 px-2 font-mono" dir="ltr">{tx.counterparty || '-'}</td>
                              <td className="py-1 px-2 text-left font-mono font-bold tabular-nums">
                                {fmtMoney(tx.amount, cur)}
                              </td>
                              <td className="py-1 px-2 text-left font-mono text-[#1D63DC] tabular-nums">
                                عمولة {Number(tx.fee).toLocaleString('en-US')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Fawry Machine Summary */}
                {report.fawry && (
                  <div className="border-t border-dashed border-slate-300 pt-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-extrabold text-xs text-[#0B192C]">
                        تقفيل ماكينة فوري (رصيد، كهرباء، غاز، مياه، إنترنت)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-600">
                        البداية: {report.fawry.openingBalance.toLocaleString('en-US')} • المتوقع:{' '}
                        <strong className="text-[#0B192C]">
                          {report.fawry.expectedBalance.toLocaleString('en-US')}
                        </strong>{' '}
                        • العمولة:{' '}
                        <strong className="text-[#1D63DC]">
                          {report.fawry.totalFees.toLocaleString('en-US')}
                        </strong>
                      </span>
                    </div>

                    {report.fawry.breakdown.some((b) => b.count > 0) ? (
                      <table className="w-full text-xs border border-slate-200">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="py-1.5 px-2 text-right">الخدمة</th>
                            <th className="py-1.5 px-2 text-center">العدد</th>
                            <th className="py-1.5 px-2 text-left">المبلغ</th>
                            <th className="py-1.5 px-2 text-left">العمولة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {report.fawry.breakdown
                            .filter((b) => b.count > 0)
                            .map((b) => (
                              <tr key={b.serviceType}>
                                <td className="py-1 px-2 font-bold">{FAWRY_LABELS[b.serviceType] ?? b.serviceType}</td>
                                <td className="py-1 px-2 text-center font-mono tabular-nums">{b.count}</td>
                                <td className="py-1 px-2 text-left font-mono font-bold tabular-nums">
                                  {fmtMoney(b.amount, cur)}
                                </td>
                                <td className="py-1 px-2 text-left font-mono text-[#1D63DC] tabular-nums">
                                  {b.serviceType === 'topup' ? '-' : fmtMoney(b.fees, cur)}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    ) : (
                      <p className="text-[11px] text-slate-400">لا توجد عمليات فوري مسجلة اليوم.</p>
                    )}
                  </div>
                )}

                {/* Detailed Invoices (A4 only) */}
                {size === 'A4' && report.sales.length > 0 && (
                  <div className="border-t border-dashed border-slate-300 pt-3">
                    <h3 className="font-extrabold text-xs text-[#0B192C] mb-2">
                      قائمة كل فواتير البيع اليوم ({report.sales.length})
                    </h3>
                    <table className="w-full text-xs border border-slate-200">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="py-2 px-2 text-right">رقم الفاتورة</th>
                          <th className="py-2 px-2 text-right">الوقت</th>
                          <th className="py-2 px-2 text-right">الأصناف</th>
                          <th className="py-2 px-2 text-right">الدفع</th>
                          <th className="py-2 px-2 text-left">الإجمالي</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {report.sales.map((s) => (
                          <tr key={s.id}>
                            <td className="py-1.5 px-2 font-mono font-bold">{s.invoiceNumber}</td>
                            <td className="py-1.5 px-2 tabular-nums whitespace-nowrap">
                              {fmtDateTime(s.createdAt)}
                            </td>
                            <td className="py-1.5 px-2 text-[11px]">
                              {s.items.map((it) => `${it.productName} ×${it.quantity}`).join('، ')}
                            </td>
                            <td className="py-1.5 px-2 whitespace-nowrap">
                              {PAYMENT_METHOD_LABELS[s.paymentMethod] ?? s.paymentMethod}
                            </td>
                            <td className="py-1.5 px-2 text-left font-mono font-bold tabular-nums">
                              {fmtMoney(s.total, cur)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Printing, Repairs & Expenses Compact Sections */}
                {(report.printing.length > 0 || report.repairs.length > 0 || report.expenses.length > 0) && (
                  <div className="border-t border-dashed border-slate-300 pt-3 grid grid-cols-1 gap-3 text-xs">
                    {report.printing.length > 0 && (
                      <div>
                        <h4 className="font-bold text-[#0B192C] mb-1">
                          خدمات الطباعة ({report.printing.length}) — {fmtMoney(report.printingRevenue, cur)}
                        </h4>
                        <ul className="space-y-0.5 text-[11px] text-slate-700">
                          {report.printing.map((p) => (
                            <li key={p.id} className="flex justify-between border-b border-slate-100 py-0.5">
                              <span>{p.serviceType} {p.description ? `(${p.description})` : ''} ×{p.quantity}</span>
                              <span className="font-mono font-bold">{fmtMoney(p.total, cur)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {report.repairs.length > 0 && (
                      <div>
                        <h4 className="font-bold text-[#0B192C] mb-1">
                          تذاكر الصيانة المسلّمة ({report.repairs.length}) — {fmtMoney(report.repairsRevenue, cur)}
                        </h4>
                        <ul className="space-y-0.5 text-[11px] text-slate-700">
                          {report.repairs.map((r) => (
                            <li key={r.id} className="flex justify-between border-b border-slate-100 py-0.5">
                              <span>#{r.ticketNumber} • {r.customerName} ({r.deviceType})</span>
                              <span className="font-mono font-bold">{fmtMoney(r.repairCost, cur)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {report.expenses.length > 0 && (
                      <div>
                        <h4 className="font-bold text-rose-800 mb-1">
                          المصروفات ({report.expenses.length}) — {fmtMoney(report.expensesTotal, cur)}
                        </h4>
                        <ul className="space-y-0.5 text-[11px] text-slate-700">
                          {report.expenses.map((e) => (
                            <li key={e.id} className="flex justify-between border-b border-slate-100 py-0.5">
                              <span>{e.category}: {e.title}</span>
                              <span className="font-mono font-bold text-rose-700">- {fmtMoney(e.amount, cur)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="text-center text-[11px] text-slate-500 border-t border-dashed border-slate-300 pt-3">
                  تم إصدار هذا التقرير من نظام <strong>{storeTitle}</strong> • {fmtDateTime(new Date())}
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* Close Day Confirmation Modal */}
      {closeModalOpen && report && (
        <div className="no-print fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarCheck2 className="w-5 h-5 text-emerald-400" />
                <h3 className="font-bold text-sm">تأكيد تقفيل يوم {date}</h3>
              </div>
              <button onClick={() => setCloseModalOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-emerald-950 space-y-1">
                <p className="font-bold">سيتم تنفيذ الخطوتين التاليتين معاً:</p>
                <p>1. حفظ إجمالي مبيعات وأرباح اليوم بالكامل في «سجل الأرباح الشهرية».</p>
                <p>2. حذف وتصفير عمليات ومبيعات يوم <strong>{date}</strong> من لوحة التحكم لتبدأ يوم جديد من الصفر.</p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">إجمالي الإيراد</span>
                  <strong className="font-mono text-sm text-[#0B192C]">
                    {fmtMoney(report.totals.grossRevenue, cur)}
                  </strong>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-emerald-700 block">صافي الربح الذي سيُحفظ</span>
                  <strong className="font-mono text-sm text-emerald-800">
                    {fmtMoney(report.totals.netProfit, cur)}
                  </strong>
                </div>
              </div>
              <div>
                <label className="font-semibold text-slate-700 block mb-1">ملاحظة التقفيل (اختياري)</label>
                <input
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="مثال: تقفيل وردية المساء"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCloseModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-slate-100 text-slate-700 font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={() => void handleCloseDay()}
                  disabled={closing}
                  className="h-10 px-5 rounded-xl bg-emerald-700 hover:bg-emerald-600 disabled:opacity-60 text-white font-bold flex items-center gap-2 cursor-pointer"
                >
                  {closing && <Loader2 className="w-4 h-4 animate-spin" />}
                  تقفيل اليوم وحفظ الربح
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Archived Day Snapshot Details Modal */}
      {selectedRow && (
        <div className="no-print fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 bg-[#0B192C] text-white flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm">تفاصيل تقفيل يوم {selectedRow.businessDate}</h3>
                <p className="text-[11px] text-blue-200">{storeTitle}</p>
              </div>
              <button onClick={() => setSelectedRow(null)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">المبيعات ({selectedRow.salesCount})</span>
                  <strong className="font-mono text-[#0B192C]">{fmtMoney(selectedRow.salesRevenue, cur)}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-slate-500 block">المصروفات</span>
                  <strong className="font-mono text-rose-700">{fmtMoney(selectedRow.expensesTotal, cur)}</strong>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 col-span-2 sm:col-span-1">
                  <span className="text-emerald-700 block">صافي الربح</span>
                  <strong className="font-mono text-emerald-800">{fmtMoney(selectedRow.netProfit, cur)}</strong>
                </div>
              </div>

              {selectedRow.detailsJson?.notes && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                  <strong>ملاحظة:</strong> {selectedRow.detailsJson.notes}
                </div>
              )}

              <div>
                <h4 className="font-bold text-[#0B192C] mb-2">الأصناف التي بيعت في هذا اليوم</h4>
                {(selectedRow.detailsJson?.soldItemsSummary ?? []).length === 0 ? (
                  <p className="text-slate-400 text-center py-4">لا توجد أصناف مسجلة.</p>
                ) : (
                  <table className="w-full border border-slate-200 rounded-lg overflow-hidden">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-2.5 text-right">الصنف</th>
                        <th className="py-2 px-2 text-center">الكمية</th>
                        <th className="py-2 px-2.5 text-left">الإيراد</th>
                        <th className="py-2 px-2.5 text-left">الربح</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedRow.detailsJson?.soldItemsSummary?.map((it, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-2.5 font-semibold">{it.productName}</td>
                          <td className="py-1.5 px-2 text-center font-mono">{it.quantity}</td>
                          <td className="py-1.5 px-2.5 text-left font-mono">{fmtMoney(it.revenue, cur)}</td>
                          <td className="py-1.5 px-2.5 text-left font-mono text-emerald-700">
                            {fmtMoney(it.profit, cur)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
