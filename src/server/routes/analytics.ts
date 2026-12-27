import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  customers,
  dailyClosures,
  employees,
  expenses,
  printingServices,
  products,
  repairs,
  saleItems,
  sales,
  suppliers,
} from '../../db/schema.ts';
import { currentMonthStr, round2, todayDateStr, toNum } from '../helpers.ts';

const router = Router();

router.get('/dashboard', async (req, res) => {
  try {
    const period = String(req.query.period ?? 'month'); // 'day' | 'week' | 'month'
    const today = todayDateStr();
    const thisMonth = currentMonthStr();
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 6 * 86400_000).toISOString().slice(0, 10);

    const [
      allProducts,
      allSales,
      allSaleItems,
      allCustomers,
      allEmployees,
      allExpenses,
      allPrinting,
      allRepairs,
      allSuppliers,
      allClosures,
    ] = await Promise.all([
      db.select().from(products).where(eq(products.isActive, true)),
      db.select().from(sales).where(eq(sales.status, 'completed')),
      db.select().from(saleItems),
      db.select().from(customers),
      db.select().from(employees).where(eq(employees.isActive, true)),
      db.select().from(expenses),
      db.select().from(printingServices),
      db.select().from(repairs),
      db.select().from(suppliers),
      db.select().from(dailyClosures).catch(() => []),
    ]);

    const completedSaleIds = new Set(allSales.map((s) => s.id));

    const salesTodayRows = allSales.filter((s) => new Date(s.createdAt).toISOString().slice(0, 10) === today);
    const salesMonthRows = allSales.filter((s) => new Date(s.createdAt).toISOString().slice(0, 7) === thisMonth);
    const closuresMonthRows = allClosures.filter((c) => c.month === thisMonth);

    const archivedMonthSales = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.salesRevenue), 0));
    const archivedMonthSalesProfit = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.salesGrossProfit), 0));
    const archivedMonthSalesCount = closuresMonthRows.reduce((a, c) => a + c.salesCount, 0);
    const archivedMonthCommissions = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.salesCommissions), 0));
    const archivedMonthPrintingRev = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.printingRevenue), 0));
    const archivedMonthPrintingProfit = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.printingProfit), 0));
    const archivedMonthRepairsRev = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.repairsRevenue), 0));
    const archivedMonthRepairsProfit = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.repairsProfit), 0));
    const archivedMonthFees = round2(
      closuresMonthRows.reduce((a, c) => a + toNum(c.walletFees) + toNum(c.fawryFees), 0),
    );
    const archivedMonthExpenses = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.expensesTotal), 0));
    const archivedMonthNetProfit = round2(closuresMonthRows.reduce((a, c) => a + toNum(c.netProfit), 0));

    const todaySales = round2(salesTodayRows.reduce((a, b) => a + toNum(b.total), 0));
    const todayProfit = round2(salesTodayRows.reduce((a, b) => a + toNum(b.profitTotal), 0));
    const todayCommissions = round2(salesTodayRows.reduce((a, b) => a + toNum(b.commissionTotal), 0));
    const monthSales = round2(salesMonthRows.reduce((a, b) => a + toNum(b.total), 0) + archivedMonthSales);
    const monthSalesProfit = round2(
      salesMonthRows.reduce((a, b) => a + toNum(b.profitTotal), 0) + archivedMonthSalesProfit,
    );
    const monthCommissions = round2(
      salesMonthRows.reduce((a, b) => a + toNum(b.commissionTotal), 0) + archivedMonthCommissions,
    );

    const printingMonthRows = allPrinting.filter(
      (p) => new Date(p.createdAt).toISOString().slice(0, 7) === thisMonth,
    );
    const printingTodayRows = allPrinting.filter(
      (p) => new Date(p.createdAt).toISOString().slice(0, 10) === today,
    );
    const monthPrintingRevenue = round2(
      printingMonthRows.reduce((a, b) => a + toNum(b.total), 0) + archivedMonthPrintingRev,
    );
    const monthPrintingProfit = round2(
      printingMonthRows.reduce((a, b) => a + toNum(b.profit), 0) + archivedMonthPrintingProfit,
    );
    const todayPrintingRevenue = round2(printingTodayRows.reduce((a, b) => a + toNum(b.total), 0));
    const todayPrintingProfit = round2(printingTodayRows.reduce((a, b) => a + toNum(b.profit), 0));

    const repairsMonthRows = allRepairs.filter(
      (r) => r.status === 'delivered' && new Date(r.receivedAt).toISOString().slice(0, 7) === thisMonth,
    );
    const monthRepairRevenue = round2(
      repairsMonthRows.reduce((a, b) => a + toNum(b.repairCost), 0) + archivedMonthRepairsRev,
    );
    const monthRepairProfit = round2(
      repairsMonthRows.reduce((a, b) => a + (toNum(b.repairCost) - toNum(b.partsCost)), 0) +
        archivedMonthRepairsProfit,
    );

    const monthExpensesRows = allExpenses.filter((e) => e.expenseDate.startsWith(thisMonth));
    const todayExpensesRows = allExpenses.filter((e) => e.expenseDate === today);
    const todayExpenses = round2(todayExpensesRows.reduce((a, b) => a + toNum(b.amount), 0));
    const totalExpenses = round2(
      monthExpensesRows.reduce((a, b) => a + toNum(b.amount), 0) + archivedMonthExpenses,
    );

    // True net profit = live + archived profits + wallet/fawry fees - commissions - expenses
    const todayNetProfit = round2(todayProfit + todayPrintingProfit - todayCommissions - todayExpenses);
    const netProfit = round2(
      monthSalesProfit + monthPrintingProfit + monthRepairProfit + archivedMonthFees - monthCommissions - totalExpenses,
    );

    const lowStockProducts = allProducts.filter((p) => p.quantity <= p.minStock);
    const totalCustomerDebts = round2(allCustomers.reduce((a, c) => a + toNum(c.balanceDue), 0));
    const totalSupplierDebts = round2(allSuppliers.reduce((a, s) => a + toNum(s.balanceDue), 0));

    // Top products
    const productStats = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
    for (const item of allSaleItems) {
      if (!completedSaleIds.has(item.saleId)) continue;
      const cur = productStats.get(item.productName) ?? { name: item.productName, qty: 0, revenue: 0, profit: 0 };
      cur.qty += item.quantity;
      cur.revenue = round2(cur.revenue + toNum(item.lineTotal));
      cur.profit = round2(cur.profit + toNum(item.lineProfit));
      productStats.set(item.productName, cur);
    }
    const topProducts = Array.from(productStats.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 6);

    // Slow / stagnant products (never sold or low qty sold)
    const soldNames = new Set(Array.from(productStats.keys()));
    const stagnantProducts = allProducts
      .filter((p) => !soldNames.has(p.name) && p.quantity > 0)
      .slice(0, 6)
      .map((p) => ({
        id: p.id,
        name: p.name,
        quantity: p.quantity,
        stockValue: round2(p.quantity * toNum(p.costPrice)),
      }));

    // Employee performance
    const empPerf = allEmployees.map((emp) => {
      const empSales = salesMonthRows.filter((s) => s.employeeId === emp.id);
      const empToday = salesTodayRows.filter((s) => s.employeeId === emp.id);
      return {
        employeeId: emp.id,
        name: emp.name,
        jobTitle: emp.jobTitle,
        salesCountMonth: empSales.length,
        totalSalesMonth: round2(empSales.reduce((a, b) => a + toNum(b.total), 0)),
        totalProfitMonth: round2(empSales.reduce((a, b) => a + toNum(b.profitTotal), 0)),
        totalCommissionMonth: round2(empSales.reduce((a, b) => a + toNum(b.commissionTotal), 0)),
        totalSalesToday: round2(empToday.reduce((a, b) => a + toNum(b.total), 0)),
        salesCountToday: empToday.length,
      };
    });

    // Chart Series based on period (combining live + archived dailyClosures!)
    const daysToShow = period === 'day' ? 1 : period === 'week' ? 7 : 14;
    const chartData: { label: string; sales: number; profit: number; expenses: number }[] = [];
    for (let i = daysToShow - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400_000).toISOString().slice(0, 10);
      const daySales = allSales.filter((s) => new Date(s.createdAt).toISOString().slice(0, 10) === d);
      const dayExp = allExpenses.filter((e) => e.expenseDate === d);
      const dayPrint = allPrinting.filter((p) => new Date(p.createdAt).toISOString().slice(0, 10) === d);
      const dayClosures = allClosures.filter((c) => c.businessDate === d);
      chartData.push({
        label: d.slice(5),
        sales: round2(
          daySales.reduce((a, b) => a + toNum(b.total), 0) +
            dayPrint.reduce((a, b) => a + toNum(b.total), 0) +
            dayClosures.reduce((a, c) => a + toNum(c.grossRevenue), 0),
        ),
        profit: round2(
          daySales.reduce((a, b) => a + toNum(b.profitTotal), 0) +
            dayPrint.reduce((a, b) => a + toNum(b.profit), 0) +
            dayClosures.reduce((a, c) => a + toNum(c.netProfit), 0),
        ),
        expenses: round2(
          dayExp.reduce((a, b) => a + toNum(b.amount), 0) +
            dayClosures.reduce((a, c) => a + toNum(c.expensesTotal), 0),
        ),
      });
    }

    // Expense breakdown by category
    const expByCat = new Map<string, number>();
    for (const e of monthExpensesRows) {
      expByCat.set(e.category, round2((expByCat.get(e.category) ?? 0) + toNum(e.amount)));
    }

    // Active repairs count
    const pendingRepairsCount = allRepairs.filter((r) => r.status !== 'delivered').length;
    const readyRepairsCount = allRepairs.filter((r) => r.status === 'ready').length;

    const weekSales = round2(
      allSales
        .filter((s) => new Date(s.createdAt).toISOString().slice(0, 10) >= weekAgo)
        .reduce((a, b) => a + toNum(b.total), 0) +
        allClosures
          .filter((c) => c.businessDate >= weekAgo)
          .reduce((a, c) => a + toNum(c.grossRevenue), 0),
    );

    const recentClosures = closuresMonthRows
      .slice()
      .sort((a, b) => b.businessDate.localeCompare(a.businessDate) || b.id - a.id)
      .slice(0, 7)
      .map((c) => ({
        id: c.id,
        businessDate: c.businessDate,
        salesCount: c.salesCount,
        grossRevenue: toNum(c.grossRevenue),
        expensesTotal: toNum(c.expensesTotal),
        netProfit: toNum(c.netProfit),
        closedAt: c.closedAt.toISOString(),
      }));

    res.json({
      kpis: {
        todaySales: round2(todaySales + todayPrintingRevenue),
        todayNetProfit,
        weekSales,
        monthSales: round2(monthSales + monthPrintingRevenue + monthRepairRevenue + archivedMonthFees),
        monthSalesProfit,
        monthPrintingProfit,
        monthRepairProfit,
        monthCommissions,
        totalExpenses,
        netProfit,
        productsCount: allProducts.length,
        lowStockCount: lowStockProducts.length,
        salesCountMonth: salesMonthRows.length + archivedMonthSalesCount,
        salesCountToday: salesTodayRows.length,
        customersCount: allCustomers.length,
        employeesCount: allEmployees.length,
        totalCustomerDebts,
        totalSupplierDebts,
        pendingRepairsCount,
        readyRepairsCount,
      },
      monthlyArchive: {
        month: thisMonth,
        daysCount: closuresMonthRows.length,
        totalRevenue: round2(closuresMonthRows.reduce((a, c) => a + toNum(c.grossRevenue), 0)),
        totalNetProfit: archivedMonthNetProfit,
        recentDays: recentClosures,
      },
      lowStockProducts: lowStockProducts.slice(0, 10).map((p) => ({
        id: p.id,
        name: p.name,
        quantity: p.quantity,
        minStock: p.minStock,
        barcode: p.barcode,
      })),
      topProducts,
      stagnantProducts,
      employeePerformance: empPerf,
      chartData,
      expenseBreakdown: Array.from(expByCat.entries()).map(([category, amount]) => ({
        category,
        amount,
      })),
      inventoryValue: round2(
        allProducts.reduce((a, p) => a + p.quantity * toNum(p.costPrice), 0),
      ),
    });
  } catch (err) {
    console.error('GET /dashboard failed:', err);
    res.status(500).json({ error: 'تعذر تحميل بيانات لوحة التحكم.' });
  }
});

// Financial Profit & Loss Summary (combines archived closed days + current open month rows)
router.get('/reports/financial', async (req, res) => {
  try {
    const month = String(req.query.month ?? currentMonthStr()).trim();
    const [allSales, allExpenses, allPrinting, allRepairs, allClosures] = await Promise.all([
      db.select().from(sales).where(eq(sales.status, 'completed')),
      db.select().from(expenses),
      db.select().from(printingServices),
      db.select().from(repairs),
      db.select().from(dailyClosures).catch(() => []),
    ]);

    const mSales = allSales.filter((s) => new Date(s.createdAt).toISOString().slice(0, 7) === month);
    const mExp = allExpenses.filter((e) => e.expenseDate.startsWith(month));
    const mPrint = allPrinting.filter((p) => new Date(p.createdAt).toISOString().slice(0, 7) === month);
    const mRep = allRepairs.filter(
      (r) => r.status === 'delivered' && new Date(r.receivedAt).toISOString().slice(0, 7) === month,
    );
    const mClosures = allClosures.filter((c) => c.month === month);

    const salesRevenue = round2(
      mSales.reduce((a, b) => a + toNum(b.total), 0) +
        mClosures.reduce((a, c) => a + toNum(c.salesRevenue), 0),
    );
    const salesGrossProfit = round2(
      mSales.reduce((a, b) => a + toNum(b.profitTotal), 0) +
        mClosures.reduce((a, c) => a + toNum(c.salesGrossProfit), 0),
    );
    const commissionsTotal = round2(
      mSales.reduce((a, b) => a + toNum(b.commissionTotal), 0) +
        mClosures.reduce((a, c) => a + toNum(c.salesCommissions), 0),
    );
    const printingRevenue = round2(
      mPrint.reduce((a, b) => a + toNum(b.total), 0) +
        mClosures.reduce((a, c) => a + toNum(c.printingRevenue), 0),
    );
    const printingProfit = round2(
      mPrint.reduce((a, b) => a + toNum(b.profit), 0) +
        mClosures.reduce((a, c) => a + toNum(c.printingProfit), 0),
    );
    const repairsRevenue = round2(
      mRep.reduce((a, b) => a + toNum(b.repairCost), 0) +
        mClosures.reduce((a, c) => a + toNum(c.repairsRevenue), 0),
    );
    const repairsProfit = round2(
      mRep.reduce((a, b) => a + (toNum(b.repairCost) - toNum(b.partsCost)), 0) +
        mClosures.reduce((a, c) => a + toNum(c.repairsProfit), 0),
    );
    const archivedFees = round2(
      mClosures.reduce((a, c) => a + toNum(c.walletFees) + toNum(c.fawryFees), 0),
    );
    const totalExpenses = round2(
      mExp.reduce((a, b) => a + toNum(b.amount), 0) +
        mClosures.reduce((a, c) => a + toNum(c.expensesTotal), 0),
    );

    const totalRevenue = round2(salesRevenue + printingRevenue + repairsRevenue + archivedFees);
    const totalGrossProfit = round2(salesGrossProfit + printingProfit + repairsProfit + archivedFees);
    const netProfit = round2(totalGrossProfit - commissionsTotal - totalExpenses);

    res.json({
      month,
      salesRevenue,
      salesGrossProfit,
      commissionsTotal,
      printingRevenue,
      printingProfit,
      repairsRevenue,
      repairsProfit,
      totalExpenses,
      totalRevenue,
      totalGrossProfit,
      netProfit,
      closedDaysCount: mClosures.length,
      expenses: mExp,
    });
  } catch (err) {
    console.error('GET /reports/financial failed:', err);
    res.status(500).json({ error: 'تعذر تحميل التقرير المالي.' });
  }
});

export default router;
