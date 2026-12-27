import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, categories, storeSettings } from '../db/schema.ts';
import { PRODUCT_CATEGORIES } from '../shared/constants.ts';
import type { DbUser } from '../middleware/auth.ts';

export function toNum(val: string | number | null | undefined, fallback = 0): number {
  if (val === null || val === undefined) return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function moneyStr(val: number): string {
  return round2(val).toFixed(2);
}

export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthStr(): string {
  return new Date().toISOString().slice(0, 7);
}

export function generateBarcodeEAN13(): string {
  // Prefix 200 (internal retail EAN-13 range)
  const base = '200' + Math.floor(100000000 + Math.random() * 900000000).toString();
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(base[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return base + check.toString();
}

export function generateSKU(prefix = 'MP'): string {
  const num = Math.floor(10000 + Math.random() * 90000);
  const ts = Date.now().toString(36).slice(-3).toUpperCase();
  return `${prefix}-${ts}${num}`;
}

export async function logAudit(
  user: DbUser | undefined,
  action: string,
  entityType: string,
  entityId: string | number,
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      userId: user?.id ?? null,
      userEmail: user?.email ?? '',
      action,
      entityType,
      entityId: String(entityId),
      detailsJson: details,
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export async function ensureBaseConfig(): Promise<void> {
  try {
    const existingSettings = await db.select().from(storeSettings).limit(1);
    if (existingSettings.length === 0) {
      await db.insert(storeSettings).values({
        storeName: 'موبايل ميدو العبور',
        storePhone: '01000000000',
        storeAddress: 'الشارع الرئيسي - وسط البلد',
        currency: 'ج.م',
        receiptFooter: 'شكراً لتسوقكم معنا — الضمان سارٍ بإيصال الفاتورة',
        defaultLabelSize: '50x30',
        taxRate: '0',
      });
    }

    const existingCats = await db.select().from(categories).limit(1);
    if (existingCats.length === 0) {
      for (let i = 0; i < PRODUCT_CATEGORIES.length; i++) {
        const c = PRODUCT_CATEGORIES[i];
        await db
          .insert(categories)
          .values({
            nameAr: c.nameAr,
            nameEn: c.slug,
            slug: c.slug,
            colorHex: c.colorHex,
            sortOrder: i + 1,
          })
          .onConflictDoNothing({ target: categories.slug });
      }
    }
  } catch (err) {
    console.error('ensureBaseConfig failed:', err);
  }
}

export async function getStoreSettings() {
  await ensureBaseConfig();
  const rows = await db.select().from(storeSettings).limit(1);
  return rows[0];
}

export async function updateStoreSettings(patch: Partial<{
  storeName: string;
  storePhone: string;
  storeAddress: string;
  currency: string;
  receiptFooter: string;
  defaultLabelSize: string;
  taxRate: string;
}>) {
  const current = await getStoreSettings();
  const updated = await db
    .update(storeSettings)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(storeSettings.id, current.id))
    .returning();
  return updated[0];
}

export function sanitizePgError(err: unknown, fallbackMessage = 'حدث خطأ في قاعدة البيانات.'): {
  status: number;
  message: string;
} {
  const e = err as { code?: string; cause?: { code?: string }; message?: string };
  const code = e?.code ?? e?.cause?.code;
  if (code === '23505') {
    return { status: 409, message: 'القيمة مدخلة مسبقاً (الباركود أو الكود مكرر).' };
  }
  if (code === '23503') {
    return { status: 400, message: 'لا يمكن إتمام العملية لوجود بيانات مرتبطة.' };
  }
  if (code === '22P02') {
    return { status: 400, message: 'تنسيق البيانات المدخلة غير صحيح.' };
  }
  return { status: 500, message: fallbackMessage };
}

export function isSafeHttpUrl(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}
