import { getAllDocs, moneyStr, round2, todayDateStr, currentMonthStr, toNum } from './firestoreCore.ts';
import type {
  DailyClosureArchiveRow,
  DailyClosureReport,
  FawryDaySummary,
  FawryServiceBreakdown,
  FawryServiceType,
  FawryTransactionRow,
  MonthlyClosuresResponse,
  WalletAccount,
  WalletSummaryRow,
  WalletTransactionRow,
} from '../types/erp.ts';

function isoDay(val: unknown): string {
  if (!val) return '';
  const s = String(val);
  return s.slice(0, 10);
}

export async function computeWalletDay(date: string) {
  const [rawAccounts, rawOpenings, rawTx, rawEmployees] = await Promise.all([
    getAllDocs('wallet_accounts'),
    getAllDocs('wallet_openings'),
    getAllDocs('wallet_transactions'),
    getAllDocs('employees'),
  ]);

  const empMap = new Map<number, string>();
  rawEmployees.forEach((e) => empMap.set(toNum(e.id), String(e.name ?? '')));

  const accounts: WalletAccount[] = rawAccounts
    .filter((a) => a.isActive !== false)
    .map((a) => ({
      id: toNum(a.id),
      name: String(a.name ?? ''),
      provider: (a.provider ?? 'vodafone_cash') as WalletAccount['provider'],
      accountNumber: String(a.accountNumber ?? ''),
      isActive: a.isActive !== false,
      sortOrder: toNum(a.sortOrder),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const accountMap = new Map<number, WalletAccount>();
  accounts.forEach((a) => accountMap.set(a.id, a));

  const dayOpenings = new Map<number, Record<string, unknown>>();
  rawOpenings
    .filter((o) => String(o.businessDate ?? '') === date)
    .forEach((o) => dayOpenings.set(toNum(o.walletId), o));

  const transactions: WalletTransactionRow[] = rawTx
    .filter((t) => String(t.businessDate ?? '') === date)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    .map((t) => {
      const wId = toNum(t.walletId);
      const w = accountMap.get(wId);
      const empId = t.employeeId ? toNum(t.employeeId) : null;
      return {
        id: toNum(t.id),
        walletId: wId,
        walletName: w?.name ?? `محفظة #${wId}`,
        walletProvider: w?.provider ?? 'other',
        businessDate: String(t.businessDate ?? date),
        txType: (t.txType ?? 'send_to_customer') as WalletTransactionRow['txType'],
        amount: moneyStr(toNum(t.amount)),
        fee: moneyStr(toNum(t.fee)),
        counterparty: String(t.counterparty ?? ''),
        employeeId: empId,
        employeeName: empId ? empMap.get(empId) ?? '' : '',
        note: String(t.note ?? ''),
        createdAt: String(t.createdAt ?? new Date().toISOString()),
      };
    });

  let totalOpeningBalance = 0;
  let totalExpectedBalance = 0;
  let totalSentToCustomer = 0;
  let totalReceivedFromCustomer = 0;
  let totalTopups = 0;
  let totalOwnerWithdraws = 0;
  let totalFees = 0;
  let netCashDrawerFromWallets = 0;

  const summaries: WalletSummaryRow[] = accounts.map((wallet) => {
    const op = dayOpenings.get(wallet.id);
    const openingBalance = op ? toNum(op.openingBalance) : 0;
    const openingCashDrawer = op ? toNum(op.openingCashDrawer) : 0;
    const actualClosingBalance =
      op && op.actualClosingBalance !== null && op.actualClosingBalance !== undefined && op.actualClosingBalance !== ''
        ? toNum(op.actualClosingBalance)
        : null;
    const openingNotes = op ? String(op.notes ?? '') : '';

    const wTx = transactions.filter((t) => t.walletId === wallet.id);
    let sent = 0;
    let recv = 0;
    let topups = 0;
    let ownerW = 0;
    let fees = 0;

    for (const tx of wTx) {
      const amt = toNum(tx.amount);
      const fee = toNum(tx.fee);
      fees += fee;
      if (tx.txType === 'send_to_customer') sent += amt;
      else if (tx.txType === 'receive_from_customer') recv += amt;
      else if (tx.txType === 'topup') topups += amt;
      else if (tx.txType === 'withdraw_owner') ownerW += amt;
    }

    const expectedWalletBalance = round2(openingBalance - sent + recv + topups - ownerW);
    const cashDrawerDelta = round2(sent - recv + fees);
    const expectedCashDrawer = round2(openingCashDrawer + cashDrawerDelta);
    const discrepancy = actualClosingBalance !== null ? round2(actualClosingBalance - expectedWalletBalance) : null;

    totalOpeningBalance += openingBalance;
    totalExpectedBalance += expectedWalletBalance;
    totalSentToCustomer += sent;
    totalReceivedFromCustomer += recv;
    totalTopups += topups;
    totalOwnerWithdraws += ownerW;
    totalFees += fees;
    netCashDrawerFromWallets += cashDrawerDelta;

    return {
      wallet,
      openingBalance: round2(openingBalance),
      openingCashDrawer: round2(openingCashDrawer),
      actualClosingBalance,
      openingNotes,
      hasOpening: Boolean(op),
      sentToCustomer: round2(sent),
      receivedFromCustomer: round2(recv),
      topups: round2(topups),
      ownerWithdraws: round2(ownerW),
      totalFees: round2(fees),
      txCount: wTx.length,
      expectedWalletBalance,
      cashDrawerDelta,
      expectedCashDrawer,
      discrepancy,
    };
  });

  return {
    date,
    accounts,
    summaries,
    transactions,
    totals: {
      txCount: transactions.length,
      totalOpeningBalance: round2(totalOpeningBalance),
      totalExpectedBalance: round2(totalExpectedBalance),
      totalSentToCustomer: round2(totalSentToCustomer),
      totalReceivedFromCustomer: round2(totalReceivedFromCustomer),
      totalTopups: round2(totalTopups),
      totalOwnerWithdraws: round2(totalOwnerWithdraws),
      totalFees: round2(totalFees),
      netCashDrawerFromWallets: round2(netCashDrawerFromWallets),
    },
  };
}

export async function computeFawryDay(date: string): Promise<FawryDaySummary> {
  const [rawOpenings, rawTx, rawEmployees] = await Promise.all([
    getAllDocs('fawry_openings'),
    getAllDocs('fawry_transactions'),
    getAllDocs('employees'),
  ]);

  const empMap = new Map<number, string>();
  rawEmployees.forEach((e) => empMap.set(toNum(e.id), String(e.name ?? '')));

  const op = rawOpenings.find((o) => String(o.businessDate ?? '') === date);
  const openingBalance = op ? toNum(op.openingBalance) : 0;
  const actualClosingBalance =
    op && op.actualClosingBalance !== null && op.actualClosingBalance !== undefined && op.actualClosingBalance !== ''
      ? toNum(op.actualClosingBalance)
      : null;
  const openingNotes = op ? String(op.notes ?? '') : '';

  const transactions: FawryTransactionRow[] = rawTx
    .filter((t) => String(t.businessDate ?? '') === date)
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
    .map((t) => {
      const empId = t.employeeId ? toNum(t.employeeId) : null;
      return {
        id: toNum(t.id),
        businessDate: String(t.businessDate ?? date),
        serviceType: (t.serviceType ?? 'other') as FawryServiceType,
        provider: String(t.provider ?? ''),
        customerRef: String(t.customerRef ?? ''),
        amount: moneyStr(toNum(t.amount)),
        fee: moneyStr(toNum(t.fee)),
        employeeId: empId,
        employeeName: empId ? empMap.get(empId) ?? '' : '',
        note: String(t.note ?? ''),
        createdAt: String(t.createdAt ?? new Date().toISOString()),
      };
    });

  let totalServicesAmount = 0;
  let totalTopups = 0;
  let totalFees = 0;
  let serviceTxCount = 0;

  const breakdownMap = new Map<FawryServiceType, FawryServiceBreakdown>();
  for (const tx of transactions) {
    const amt = toNum(tx.amount);
    const fee = toNum(tx.fee);
    totalFees += fee;
    if (tx.serviceType === 'topup') {
      totalTopups += amt;
    } else {
      totalServicesAmount += amt;
      serviceTxCount += 1;
    }
    const existing = breakdownMap.get(tx.serviceType) ?? {
      serviceType: tx.serviceType,
      count: 0,
      amount: 0,
      fees: 0,
    };
    existing.count += 1;
    existing.amount = round2(existing.amount + amt);
    existing.fees = round2(existing.fees + fee);
    breakdownMap.set(tx.serviceType, existing);
  }

  const expectedBalance = round2(openingBalance + totalTopups - totalServicesAmount);
  const discrepancy = actualClosingBalance !== null ? round2(actualClosingBalance - expectedBalance) : null;
  const netCashDrawerFromFawry = round2(totalServicesAmount + totalFees);

  return {
    date,
    hasOpening: Boolean(op),
    openingBalance: round2(openingBalance),
    actualClosingBalance,
    openingNotes,
    txCount: transactions.length,
    serviceTxCount,
    totalServicesAmount: round2(totalServicesAmount),
    totalTopups: round2(totalTopups),
    totalFees: round2(totalFees),
    expectedBalance,
    discrepancy,
    netCashDrawerFromFawry,
    breakdown: Array.from(breakdownMap.values()),
    transactions,
  };
}

export async function computeDailyClosureReport(date: string): Promise<DailyClosureReport> {
  const [sales, printing, repairs, expenses, wallets, fawry] = await Promise.all([
    getAllDocs('sales'),
    getAllDocs('printing_services'),
    getAllDocs('repairs'),
    getAllDocs('expenses'),
    computeWalletDay(date),
    computeFawryDay(date),
  ]);

  const daySales = sales.filter((s) => s.status === 'completed' && isoDay(s.createdAt) === date);
  const salesByPayment = { cash: 0, wallet: 0, transfer: 0, card: 0, credit: 0 };
  let salesRevenue = 0;
  let salesGrossProfit = 0;
  let salesCommissions = 0;
  let salesPaidTotal = 0;
  let salesCashCollected = 0;
  const itemAgg = new Map<string, { productName: string; category: string; quantity: number; revenue: number; profit: number }>();

  for (const s of daySales) {
    const tot = toNum(s.total);
    const paid = toNum(s.paidAmount);
    salesRevenue += tot;
    salesGrossProfit += toNum(s.profitTotal);
    salesCommissions += toNum(s.commissionTotal);
    salesPaidTotal += paid;
    const pm = String(s.paymentMethod ?? 'cash') as keyof typeof salesByPayment;
    if (pm in salesByPayment) salesByPayment[pm] += tot;
    if (pm === 'cash') salesCashCollected += paid;

    const items = Array.isArray(s.items) ? s.items : [];
    for (const it of items) {
      const key = String(it.productName ?? '');
      const prev = itemAgg.get(key) ?? {
        productName: key,
        category: String(it.category ?? 'عام'),
        quantity: 0,
        revenue: 0,
        profit: 0,
      };
      prev.quantity += toNum(it.quantity);
      prev.revenue = round2(prev.revenue + toNum(it.lineTotal));
      prev.profit = round2(prev.profit + toNum(it.lineProfit));
      itemAgg.set(key, prev);
    }
  }

  const dayPrinting = printing.filter((p) => isoDay(p.createdAt) === date);
  const printingRevenue = dayPrinting.reduce((a, p) => a + toNum(p.total), 0);
  const printingProfit = dayPrinting.reduce((a, p) => a + toNum(p.profit), 0);
  const printingCash = dayPrinting
    .filter((p) => String(p.paymentMethod ?? 'cash') === 'cash')
    .reduce((a, p) => a + toNum(p.total), 0);

  const dayRepairs = repairs.filter(
    (r) => r.status === 'delivered' && (isoDay(r.deliveredAt) === date || isoDay(r.receivedAt) === date),
  );
  const repairsRevenue = dayRepairs.reduce((a, r) => a + toNum(r.repairCost), 0);
  const repairsProfit = dayRepairs.reduce((a, r) => a + (toNum(r.repairCost) - toNum(r.partsCost)), 0);
  const repairsCashCollected = dayRepairs.reduce((a, r) => a + toNum(r.paidAmount), 0);

  const dayExpenses = expenses.filter((e) => String(e.expenseDate ?? '') === date || isoDay(e.createdAt) === date);
  const expensesTotal = dayExpenses.reduce((a, e) => a + toNum(e.amount), 0);

  const grossRevenue = round2(
    salesRevenue + printingRevenue + repairsRevenue + wallets.totals.totalFees + fawry.totalFees,
  );
  const totalProfitBeforeExpenses = round2(
    salesGrossProfit + printingProfit + repairsProfit + wallets.totals.totalFees + fawry.totalFees - salesCommissions,
  );
  const netProfit = round2(totalProfitBeforeExpenses - expensesTotal);
  const expectedStoreCash = round2(
    salesCashCollected +
      printingCash +
      repairsCashCollected +
      wallets.totals.netCashDrawerFromWallets +
      fawry.netCashDrawerFromFawry -
      expensesTotal,
  );

  return {
    date,
    salesCount: daySales.length,
    salesRevenue: round2(salesRevenue),
    salesGrossProfit: round2(salesGrossProfit),
    salesCommissions: round2(salesCommissions),
    salesByPayment: {
      cash: round2(salesByPayment.cash),
      wallet: round2(salesByPayment.wallet),
      transfer: round2(salesByPayment.transfer),
      card: round2(salesByPayment.card),
      credit: round2(salesByPayment.credit),
    },
    salesPaidTotal: round2(salesPaidTotal),
    salesCashCollected: round2(salesCashCollected),
    soldItemsSummary: Array.from(itemAgg.values()).sort((a, b) => b.revenue - a.revenue),
    sales: daySales.map((s) => ({
      id: toNum(s.id),
      invoiceNumber: String(s.invoiceNumber ?? ''),
      employeeName: String(s.employeeName ?? ''),
      customerName: String(s.customerName ?? ''),
      paymentMethod: String(s.paymentMethod ?? 'cash'),
      total: moneyStr(toNum(s.total)),
      paidAmount: moneyStr(toNum(s.paidAmount)),
      remainingAmount: moneyStr(toNum(s.remainingAmount)),
      profitTotal: moneyStr(toNum(s.profitTotal)),
      createdAt: String(s.createdAt ?? ''),
      items: (Array.isArray(s.items) ? s.items : []).map((it: Record<string, unknown>) => ({
        productName: String(it.productName ?? ''),
        quantity: toNum(it.quantity),
        unitPrice: moneyStr(toNum(it.unitPrice)),
        lineTotal: moneyStr(toNum(it.lineTotal)),
      })),
    })),
    printingCount: dayPrinting.length,
    printingRevenue: round2(printingRevenue),
    printingProfit: round2(printingProfit),
    printing: dayPrinting.map((p) => ({
      id: toNum(p.id),
      serviceType: String(p.serviceType ?? ''),
      description: String(p.description ?? ''),
      quantity: toNum(p.quantity),
      total: moneyStr(toNum(p.total)),
      profit: moneyStr(toNum(p.profit)),
      paymentMethod: String(p.paymentMethod ?? 'cash'),
      createdAt: String(p.createdAt ?? ''),
    })),
    repairsCount: dayRepairs.length,
    repairsRevenue: round2(repairsRevenue),
    repairsProfit: round2(repairsProfit),
    repairsCashCollected: round2(repairsCashCollected),
    repairs: dayRepairs.map((r) => ({
      id: toNum(r.id),
      ticketNumber: String(r.ticketNumber ?? ''),
      customerName: String(r.customerName ?? ''),
      deviceType: String(r.deviceType ?? ''),
      repairCost: moneyStr(toNum(r.repairCost)),
      partsCost: moneyStr(toNum(r.partsCost)),
      paidAmount: moneyStr(toNum(r.paidAmount)),
      status: String(r.status ?? ''),
    })),
    wallets: {
      txCount: wallets.totals.txCount,
      totalSentToCustomer: wallets.totals.totalSentToCustomer,
      totalReceivedFromCustomer: wallets.totals.totalReceivedFromCustomer,
      totalTopups: wallets.totals.totalTopups,
      totalOwnerWithdraws: wallets.totals.totalOwnerWithdraws,
      totalFees: wallets.totals.totalFees,
      netCashDrawerFromWallets: wallets.totals.netCashDrawerFromWallets,
      summaries: wallets.summaries,
      transactions: wallets.transactions,
    },
    fawry,
    expensesCount: dayExpenses.length,
    expensesTotal: round2(expensesTotal),
    expenses: dayExpenses.map((e) => ({
      id: toNum(e.id),
      category: String(e.category ?? ''),
      title: String(e.title ?? ''),
      amount: moneyStr(toNum(e.amount)),
      paymentMethod: String(e.paymentMethod ?? 'cash'),
    })),
    totals: {
      grossRevenue,
      totalProfitBeforeExpenses,
      netProfit,
      expectedStoreCash,
    },
  };
}

export async function computeMonthlyClosures(month: string): Promise<MonthlyClosuresResponse> {
  const all = await getAllDocs('daily_closures');
  const monthsSet = new Set<string>([month, currentMonthStr()]);
  all.forEach((r) => {
    if (r.month) monthsSet.add(String(r.month));
  });

  const closures: DailyClosureArchiveRow[] = all
    .filter((r) => String(r.month ?? '') === month)
    .sort((a, b) => String(b.businessDate ?? '').localeCompare(String(a.businessDate ?? '')) || toNum(b.id) - toNum(a.id))
    .map((r) => ({
      id: toNum(r.id),
      businessDate: String(r.businessDate ?? ''),
      month: String(r.month ?? month),
      salesCount: toNum(r.salesCount),
      salesRevenue: moneyStr(toNum(r.salesRevenue)),
      salesGrossProfit: moneyStr(toNum(r.salesGrossProfit)),
      salesCommissions: moneyStr(toNum(r.salesCommissions)),
      printingCount: toNum(r.printingCount),
      printingRevenue: moneyStr(toNum(r.printingRevenue)),
      printingProfit: moneyStr(toNum(r.printingProfit)),
      repairsCount: toNum(r.repairsCount),
      repairsRevenue: moneyStr(toNum(r.repairsRevenue)),
      repairsProfit: moneyStr(toNum(r.repairsProfit)),
      walletFees: moneyStr(toNum(r.walletFees)),
      fawryFees: moneyStr(toNum(r.fawryFees)),
      expensesTotal: moneyStr(toNum(r.expensesTotal)),
      grossRevenue: moneyStr(toNum(r.grossRevenue)),
      netProfit: moneyStr(toNum(r.netProfit)),
      expectedCash: moneyStr(toNum(r.expectedCash)),
      detailsJson: (r.detailsJson && typeof r.detailsJson === 'object' ? r.detailsJson : {}) as DailyClosureArchiveRow['detailsJson'],
      closedByName: String(r.closedByName ?? ''),
      closedAt: String(r.closedAt ?? ''),
    }));

  const totals = closures.reduce(
    (acc, c) => {
      acc.daysCount += 1;
      acc.salesCount += c.salesCount;
      acc.salesRevenue += toNum(c.salesRevenue);
      acc.printingRevenue += toNum(c.printingRevenue);
      acc.repairsRevenue += toNum(c.repairsRevenue);
      acc.walletFees += toNum(c.walletFees);
      acc.fawryFees += toNum(c.fawryFees);
      acc.grossRevenue += toNum(c.grossRevenue);
      acc.expensesTotal += toNum(c.expensesTotal);
      acc.salesCommissions += toNum(c.salesCommissions);
      acc.netProfit += toNum(c.netProfit);
      acc.expectedCash += toNum(c.expectedCash);
      return acc;
    },
    {
      daysCount: 0,
      salesCount: 0,
      salesRevenue: 0,
      printingRevenue: 0,
      repairsRevenue: 0,
      walletFees: 0,
      fawryFees: 0,
      grossRevenue: 0,
      expensesTotal: 0,
      salesCommissions: 0,
      netProfit: 0,
      expectedCash: 0,
    },
  );

  return {
    month,
    closures,
    availableMonths: Array.from(monthsSet).sort().reverse(),
    totals: {
      ...totals,
      salesRevenue: round2(totals.salesRevenue),
      printingRevenue: round2(totals.printingRevenue),
      repairsRevenue: round2(totals.repairsRevenue),
      walletFees: round2(totals.walletFees),
      fawryFees: round2(totals.fawryFees),
      grossRevenue: round2(totals.grossRevenue),
      expensesTotal: round2(totals.expensesTotal),
      salesCommissions: round2(totals.salesCommissions),
      netProfit: round2(totals.netProfit),
      expectedCash: round2(totals.expectedCash),
    },
  };
}

export async function computeDashboard(period: 'day' | 'week' | 'month') {
  const today = todayDateStr();
  const month = currentMonthStr();
  const weekCutoffDate = new Date();
  weekCutoffDate.setDate(weekCutoffDate.getDate() - 6);
  const weekCutoff = weekCutoffDate.toISOString().slice(0, 10);

  const [sales, products, employees, customers, suppliers, repairs, printing, expenses, closures] =
    await Promise.all([
      getAllDocs('sales'),
      getAllDocs('products'),
      getAllDocs('employees'),
      getAllDocs('customers'),
      getAllDocs('suppliers'),
      getAllDocs('repairs'),
      getAllDocs('printing_services'),
      getAllDocs('expenses'),
      getAllDocs('daily_closures'),
    ]);

  const completedSales = sales.filter((s) => s.status === 'completed');
  const todaySalesRows = completedSales.filter((s) => isoDay(s.createdAt) === today);
  const weekSalesRows = completedSales.filter((s) => isoDay(s.createdAt) >= weekCutoff);
  const monthSalesRows = completedSales.filter((s) => isoDay(s.createdAt).startsWith(month));
  const monthClosures = closures.filter((c) => String(c.month ?? '') === month);

  const todaySales = todaySalesRows.reduce((a, s) => a + toNum(s.total), 0);
  const todaySalesProfit = todaySalesRows.reduce((a, s) => a + toNum(s.profitTotal), 0);
  const todayCommissions = todaySalesRows.reduce((a, s) => a + toNum(s.commissionTotal), 0);
  const todayPrintingProfit = printing
    .filter((p) => isoDay(p.createdAt) === today)
    .reduce((a, p) => a + toNum(p.profit), 0);
  const todayRepairProfit = repairs
    .filter((r) => r.status === 'delivered' && (isoDay(r.deliveredAt) === today || isoDay(r.receivedAt) === today))
    .reduce((a, r) => a + (toNum(r.repairCost) - toNum(r.partsCost)), 0);
  const todayExpenses = expenses
    .filter((e) => String(e.expenseDate ?? '') === today)
    .reduce((a, e) => a + toNum(e.amount), 0);
  const todayNetProfit = todaySalesProfit + todayPrintingProfit + todayRepairProfit - todayCommissions - todayExpenses;

  const archivedWeekSales = closures
    .filter((c) => String(c.businessDate ?? '') >= weekCutoff)
    .reduce((a, c) => a + toNum(c.salesRevenue), 0);
  const weekSales = weekSalesRows.reduce((a, s) => a + toNum(s.total), 0) + archivedWeekSales;

  const archivedMonthSales = monthClosures.reduce((a, c) => a + toNum(c.salesRevenue), 0);
  const archivedMonthSalesProfit = monthClosures.reduce((a, c) => a + toNum(c.salesGrossProfit), 0);
  const archivedMonthComm = monthClosures.reduce((a, c) => a + toNum(c.salesCommissions), 0);
  const archivedMonthPrintProfit = monthClosures.reduce((a, c) => a + toNum(c.printingProfit), 0);
  const archivedMonthRepairProfit = monthClosures.reduce((a, c) => a + toNum(c.repairsProfit), 0);
  const archivedMonthExpenses = monthClosures.reduce((a, c) => a + toNum(c.expensesTotal), 0);
  const archivedMonthSalesCount = monthClosures.reduce((a, c) => a + toNum(c.salesCount), 0);
  const archivedMonthRevenue = monthClosures.reduce((a, c) => a + toNum(c.grossRevenue), 0);
  const archivedMonthNetProfit = monthClosures.reduce((a, c) => a + toNum(c.netProfit), 0);

  const monthSales = monthSalesRows.reduce((a, s) => a + toNum(s.total), 0) + archivedMonthSales;
  const monthSalesProfit = monthSalesRows.reduce((a, s) => a + toNum(s.profitTotal), 0) + archivedMonthSalesProfit;
  const monthCommissions = monthSalesRows.reduce((a, s) => a + toNum(s.commissionTotal), 0) + archivedMonthComm;
  const monthPrintingProfit =
    printing.filter((p) => isoDay(p.createdAt).startsWith(month)).reduce((a, p) => a + toNum(p.profit), 0) +
    archivedMonthPrintProfit;
  const monthRepairProfit =
    repairs
      .filter((r) => r.status === 'delivered' && (isoDay(r.deliveredAt).startsWith(month) || isoDay(r.receivedAt).startsWith(month)))
      .reduce((a, r) => a + (toNum(r.repairCost) - toNum(r.partsCost)), 0) + archivedMonthRepairProfit;
  const totalExpenses =
    expenses.filter((e) => String(e.expenseDate ?? '').startsWith(month)).reduce((a, e) => a + toNum(e.amount), 0) +
    archivedMonthExpenses;

  const netProfit =
    monthSalesProfit + monthPrintingProfit + monthRepairProfit - monthCommissions - totalExpenses;

  const lowStockProducts = products
    .filter((p) => toNum(p.quantity) <= toNum(p.minStock, 5))
    .map((p) => ({
      id: toNum(p.id),
      name: String(p.name ?? ''),
      quantity: toNum(p.quantity),
      minStock: toNum(p.minStock, 5),
      barcode: String(p.barcode ?? ''),
    }));

  const inventoryValue = products.reduce((a, p) => a + toNum(p.costPrice) * toNum(p.quantity), 0);

  // Top products
  const prodAgg = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
  for (const s of monthSalesRows) {
    for (const it of Array.isArray(s.items) ? s.items : []) {
      const name = String(it.productName ?? '');
      const prev = prodAgg.get(name) ?? { name, qty: 0, revenue: 0, profit: 0 };
      prev.qty += toNum(it.quantity);
      prev.revenue = round2(prev.revenue + toNum(it.lineTotal));
      prev.profit = round2(prev.profit + toNum(it.lineProfit));
      prodAgg.set(name, prev);
    }
  }
  for (const c of monthClosures) {
    const sold = (c.detailsJson as { soldItemsSummary?: { productName: string; quantity: number; revenue: number; profit: number }[] })
      ?.soldItemsSummary;
    if (Array.isArray(sold)) {
      for (const it of sold) {
        const prev = prodAgg.get(it.productName) ?? { name: it.productName, qty: 0, revenue: 0, profit: 0 };
        prev.qty += toNum(it.quantity);
        prev.revenue = round2(prev.revenue + toNum(it.revenue));
        prev.profit = round2(prev.profit + toNum(it.profit));
        prodAgg.set(it.productName, prev);
      }
    }
  }

  const soldNames = new Set(Array.from(prodAgg.keys()));
  const stagnantProducts = products
    .filter((p) => !soldNames.has(String(p.name ?? '')) && toNum(p.quantity) > 0)
    .slice(0, 6)
    .map((p) => ({
      id: toNum(p.id),
      name: String(p.name ?? ''),
      quantity: toNum(p.quantity),
      stockValue: round2(toNum(p.costPrice) * toNum(p.quantity)),
    }));

  const employeePerformance = employees
    .filter((e) => e.isActive !== false)
    .map((e) => {
      const eid = toNum(e.id);
      const emMonth = monthSalesRows.filter((s) => toNum(s.employeeId) === eid);
      const emToday = todaySalesRows.filter((s) => toNum(s.employeeId) === eid);
      return {
        employeeId: eid,
        name: String(e.name ?? ''),
        jobTitle: String(e.jobTitle ?? ''),
        salesCountMonth: emMonth.length,
        totalSalesMonth: round2(emMonth.reduce((a, s) => a + toNum(s.total), 0)),
        totalProfitMonth: round2(emMonth.reduce((a, s) => a + toNum(s.profitTotal), 0)),
        totalCommissionMonth: round2(emMonth.reduce((a, s) => a + toNum(s.commissionTotal), 0)),
        totalSalesToday: round2(emToday.reduce((a, s) => a + toNum(s.total), 0)),
        salesCountToday: emToday.length,
      };
    });

  // Chart data (last 7 days or month)
  const daysBack = period === 'day' ? 1 : period === 'week' ? 7 : 14;
  const chartData: { label: string; sales: number; profit: number; expenses: number }[] = [];
  for (let i = daysBack - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const sDay = completedSales.filter((s) => isoDay(s.createdAt) === key);
    const cDay = closures.filter((c) => String(c.businessDate ?? '') === key);
    const eDay = expenses.filter((e) => String(e.expenseDate ?? '') === key);
    chartData.push({
      label: key.slice(5),
      sales: round2(
        sDay.reduce((a, s) => a + toNum(s.total), 0) + cDay.reduce((a, c) => a + toNum(c.grossRevenue), 0),
      ),
      profit: round2(
        sDay.reduce((a, s) => a + toNum(s.profitTotal), 0) + cDay.reduce((a, c) => a + toNum(c.netProfit), 0),
      ),
      expenses: round2(
        eDay.reduce((a, e) => a + toNum(e.amount), 0) + cDay.reduce((a, c) => a + toNum(c.expensesTotal), 0),
      ),
    });
  }

  return {
    kpis: {
      todaySales: round2(todaySales),
      todayNetProfit: round2(todayNetProfit),
      weekSales: round2(weekSales),
      monthSales: round2(monthSales),
      monthSalesProfit: round2(monthSalesProfit),
      monthPrintingProfit: round2(monthPrintingProfit),
      monthRepairProfit: round2(monthRepairProfit),
      monthCommissions: round2(monthCommissions),
      totalExpenses: round2(totalExpenses),
      netProfit: round2(netProfit),
      productsCount: products.length,
      lowStockCount: lowStockProducts.length,
      salesCountMonth: monthSalesRows.length + archivedMonthSalesCount,
      salesCountToday: todaySalesRows.length,
      customersCount: customers.length,
      employeesCount: employees.filter((e) => e.isActive !== false).length,
      totalCustomerDebts: round2(customers.reduce((a, c) => a + toNum(c.balanceDue), 0)),
      totalSupplierDebts: round2(suppliers.reduce((a, s) => a + toNum(s.balanceDue), 0)),
      pendingRepairsCount: repairs.filter((r) => r.status !== 'delivered' && r.status !== 'ready').length,
      readyRepairsCount: repairs.filter((r) => r.status === 'ready').length,
    },
    monthlyArchive: {
      month,
      daysCount: monthClosures.length,
      totalRevenue: round2(archivedMonthRevenue),
      totalNetProfit: round2(archivedMonthNetProfit),
      recentDays: monthClosures
        .sort((a, b) => String(b.businessDate ?? '').localeCompare(String(a.businessDate ?? '')))
        .slice(0, 7)
        .map((c) => ({
          id: toNum(c.id),
          businessDate: String(c.businessDate ?? ''),
          salesCount: toNum(c.salesCount),
          grossRevenue: round2(toNum(c.grossRevenue)),
          expensesTotal: round2(toNum(c.expensesTotal)),
          netProfit: round2(toNum(c.netProfit)),
          closedAt: String(c.closedAt ?? ''),
        })),
    },
    lowStockProducts: lowStockProducts.slice(0, 8),
    topProducts: Array.from(prodAgg.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 6),
    stagnantProducts,
    employeePerformance,
    chartData,
    inventoryValue: round2(inventoryValue),
  };
}

export async function computeFinancialReport(month: string) {
  const [sales, printing, repairs, expenses, closures] = await Promise.all([
    getAllDocs('sales'),
    getAllDocs('printing_services'),
    getAllDocs('repairs'),
    getAllDocs('expenses'),
    getAllDocs('daily_closures'),
  ]);

  const monthSales = sales.filter((s) => s.status === 'completed' && isoDay(s.createdAt).startsWith(month));
  const monthPrint = printing.filter((p) => isoDay(p.createdAt).startsWith(month));
  const monthRepairs = repairs.filter(
    (r) => r.status === 'delivered' && (isoDay(r.deliveredAt).startsWith(month) || isoDay(r.receivedAt).startsWith(month)),
  );
  const monthExp = expenses.filter((e) => String(e.expenseDate ?? '').startsWith(month));
  const monthClosures = closures.filter((c) => String(c.month ?? '') === month);

  const salesRevenue =
    monthSales.reduce((a, s) => a + toNum(s.total), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.salesRevenue), 0);
  const salesGrossProfit =
    monthSales.reduce((a, s) => a + toNum(s.profitTotal), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.salesGrossProfit), 0);
  const commissionsTotal =
    monthSales.reduce((a, s) => a + toNum(s.commissionTotal), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.salesCommissions), 0);
  const printingRevenue =
    monthPrint.reduce((a, p) => a + toNum(p.total), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.printingRevenue), 0);
  const printingProfit =
    monthPrint.reduce((a, p) => a + toNum(p.profit), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.printingProfit), 0);
  const repairsRevenue =
    monthRepairs.reduce((a, r) => a + toNum(r.repairCost), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.repairsRevenue), 0);
  const repairsProfit =
    monthRepairs.reduce((a, r) => a + (toNum(r.repairCost) - toNum(r.partsCost)), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.repairsProfit), 0);
  const feesProfit = monthClosures.reduce((a, c) => a + toNum(c.walletFees) + toNum(c.fawryFees), 0);
  const totalExpenses =
    monthExp.reduce((a, e) => a + toNum(e.amount), 0) +
    monthClosures.reduce((a, c) => a + toNum(c.expensesTotal), 0);

  const totalRevenue = salesRevenue + printingRevenue + repairsRevenue + feesProfit;
  const totalGrossProfit = salesGrossProfit + printingProfit + repairsProfit + feesProfit;
  const netProfit = totalGrossProfit - commissionsTotal - totalExpenses;

  return {
    month,
    salesRevenue: round2(salesRevenue),
    salesGrossProfit: round2(salesGrossProfit),
    commissionsTotal: round2(commissionsTotal),
    printingRevenue: round2(printingRevenue),
    printingProfit: round2(printingProfit),
    repairsRevenue: round2(repairsRevenue),
    repairsProfit: round2(repairsProfit),
    totalExpenses: round2(totalExpenses),
    totalRevenue: round2(totalRevenue),
    totalGrossProfit: round2(totalGrossProfit),
    netProfit: round2(netProfit),
  };
}
