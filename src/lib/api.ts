import * as XLSX from 'xlsx';
import { firestoreApiRequest } from './firestoreApi.ts';

export async function apiGet<T>(url: string): Promise<T> {
  return firestoreApiRequest<T>('GET', url);
}

export async function apiPost<T>(url: string, body: unknown): Promise<T> {
  return firestoreApiRequest<T>('POST', url, body);
}

export async function apiPut<T>(url: string, body: unknown): Promise<T> {
  return firestoreApiRequest<T>('PUT', url, body);
}

export async function apiDelete<T>(url: string): Promise<T> {
  return firestoreApiRequest<T>('DELETE', url);
}

export function fmtMoney(val: string | number | null | undefined, currency = 'ج.م'): string {
  const n = Number(val ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  return `${safe.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${currency}`;
}

export function fmtDate(val: string | Date | null | undefined): string {
  if (!val) return '-';
  const d = typeof val === 'string' ? new Date(val) : val;
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('ar-EG', { year: 'numeric', month: '2-digit', day: '2-digit' });
}

export function fmtDateTime(val: string | Date | null | undefined): string {
  if (!val) return '-';
  const d = typeof val === 'string' ? new Date(val) : val;
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('ar-EG', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

export function exportToExcel(filename: string, sheetName: string, rows: Record<string, unknown>[]) {
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 30));
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export function formatWhatsAppUrl(phone: string, message: string): string {
  let clean = phone.replace(/[^\d+]/g, '');
  if (clean.startsWith('01')) clean = '2' + clean;
  if (clean.startsWith('+')) clean = clean.slice(1);
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

export function fileToBase64(file: File): Promise<{ base64: string; mimeType: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve({ base64, mimeType: file.type || 'image/jpeg', dataUrl });
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
    reader.readAsDataURL(file);
  });
}
