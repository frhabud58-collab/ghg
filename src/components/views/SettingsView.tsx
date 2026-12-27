import { useEffect, useState } from 'react';
import { Download, ShieldCheck, Store, History, Loader2 } from 'lucide-react';
import { apiGet, apiPut, fmtDateTime } from '../../lib/api.ts';
import { exportBackupJson } from '../../lib/firestoreApi.ts';
import { ROLE_LABELS_AR } from '../../shared/constants.ts';
import type { AuthUser, StoreSettings } from '../../types/erp.ts';
import type { UserRole } from '../../db/schema.ts';

interface SettingsViewProps {
  settings: StoreSettings;
  onRefresh: () => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

interface AuditLogRow {
  id: number;
  userEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  createdAt: string;
}

export function SettingsView({ settings, onRefresh, notify }: SettingsViewProps) {
  const [form, setForm] = useState({
    storeName: settings.storeName,
    storePhone: settings.storePhone,
    storeAddress: settings.storeAddress,
    currency: settings.currency,
    receiptFooter: settings.receiptFooter,
    defaultLabelSize: settings.defaultLabelSize,
  });
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [saving, setSaving] = useState(false);

  const loadAdminData = async () => {
    try {
      const [uRes, lRes] = await Promise.all([
        apiGet<{ users: AuthUser[] }>('/api/users'),
        apiGet<{ logs: AuditLogRow[] }>('/api/audit-logs'),
      ]);
      setUsers(uRes.users);
      setLogs(lRes.logs);
    } catch {
      // silent if not owner
    }
  };

  useEffect(() => {
    loadAdminData();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiPut('/api/settings', form);
      notify('تم حفظ إعدادات المتجر بنجاح.');
      onRefresh();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر الحفظ.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (userId: number, role: UserRole) => {
    try {
      await apiPut(`/api/users/${userId}`, { role });
      notify('تم تحديث صلاحيات المستخدم.');
      loadAdminData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تعذر التحديث.', 'error');
    }
  };

  const handleBackup = async () => {
    try {
      const backup = await exportBackupJson();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mobileplus-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify('تم تحميل النسخة الاحتياطية لقاعدة البيانات بنجاح.');
    } catch {
      notify('تعذر تحميل النسخة الاحتياطية.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Store Settings */}
      <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Store className="w-5 h-5 text-[#1D63DC]" />
            <h3 className="font-bold text-base text-[#0B192C]">إعدادات المتجر والفواتير</h3>
          </div>
          <button
            type="button"
            onClick={handleBackup}
            className="h-9 px-3.5 rounded-lg bg-[#0B192C] hover:bg-[#132945] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            نسخة احتياطية JSON
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">اسم المحل</label>
            <input value={form.storeName} onChange={(e) => setForm({ ...form, storeName: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">رقم الهاتف</label>
            <input dir="ltr" value={form.storePhone} onChange={(e) => setForm({ ...form, storePhone: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">العملة</label>
            <input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs font-semibold text-slate-700 block mb-1">العنوان</label>
            <input value={form.storeAddress} onChange={(e) => setForm({ ...form, storeAddress: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-700 block mb-1">مقاس ملصق الباركود الافتراضي</label>
            <select value={form.defaultLabelSize} onChange={(e) => setForm({ ...form, defaultLabelSize: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono">
              <option value="40x25">40x25 mm</option>
              <option value="50x30">50x30 mm</option>
              <option value="60x40">60x40 mm</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="text-xs font-semibold text-slate-700 block mb-1">رسالة أسفل الفاتورة</label>
            <input value={form.receiptFooter} onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })} className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm" />
          </div>
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="h-10 px-6 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] text-white font-semibold text-sm flex items-center gap-2 cursor-pointer">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            حفظ الإعدادات
          </button>
        </div>
      </form>

      {/* Users & Roles */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#1D63DC]" />
          <h3 className="font-bold text-sm text-[#0B192C]">إدارة الصلاحيات والحسابات ({users.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="py-3 px-4 text-right">المستخدم</th>
                <th className="py-3 px-4 text-right">البريد الإلكتروني</th>
                <th className="py-3 px-4 text-right">الدور والصلاحية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-4 font-bold text-slate-900">{u.displayName}</td>
                  <td className="py-3 px-4 font-mono text-slate-600" dir="ltr">{u.email}</td>
                  <td className="py-3 px-4">
                    <select
                      value={u.role}
                      onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white font-semibold text-xs"
                    >
                      {Object.entries(ROLE_LABELS_AR).map(([k, v]) => (
                        <option key={k} value={k}>{v}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Logs */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center gap-2">
          <History className="w-5 h-5 text-[#1D63DC]" />
          <h3 className="font-bold text-sm text-[#0B192C]">سجل العمليات والتعديلات (آخر 200 عملية)</h3>
        </div>
        <div className="max-h-[300px] overflow-y-auto divide-y divide-slate-100 text-xs">
          {logs.map((l) => (
            <div key={l.id} className="px-5 py-2.5 flex items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-slate-800">{l.action}</span>
                <span className="text-slate-400"> · {l.entityType} #{l.entityId}</span>
                <p className="text-[11px] text-slate-500">{l.userEmail}</p>
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums">{fmtDateTime(l.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
