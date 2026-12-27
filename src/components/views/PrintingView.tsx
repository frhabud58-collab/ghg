import { useState } from 'react';
import { Printer, Plus, Trash2, Loader2 } from 'lucide-react';
import { apiDelete, apiPost, fmtDateTime, fmtMoney } from '../../lib/api.ts';
import { PRINTING_TYPES } from '../../shared/constants.ts';
import type { Employee, PrintingService, StoreSettings } from '../../types/erp.ts';

interface PrintingViewProps {
  services: PrintingService[];
  employees: Employee[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function PrintingView({
  services,
  employees,
  settings,
  onRefresh,
  notify,
}: PrintingViewProps) {
  const [serviceType, setServiceType] = useState<string>(PRINTING_TYPES[0]);
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('5');
  const [unitCost, setUnitCost] = useState('1');
  const [employeeId, setEmployeeId] = useState(employees[0] ? String(employees[0].id) : '');
  const [saving, setSaving] = useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPost('/api/printing', {
        serviceType,
        description,
        quantity: Number(quantity) || 1,
        unitPrice: Number(unitPrice) || 0,
        unitCost: Number(unitCost) || 0,
        employeeId: employeeId ? Number(employeeId) : null,
      });
      setDescription('');
      setQuantity('1');
      notify('تم تسجيل خدمة الطباعة وحساب الأرباح.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر التسجيل.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiDelete(`/api/printing/${id}`);
      notify('تم حذف السجل.');
      onRefresh();
    } catch {
      notify('تعذر الحذف.', 'error');
    }
  };

  const totalRevenue = services.reduce((a, b) => a + Number(b.total), 0);
  const totalProfit = services.reduce((a, b) => a + Number(b.profit), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">عدد العمليات</p>
          <p className="font-mono text-2xl font-extrabold text-[#0B192C] mt-1 tabular-nums">{services.length}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">إجمالي إيراد الطباعة</p>
          <p className="font-mono text-2xl font-extrabold text-[#1D63DC] mt-1 tabular-nums">
            {fmtMoney(totalRevenue, settings.currency)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500 font-semibold">صافي ربح الطباعة</p>
          <p className="font-mono text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
            {fmtMoney(totalProfit, settings.currency)}
          </p>
        </div>
      </div>

      <form onSubmit={handleAdd} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <div className="flex items-center gap-2 mb-1">
          <Printer className="w-4 h-4 text-[#1D63DC]" />
          <h3 className="font-bold text-sm text-[#0B192C]">تسجيل خدمة طباعة أو تصوير جديدة</h3>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
          <div className="col-span-2 sm:col-span-1">
            <label className="text-xs text-slate-600 block mb-1">نوع الخدمة</label>
            <select value={serviceType} onChange={(e) => setServiceType(e.target.value)} className="w-full h-10 px-2 rounded-lg border border-slate-300 bg-white text-xs">
              {PRINTING_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-600 block mb-1">العدد</label>
            <input type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono text-xs tabular-nums" />
          </div>
          <div>
            <label className="text-xs text-slate-600 block mb-1">سعر الوحدة</label>
            <input type="number" step="0.5" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono text-xs tabular-nums" />
          </div>
          <div>
            <label className="text-xs text-slate-600 block mb-1">تكلفة الوحدة</label>
            <input type="number" step="0.5" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} className="w-full h-10 px-2.5 rounded-lg border border-slate-300 font-mono text-xs tabular-nums" />
          </div>
          <div>
            <label className="text-xs text-slate-600 block mb-1">الموظف المنفذ</label>
            <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className="w-full h-10 px-2 rounded-lg border border-slate-300 bg-white text-xs">
              <option value="">غير محدد</option>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name}</option>)}
            </select>
          </div>
          <div className="flex items-end">
            <button type="submit" disabled={saving} className="w-full h-10 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              تسجيل
            </button>
          </div>
        </div>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="تفاصيل إضافية (مثل: طباعة بحث 20 صفحة ألوان...)"
          className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs"
        />
      </form>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-right">الخدمة</th>
                <th className="py-3 px-4 text-right">التفاصيل</th>
                <th className="py-3 px-4 text-right">الموظف</th>
                <th className="py-3 px-4 text-center">العدد</th>
                <th className="py-3 px-4 text-left">الإجمالي</th>
                <th className="py-3 px-4 text-left">الربح</th>
                <th className="py-3 px-4 text-right">التاريخ</th>
                <th className="py-3 px-4 text-center">حذف</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {services.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400">لا توجد خدمات طباعة مسجلة.</td></tr>
              ) : (
                services.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-bold text-slate-900">{s.serviceType}</td>
                    <td className="py-3 px-4 text-slate-600">{s.description || '—'}</td>
                    <td className="py-3 px-4 text-slate-600">{s.employeeName}</td>
                    <td className="py-3 px-4 text-center font-mono tabular-nums">{s.quantity}</td>
                    <td className="py-3 px-4 text-left font-mono font-bold tabular-nums">{fmtMoney(s.total, settings.currency)}</td>
                    <td className="py-3 px-4 text-left font-mono font-bold text-emerald-700 tabular-nums">{fmtMoney(s.profit, settings.currency)}</td>
                    <td className="py-3 px-4 text-slate-500 tabular-nums">{fmtDateTime(s.createdAt)}</td>
                    <td className="py-3 px-4 text-center">
                      <button onClick={() => handleDelete(s.id)} className="p-1.5 rounded hover:bg-rose-50 text-rose-600 cursor-pointer">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
