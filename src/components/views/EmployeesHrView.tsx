import { Fragment, useEffect, useState } from 'react';
import {
  Award,
  Clock,
  LogIn,
  LogOut,
  Plus,
  Printer,
  Users,
  Wallet,
  X,
  Loader2,
  CheckCircle2,
} from 'lucide-react';
import { apiGet, apiPost, apiPut, currentMonthIso, fmtMoney, todayIso } from '../../lib/api.ts';
import { ATTENDANCE_STATUS_LABELS, PRODUCT_CATEGORIES } from '../../shared/constants.ts';
import type { AttendanceRecord, Employee, StoreSettings } from '../../types/erp.ts';

interface EmployeesHrViewProps {
  initialSection: 'employees' | 'attendance' | 'commissions' | 'payroll';
  employees: Employee[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

interface CommissionSummaryRow {
  employeeId: number;
  name: string;
  jobTitle: string;
  commissionType: string;
  commissionRate: number;
  salesCount: number;
  itemsSold: number;
  totalSales: number;
  totalProfit: number;
  totalCommission: number;
  details: { invoiceNumber: string; date: string; total: number; profit: number; commission: number; itemsCount: number }[];
}

interface PayrollSheet {
  employeeId: number;
  employeeName: string;
  jobTitle: string;
  month: string;
  baseSalary: number;
  commissions: number;
  bonuses: number;
  deductions: number;
  advances: number;
  absentDays: number;
  totalLateMinutes: number;
  absenceDeduction: number;
  netSalary: number;
  status: 'draft' | 'paid';
  paidAt: string | null;
}

export function EmployeesHrView({
  initialSection,
  employees,
  settings,
  onRefresh,
  notify,
}: EmployeesHrViewProps) {
  const [section, setSection] = useState(initialSection);
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [saving, setSaving] = useState(false);

  // Employee form
  const [empForm, setEmpForm] = useState({
    name: '',
    phone: '',
    jobTitle: 'موظف مبيعات',
    hireDate: todayIso(),
    baseSalary: '4000',
    commissionType: 'percent' as 'percent' | 'fixed_per_sale' | 'fixed_per_item',
    commissionRate: '2',
    workDaysPerWeek: '6',
    monthlyDayOffAllowance: '4',
    shiftStart: '10:00',
    shiftEnd: '22:00',
  });

  // Category commission override state
  const [catCommEmp, setCatCommEmp] = useState<Employee | null>(null);
  const [catCommForm, setCatCommForm] = useState({
    category: 'موبايلات',
    commissionType: 'fixed' as 'percent' | 'fixed',
    commissionValue: '100',
  });

  // Attendance state
  const [attDate, setAttDate] = useState(todayIso());
  const [attRecords, setAttRecords] = useState<AttendanceRecord[]>([]);

  // Commissions state
  const [commFrom, setCommFrom] = useState(todayIso());
  const [commTo, setCommTo] = useState(todayIso());
  const [commRows, setCommRows] = useState<CommissionSummaryRow[]>([]);
  const [expandedEmpId, setExpandedEmpId] = useState<number | null>(null);

  // Payroll state
  const [payMonth, setPayMonth] = useState(currentMonthIso());
  const [paySheets, setPaySheets] = useState<PayrollSheet[]>([]);
  const [adjModal, setAdjModal] = useState<{ empId: number; name: string } | null>(null);
  const [adjForm, setAdjForm] = useState({ type: 'bonus' as 'bonus' | 'deduction' | 'advance', amount: '', note: '' });
  const [payslip, setPayslip] = useState<PayrollSheet | null>(null);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const loadAttendance = async () => {
    try {
      const res = await apiGet<{ attendance: AttendanceRecord[] }>(`/api/attendance?date=${attDate}`);
      setAttRecords(res.attendance);
    } catch {
      // silent
    }
  };

  const loadCommissions = async () => {
    try {
      const res = await apiGet<{ summary: CommissionSummaryRow[] }>(
        `/api/commissions/summary?from=${commFrom}&to=${commTo}`,
      );
      setCommRows(res.summary);
    } catch {
      // silent
    }
  };

  const loadPayroll = async () => {
    try {
      const res = await apiGet<{ sheets: PayrollSheet[] }>(`/api/payroll/calculate?month=${payMonth}`);
      setPaySheets(res.sheets);
    } catch {
      // silent
    }
  };

  useEffect(() => {
    if (section === 'attendance') loadAttendance();
    if (section === 'commissions') loadCommissions();
    if (section === 'payroll') loadPayroll();
  }, [section, attDate, commFrom, commTo, payMonth]);

  const openAddEmp = () => {
    setEditingEmp(null);
    setEmpForm({
      name: '',
      phone: '',
      jobTitle: 'موظف مبيعات',
      hireDate: todayIso(),
      baseSalary: '4000',
      commissionType: 'percent',
      commissionRate: '2',
      workDaysPerWeek: '6',
      monthlyDayOffAllowance: '4',
      shiftStart: '10:00',
      shiftEnd: '22:00',
    });
    setEmpModalOpen(true);
  };

  const openEditEmp = (emp: Employee) => {
    setEditingEmp(emp);
    setEmpForm({
      name: emp.name,
      phone: emp.phone,
      jobTitle: emp.jobTitle,
      hireDate: emp.hireDate,
      baseSalary: String(emp.baseSalary),
      commissionType: emp.commissionType,
      commissionRate: String(emp.commissionRate),
      workDaysPerWeek: String(emp.workDaysPerWeek),
      monthlyDayOffAllowance: String(emp.monthlyDayOffAllowance),
      shiftStart: emp.shiftStart,
      shiftEnd: emp.shiftEnd,
    });
    setEmpModalOpen(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...empForm,
        baseSalary: Number(empForm.baseSalary) || 0,
        commissionRate: Number(empForm.commissionRate) || 0,
        workDaysPerWeek: Number(empForm.workDaysPerWeek) || 6,
        monthlyDayOffAllowance: Number(empForm.monthlyDayOffAllowance) || 4,
      };
      if (editingEmp) {
        await apiPut(`/api/employees/${editingEmp.id}`, payload);
        notify('تم تعديل بيانات الموظف.');
      } else {
        await apiPost('/api/employees', payload);
        notify('تمت إضافة الموظف الجديد.');
      }
      setEmpModalOpen(false);
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ الموظف.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCatComm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catCommEmp) return;
    try {
      await apiPost(`/api/employees/${catCommEmp.id}/category-commissions`, {
        ...catCommForm,
        commissionValue: Number(catCommForm.commissionValue) || 0,
      });
      notify('تم حفظ عمولة التصنيف المخصصة.');
      onRefresh();
      setCatCommEmp(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الحفظ.', 'error');
    }
  };

  const handleClock = async (employeeId: number, action: 'check_in' | 'check_out') => {
    try {
      await apiPost('/api/attendance/clock', { employeeId, action });
      notify(action === 'check_in' ? 'تم تسجيل الحضور تلقائياً.' : 'تم تسجيل الانصراف وحساب الساعات.');
      loadAttendance();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل البصمة.', 'error');
    }
  };

  const handleManualStatus = async (employeeId: number, status: 'absent' | 'leave') => {
    try {
      await apiPost('/api/attendance', { employeeId, workDate: attDate, status });
      notify(status === 'absent' ? 'تم تسجيل غياب.' : 'تم تسجيل إجازة.');
      loadAttendance();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الحفظ.', 'error');
    }
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjModal) return;
    try {
      await apiPost('/api/payroll/adjustments', {
        employeeId: adjModal.empId,
        month: payMonth,
        type: adjForm.type,
        amount: Number(adjForm.amount) || 0,
        note: adjForm.note,
      });
      notify('تم تسجيل التسوية المالية.');
      setAdjModal(null);
      setAdjForm({ type: 'bonus', amount: '', note: '' });
      loadPayroll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الحفظ.', 'error');
    }
  };

  const handlePaySalary = async (sheet: PayrollSheet) => {
    if (!window.confirm(`تأكيد صرف راتب ${sheet.employeeName} بقيمة ${fmtMoney(sheet.netSalary, settings.currency)}؟`)) return;
    try {
      await apiPost('/api/payroll/pay', sheet);
      notify(`تم صرف راتب ${sheet.employeeName} وتسجيله تلقائياً في المصروفات.`);
      loadPayroll();
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر صرف الراتب.', 'error');
    }
  };

  const presentCnt = attRecords.filter((a) => a.status === 'present').length;
  const lateCnt = attRecords.filter((a) => a.status === 'late').length;
  const absentCnt = attRecords.filter((a) => a.status === 'absent').length;
  const leaveCnt = attRecords.filter((a) => a.status === 'leave').length;

  return (
    <div className="space-y-4">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto">
          {[
            { id: 'employees', label: 'الموظفون', icon: Users },
            { id: 'attendance', label: 'الحضور والانصراف', icon: Clock },
            { id: 'commissions', label: 'العمولات اليومية', icon: Award },
            { id: 'payroll', label: 'المرتبات', icon: Wallet },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSection(t.id as typeof section)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  section === t.id ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {section === 'employees' && (
          <button
            onClick={openAddEmp}
            className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            إضافة موظف
          </button>
        )}
      </div>

      {/* SECTION 1: Employees */}
      {section === 'employees' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {employees.length === 0 ? (
            <div className="md:col-span-2 xl:col-span-3 bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
              <p className="font-bold text-slate-800">لا يوجد موظفون مضافون بعد</p>
              <p className="text-sm text-slate-500">أضف موظفي المحل (مثل أحمد، محمد) لتتبع مبيعاتهم وعمولاتهم وحضورهم ورواتبهم.</p>
              <button
                onClick={openAddEmp}
                className="h-10 px-5 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold cursor-pointer"
              >
                إضافة أول موظف
              </button>
            </div>
          ) : (
            employees.map((emp) => (
              <div key={emp.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-[#0B192C] text-white font-bold text-lg flex items-center justify-center shrink-0">
                      {emp.name.slice(0, 1)}
                    </div>
                    <div>
                      <h4 className="font-bold text-[#0B192C] text-base">{emp.name}</h4>
                      <p className="text-xs text-slate-500">{emp.jobTitle} · {emp.phone || 'بدون هاتف'}</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <div>
                    <span className="text-slate-500 block">الراتب الأساسي</span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {fmtMoney(emp.baseSalary, settings.currency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">العمولة الافتراضية</span>
                    <span className="font-mono font-bold text-[#1D63DC] tabular-nums">
                      {emp.commissionType === 'percent'
                        ? `${emp.commissionRate}%`
                        : emp.commissionType === 'fixed_per_sale'
                          ? `${emp.commissionRate} / فاتورة`
                          : `${emp.commissionRate} / قطعة`}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">مواعيد العمل</span>
                    <span className="font-mono text-slate-700 tabular-nums" dir="ltr">
                      {emp.shiftStart} - {emp.shiftEnd}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">تاريخ التعيين</span>
                    <span className="font-mono text-slate-700 tabular-nums">{emp.hireDate}</span>
                  </div>
                </div>

                {(emp.categoryCommissions?.length ?? 0) > 0 && (
                  <div className="text-[11px] text-slate-600 space-y-1">
                    <p className="font-semibold text-slate-700">عمولات مخصصة حسب القسم:</p>
                    <p>
                      {emp.categoryCommissions
                        ?.map(
                          (c) =>
                            `${c.category}: ${c.commissionValue}${c.commissionType === 'percent' ? '%' : ` ${settings.currency}`}`,
                        )
                        .join(' · ')}
                    </p>
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    onClick={() => openEditEmp(emp)}
                    className="flex-1 h-9 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-800 cursor-pointer"
                  >
                    تعديل البيانات
                  </button>
                  <button
                    onClick={() => setCatCommEmp(emp)}
                    className="flex-1 h-9 rounded-lg bg-blue-50 hover:bg-blue-100 text-xs font-semibold text-[#1D63DC] cursor-pointer"
                  >
                    عمولة حسب القسم
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SECTION 2: Attendance */}
      {section === 'attendance' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-emerald-50 border border-emerald-200/70 rounded-2xl p-4">
              <p className="text-xs text-emerald-800 font-semibold">حاضر في الموعد</p>
              <p className="font-mono text-2xl font-extrabold text-emerald-900 mt-1 tabular-nums">{presentCnt}</p>
            </div>
            <div className="bg-amber-50 border border-amber-200/70 rounded-2xl p-4">
              <p className="text-xs text-amber-800 font-semibold">متأخر</p>
              <p className="font-mono text-2xl font-extrabold text-amber-900 mt-1 tabular-nums">{lateCnt}</p>
            </div>
            <div className="bg-rose-50 border border-rose-200/70 rounded-2xl p-4">
              <p className="text-xs text-rose-800 font-semibold">غائب</p>
              <p className="font-mono text-2xl font-extrabold text-rose-900 mt-1 tabular-nums">{absentCnt}</p>
            </div>
            <div className="bg-blue-50 border border-blue-200/70 rounded-2xl p-4">
              <p className="text-xs text-blue-800 font-semibold">إجازة</p>
              <p className="font-mono text-2xl font-extrabold text-blue-900 mt-1 tabular-nums">{leaveCnt}</p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-bold text-sm text-[#0B192C]">تسجيل حضور وانصراف اليوم</h3>
              <input
                type="date"
                value={attDate}
                onChange={(e) => setAttDate(e.target.value)}
                className="h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs"
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">الموظف</th>
                    <th className="py-3 px-4 text-center">الحضور</th>
                    <th className="py-3 px-4 text-center">الانصراف</th>
                    <th className="py-3 px-4 text-center">الساعات</th>
                    <th className="py-3 px-4 text-center">التأخير</th>
                    <th className="py-3 px-4 text-center">الحالة</th>
                    <th className="py-3 px-4 text-center">تسجيل سريع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {employees.map((emp) => {
                    const rec = attRecords.find((r) => r.employeeId === emp.id);
                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <p className="font-bold text-xs text-slate-900">{emp.name}</p>
                          <p className="text-[11px] text-slate-500">{emp.jobTitle} · شيفت {emp.shiftStart}</p>
                        </td>
                        <td className="py-3 px-4 text-center font-mono text-xs tabular-nums">{rec?.checkIn || '—'}</td>
                        <td className="py-3 px-4 text-center font-mono text-xs tabular-nums">{rec?.checkOut || '—'}</td>
                        <td className="py-3 px-4 text-center font-mono text-xs tabular-nums">{rec?.workedHours || '0'} س</td>
                        <td className="py-3 px-4 text-center font-mono text-xs text-amber-700 tabular-nums">
                          {rec?.lateMinutes ? `${rec.lateMinutes} د` : '—'}
                        </td>
                        <td className="py-3 px-4 text-center text-xs font-bold">
                          {rec ? (
                            <span
                              className={
                                rec.status === 'present'
                                  ? 'text-emerald-700'
                                  : rec.status === 'late'
                                    ? 'text-amber-700'
                                    : rec.status === 'absent'
                                      ? 'text-rose-700'
                                      : 'text-blue-700'
                              }
                            >
                              {ATTENDANCE_STATUS_LABELS[rec.status]}
                            </span>
                          ) : (
                            <span className="text-slate-400">لم يُسجّل</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            <button
                              onClick={() => handleClock(emp.id, 'check_in')}
                              className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <LogIn className="w-3.5 h-3.5" />
                              حضور
                            </button>
                            <button
                              onClick={() => handleClock(emp.id, 'check_out')}
                              className="h-8 px-2.5 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            >
                              <LogOut className="w-3.5 h-3.5" />
                              انصراف
                            </button>
                            <button
                              onClick={() => handleManualStatus(emp.id, 'absent')}
                              className="h-8 px-2 rounded-lg bg-rose-50 text-rose-700 text-[11px] font-semibold cursor-pointer"
                            >
                              غياب
                            </button>
                            <button
                              onClick={() => handleManualStatus(emp.id, 'leave')}
                              className="h-8 px-2 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-semibold cursor-pointer"
                            >
                              إجازة
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: Commissions */}
      {section === 'commissions' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-[#0B192C]">تقرير مبيعات وعمولات الموظفين</h3>
              <p className="text-xs text-slate-500">اعرف بالضبط كل موظف باع كام عملية وإجمالي مبيعاته وربحه وعمولته</p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <label className="text-slate-500">من</label>
              <input
                type="date"
                value={commFrom}
                onChange={(e) => setCommFrom(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 font-mono"
              />
              <label className="text-slate-500">إلى</label>
              <input
                type="date"
                value={commTo}
                onChange={(e) => setCommTo(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 font-mono"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">الموظف</th>
                    <th className="py-3 px-4 text-center">عدد العمليات</th>
                    <th className="py-3 px-4 text-center">القطع المباعة</th>
                    <th className="py-3 px-4 text-left">إجمالي المبيعات</th>
                    <th className="py-3 px-4 text-left">صافي ربح مبيعاته</th>
                    <th className="py-3 px-4 text-left">العمولة المستحقة</th>
                    <th className="py-3 px-4 text-center">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {commRows.map((row) => (
                    <Fragment key={row.employeeId}>
                      <tr className="hover:bg-slate-50/60">
                        <td className="py-3 px-4">
                          <p className="font-bold text-xs text-slate-900">{row.name}</p>
                          <p className="text-[11px] text-slate-500">{row.jobTitle}</p>
                        </td>
                        <td className="py-3 px-4 text-center font-mono text-xs font-bold tabular-nums">{row.salesCount}</td>
                        <td className="py-3 px-4 text-center font-mono text-xs tabular-nums">{row.itemsSold}</td>
                        <td className="py-3 px-4 text-left font-mono text-xs font-bold text-[#0B192C] tabular-nums">
                          {fmtMoney(row.totalSales, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-left font-mono text-xs text-emerald-700 tabular-nums">
                          {fmtMoney(row.totalProfit, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-left font-mono text-xs font-extrabold text-[#1D63DC] tabular-nums">
                          {fmtMoney(row.totalCommission, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <button
                            onClick={() => setExpandedEmpId(expandedEmpId === row.employeeId ? null : row.employeeId)}
                            className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
                          >
                            {expandedEmpId === row.employeeId ? 'إخفاء' : `عرض (${row.details.length})`}
                          </button>
                        </td>
                      </tr>
                      {expandedEmpId === row.employeeId && row.details.length > 0 && (
                        <tr>
                          <td colSpan={7} className="bg-slate-50 p-4">
                            <div className="space-y-1.5 text-xs">
                              {row.details.map((d) => (
                                <div key={d.invoiceNumber} className="flex justify-between bg-white px-3 py-2 rounded-lg border border-slate-200/70">
                                  <span className="font-mono font-semibold">{d.invoiceNumber}</span>
                                  <span className="text-slate-500">{d.itemsCount} قطعة</span>
                                  <span className="font-mono tabular-nums">{fmtMoney(d.total, settings.currency)}</span>
                                  <span className="font-mono font-bold text-[#1D63DC] tabular-nums">
                                    عمولة: {fmtMoney(d.commission, settings.currency)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 4: Payroll */}
      {section === 'payroll' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 no-print">
            <div>
              <h3 className="font-bold text-sm text-[#0B192C]">كشف المرتبات الشهري</h3>
              <p className="text-xs text-slate-500">يشمل الأساسي + العمولات + المكافآت - الخصومات - السلف - الغياب</p>
            </div>
            <input
              type="month"
              value={payMonth}
              onChange={(e) => setPayMonth(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 font-mono text-xs"
            />
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">الموظف</th>
                    <th className="py-3 px-3 text-left">الأساسي</th>
                    <th className="py-3 px-3 text-left">العمولات</th>
                    <th className="py-3 px-3 text-left">المكافآت</th>
                    <th className="py-3 px-3 text-left">الخصومات</th>
                    <th className="py-3 px-3 text-left">السلف</th>
                    <th className="py-3 px-3 text-left">غياب/تأخير</th>
                    <th className="py-3 px-3 text-left">صافي الراتب</th>
                    <th className="py-3 px-4 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paySheets.map((s) => (
                    <tr key={s.employeeId} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4 font-bold text-slate-900">{s.employeeName}</td>
                      <td className="py-3 px-3 text-left font-mono tabular-nums">{s.baseSalary}</td>
                      <td className="py-3 px-3 text-left font-mono text-[#1D63DC] tabular-nums">{s.commissions}</td>
                      <td className="py-3 px-3 text-left font-mono text-emerald-700 tabular-nums">{s.bonuses}</td>
                      <td className="py-3 px-3 text-left font-mono text-rose-700 tabular-nums">{s.deductions}</td>
                      <td className="py-3 px-3 text-left font-mono text-amber-700 tabular-nums">{s.advances}</td>
                      <td className="py-3 px-3 text-left font-mono text-rose-700 tabular-nums">{s.absenceDeduction}</td>
                      <td className="py-3 px-3 text-left font-mono font-extrabold text-[#0B192C] tabular-nums">
                        {fmtMoney(s.netSalary, settings.currency)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => setAdjModal({ empId: s.employeeId, name: s.employeeName })}
                            className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold cursor-pointer"
                          >
                            مكافأة/خصم/سلفة
                          </button>
                          <button
                            onClick={() => setPayslip(s)}
                            className="p-1.5 rounded-lg hover:bg-blue-50 text-[#1D63DC] cursor-pointer"
                            title="كشف راتب للطباعة"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          {s.status === 'paid' ? (
                            <span className="text-emerald-700 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> مدفوع
                            </span>
                          ) : (
                            <button
                              onClick={() => handlePaySalary(s)}
                              className="h-7 px-2.5 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white font-semibold cursor-pointer"
                            >
                              صرف
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Employee Modal */}
      {empModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-base">{editingEmp ? 'تعديل الموظف' : 'إضافة موظف جديد'}</h3>
              <button onClick={() => setEmpModalOpen(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveEmployee} className="p-5 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="text-xs font-semibold text-slate-700 block mb-1">اسم الموظف *</label>
                  <input required value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الهاتف</label>
                  <input value={empForm.phone} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الوظيفة</label>
                  <input value={empForm.jobTitle} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">تاريخ التعيين</label>
                  <input type="date" value={empForm.hireDate} onChange={(e) => setEmpForm({ ...empForm, hireDate: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الراتب الأساسي</label>
                  <input type="number" value={empForm.baseSalary} onChange={(e) => setEmpForm({ ...empForm, baseSalary: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">نوع العمولة</label>
                  <select value={empForm.commissionType} onChange={(e) => setEmpForm({ ...empForm, commissionType: e.target.value as typeof empForm.commissionType })} className="w-full h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-xs">
                    <option value="percent">نسبة مئوية من البيع (%)</option>
                    <option value="fixed_per_sale">مبلغ ثابت لكل فاتورة</option>
                    <option value="fixed_per_item">مبلغ ثابت لكل منتج</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">قيمة العمولة</label>
                  <input type="number" step="0.1" value={empForm.commissionRate} onChange={(e) => setEmpForm({ ...empForm, commissionRate: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">بداية الشيفت</label>
                  <input type="time" value={empForm.shiftStart} onChange={(e) => setEmpForm({ ...empForm, shiftStart: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">نهاية الشيفت</label>
                  <input type="time" value={empForm.shiftEnd} onChange={(e) => setEmpForm({ ...empForm, shiftEnd: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEmpModalOpen(false)} className="h-10 px-4 rounded-xl bg-slate-100 text-sm font-semibold cursor-pointer">إلغاء</button>
                <button type="submit" disabled={saving} className="h-10 px-6 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer">
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  حفظ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Category Commission Modal */}
      {catCommEmp && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">عمولة مخصصة: {catCommEmp.name}</h3>
              <button onClick={() => setCatCommEmp(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveCatComm} className="p-5 space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">نوع المنتج / القسم</label>
                <select value={catCommForm.category} onChange={(e) => setCatCommForm({ ...catCommForm, category: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c.slug} value={c.nameAr}>{c.nameAr}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">طريقة الحساب</label>
                <select value={catCommForm.commissionType} onChange={(e) => setCatCommForm({ ...catCommForm, commissionType: e.target.value as 'percent' | 'fixed' })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                  <option value="percent">نسبة مئوية (%)</option>
                  <option value="fixed">مبلغ ثابت لكل قطعة</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">القيمة</label>
                <input type="number" step="0.1" required value={catCommForm.commissionValue} onChange={(e) => setCatCommForm({ ...catCommForm, commissionValue: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              </div>
              <button type="submit" className="w-full h-10 rounded-xl bg-[#1D63DC] text-white font-semibold text-sm cursor-pointer">حفظ عمولة القسم</button>
            </form>
          </div>
        </div>
      )}

      {/* Payroll Adjustment Modal */}
      {adjModal && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">تسوية مالية: {adjModal.name}</h3>
              <button onClick={() => setAdjModal(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSaveAdjustment} className="p-5 space-y-3">
              <select value={adjForm.type} onChange={(e) => setAdjForm({ ...adjForm, type: e.target.value as typeof adjForm.type })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                <option value="bonus">مكافأة (+)</option>
                <option value="deduction">خصم (-)</option>
                <option value="advance">سلفة (-)</option>
              </select>
              <input type="number" required min="1" placeholder="المبلغ" value={adjForm.amount} onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <input placeholder="السبب / ملاحظة" value={adjForm.note} onChange={(e) => setAdjForm({ ...adjForm, note: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <button type="submit" className="w-full h-10 rounded-xl bg-[#1D63DC] text-white font-semibold text-sm cursor-pointer">تسجيل</button>
            </form>
          </div>
        </div>
      )}

      {/* Printable Payslip Modal */}
      {payslip && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="no-print flex items-center justify-between px-5 py-3.5 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">كشف راتب شهري</h3>
              <div className="flex items-center gap-2">
                <button onClick={() => window.print()} className="h-8 px-3 rounded-lg bg-[#1D63DC] text-xs font-semibold flex items-center gap-1 cursor-pointer">
                  <Printer className="w-3.5 h-3.5" /> طباعة
                </button>
                <button onClick={() => setPayslip(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="print-sheet p-6 space-y-3 text-sm">
              <div className="text-center border-b border-slate-200 pb-3">
                <h2 className="font-extrabold text-lg text-[#0B192C]">{settings.storeName}</h2>
                <p className="text-xs text-slate-500">كشف راتب شهر {payslip.month}</p>
              </div>
              <div className="flex justify-between"><span className="text-slate-500">الموظف</span><strong>{payslip.employeeName}</strong></div>
              <div className="flex justify-between"><span className="text-slate-500">الوظيفة</span><span>{payslip.jobTitle}</span></div>
              <div className="border-t border-slate-100 pt-2 space-y-1.5 text-xs">
                <div className="flex justify-between"><span>الراتب الأساسي</span><span className="font-mono tabular-nums">{fmtMoney(payslip.baseSalary, settings.currency)}</span></div>
                <div className="flex justify-between text-[#1D63DC]"><span>العمولات</span><span className="font-mono tabular-nums">+ {fmtMoney(payslip.commissions, settings.currency)}</span></div>
                <div className="flex justify-between text-emerald-700"><span>المكافآت</span><span className="font-mono tabular-nums">+ {fmtMoney(payslip.bonuses, settings.currency)}</span></div>
                <div className="flex justify-between text-rose-700"><span>الخصومات</span><span className="font-mono tabular-nums">- {fmtMoney(payslip.deductions, settings.currency)}</span></div>
                <div className="flex justify-between text-amber-700"><span>السلف</span><span className="font-mono tabular-nums">- {fmtMoney(payslip.advances, settings.currency)}</span></div>
                <div className="flex justify-between text-rose-700"><span>غياب وتأخير</span><span className="font-mono tabular-nums">- {fmtMoney(payslip.absenceDeduction, settings.currency)}</span></div>
              </div>
              <div className="border-t-2 border-[#0B192C] pt-3 flex justify-between text-base font-extrabold">
                <span>صافي الراتب المستحق</span>
                <span className="font-mono tabular-nums">{fmtMoney(payslip.netSalary, settings.currency)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
