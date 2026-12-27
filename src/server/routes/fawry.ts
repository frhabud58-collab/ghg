import { Router } from 'express';
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  employees,
  fawryDailyOpenings,
  fawryTransactions,
  type FawryServiceType,
} from '../../db/schema.ts';
import type { AuthRequest } from '../../middleware/auth.ts';
import { moneyStr, round2, todayDateStr, toNum } from '../helpers.ts';

const router = Router();

const SERVICE_TYPES: FawryServiceType[] = [
  'mobile_balance',
  'electricity',
  'gas',
  'water',
  'internet',
  'other',
  'topup',
];

function canAccessFawry(req: AuthRequest): boolean {
  const u = req.dbUser;
  if (!u) return false;
  return (
    u.role === 'owner' ||
    u.role === 'manager' ||
    u.role === 'cashier' ||
    u.role === 'accountant' ||
    Boolean(u.permissionsJson?.pos || u.permissionsJson?.reports)
  );
}

export async function buildFawryDayData(date: string) {
  const [openingRows, txs, emps] = await Promise.all([
    db
      .select()
      .from(fawryDailyOpenings)
      .where(eq(fawryDailyOpenings.businessDate, date))
      .limit(1),
    db
      .select()
      .from(fawryTransactions)
      .where(eq(fawryTransactions.businessDate, date))
      .orderBy(desc(fawryTransactions.id)),
    db.select({ id: employees.id, name: employees.name }).from(employees),
  ]);

  const empMap = new Map(emps.map((e) => [e.id, e.name]));
  const op = openingRows[0] ?? null;

  let totalServicesAmount = 0;
  let totalTopups = 0;
  let totalFees = 0;
  let serviceTxCount = 0;

  const breakdownMap = new Map<
    FawryServiceType,
    { serviceType: FawryServiceType; count: number; amount: number; fees: number }
  >();
  for (const st of SERVICE_TYPES) {
    breakdownMap.set(st, { serviceType: st, count: 0, amount: 0, fees: 0 });
  }

  for (const t of txs) {
    const amt = toNum(t.amount);
    const fee = toNum(t.fee);
    const bucket = breakdownMap.get(t.serviceType);
    if (bucket) {
      bucket.count += 1;
      bucket.amount = round2(bucket.amount + amt);
      bucket.fees = round2(bucket.fees + fee);
    }

    if (t.serviceType === 'topup') {
      totalTopups += amt;
    } else {
      serviceTxCount += 1;
      totalServicesAmount += amt;
      totalFees += fee;
    }
  }

  const openingBalance = op ? toNum(op.openingBalance) : 0;
  const actualClosingBalance =
    op && op.actualClosingBalance !== null && op.actualClosingBalance !== undefined
      ? toNum(op.actualClosingBalance)
      : null;

  // Expected Fawry machine balance = opening + top-ups - customer charges
  const expectedBalance = round2(openingBalance + totalTopups - totalServicesAmount);
  const discrepancy =
    actualClosingBalance !== null ? round2(actualClosingBalance - expectedBalance) : null;
  // Cash collected in store drawer from Fawry services (top-ups are funded externally / reserve)
  const netCashDrawerFromFawry = round2(totalServicesAmount + totalFees);

  return {
    date,
    hasOpening: Boolean(op),
    openingBalance: round2(openingBalance),
    actualClosingBalance,
    openingNotes: op?.notes ?? '',
    txCount: txs.length,
    serviceTxCount,
    totalServicesAmount: round2(totalServicesAmount),
    totalTopups: round2(totalTopups),
    totalFees: round2(totalFees),
    expectedBalance,
    discrepancy,
    netCashDrawerFromFawry,
    breakdown: Array.from(breakdownMap.values()),
    transactions: txs.map((t) => ({
      id: t.id,
      businessDate: t.businessDate,
      serviceType: t.serviceType,
      provider: t.provider,
      customerRef: t.customerRef,
      amount: t.amount,
      fee: t.fee,
      employeeId: t.employeeId,
      employeeName: t.employeeId ? empMap.get(t.employeeId) ?? '-' : '-',
      note: t.note,
      createdAt: t.createdAt.toISOString(),
    })),
  };
}

// Get daily Fawry machine overview & transactions
router.get('/fawry/day', async (req: AuthRequest, res) => {
  if (!canAccessFawry(req)) {
    res.status(403).json({ error: 'ليس لديك صلاحية قسم ماكينة فوري.' });
    return;
  }
  const dateParam = String(req.query.date ?? todayDateStr()).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayDateStr();
  try {
    const data = await buildFawryDayData(date);
    res.json(data);
  } catch (err) {
    console.error('GET /fawry/day failed:', err);
    res.status(500).json({ error: 'تعذر تحميل بيانات ماكينة فوري.' });
  }
});

// Save opening balance & optional actual closing balance for reconciliation
const openingSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  openingBalance: z.coerce.number().min(0).default(0),
  actualClosingBalance: z.union([z.coerce.number().min(0), z.null(), z.literal('')]).optional(),
  notes: z.string().max(400).optional().default(''),
});

router.put('/fawry/opening', async (req: AuthRequest, res) => {
  if (!canAccessFawry(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const parsed = openingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات رصيد ماكينة فوري غير صحيحة.' });
    return;
  }

  const actualClosing =
    parsed.data.actualClosingBalance === null ||
    parsed.data.actualClosingBalance === undefined ||
    parsed.data.actualClosingBalance === ''
      ? null
      : moneyStr(parsed.data.actualClosingBalance);

  try {
    const [row] = await db
      .insert(fawryDailyOpenings)
      .values({
        businessDate: parsed.data.businessDate,
        openingBalance: moneyStr(parsed.data.openingBalance),
        actualClosingBalance: actualClosing,
        notes: parsed.data.notes,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [fawryDailyOpenings.businessDate],
        set: {
          openingBalance: moneyStr(parsed.data.openingBalance),
          actualClosingBalance: actualClosing,
          notes: parsed.data.notes,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.json({ opening: row });
  } catch (err) {
    console.error('PUT /fawry/opening failed:', err);
    res.status(500).json({ error: 'تعذر حفظ رصيد ماكينة فوري.' });
  }
});

// Create a Fawry service / top-up transaction
const txSchema = z.object({
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  serviceType: z.enum([
    'mobile_balance',
    'electricity',
    'gas',
    'water',
    'internet',
    'other',
    'topup',
  ]),
  provider: z.string().trim().max(80).optional().default(''),
  customerRef: z.string().trim().max(120).optional().default(''),
  amount: z.coerce.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
  fee: z.coerce.number().min(0).optional().default(0),
  employeeId: z.coerce.number().int().positive().nullable().optional(),
  note: z.string().trim().max(300).optional().default(''),
});

router.post('/fawry/transactions', async (req: AuthRequest, res) => {
  if (!canAccessFawry(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const parsed = txSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات العملية غير صحيحة.' });
    return;
  }

  try {
    const feeValue = parsed.data.serviceType === 'topup' ? 0 : parsed.data.fee;
    const [created] = await db
      .insert(fawryTransactions)
      .values({
        businessDate: parsed.data.businessDate,
        serviceType: parsed.data.serviceType,
        provider: parsed.data.provider,
        customerRef: parsed.data.customerRef,
        amount: moneyStr(parsed.data.amount),
        fee: moneyStr(feeValue),
        employeeId: parsed.data.employeeId ?? null,
        note: parsed.data.note,
        createdByUserId: req.dbUser?.id ?? null,
      })
      .returning();

    res.status(201).json({ transaction: created });
  } catch (err) {
    console.error('POST /fawry/transactions failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل عملية فوري.' });
  }
});

// Delete a Fawry transaction
router.delete('/fawry/transactions/:id', async (req: AuthRequest, res) => {
  if (!canAccessFawry(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف العملية غير صالح.' });
    return;
  }
  try {
    await db.delete(fawryTransactions).where(eq(fawryTransactions.id, id));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /fawry/transactions/:id failed:', err);
    res.status(500).json({ error: 'تعذر حذف عملية فوري.' });
  }
});

export default router;
