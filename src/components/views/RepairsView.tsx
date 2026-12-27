import { useState } from 'react';
import { MessageCircle, Plus, Printer, Search, Wrench, X, Loader2 } from 'lucide-react';
import { apiPost, apiPut, fmtDateTime, fmtMoney, formatWhatsAppUrl } from '../../lib/api.ts';
import { REPAIR_STATUS_LABELS } from '../../shared/constants.ts';
import type { Employee, Product, RepairTicket, StoreSettings } from '../../types/erp.ts';

interface RepairsViewProps {
  repairs: RepairTicket[];
  employees: Employee[];
  products: Product[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_STYLE: Record<string, string> = {
  received: 'text-slate-700',
  inspecting: 'text-blue-700',
  repairing: 'text-amber-700',
  ready: 'text-emerald-700',
  delivered: 'text-[#0B192C]',
};

export function RepairsView({
  repairs,
  employees,
  products,
  settings,
  onRefresh,
  notify,
}: RepairsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [receipt, setReceipt] = useState<RepairTicket | null>(null);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    customerName: '',
    customerPhone: '',
    deviceType: '',
    deviceModel: '',
    imei: '',
    issueDescription: '',
    receivedCondition: 'يعمل مع كسر/عطل',
    accessoriesReceived: 'بدون ملحقات',
    repairCost: '',
    partsCost: '',
    paidAmount: '0',
    technicianId: employees[0] ? String(employees[0].id) : '',
    expectedDelivery: '',
    notes: '',
    sparePartId: '',
  });

  const filtered = repairs.filter((r) => {
    if (statusFilter !== 'all' && r.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.ticketNumber.toLowerCase().includes(q) ||
      r.customerName.toLowerCase().includes(q) ||
      r.customerPhone.toLowerCase().includes(q) ||
      r.deviceType.toLowerCase().includes(q)
    );
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const partProd = form.sparePartId ? products.find((p) => p.id === Number(form.sparePartId)) : null;
      const res = await apiPost<{ repair: RepairTicket }>('/api/repairs', {
        customerName: form.customerName,
        customerPhone: form.customerPhone,
        deviceType: form.deviceType,
        deviceModel: form.deviceModel,
        imei: form.imei,
        issueDescription: form.issueDescription,
        receivedCondition: form.receivedCondition,
        accessoriesReceived: form.accessoriesReceived,
        repairCost: Number(form.repairCost) || 0,
        partsCost: partProd ? Number(partProd.costPrice) : Number(form.partsCost) || 0,
        paidAmount: Number(form.paidAmount) || 0,
        partsUsedJson: partProd
          ? [{ productId: partProd.id, name: partProd.name, qty: 1, unitCost: Number(partProd.costPrice) }]
          : [],
        technicianId: form.technicianId ? Number(form.technicianId) : null,
        expectedDelivery: form.expectedDelivery,
        notes: form.notes,
      });
      setModalOpen(false);
      setReceipt({ ...res.repair, technicianName: employees.find((x) => x.id === Number(form.technicianId))?.name ?? 'غير محدد' });
      notify(`تم تسجيل جهاز الصيانة: ${res.repair.ticketNumber}`);
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر تسجيل الطلب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (r: RepairTicket, status: RepairTicket['status']) => {
    try {
      await apiPut(`/api/repairs/${r.id}`, { status });
      notify(`تم تحديث حالة ${r.ticketNumber} إلى: ${REPAIR_STATUS_LABELS[status]}`);
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر التحديث.', 'error');
    }
  };

  const spareParts = products.filter((p) => p.category.includes('غيار') || p.category.includes('بطار'));

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث برقم التذكرة، العميل، الهاتف، الجهاز..."
              className="w-full h-10 pr-9 pl-3 rounded-xl border border-slate-200 bg-slate-50 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-10 px-3 rounded-xl border border-slate-200 bg-white text-sm"
          >
            <option value="all">كل الحالات ({repairs.length})</option>
            {Object.entries(REPAIR_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>

        <button
          onClick={() => {
            setForm({
              customerName: '',
              customerPhone: '',
              deviceType: '',
              deviceModel: '',
              imei: '',
              issueDescription: '',
              receivedCondition: 'يعمل مع عطل',
              accessoriesReceived: 'بدون ملحقات',
              repairCost: '',
              partsCost: '',
              paidAmount: '0',
              technicianId: employees[0] ? String(employees[0].id) : '',
              expectedDelivery: '',
              notes: '',
              sparePartId: '',
            });
            setModalOpen(true);
          }}
          className="h-10 px-4 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          استلام جهاز صيانة
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-right">رقم الطلب</th>
                <th className="py-3 px-4 text-right">العميل</th>
                <th className="py-3 px-4 text-right">الجهاز والعطل</th>
                <th className="py-3 px-4 text-right">الفني</th>
                <th className="py-3 px-4 text-left">التكلفة</th>
                <th className="py-3 px-4 text-left">المدفوع</th>
                <th className="py-3 px-4 text-center">الحالة</th>
                <th className="py-3 px-4 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    لا توجد أجهزة صيانة مسجلة حالياً.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-[#0B192C]">{r.ticketNumber}</td>
                    <td className="py-3 px-4">
                      <p className="font-bold text-slate-900">{r.customerName}</p>
                      <p className="font-mono text-[11px] text-slate-500" dir="ltr">{r.customerPhone}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-800">{r.deviceType} {r.deviceModel}</p>
                      <p className="text-[11px] text-slate-500 line-clamp-1">{r.issueDescription}</p>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{r.technicianName}</td>
                    <td className="py-3 px-4 text-left font-mono font-bold tabular-nums">
                      {fmtMoney(r.repairCost, settings.currency)}
                    </td>
                    <td className="py-3 px-4 text-left font-mono text-emerald-700 tabular-nums">
                      {fmtMoney(r.paidAmount, settings.currency)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <select
                        value={r.status}
                        onChange={(e) => handleStatusChange(r, e.target.value as RepairTicket['status'])}
                        className={`h-8 px-2 rounded-lg border border-slate-200 bg-white font-bold text-[11px] ${STATUS_STYLE[r.status]}`}
                      >
                        {Object.entries(REPAIR_STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          onClick={() => setReceipt(r)}
                          className="p-1.5 rounded-lg hover:bg-blue-50 text-[#1D63DC] cursor-pointer"
                          title="طباعة إيصال الاستلام"
                        >
                          <Printer className="w-4 h-4" />
                        </button>
                        <a
                          href={formatWhatsAppUrl(
                            r.customerPhone,
                            `مرحباً ${r.customerName}، تحديث من ${settings.storeName} بخصوص جهازك (${r.deviceType} ${r.deviceModel}) رقم الطلب ${r.ticketNumber}: الحالة الآن "${REPAIR_STATUS_LABELS[r.status]}". التكلفة: ${fmtMoney(r.repairCost, settings.currency)}.`,
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-700"
                          title="إرسال تحديث واتساب للعميل"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Repair Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-400" />
                <h3 className="font-bold text-base">استلام جهاز للصيانة</h3>
              </div>
              <button onClick={() => setModalOpen(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-3 max-h-[80vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">اسم العميل *</label>
                  <input required value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">رقم الهاتف *</label>
                  <input required value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">نوع الجهاز *</label>
                  <input required placeholder="iPhone / Samsung / Xiaomi" value={form.deviceType} onChange={(e) => setForm({ ...form, deviceType: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الموديل</label>
                  <input value={form.deviceModel} onChange={(e) => setForm({ ...form, deviceModel: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">IMEI (اختياري)</label>
                  <input dir="ltr" value={form.imei} onChange={(e) => setForm({ ...form, imei: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الفني المسؤول</label>
                  <select value={form.technicianId} onChange={(e) => setForm({ ...form, technicianId: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                    <option value="">غير محدد</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>{e.name}</option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-slate-700 block mb-1">وصف العطل *</label>
                  <textarea required rows={2} value={form.issueDescription} onChange={(e) => setForm({ ...form, issueDescription: e.target.value })} className="w-full p-2.5 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">حالة الجهاز عند الاستلام</label>
                  <input value={form.receivedCondition} onChange={(e) => setForm({ ...form, receivedCondition: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">الملحقات المستلمة</label>
                  <input value={form.accessoriesReceived} onChange={(e) => setForm({ ...form, accessoriesReceived: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
                {spareParts.length > 0 && (
                  <div className="sm:col-span-2">
                    <label className="text-xs font-semibold text-slate-700 block mb-1">قطعة غيار من المخزون (تُخصم تلقائياً)</label>
                    <select value={form.sparePartId} onChange={(e) => setForm({ ...form, sparePartId: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                      <option value="">بدون ربط بقطعة مخزون</option>
                      {spareParts.map((sp) => (
                        <option key={sp.id} value={sp.id}>{sp.name} (متاح: {sp.quantity})</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">تكلفة الصيانة</label>
                  <input type="number" value={form.repairCost} onChange={(e) => setForm({ ...form, repairCost: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">تكلفة القطع</label>
                  <input type="number" value={form.partsCost} onChange={(e) => setForm({ ...form, partsCost: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">المدفوع مقدماً</label>
                  <input type="number" value={form.paidAmount} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">موعد التسليم المتوقع</label>
                  <input type="date" value={form.expectedDelivery} onChange={(e) => setForm({ ...form, expectedDelivery: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="h-10 px-4 rounded-xl bg-slate-100 text-sm font-semibold cursor-pointer">إلغاء</button>
                <button type="submit" disabled={saving} className="h-10 px-6 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer">
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  حفظ وإصدار إيصال الاستلام
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Reception Receipt */}
      {receipt && (
        <div className="print-modal-overlay fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="print-modal-card bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden border border-slate-200">
            <div className="no-print flex items-center justify-between px-4 py-3 bg-[#0B192C] text-white">
              <span className="font-bold text-xs">إيصال استلام جهاز صيانة</span>
              <div className="flex gap-2">
                <button onClick={() => window.print()} className="h-8 px-3 rounded-lg bg-[#1D63DC] text-xs font-semibold cursor-pointer">طباعة</button>
                <button onClick={() => setReceipt(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
              </div>
            </div>
            <div className="print-sheet print-thermal-80 bg-white overflow-hidden">
              <div className="bg-[#0B192C] text-white text-center px-4 py-4 border-b-4 border-[#1D63DC]">
                <h2 className="font-extrabold text-lg">{settings.storeName?.trim() || 'موبايل ميدو العبور'}</h2>
                <p className="text-[11px] text-blue-200 mt-0.5">إيصال استلام جهاز صيانة</p>
                <p className="text-xs font-mono text-white font-bold mt-1">#{receipt.ticketNumber}</p>
              </div>
              <div className="p-4 space-y-2.5 text-xs">
                <div className="flex justify-between"><span className="text-slate-500">التاريخ</span><span>{fmtDateTime(receipt.receivedAt)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">العميل</span><strong>{receipt.customerName}</strong></div>
                <div className="flex justify-between"><span className="text-slate-500">الهاتف</span><span className="font-mono">{receipt.customerPhone}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">الجهاز</span><strong>{receipt.deviceType} {receipt.deviceModel}</strong></div>
                {receipt.imei && <div className="flex justify-between"><span className="text-slate-500">IMEI</span><span className="font-mono">{receipt.imei}</span></div>}
                <div className="border-t border-dashed border-slate-200 pt-2">
                  <span className="text-slate-500 block">العطل:</span>
                  <p className="font-medium mt-0.5">{receipt.issueDescription}</p>
                </div>
                <div className="flex justify-between"><span className="text-slate-500">الحالة</span><span>{receipt.receivedCondition}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">الملحقات</span><span>{receipt.accessoriesReceived}</span></div>
                <div className="rounded-xl bg-[#0B192C] text-white px-3 py-2 flex justify-between font-bold text-sm">
                  <span>التكلفة المتوقعة</span>
                  <span className="font-mono">{fmtMoney(receipt.repairCost, settings.currency)}</span>
                </div>
                <div className="flex justify-between px-1"><span className="text-slate-500">المدفوع</span><span className="font-mono font-bold text-emerald-700">{fmtMoney(receipt.paidAmount, settings.currency)}</span></div>
                <p className="text-center text-[10.5px] text-slate-500 border-t border-dashed border-slate-200 pt-2">
                  شكراً لتعاملكم مع {settings.storeName?.trim() || 'موبايل ميدو العبور'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
