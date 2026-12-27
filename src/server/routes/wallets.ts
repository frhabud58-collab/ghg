import { Router } from 'express';
import { z } from 'zod';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  customers,
  dailyClosures,
  employees,
  expenses,
  fawryTransactions,
  printingServices,
  products,
  purchaseItems,
  purchases,
  repairs,
  saleItems,
  sales,
  stockMovements,
  suppliers,
  users,
  walletAccounts,
  walletDailyOpenings,
  walletTransactions,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import {
  currentMonthStr,
  logAudit,
  moneyStr,
  round2,
  sanitizePgError,
  todayDateStr,
  toNum,
  updateStoreSettings,
} from '../helpers.ts';
import { buildFawryDayData } from './fawry.ts';

const router = Router();

function canAccessWallets(req: AuthRequest): boolean {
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

async function ensureDefaultWallets() {
  const existing = await db.select().from(walletAccounts).limit(1);
  if (existing.length > 0) return;
  await db.insert(walletAccounts).values([
    {
      name: 'فودافون كاش',
      provider: 'vodafone_cash',
      accountNumber: '',
      isActive: true,
      sortOrder: 1,
    },
    {
      name: 'إنستاباي',
      provider: 'instapay',
      accountNumber: '',
      isActive: true,
      sortOrder: 2,
    },
  ]);
}

export async function buildWalletDayData(date: string) {
  await ensureDefaultWallets();

  const [accounts, openings, txs, emps] = await Promise.all([
    db
      .select()
      .from(walletAccounts)
      .where(eq(walletAccounts.isActive, true))
      .orderBy(asc(walletAccounts.sortOrder), asc(walletAccounts.id)),
    db.select().from(walletDailyOpenings).where(eq(walletDailyOpenings.businessDate, date)),
    db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.businessDate, date))
      .orderBy(desc(walletTransactions.id)),
    db.select({ id: employees.id, name: employees.name }).from(employees),
  ]);

  const empMap = new Map(emps.map((e) => [e.id, e.name]));
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const openingMap = new Map(openings.map((o) => [o.walletId, o]));

  const summaries = accounts.map((wallet) => {
    const op = openingMap.get(wallet.id);
    const wTxs = txs.filter((t) => t.walletId === wallet.id);

    let sentToCustomer = 0;
    let receivedFromCustomer = 0;
    let topups = 0;
    let ownerWithdraws = 0;
    let totalFees = 0;

    for (const t of wTxs) {
      const amt = toNum(t.amount);
      const fee = toNum(t.fee);
      totalFees += fee;
      if (t.txType === 'send_to_customer') sentToCustomer += amt;
      else if (t.txType === 'receive_from_customer') receivedFromCustomer += amt;
      else if (t.txType === 'topup') topups += amt;
      else if (t.txType === 'withdraw_owner') ownerWithdraws += amt;
    }

    const openingBalance = op ? toNum(op.openingBalance) : 0;
    const openingCashDrawer = op ? toNum(op.openingCashDrawer) : 0;
    const actualClosingBalance =
      op && op.actualClosingBalance !== null && op.actualClosingBalance !== undefined
        ? toNum(op.actualClosingBalance)
        : null;

    // Expected wallet balance = opening + money in (received from customer + topups) - money out (sent to customer + owner withdraws)
    const expectedWalletBalance = round2(
      openingBalance + receivedFromCustomer + topups - sentToCustomer - ownerWithdraws,
    );

    // Cash drawer delta from wallet ops:
    // - send_to_customer: customer gives cash (+amount + fee)
    // - receive_from_customer: cashier pays cash to customer (-amount + fee)
    const cashDrawerDelta = round2(sentToCustomer - receivedFromCustomer + totalFees);
    const expectedCashDrawer = round2(openingCashDrawer + cashDrawerDelta);
    const discrepancy =
      actualClosingBalance !== null ? round2(actualClosingBalance - expectedWalletBalance) : null;

    return {
      wallet: {
        id: wallet.id,
        name: wallet.name,
        provider: wallet.provider,
        accountNumber: wallet.accountNumber,
        isActive: wallet.isActive,
        sortOrder: wallet.sortOrder,
      },
      openingBalance: round2(openingBalance),
      openingCashDrawer: round2(openingCashDrawer),
      actualClosingBalance,
      openingNotes: op?.notes ?? '',
      hasOpening: Boolean(op),
      sentToCustomer: round2(sentToCustomer),
      receivedFromCustomer: round2(receivedFromCustomer),
      topups: round2(topups),
      ownerWithdraws: round2(ownerWithdraws),
      totalFees: round2(totalFees),
      txCount: wTxs.length,
      expectedWalletBalance,
      cashDrawerDelta,
      expectedCashDrawer,
      discrepancy,
    };
  });

  const transactions = txs.map((t) => {
    const acc = accMap.get(t.walletId);
    return {
      id: t.id,
      walletId: t.walletId,
      walletName: acc?.name ?? 'محفظة',
      walletProvider: acc?.provider ?? 'other',
      businessDate: t.businessDate,
      txType: t.txType,
      amount: t.amount,
      fee: t.fee,
      counterparty: t.counterparty,
      employeeId: t.employeeId,
      employeeName: t.employeeId ? empMap.get(t.employeeId) ?? '-' : '-',
      note: t.note,
      createdAt: t.createdAt.toISOString(),
    };
  });

  return {
    date,
    accounts,
    summaries,
    transactions,
    totals: {
      txCount: transactions.length,
      totalOpeningBalance: round2(summaries.reduce((a, s) => a + s.openingBalance, 0)),
      totalExpectedBalance: round2(summaries.reduce((a, s) => a + s.expectedWalletBalance, 0)),
      totalSentToCustomer: round2(summaries.reduce((a, s) => a + s.sentToCustomer, 0)),
      totalReceivedFromCustomer: round2(summaries.reduce((a, s) => a + s.receivedFromCustomer, 0)),
      totalTopups: round2(summaries.reduce((a, s) => a + s.topups, 0)),
      totalOwnerWithdraws: round2(summaries.reduce((a, s) => a + s.ownerWithdraws, 0)),
      totalFees: round2(summaries.reduce((a, s) => a + s.totalFees, 0)),
      netCashDrawerFromWallets: round2(summaries.reduce((a, s) => a + s.cashDrawerDelta, 0)),
    },
  };
}

// Get daily wallets overview & transactions
router.get('/wallets/day', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'ليس لديك صلاحية قسم المحافظ والتحويلات.' });
    return;
  }
  const dateParam = String(req.query.date ?? todayDateStr()).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayDateStr();
  try {
    const data = await buildWalletDayData(date);
    res.json(data);
  } catch (err) {
    console.error('GET /wallets/day failed:', err);
    res.status(500).json({ error: 'تعذر تحميل بيانات المحافظ والتحويلات.' });
  }
});

// Add new wallet account (extra Vodafone Cash line, Orange, Etisalat, We Pay, InstaPay...)
const accountSchema = z.object({
  name: z.string().trim().min(1, 'اسم المحفظة مطلوب').max(80),
  provider: z
    .enum(['vodafone_cash', 'instapay', 'orange_cash', 'etisalat_cash', 'we_pay', 'other'])
    .default('vodafone_cash'),
  accountNumber: z.string().trim().max(80).optional().default(''),
});

router.post('/wallets/accounts', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const parsed = accountSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات المحفظة غير صحيحة.' });
    return;
  }
  try {
    const [created] = await db
      .insert(walletAccounts)
      .values({
        name: parsed.data.name,
        provider: parsed.data.provider,
        accountNumber: parsed.data.accountNumber,
        isActive: true,
        sortOrder: 10,
      })
      .returning();
    res.status(201).json({ account: created });
  } catch (err) {
    console.error('POST /wallets/accounts failed:', err);
    res.status(500).json({ error: 'تعذر إضافة المحفظة.' });
  }
});

router.delete('/wallets/accounts/:id', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req) || (req.dbUser?.role !== 'owner' && req.dbUser?.role !== 'manager')) {
    res.status(403).json({ error: 'حذف المحافظ متاح للمالك أو المدير فقط.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف المحفظة غير صالح.' });
    return;
  }
  try {
    await db.update(walletAccounts).set({ isActive: false }).where(eq(walletAccounts.id, id));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /wallets/accounts/:id failed:', err);
    res.status(500).json({ error: 'تعذر حذف المحفظة.' });
  }
});

// Save opening balance & optional actual closing balance for reconciliation
const openingSchema = z.object({
  walletId: z.coerce.number().int().positive(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  openingBalance: z.coerce.number().min(0).default(0),
  openingCashDrawer: z.coerce.number().min(0).default(0),
  actualClosingBalance: z.union([z.coerce.number().min(0), z.null(), z.literal('')]).optional(),
  notes: z.string().max(400).optional().default(''),
});

router.put('/wallets/opening', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const parsed = openingSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'بيانات رصيد البداية غير صحيحة.' });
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
      .insert(walletDailyOpenings)
      .values({
        walletId: parsed.data.walletId,
        businessDate: parsed.data.businessDate,
        openingBalance: moneyStr(parsed.data.openingBalance),
        openingCashDrawer: moneyStr(parsed.data.openingCashDrawer),
        actualClosingBalance: actualClosing,
        notes: parsed.data.notes,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [walletDailyOpenings.walletId, walletDailyOpenings.businessDate],
        set: {
          openingBalance: moneyStr(parsed.data.openingBalance),
          openingCashDrawer: moneyStr(parsed.data.openingCashDrawer),
          actualClosingBalance: actualClosing,
          notes: parsed.data.notes,
          updatedAt: new Date(),
        },
      })
      .returning();

    res.json({ opening: row });
  } catch (err) {
    console.error('PUT /wallets/opening failed:', err);
    res.status(500).json({ error: 'تعذر حفظ رصيد المحفظة.' });
  }
});

// Record a wallet transfer / withdrawal / deposit transaction
const txSchema = z.object({
  walletId: z.coerce.number().int().positive(),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  txType: z.enum(['send_to_customer', 'receive_from_customer', 'topup', 'withdraw_owner']),
  amount: z.coerce.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
  fee: z.coerce.number().min(0).optional().default(0),
  counterparty: z.string().trim().max(120).optional().default(''),
  employeeId: z.coerce.number().int().positive().nullable().optional(),
  note: z.string().trim().max(300).optional().default(''),
});

router.post('/wallets/transactions', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const parsed = txSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات العملية غير صحيحة.' });
    return;
  }
  try {
    const [wallet] = await db
      .select()
      .from(walletAccounts)
      .where(and(eq(walletAccounts.id, parsed.data.walletId), eq(walletAccounts.isActive, true)))
      .limit(1);
    if (!wallet) {
      res.status(404).json({ error: 'المحفظة غير موجودة.' });
      return;
    }

    const [created] = await db
      .insert(walletTransactions)
      .values({
        walletId: parsed.data.walletId,
        businessDate: parsed.data.businessDate,
        txType: parsed.data.txType,
        amount: moneyStr(parsed.data.amount),
        fee: moneyStr(parsed.data.fee),
        counterparty: parsed.data.counterparty,
        employeeId: parsed.data.employeeId ?? null,
        note: parsed.data.note,
        createdByUserId: req.dbUser?.id ?? null,
      })
      .returning();

    res.status(201).json({ transaction: created });
  } catch (err) {
    console.error('POST /wallets/transactions failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل عملية المحفظة.' });
  }
});

router.delete('/wallets/transactions/:id', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف العملية غير صالح.' });
    return;
  }
  try {
    await db.delete(walletTransactions).where(eq(walletTransactions.id, id));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /wallets/transactions/:id failed:', err);
    res.status(500).json({ error: 'تعذر حذف العملية.' });
  }
});

// =========================================================================
// End-of-Day Z-Report ("فاتورة بكل شيء انباع بالمحل آخر اليوم")
// =========================================================================
router.get('/reports/daily-closure', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح بعرض تقرير تقفيل اليوم.' });
    return;
  }
  const dateParam = String(req.query.date ?? todayDateStr()).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayDateStr();

  try {
    const [
      allSales,
      allSaleItems,
      allEmps,
      allCustomers,
      allPrinting,
      allRepairs,
      allExpenses,
      walletDay,
      fawryDay,
    ] = await Promise.all([
      db.select().from(sales).where(eq(sales.status, 'completed')),
      db.select().from(saleItems),
      db.select({ id: employees.id, name: employees.name }).from(employees),
      db.select({ id: customers.id, name: customers.name }).from(customers),
      db.select().from(printingServices),
      db.select().from(repairs),
      db.select().from(expenses),
      buildWalletDayData(date),
      buildFawryDayData(date),
    ]);

    const empMap = new Map(allEmps.map((e) => [e.id, e.name]));
    const custMap = new Map(allCustomers.map((c) => [c.id, c.name]));

    // Filter exact day
    const daySales = allSales
      .filter((s) => new Date(s.createdAt).toISOString().slice(0, 10) === date)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const daySaleIds = new Set(daySales.map((s) => s.id));
    const itemsBySale = new Map<number, typeof allSaleItems>();
    const soldItemAgg = new Map<
      string,
      { productName: string; category: string; quantity: number; revenue: number; profit: number }
    >();

    for (const item of allSaleItems) {
      if (!daySaleIds.has(item.saleId)) continue;
      const list = itemsBySale.get(item.saleId) ?? [];
      list.push(item);
      itemsBySale.set(item.saleId, list);

      const cur = soldItemAgg.get(item.productName) ?? {
        productName: item.productName,
        category: item.category,
        quantity: 0,
        revenue: 0,
        profit: 0,
      };
      cur.quantity += item.quantity;
      cur.revenue = round2(cur.revenue + toNum(item.lineTotal));
      cur.profit = round2(cur.profit + toNum(item.lineProfit));
      soldItemAgg.set(item.productName, cur);
    }

    const salesByPayment = { cash: 0, wallet: 0, transfer: 0, card: 0, credit: 0 };
    let salesRevenue = 0;
    let salesGrossProfit = 0;
    let salesCommissions = 0;
    let salesPaidTotal = 0;
    let salesCashCollected = 0;

    for (const s of daySales) {
      const tot = toNum(s.total);
      const paid = toNum(s.paidAmount);
      salesRevenue += tot;
      salesGrossProfit += toNum(s.profitTotal);
      salesCommissions += toNum(s.commissionTotal);
      salesPaidTotal += paid;
      if (s.paymentMethod in salesByPayment) {
        salesByPayment[s.paymentMethod as keyof typeof salesByPayment] = round2(
          salesByPayment[s.paymentMethod as keyof typeof salesByPayment] + tot,
        );
      }
      if (s.paymentMethod === 'cash') salesCashCollected += paid;
      else if (s.paymentMethod === 'credit') salesCashCollected += paid; // down-payment cash
    }

    const dayPrinting = allPrinting.filter((p) => new Date(p.createdAt).toISOString().slice(0, 10) === date);
    const printingRevenue = round2(dayPrinting.reduce((a, b) => a + toNum(b.total), 0));
    const printingProfit = round2(dayPrinting.reduce((a, b) => a + toNum(b.profit), 0));
    const printingCashCollected = round2(
      dayPrinting.filter((p) => p.paymentMethod === 'cash').reduce((a, b) => a + toNum(b.total), 0),
    );

    const dayRepairs = allRepairs.filter((r) => {
      const d1 = r.deliveredAt ? new Date(r.deliveredAt).toISOString().slice(0, 10) : '';
      const d2 = new Date(r.receivedAt).toISOString().slice(0, 10);
      return d1 === date || (r.status === 'delivered' && d2 === date);
    });
    const repairsRevenue = round2(dayRepairs.reduce((a, b) => a + toNum(b.repairCost), 0));
    const repairsProfit = round2(
      dayRepairs.reduce((a, b) => a + (toNum(b.repairCost) - toNum(b.partsCost)), 0),
    );
    const repairsCashCollected = round2(dayRepairs.reduce((a, b) => a + toNum(b.paidAmount), 0));

    const dayExpenses = allExpenses.filter((e) => e.expenseDate === date);
    const expensesTotal = round2(dayExpenses.reduce((a, b) => a + toNum(b.amount), 0));
    const expensesCash = round2(
      dayExpenses.filter((e) => e.paymentMethod === 'cash').reduce((a, b) => a + toNum(b.amount), 0),
    );

    const grossRevenue = round2(
      salesRevenue +
        printingRevenue +
        repairsRevenue +
        walletDay.totals.totalFees +
        fawryDay.totalFees,
    );
    const totalProfitBeforeExpenses = round2(
      salesGrossProfit +
        printingProfit +
        repairsProfit +
        walletDay.totals.totalFees +
        fawryDay.totalFees,
    );
    const netProfit = round2(totalProfitBeforeExpenses - salesCommissions - expensesTotal);
    const expectedStoreCash = round2(
      salesCashCollected +
        printingCashCollected +
        repairsCashCollected +
        walletDay.totals.netCashDrawerFromWallets +
        fawryDay.netCashDrawerFromFawry -
        expensesCash,
    );

    res.json({
      date,
      salesCount: daySales.length,
      salesRevenue: round2(salesRevenue),
      salesGrossProfit: round2(salesGrossProfit),
      salesCommissions: round2(salesCommissions),
      salesByPayment,
      salesPaidTotal: round2(salesPaidTotal),
      salesCashCollected: round2(salesCashCollected),
      soldItemsSummary: Array.from(soldItemAgg.values()).sort((a, b) => b.quantity - a.quantity),
      sales: daySales.map((s) => ({
        id: s.id,
        invoiceNumber: s.invoiceNumber,
        employeeName: s.employeeId ? empMap.get(s.employeeId) ?? '-' : '-',
        customerName: s.customerId ? custMap.get(s.customerId) ?? 'عميل نقدي' : 'عميل نقدي',
        paymentMethod: s.paymentMethod,
        total: s.total,
        paidAmount: s.paidAmount,
        remainingAmount: s.remainingAmount,
        profitTotal: s.profitTotal,
        createdAt: s.createdAt.toISOString(),
        items: (itemsBySale.get(s.id) ?? []).map((it) => ({
          productName: it.productName,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
        })),
      })),
      printingCount: dayPrinting.length,
      printingRevenue,
      printingProfit,
      printing: dayPrinting.map((p) => ({
        id: p.id,
        serviceType: p.serviceType,
        description: p.description,
        quantity: p.quantity,
        total: p.total,
        profit: p.profit,
        paymentMethod: p.paymentMethod,
        createdAt: p.createdAt.toISOString(),
      })),
      repairsCount: dayRepairs.length,
      repairsRevenue,
      repairsProfit,
      repairsCashCollected,
      repairs: dayRepairs.map((r) => ({
        id: r.id,
        ticketNumber: r.ticketNumber,
        customerName: r.customerName,
        deviceType: r.deviceType,
        repairCost: r.repairCost,
        partsCost: r.partsCost,
        paidAmount: r.paidAmount,
        status: r.status,
      })),
      wallets: {
        txCount: walletDay.totals.txCount,
        totalSentToCustomer: walletDay.totals.totalSentToCustomer,
        totalReceivedFromCustomer: walletDay.totals.totalReceivedFromCustomer,
        totalTopups: walletDay.totals.totalTopups,
        totalOwnerWithdraws: walletDay.totals.totalOwnerWithdraws,
        totalFees: walletDay.totals.totalFees,
        netCashDrawerFromWallets: walletDay.totals.netCashDrawerFromWallets,
        summaries: walletDay.summaries,
        transactions: walletDay.transactions,
      },
      fawry: fawryDay,
      expensesCount: dayExpenses.length,
      expensesTotal,
      expenses: dayExpenses.map((e) => ({
        id: e.id,
        category: e.category,
        title: e.title,
        amount: e.amount,
        paymentMethod: e.paymentMethod,
      })),
      totals: {
        grossRevenue,
        totalProfitBeforeExpenses,
        netProfit,
        expectedStoreCash,
      },
    });
  } catch (err) {
    console.error('GET /reports/daily-closure failed:', err);
    res.status(500).json({ error: 'تعذر تحميل فاتورة تقفيل اليوم.' });
  }
});

// =========================================================================
// Monthly Profit Archive ("سجل الأرباح الشهرية — يوم بيوم")
// =========================================================================
router.get('/daily-closures', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح بعرض سجل الأرباح الشهرية.' });
    return;
  }
  const monthParam = String(req.query.month ?? currentMonthStr()).trim();
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : currentMonthStr();

  try {
    const [allRows, allUsers] = await Promise.all([
      db
        .select()
        .from(dailyClosures)
        .orderBy(desc(dailyClosures.businessDate), desc(dailyClosures.id)),
      db.select({ id: users.id, displayName: users.displayName, email: users.email }).from(users),
    ]);

    const userMap = new Map(
      allUsers.map((u) => [u.id, u.displayName || u.email || 'مستخدم']),
    );

    const monthSet = new Set<string>([currentMonthStr(), month]);
    for (const r of allRows) monthSet.add(r.month);
    const availableMonths = Array.from(monthSet).sort((a, b) => b.localeCompare(a));

    const closures = allRows
      .filter((r) => r.month === month)
      .map((r) => ({
        ...r,
        closedByName: r.closedByUserId ? userMap.get(r.closedByUserId) ?? 'المدير' : 'المدير',
        closedAt: r.closedAt.toISOString(),
      }));

    const totals = {
      daysCount: closures.length,
      salesCount: closures.reduce((a, b) => a + b.salesCount, 0),
      salesRevenue: round2(closures.reduce((a, b) => a + toNum(b.salesRevenue), 0)),
      printingRevenue: round2(closures.reduce((a, b) => a + toNum(b.printingRevenue), 0)),
      repairsRevenue: round2(closures.reduce((a, b) => a + toNum(b.repairsRevenue), 0)),
      walletFees: round2(closures.reduce((a, b) => a + toNum(b.walletFees), 0)),
      fawryFees: round2(closures.reduce((a, b) => a + toNum(b.fawryFees), 0)),
      grossRevenue: round2(closures.reduce((a, b) => a + toNum(b.grossRevenue), 0)),
      expensesTotal: round2(closures.reduce((a, b) => a + toNum(b.expensesTotal), 0)),
      salesCommissions: round2(closures.reduce((a, b) => a + toNum(b.salesCommissions), 0)),
      netProfit: round2(closures.reduce((a, b) => a + toNum(b.netProfit), 0)),
      expectedCash: round2(closures.reduce((a, b) => a + toNum(b.expectedCash), 0)),
    };

    res.json({ month, closures, availableMonths, totals });
  } catch (err) {
    console.error('GET /daily-closures failed:', err);
    const s = sanitizePgError(err, 'تعذر تحميل سجل الأرباح الشهرية.');
    res.status(s.status).json({ error: s.message });
  }
});

// Close Day: snapshot today's sales & profit into daily_closures, then clear day's active records to reset to 0!
router.post('/daily-closures/close', async (req: AuthRequest, res) => {
  if (!canAccessWallets(req)) {
    res.status(403).json({ error: 'غير مصرح بإغلاق اليوم.' });
    return;
  }
  const schema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(400).optional().default(''),
    allowEmpty: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'تاريخ التقفيل غير صحيح.' });
    return;
  }

  const date = parsed.data.date ?? todayDateStr();
  const month = date.slice(0, 7);

  try {
    const [
      allSales,
      allSaleItems,
      allPrinting,
      allRepairs,
      allExpenses,
      walletDay,
      fawryDay,
    ] = await Promise.all([
      db.select().from(sales),
      db.select().from(saleItems),
      db.select().from(printingServices),
      db.select().from(repairs),
      db.select().from(expenses),
      buildWalletDayData(date),
      buildFawryDayData(date),
    ]);

    const daySalesAll = allSales.filter(
      (s) => new Date(s.createdAt).toISOString().slice(0, 10) === date,
    );
    const daySalesCompleted = daySalesAll.filter((s) => s.status === 'completed');
    const daySaleCompletedIds = new Set(daySalesCompleted.map((s) => s.id));
    const daySaleDeleteIds = daySalesAll.map((s) => s.id);

    const soldItemAgg = new Map<
      string,
      { productName: string; category: string; quantity: number; revenue: number; profit: number }
    >();
    for (const item of allSaleItems) {
      if (!daySaleCompletedIds.has(item.saleId)) continue;
      const cur = soldItemAgg.get(item.productName) ?? {
        productName: item.productName,
        category: item.category,
        quantity: 0,
        revenue: 0,
        profit: 0,
      };
      cur.quantity += item.quantity;
      cur.revenue = round2(cur.revenue + toNum(item.lineTotal));
      cur.profit = round2(cur.profit + toNum(item.lineProfit));
      soldItemAgg.set(item.productName, cur);
    }

    const salesByPayment = { cash: 0, wallet: 0, transfer: 0, card: 0, credit: 0 };
    let salesRevenue = 0;
    let salesGrossProfit = 0;
    let salesCommissions = 0;
    let salesCashCollected = 0;

    for (const s of daySalesCompleted) {
      const tot = toNum(s.total);
      const paid = toNum(s.paidAmount);
      salesRevenue += tot;
      salesGrossProfit += toNum(s.profitTotal);
      salesCommissions += toNum(s.commissionTotal);
      if (s.paymentMethod in salesByPayment) {
        salesByPayment[s.paymentMethod as keyof typeof salesByPayment] = round2(
          salesByPayment[s.paymentMethod as keyof typeof salesByPayment] + tot,
        );
      }
      if (s.paymentMethod === 'cash' || s.paymentMethod === 'credit') {
        salesCashCollected += paid;
      }
    }

    const dayPrinting = allPrinting.filter(
      (p) => new Date(p.createdAt).toISOString().slice(0, 10) === date,
    );
    const printingRevenue = round2(dayPrinting.reduce((a, b) => a + toNum(b.total), 0));
    const printingProfit = round2(dayPrinting.reduce((a, b) => a + toNum(b.profit), 0));
    const printingCashCollected = round2(
      dayPrinting.filter((p) => p.paymentMethod === 'cash').reduce((a, b) => a + toNum(b.total), 0),
    );

    const dayRepairs = allRepairs.filter((r) => {
      const d1 = r.deliveredAt ? new Date(r.deliveredAt).toISOString().slice(0, 10) : '';
      const d2 = new Date(r.receivedAt).toISOString().slice(0, 10);
      return r.status === 'delivered' && (d1 === date || d2 === date);
    });
    const repairsRevenue = round2(dayRepairs.reduce((a, b) => a + toNum(b.repairCost), 0));
    const repairsProfit = round2(
      dayRepairs.reduce((a, b) => a + (toNum(b.repairCost) - toNum(b.partsCost)), 0),
    );
    const repairsCashCollected = round2(dayRepairs.reduce((a, b) => a + toNum(b.paidAmount), 0));

    const dayExpenses = allExpenses.filter((e) => e.expenseDate === date);
    const expensesTotal = round2(dayExpenses.reduce((a, b) => a + toNum(b.amount), 0));
    const expensesCash = round2(
      dayExpenses.filter((e) => e.paymentMethod === 'cash').reduce((a, b) => a + toNum(b.amount), 0),
    );

    const hasData =
      daySalesAll.length > 0 ||
      dayPrinting.length > 0 ||
      dayRepairs.length > 0 ||
      dayExpenses.length > 0 ||
      walletDay.totals.txCount > 0 ||
      fawryDay.txCount > 0;

    if (!hasData && !parsed.data.allowEmpty) {
      res.status(400).json({
        error: `لا توجد مبيعات أو حركات مسجلة في يوم ${date} لتقفيلها.`,
      });
      return;
    }

    const grossRevenue = round2(
      salesRevenue +
        printingRevenue +
        repairsRevenue +
        walletDay.totals.totalFees +
        fawryDay.totalFees,
    );
    const totalProfitBeforeExpenses = round2(
      salesGrossProfit +
        printingProfit +
        repairsProfit +
        walletDay.totals.totalFees +
        fawryDay.totalFees,
    );
    const netProfit = round2(totalProfitBeforeExpenses - salesCommissions - expensesTotal);
    const expectedCash = round2(
      salesCashCollected +
        printingCashCollected +
        repairsCashCollected +
        walletDay.totals.netCashDrawerFromWallets +
        fawryDay.netCashDrawerFromFawry -
        expensesCash,
    );

    const archived = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(dailyClosures)
        .values({
          businessDate: date,
          month,
          salesCount: daySalesCompleted.length,
          salesRevenue: moneyStr(salesRevenue),
          salesGrossProfit: moneyStr(salesGrossProfit),
          salesCommissions: moneyStr(salesCommissions),
          printingCount: dayPrinting.length,
          printingRevenue: moneyStr(printingRevenue),
          printingProfit: moneyStr(printingProfit),
          repairsCount: dayRepairs.length,
          repairsRevenue: moneyStr(repairsRevenue),
          repairsProfit: moneyStr(repairsProfit),
          walletFees: moneyStr(walletDay.totals.totalFees),
          fawryFees: moneyStr(fawryDay.totalFees),
          expensesTotal: moneyStr(expensesTotal),
          grossRevenue: moneyStr(grossRevenue),
          netProfit: moneyStr(netProfit),
          expectedCash: moneyStr(expectedCash),
          detailsJson: {
            soldItemsSummary: Array.from(soldItemAgg.values()).sort((a, b) => b.quantity - a.quantity),
            salesByPayment,
            walletTxCount: walletDay.totals.txCount,
            fawryTxCount: fawryDay.txCount,
            expensesCount: dayExpenses.length,
            notes: parsed.data.notes.trim(),
          },
          closedByUserId: req.dbUser?.id ?? null,
        })
        .returning();

      // Clear that day's live transactions so the daily sales/profit counters reset to 0!
      if (daySaleDeleteIds.length > 0) {
        await tx.delete(sales).where(inArray(sales.id, daySaleDeleteIds));
      }
      if (dayPrinting.length > 0) {
        await tx.delete(printingServices).where(
          inArray(
            printingServices.id,
            dayPrinting.map((p) => p.id),
          ),
        );
      }
      if (dayRepairs.length > 0) {
        await tx.delete(repairs).where(
          inArray(
            repairs.id,
            dayRepairs.map((r) => r.id),
          ),
        );
      }
      if (dayExpenses.length > 0) {
        await tx.delete(expenses).where(
          inArray(
            expenses.id,
            dayExpenses.map((e) => e.id),
          ),
        );
      }
      if (walletDay.transactions.length > 0) {
        await tx
          .delete(walletTransactions)
          .where(eq(walletTransactions.businessDate, date));
      }
      if (fawryDay.transactions.length > 0) {
        await tx
          .delete(fawryTransactions)
          .where(eq(fawryTransactions.businessDate, date));
      }

      return inserted;
    });

    await logAudit(req.dbUser, 'close_day', 'daily_closure', archived.id, {
      businessDate: date,
      salesRevenue,
      netProfit,
      expectedCash,
    });

    res.status(201).json({
      closure: {
        ...archived,
        closedByName: req.dbUser?.displayName || req.dbUser?.email || 'المدير',
        closedAt: archived.closedAt.toISOString(),
      },
      clearedCounts: {
        sales: daySaleDeleteIds.length,
        printing: dayPrinting.length,
        repairs: dayRepairs.length,
        expenses: dayExpenses.length,
        walletTx: walletDay.transactions.length,
        fawryTx: fawryDay.transactions.length,
      },
    });
  } catch (err) {
    console.error('POST /daily-closures/close failed:', err);
    const s = sanitizePgError(err, 'تعذر تقفيل اليوم وحفظ الأرباح.');
    res.status(s.status).json({ error: s.message });
  }
});

router.delete('/daily-closures/:id', requirePermission('settings'), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف السجل غير صحيح.' });
    return;
  }
  try {
    await db.delete(dailyClosures).where(eq(dailyClosures.id, id));
    await logAudit(req.dbUser, 'delete_daily_closure', 'daily_closure', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /daily-closures/:id failed:', err);
    res.status(500).json({ error: 'تعذر حذف سجل اليوم.' });
  }
});

// =========================================================================
// Admin Clean Reset Tools ("احذف كل المنتجات / تصفير النظام كأنه جديد")
// =========================================================================
router.post('/admin/clear-products', requirePermission('editStockAndCost'), async (req: AuthRequest, res) => {
  try {
    await db.transaction(async (tx) => {
      // Remove purchase items first because purchase_items.product_id uses ON DELETE RESTRICT
      await tx.delete(purchaseItems);
      await tx.delete(purchases);
      await tx.delete(stockMovements);
      await tx.delete(products);
    });
    await logAudit(req.dbUser, 'clear_all_products', 'product', 'all');
    res.json({ ok: true, message: 'تم حذف جميع المنتجات بنجاح. يمكنك الآن إضافة منتجاتك الجديدة.' });
  } catch (err) {
    console.error('POST /admin/clear-products failed:', err);
    const s = sanitizePgError(err, 'تعذر حذف جميع المنتجات.');
    res.status(s.status).json({ error: s.message });
  }
});

router.post('/admin/reset-dashboard', requirePermission('settings'), async (req: AuthRequest, res) => {
  const schema = z.object({
    clearProducts: z.boolean().optional().default(false),
    clearArchive: z.boolean().optional().default(true),
  });
  const parsed = schema.safeParse(req.body ?? {});
  const clearProducts = parsed.success ? parsed.data.clearProducts : false;
  const clearArchive = parsed.success ? parsed.data.clearArchive : true;

  try {
    await db.transaction(async (tx) => {
      await tx.delete(saleItems);
      await tx.delete(sales);
      await tx.delete(printingServices);
      await tx.delete(repairs);
      await tx.delete(expenses);
      await tx.delete(walletTransactions);
      await tx.delete(fawryTransactions);
      if (clearArchive) {
        await tx.delete(dailyClosures);
      }
      if (clearProducts) {
        await tx.delete(purchaseItems);
        await tx.delete(purchases);
        await tx.delete(stockMovements);
        await tx.delete(products);
      }
      // Reset customer & supplier running balances to 0
      await tx.update(customers).set({ balanceDue: '0.00', totalPurchases: '0.00' });
      await tx.update(suppliers).set({ balanceDue: '0.00' });
    });

    // Ensure store name stays set to موبايل ميدو العبور
    await updateStoreSettings({ storeName: 'موبايل ميدو العبور' });

    await logAudit(req.dbUser, 'reset_dashboard', 'system', 'all', {
      clearProducts,
      clearArchive,
    });

    res.json({
      ok: true,
      message: clearProducts
        ? 'تم تصفير النظام بالكامل وحذف جميع المنتجات ليبدأ كأنه جديد.'
        : 'تم تصفير المبيعات والأرباح والأرقام في لوحة التحكم بنجاح.',
    });
  } catch (err) {
    console.error('POST /admin/reset-dashboard failed:', err);
    const s = sanitizePgError(err, 'تعذر تصفير النظام.');
    res.status(s.status).json({ error: s.message });
  }
});

export default router;
