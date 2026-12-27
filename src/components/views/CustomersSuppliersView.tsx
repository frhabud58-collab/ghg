import { useEffect, useState } from 'react';
import { Banknote, Building2, Plus, Trash2, Users, X, Loader2, Eye } from 'lucide-react';
import { apiGet, apiPost, fmtDateTime, fmtMoney } from '../../lib/api.ts';
import type { Customer, Product, Purchase, StoreSettings, Supplier } from '../../types/erp.ts';

interface CustomersSuppliersViewProps {
  initialSection: 'customers' | 'suppliers';
  customers: Customer[];
  suppliers: Supplier[];
  purchases: Purchase[];
  products: Product[];
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function CustomersSuppliersView({
  initialSection,
  customers,
  suppliers,
  purchases,
  products,
  settings,
  onRefresh,
  notify,
}: CustomersSuppliersViewProps) {
  const [section, setSection] = useState(initialSection);
  const [custModal, setCustModal] = useState(false);
  const [supModal, setSupModal] = useState(false);
  const [payModal, setPayModal] = useState<{ kind: 'customer' | 'supplier'; id: number; name: string; due: number } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [ledger, setLedger] = useState<{
    customer: Customer;
    sales: { id: number; invoiceNumber: string; total: string; remainingAmount: string; createdAt: string }[];
    payments: { id: number; amount: string; note: string; createdAt: string }[];
  } | null>(null);

  // Forms
  const [custForm, setCustForm] = useState({ name: '', phone: '', notes: '', balanceDue: '0' });
  const [supForm, setSupForm] = useState({ name: '', phone: '', company: '', notes: '', balanceDue: '0' });

  // Purchase form
  const [purModal, setPurModal] = useState(false);
  const [purSupplierId, setPurSupplierId] = useState(suppliers[0] ? String(suppliers[0].id) : '');
  const [purPaid, setPurPaid] = useState('');
  const [purNotes, setPurNotes] = useState('');
  const [purItems, setPurItems] = useState<{ productId: string; quantity: string; unitCost: string }[]>([
    { productId: products[0] ? String(products[0].id) : '', quantity: '1', unitCost: products[0] ? String(products[0].costPrice) : '0' },
  ]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPost('/api/customers', { ...custForm, balanceDue: Number(custForm.balanceDue) || 0 });
      setCustModal(false);
      setCustForm({ name: '', phone: '', notes: '', balanceDue: '0' });
      notify('تمت إضافة العميل.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الإضافة.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPost('/api/suppliers', { ...supForm, balanceDue: Number(supForm.balanceDue) || 0 });
      setSupModal(false);
      setSupForm({ name: '', phone: '', company: '', notes: '', balanceDue: '0' });
      notify('تمت إضافة المورد.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الإضافة.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    setSaving(true);
    try {
      const url =
        payModal.kind === 'customer'
          ? `/api/customers/${payModal.id}/payments`
          : `/api/suppliers/${payModal.id}/payments`;
      await apiPost(url, { amount: Number(payAmount) || 0, note: payNote });
      setPayModal(null);
      setPayAmount('');
      setPayNote('');
      notify(payModal.kind === 'customer' ? 'تم تحصيل الدفعة من العميل.' : 'تم سداد الدفعة للمورد.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر التسجيل.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openLedger = async (id: number) => {
    try {
      const res = await apiGet<NonNullable<typeof ledger>>(`/api/customers/${id}/ledger`);
      setLedger(res);
    } catch {
      notify('تعذر تحميل كشف الحساب.', 'error');
    }
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purSupplierId) {
      notify('اختر المورد أولاً.', 'error');
      return;
    }
    const validItems = purItems
      .filter((i) => i.productId && Number(i.quantity) > 0)
      .map((i) => ({ productId: Number(i.productId), quantity: Number(i.quantity), unitCost: Number(i.unitCost) || 0 }));
    if (validItems.length === 0) {
      notify('أضف صنفاً واحداً على الأقل.', 'error');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/purchases', {
        supplierId: Number(purSupplierId),
        paidAmount: Number(purPaid) || 0,
        notes: purNotes,
        items: validItems,
      });
      setPurModal(false);
      notify('تم تسجيل فاتورة الشراء وتحديث المخزون تلقائياً.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر حفظ المشتريات.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const totalCustomerDebt = customers.reduce((a, c) => a + Number(c.balanceDue), 0);
  const totalSupplierDebt = suppliers.reduce((a, s) => a + Number(s.balanceDue), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
          <button
            onClick={() => setSection('customers')}
            className={`h-9 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
              section === 'customers' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600'
            }`}
          >
            <Users className="w-4 h-4" />
            العملاء والديون ({customers.length})
          </button>
          <button
            onClick={() => setSection('suppliers')}
            className={`h-9 px-4 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${
              section === 'suppliers' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600'
            }`}
          >
            <Building2 className="w-4 h-4" />
            الموردون والمشتريات ({suppliers.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {section === 'customers' ? (
            <button onClick={() => setCustModal(true)} className="h-10 px-4 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold flex items-center gap-1.5 cursor-pointer">
              <Plus className="w-4 h-4" /> إضافة عميل
            </button>
          ) : (
            <>
              <button onClick={() => setSupModal(true)} className="h-10 px-4 rounded-xl bg-[#0B192C] text-white text-sm font-semibold flex items-center gap-1.5 cursor-pointer">
                <Plus className="w-4 h-4" /> مورد جديد
              </button>
              <button
                onClick={() => {
                  setPurSupplierId(suppliers[0] ? String(suppliers[0].id) : '');
                  setPurItems([{ productId: products[0] ? String(products[0].id) : '', quantity: '1', unitCost: products[0] ? String(products[0].costPrice) : '0' }]);
                  setPurPaid('');
                  setPurModal(true);
                }}
                className="h-10 px-4 rounded-xl bg-[#1D63DC] text-white text-sm font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" /> فاتورة شراء
              </button>
            </>
          )}
        </div>
      </div>

      {section === 'customers' ? (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-700">إجمالي الديون المستحقة على العملاء</span>
            <span className="font-mono text-xl font-extrabold text-rose-700 tabular-nums">
              {fmtMoney(totalCustomerDebt, settings.currency)}
            </span>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">العميل</th>
                    <th className="py-3 px-4 text-right">الهاتف</th>
                    <th className="py-3 px-4 text-left">إجمالي المشتريات</th>
                    <th className="py-3 px-4 text-left">المبلغ المستحق</th>
                    <th className="py-3 px-4 text-right">ملاحظات</th>
                    <th className="py-3 px-4 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {customers.length === 0 ? (
                    <tr><td colSpan={6} className="py-10 text-center text-slate-400">لا يوجد عملاء مسجلون.</td></tr>
                  ) : (
                    customers.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-bold text-slate-900">{c.name}</td>
                        <td className="py-3 px-4 font-mono text-slate-600" dir="ltr">{c.phone || '—'}</td>
                        <td className="py-3 px-4 text-left font-mono tabular-nums">{fmtMoney(c.totalPurchases, settings.currency)}</td>
                        <td className={`py-3 px-4 text-left font-mono font-bold tabular-nums ${Number(c.balanceDue) > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {fmtMoney(c.balanceDue, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-slate-500">{c.notes || '—'}</td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <button onClick={() => openLedger(c.id)} className="h-7 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold flex items-center gap-1 cursor-pointer">
                              <Eye className="w-3.5 h-3.5" /> كشف حساب
                            </button>
                            {Number(c.balanceDue) > 0 && (
                              <button
                                onClick={() => {
                                  setPayAmount(String(c.balanceDue));
                                  setPayModal({ kind: 'customer', id: c.id, name: c.name, due: Number(c.balanceDue) });
                                }}
                                className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <Banknote className="w-3.5 h-3.5" /> تحصيل
                              </button>
                            )}
                          </div>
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
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-700">إجمالي المستحق للموردين</span>
            <span className="font-mono text-xl font-extrabold text-amber-700 tabular-nums">
              {fmtMoney(totalSupplierDebt, settings.currency)}
            </span>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-bold text-sm text-[#0B192C]">قائمة الموردين</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">المورد</th>
                    <th className="py-3 px-4 text-right">الشركة</th>
                    <th className="py-3 px-4 text-right">الهاتف</th>
                    <th className="py-3 px-4 text-left">المديونية المستحقة</th>
                    <th className="py-3 px-4 text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-slate-400">لا يوجد موردون مسجلون.</td></tr>
                  ) : (
                    suppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-bold text-slate-900">{s.name}</td>
                        <td className="py-3 px-4 text-slate-600">{s.company || '—'}</td>
                        <td className="py-3 px-4 font-mono text-slate-600" dir="ltr">{s.phone || '—'}</td>
                        <td className={`py-3 px-4 text-left font-mono font-bold tabular-nums ${Number(s.balanceDue) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {fmtMoney(s.balanceDue, settings.currency)}
                        </td>
                        <td className="py-3 px-4 text-center">
                          {Number(s.balanceDue) > 0 && (
                            <button
                              onClick={() => {
                                setPayAmount(String(s.balanceDue));
                                setPayModal({ kind: 'supplier', id: s.id, name: s.name, due: Number(s.balanceDue) });
                              }}
                              className="h-7 px-3 rounded-lg bg-[#0B192C] text-white font-semibold cursor-pointer"
                            >
                              سداد دفعة
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 font-bold text-sm text-[#0B192C]">سجل فواتير الشراء</div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-3 px-4 text-right">رقم الفاتورة</th>
                    <th className="py-3 px-4 text-right">المورد</th>
                    <th className="py-3 px-4 text-left">الإجمالي</th>
                    <th className="py-3 px-4 text-left">المدفوع</th>
                    <th className="py-3 px-4 text-left">المتبقي</th>
                    <th className="py-3 px-4 text-right">التاريخ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.length === 0 ? (
                    <tr><td colSpan={6} className="py-8 text-center text-slate-400">لا توجد فواتير شراء مسجلة.</td></tr>
                  ) : (
                    purchases.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 px-4 font-mono font-semibold">{p.invoiceNumber}</td>
                        <td className="py-3 px-4">{p.supplierName}</td>
                        <td className="py-3 px-4 text-left font-mono font-bold tabular-nums">{fmtMoney(p.subtotal, settings.currency)}</td>
                        <td className="py-3 px-4 text-left font-mono text-emerald-700 tabular-nums">{fmtMoney(p.paidAmount, settings.currency)}</td>
                        <td className="py-3 px-4 text-left font-mono text-amber-700 tabular-nums">{fmtMoney(p.remainingAmount, settings.currency)}</td>
                        <td className="py-3 px-4 text-slate-500 tabular-nums">{fmtDateTime(p.createdAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Customer Modal */}
      {custModal && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">إضافة عميل</h3>
              <button onClick={() => setCustModal(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleAddCustomer} className="p-5 space-y-3">
              <input required placeholder="اسم العميل *" value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <input placeholder="رقم الهاتف" value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <input type="number" step="0.01" placeholder="رصيد مدين افتتاحي (إن وجد)" value={custForm.balanceDue} onChange={(e) => setCustForm({ ...custForm, balanceDue: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <input placeholder="ملاحظات" value={custForm.notes} onChange={(e) => setCustForm({ ...custForm, notes: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <button type="submit" disabled={saving} className="w-full h-10 rounded-xl bg-[#1D63DC] text-white font-semibold text-sm cursor-pointer">حفظ العميل</button>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Modal */}
      {supModal && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">إضافة مورد</h3>
              <button onClick={() => setSupModal(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleAddSupplier} className="p-5 space-y-3">
              <input required placeholder="اسم المورد *" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <input placeholder="اسم الشركة" value={supForm.company} onChange={(e) => setSupForm({ ...supForm, company: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <input placeholder="رقم الهاتف" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <input type="number" step="0.01" placeholder="رصيد مستحق افتتاحي" value={supForm.balanceDue} onChange={(e) => setSupForm({ ...supForm, balanceDue: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <button type="submit" disabled={saving} className="w-full h-10 rounded-xl bg-[#1D63DC] text-white font-semibold text-sm cursor-pointer">حفظ المورد</button>
            </form>
          </div>
        </div>
      )}

      {/* Payment Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">{payModal.kind === 'customer' ? 'تحصيل من عميل' : 'سداد لمورد'}: {payModal.name}</h3>
              <button onClick={() => setPayModal(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handlePayment} className="p-5 space-y-3">
              <p className="text-xs text-slate-500">المبلغ المستحق الحالي: <strong className="font-mono text-rose-700">{fmtMoney(payModal.due, settings.currency)}</strong></p>
              <input type="number" step="0.01" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
              <input placeholder="ملاحظة الدفعة" value={payNote} onChange={(e) => setPayNote(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
              <button type="submit" disabled={saving} className="w-full h-10 rounded-xl bg-emerald-600 text-white font-semibold text-sm cursor-pointer">تأكيد الدفعة</button>
            </form>
          </div>
        </div>
      )}

      {/* Purchase Invoice Modal */}
      {purModal && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">تسجيل فاتورة شراء (تزيد المخزون تلقائياً)</h3>
              <button onClick={() => setPurModal(false)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <form onSubmit={handleCreatePurchase} className="p-5 space-y-3 max-h-[80vh] overflow-y-auto">
              <select required value={purSupplierId} onChange={(e) => setPurSupplierId(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm">
                <option value="">— اختر المورد —</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>

              <div className="space-y-2">
                {purItems.map((it, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={it.productId}
                      onChange={(e) => {
                        const prod = products.find((p) => p.id === Number(e.target.value));
                        setPurItems((prev) =>
                          prev.map((x, k) => (k === idx ? { ...x, productId: e.target.value, unitCost: prod ? String(prod.costPrice) : x.unitCost } : x)),
                        );
                      }}
                      className="col-span-6 h-9 px-2 rounded-lg border border-slate-300 bg-white text-xs"
                    >
                      <option value="">اختر منتج</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <input type="number" min="1" placeholder="كمية" value={it.quantity} onChange={(e) => setPurItems((p) => p.map((x, k) => (k === idx ? { ...x, quantity: e.target.value } : x)))} className="col-span-2 h-9 px-2 rounded-lg border border-slate-300 font-mono text-xs" />
                    <input type="number" step="0.01" placeholder="التكلفة" value={it.unitCost} onChange={(e) => setPurItems((p) => p.map((x, k) => (k === idx ? { ...x, unitCost: e.target.value } : x)))} className="col-span-3 h-9 px-2 rounded-lg border border-slate-300 font-mono text-xs" />
                    <button type="button" onClick={() => setPurItems((p) => p.filter((_, k) => k !== idx))} className="col-span-1 text-rose-600 flex justify-center cursor-pointer">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setPurItems((p) => [...p, { productId: products[0] ? String(products[0].id) : '', quantity: '1', unitCost: '0' }])}
                  className="text-xs font-semibold text-[#1D63DC] hover:underline cursor-pointer"
                >
                  + إضافة صنف آخر
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="text-xs text-slate-600 block mb-1">المبلغ المدفوع للمورد</label>
                  <input type="number" step="0.01" value={purPaid} onChange={(e) => setPurPaid(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
                </div>
                <div>
                  <label className="text-xs text-slate-600 block mb-1">ملاحظات</label>
                  <input value={purNotes} onChange={(e) => setPurNotes(e.target.value)} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
                </div>
              </div>
              <button type="submit" disabled={saving} className="w-full h-11 rounded-xl bg-[#1D63DC] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                حفظ فاتورة الشراء وتزويد المخزون
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Customer Ledger Modal */}
      {ledger && (
        <div className="fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 bg-[#0B192C] text-white">
              <h3 className="font-bold text-sm">كشف حساب: {ledger.customer.name}</h3>
              <button onClick={() => setLedger(null)} className="cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl"><span className="text-slate-500 block">إجمالي المشتريات</span><strong className="font-mono text-base">{fmtMoney(ledger.customer.totalPurchases, settings.currency)}</strong></div>
                <div className="p-3 bg-rose-50 rounded-xl"><span className="text-rose-700 block">المستحق حالياً</span><strong className="font-mono text-base text-rose-800">{fmtMoney(ledger.customer.balanceDue, settings.currency)}</strong></div>
              </div>
              <div>
                <h4 className="font-bold text-slate-700 mb-2">الفواتير السابقة ({ledger.sales.length})</h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {ledger.sales.map((s) => (
                    <div key={s.id} className="p-2.5 flex justify-between">
                      <span className="font-mono font-semibold">{s.invoiceNumber}</span>
                      <span className="font-mono">{fmtMoney(s.total, settings.currency)}</span>
                      <span className="font-mono text-rose-700">متبقٍ: {fmtMoney(s.remainingAmount, settings.currency)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-bold text-slate-700 mb-2">سجل المدفوعات ({ledger.payments.length})</h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {ledger.payments.map((p) => (
                    <div key={p.id} className="p-2.5 flex justify-between">
                      <span>{p.note || 'دفعة سداد'}</span>
                      <span className="font-mono text-emerald-700 font-bold">{fmtMoney(p.amount, settings.currency)}</span>
                      <span className="text-slate-400">{fmtDateTime(p.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
