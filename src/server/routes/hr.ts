import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  attendance,
  categoryCommissions,
  employees,
  expenses,
  payrollAdjustments,
  payrollRuns,
  saleItems,
  sales,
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
} from '../helpers.ts';

const router = Router();

const employeeSchema = z.object({
  name: z.string().min(1, 'اسم الموظف مطلوب').max(150),
  phone: z.string().max(40).optional().default(''),
  jobTitle: z.string().max(100).optional().default('موظف مبيعات'),
  photoUrl: z.string().max(1_500_000).optional().default(''),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  baseSalary: z.coerce.number().min(0).default(0),
  commissionType: z.enum(['percent', 'fixed_per_sale', 'fixed_per_item']).default('percent'),
  commissionRate: z.coerce.number().min(0).default(2),
  workDaysPerWeek: z.coerce.number().int().min(1).max(7).default(6),
  monthlyDayOffAllowance: z.coerce.number().int().min(0).max(15).default(4),
  shiftStart: z.string().max(10).default('10:00'),
  shiftEnd: z.string().max(10).default('22:00'),
  isActive: z.boolean().optional().default(true),
});

// Employees CRUD
router.get('/employees', async (_req, res) => {
  try {
    const rows = await db.select().from(employees).orderBy(employees.id);
    const catComms = await db.select().from(categoryCommissions);
    const map = new Map<number, (typeof categoryCommissions.$inferSelect)[]>();
    for (const c of catComms) {
      const list = map.get(c.employeeId) ?? [];
      list.push(c);
      map.set(c.employeeId, list);
    }
    res.json({
      employees: rows.map((e) => ({
        ...e,
        categoryCommissions: map.get(e.id) ?? [],
      })),
    });
  } catch (err) {
    console.error('GET /employees failed:', err);
    res.status(500).json({ error: 'تعذر تحميل الموظفين.' });
  }
});

router.post('/employees', requirePermission('employees'), async (req: AuthRequest, res) => {
  try {
    const parsed = employeeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات الموظف غير صحيحة.' });
      return;
    }
    const d = parsed.data;
    const [created] = await db
      .insert(employees)
      .values({
        name: d.name.trim(),
        phone: d.phone.trim(),
        jobTitle: d.jobTitle.trim(),
        photoUrl: d.photoUrl,
        hireDate: d.hireDate ?? todayDateStr(),
        baseSalary: moneyStr(d.baseSalary),
        commissionType: d.commissionType,
        commissionRate: moneyStr(d.commissionRate),
        workDaysPerWeek: d.workDaysPerWeek,
        monthlyDayOffAllowance: d.monthlyDayOffAllowance,
        shiftStart: d.shiftStart,
        shiftEnd: d.shiftEnd,
        isActive: d.isActive,
      })
      .returning();

    await logAudit(req.dbUser, 'create_employee', 'employee', created.id, { name: created.name });
    res.status(201).json({ employee: created });
  } catch (err) {
    console.error('POST /employees failed:', err);
    const s = sanitizePgError(err, 'تعذر إضافة الموظف.');
    res.status(s.status).json({ error: s.message });
  }
});

router.put('/employees/:id', requirePermission('employees'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const parsed = employeeSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات التعديل غير صالحة.' });
      return;
    }
    const [existing] = await db.select().from(employees).where(eq(employees.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    const d = parsed.data;
    const [updated] = await db
      .update(employees)
      .set({
        name: d.name !== undefined ? d.name.trim() : existing.name,
        phone: d.phone !== undefined ? d.phone.trim() : existing.phone,
        jobTitle: d.jobTitle !== undefined ? d.jobTitle.trim() : existing.jobTitle,
        photoUrl: d.photoUrl !== undefined ? d.photoUrl : existing.photoUrl,
        hireDate: d.hireDate ?? existing.hireDate,
        baseSalary: d.baseSalary !== undefined ? moneyStr(d.baseSalary) : existing.baseSalary,
        commissionType: d.commissionType ?? existing.commissionType,
        commissionRate:
          d.commissionRate !== undefined ? moneyStr(d.commissionRate) : existing.commissionRate,
        workDaysPerWeek: d.workDaysPerWeek ?? existing.workDaysPerWeek,
        monthlyDayOffAllowance: d.monthlyDayOffAllowance ?? existing.monthlyDayOffAllowance,
        shiftStart: d.shiftStart ?? existing.shiftStart,
        shiftEnd: d.shiftEnd ?? existing.shiftEnd,
        isActive: d.isActive ?? existing.isActive,
      })
      .where(eq(employees.id, id))
      .returning();

    await logAudit(req.dbUser, 'update_employee', 'employee', id, { name: updated.name });
    res.json({ employee: updated });
  } catch (err) {
    console.error('PUT /employees/:id failed:', err);
    res.status(500).json({ error: 'تعذر تعديل بيانات الموظف.' });
  }
});

// Set custom category commission for an employee
router.post('/employees/:id/category-commissions', requirePermission('employees'), async (req, res) => {
  try {
    const employeeId = Number(req.params.id);
    const schema = z.object({
      category: z.string().min(1),
      commissionType: z.enum(['percent', 'fixed']),
      commissionValue: z.coerce.number().min(0),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات العمولة غير صالحة.' });
      return;
    }
    const [row] = await db
      .insert(categoryCommissions)
      .values({
        employeeId,
        category: parsed.data.category,
        commissionType: parsed.data.commissionType,
        commissionValue: moneyStr(parsed.data.commissionValue),
      })
      .onConflictDoUpdate({
        target: [categoryCommissions.employeeId, categoryCommissions.category],
        set: {
          commissionType: parsed.data.commissionType,
          commissionValue: moneyStr(parsed.data.commissionValue),
          updatedAt: new Date(),
        },
      })
      .returning();
    res.json({ categoryCommission: row });
  } catch (err) {
    console.error('category-commissions failed:', err);
    res.status(500).json({ error: 'تعذر حفظ عمولة التصنيف.' });
  }
});

// --- Attendance ---
function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

router.get('/attendance', async (req, res) => {
  try {
    const dateParam = String(req.query.date ?? '').trim();
    const monthParam = String(req.query.month ?? '').trim();

    const rows = await db
      .select({
        record: attendance,
        employeeName: employees.name,
        jobTitle: employees.jobTitle,
        shiftStart: employees.shiftStart,
        shiftEnd: employees.shiftEnd,
      })
      .from(attendance)
      .leftJoin(employees, eq(attendance.employeeId, employees.id))
      .orderBy(desc(attendance.workDate), attendance.employeeId);

    const filtered = rows.filter((r) => {
      if (dateParam && r.record.workDate !== dateParam) return false;
      if (monthParam && !r.record.workDate.startsWith(monthParam)) return false;
      return true;
    });

    res.json({
      attendance: filtered.map((r) => ({
        ...r.record,
        employeeName: r.employeeName ?? '',
        jobTitle: r.jobTitle ?? '',
        shiftStart: r.shiftStart ?? '10:00',
        shiftEnd: r.shiftEnd ?? '22:00',
      })),
    });
  } catch (err) {
    console.error('GET /attendance failed:', err);
    res.status(500).json({ error: 'تعذر تحميل سجل الحضور.' });
  }
});

// Check-In / Check-Out (automatic timestamp!)
router.post('/attendance/clock', requirePermission('attendance'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      employeeId: z.coerce.number().int().positive(),
      action: z.enum(['check_in', 'check_out']),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الحضور غير صالحة.' });
      return;
    }

    const [emp] = await db
      .select()
      .from(employees)
      .where(eq(employees.id, parsed.data.employeeId))
      .limit(1);
    if (!emp) {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }

    const now = new Date();
    const workDate = now.toISOString().slice(0, 10);
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const [existing] = await db
      .select()
      .from(attendance)
      .where(and(eq(attendance.employeeId, emp.id), eq(attendance.workDate, workDate)))
      .limit(1);

    if (parsed.data.action === 'check_in') {
      const diffMins = Math.max(0, parseMinutes(timeStr) - parseMinutes(emp.shiftStart));
      const status = diffMins > 15 ? 'late' : 'present';

      const [row] = await db
        .insert(attendance)
        .values({
          employeeId: emp.id,
          workDate,
          checkIn: timeStr,
          status,
          lateMinutes: diffMins > 15 ? diffMins : 0,
          workedHours: '0',
          note: parsed.data.note,
        })
        .onConflictDoUpdate({
          target: [attendance.employeeId, attendance.workDate],
          set: {
            checkIn: existing?.checkIn || timeStr,
            status: existing?.checkIn ? existing.status : status,
            lateMinutes: existing?.checkIn ? existing.lateMinutes : diffMins > 15 ? diffMins : 0,
            note: parsed.data.note || existing?.note || '',
          },
        })
        .returning();

      await logAudit(req.dbUser, 'attendance_check_in', 'attendance', row.id, {
        employeeName: emp.name,
        timeStr,
        status: row.status,
      });
      res.json({ record: row });
      return;
    }

    // check_out
    const checkInTime = existing?.checkIn || emp.shiftStart;
    let workedMins = parseMinutes(timeStr) - parseMinutes(checkInTime);
    if (workedMins < 0) workedMins = 0;
    const workedHours = round2(workedMins / 60);

    const [row] = await db
      .insert(attendance)
      .values({
        employeeId: emp.id,
        workDate,
        checkIn: checkInTime,
        checkOut: timeStr,
        status: existing?.status ?? 'present',
        lateMinutes: existing?.lateMinutes ?? 0,
        workedHours: moneyStr(workedHours),
        note: parsed.data.note || existing?.note || '',
      })
      .onConflictDoUpdate({
        target: [attendance.employeeId, attendance.workDate],
        set: {
          checkOut: timeStr,
          workedHours: moneyStr(workedHours),
          note: parsed.data.note || existing?.note || '',
        },
      })
      .returning();

    await logAudit(req.dbUser, 'attendance_check_out', 'attendance', row.id, {
      employeeName: emp.name,
      timeStr,
      workedHours,
    });
    res.json({ record: row });
  } catch (err) {
    console.error('POST /attendance/clock failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل البصمة.' });
  }
});

// Manual attendance entry
router.post('/attendance', requirePermission('employees'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      employeeId: z.coerce.number().int().positive(),
      workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      checkIn: z.string().optional().default(''),
      checkOut: z.string().optional().default(''),
      status: z.enum(['present', 'late', 'absent', 'leave']),
      lateMinutes: z.coerce.number().int().min(0).default(0),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات سجل الحضور غير صحيحة.' });
      return;
    }
    const d = parsed.data;
    let workedHours = 0;
    if (d.checkIn && d.checkOut && (d.status === 'present' || d.status === 'late')) {
      workedHours = Math.max(0, round2((parseMinutes(d.checkOut) - parseMinutes(d.checkIn)) / 60));
    }

    const [row] = await db
      .insert(attendance)
      .values({
        employeeId: d.employeeId,
        workDate: d.workDate,
        checkIn: d.checkIn,
        checkOut: d.checkOut,
        status: d.status,
        lateMinutes: d.lateMinutes,
        workedHours: moneyStr(workedHours),
        note: d.note,
      })
      .onConflictDoUpdate({
        target: [attendance.employeeId, attendance.workDate],
        set: {
          checkIn: d.checkIn,
          checkOut: d.checkOut,
          status: d.status,
          lateMinutes: d.lateMinutes,
          workedHours: moneyStr(workedHours),
          note: d.note,
        },
      })
      .returning();

    res.json({ record: row });
  } catch (err) {
    console.error('POST /attendance failed:', err);
    res.status(500).json({ error: 'تعذر حفظ سجل الحضور.' });
  }
});

// --- Commissions Report ---
router.get('/commissions/summary', async (req, res) => {
  try {
    const from = String(req.query.from ?? todayDateStr()).trim();
    const to = String(req.query.to ?? todayDateStr()).trim();

    const emps = await db.select().from(employees).orderBy(employees.id);
    const allSales = await db
      .select()
      .from(sales)
      .where(eq(sales.status, 'completed'));
    const allItems = await db.select().from(saleItems);

    const itemsBySale = new Map<number, (typeof saleItems.$inferSelect)[]>();
    for (const item of allItems) {
      const list = itemsBySale.get(item.saleId) ?? [];
      list.push(item);
      itemsBySale.set(item.saleId, list);
    }

    const filteredSales = allSales.filter((s) => {
      const d = new Date(s.createdAt).toISOString().slice(0, 10);
      return (!from || d >= from) && (!to || d <= to);
    });

    const summary = emps.map((emp) => {
      const empSales = filteredSales.filter((s) => s.employeeId === emp.id);
      let salesCount = empSales.length;
      let totalSales = 0;
      let itemsSold = 0;
      let totalProfit = 0;
      let totalCommission = 0;
      const details: {
        invoiceNumber: string;
        date: string;
        total: number;
        profit: number;
        commission: number;
        itemsCount: number;
      }[] = [];

      for (const s of empSales) {
        const sItems = itemsBySale.get(s.id) ?? [];
        const qtySum = sItems.reduce((acc, i) => acc + i.quantity, 0);
        const sTotal = toNum(s.total);
        const sProfit = toNum(s.profitTotal);
        const sComm = toNum(s.commissionTotal);
        totalSales = round2(totalSales + sTotal);
        totalProfit = round2(totalProfit + sProfit);
        totalCommission = round2(totalCommission + sComm);
        itemsSold += qtySum;
        details.push({
          invoiceNumber: s.invoiceNumber,
          date: new Date(s.createdAt).toISOString(),
          total: sTotal,
          profit: sProfit,
          commission: sComm,
          itemsCount: qtySum,
        });
      }

      return {
        employeeId: emp.id,
        name: emp.name,
        jobTitle: emp.jobTitle,
        commissionType: emp.commissionType,
        commissionRate: toNum(emp.commissionRate),
        salesCount,
        itemsSold,
        totalSales,
        totalProfit,
        totalCommission,
        details,
      };
    });

    res.json({ from, to, summary });
  } catch (err) {
    console.error('GET /commissions/summary failed:', err);
    res.status(500).json({ error: 'تعذر حساب تقرير العمولات.' });
  }
});

// --- Payroll Adjustments & Runs ---
router.get('/payroll/adjustments', requirePermission('payroll'), async (req, res) => {
  try {
    const month = String(req.query.month ?? currentMonthStr()).trim();
    const rows = await db
      .select({
        adj: payrollAdjustments,
        employeeName: employees.name,
      })
      .from(payrollAdjustments)
      .leftJoin(employees, eq(payrollAdjustments.employeeId, employees.id))
      .where(eq(payrollAdjustments.month, month))
      .orderBy(desc(payrollAdjustments.createdAt));

    res.json({
      adjustments: rows.map((r) => ({ ...r.adj, employeeName: r.employeeName ?? '' })),
    });
  } catch (err) {
    console.error('GET /payroll/adjustments failed:', err);
    res.status(500).json({ error: 'تعذر تحميل التعديلات المالية.' });
  }
});

router.post('/payroll/adjustments', requirePermission('payroll'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      employeeId: z.coerce.number().int().positive(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      type: z.enum(['bonus', 'deduction', 'advance']),
      amount: z.coerce.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
      return;
    }
    const [row] = await db
      .insert(payrollAdjustments)
      .values({
        employeeId: parsed.data.employeeId,
        month: parsed.data.month,
        type: parsed.data.type,
        amount: moneyStr(parsed.data.amount),
        note: parsed.data.note,
        createdByUserId: req.dbUser?.id ?? null,
      })
      .returning();

    await logAudit(req.dbUser, `payroll_${parsed.data.type}`, 'payroll_adjustment', row.id, {
      amount: parsed.data.amount,
      month: parsed.data.month,
    });
    res.status(201).json({ adjustment: row });
  } catch (err) {
    console.error('POST /payroll/adjustments failed:', err);
    res.status(500).json({ error: 'تعذر حفظ التسوية.' });
  }
});

router.get('/payroll/calculate', requirePermission('payroll'), async (req, res) => {
  try {
    const month = String(req.query.month ?? currentMonthStr()).trim();
    const emps = await db.select().from(employees).orderBy(employees.id);
    const monthStart = new Date(`${month}-01T00:00:00.000Z`);
    const nextMonth = new Date(monthStart);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);

    const monthSales = await db
      .select()
      .from(sales)
      .where(
        and(
          eq(sales.status, 'completed'),
          gte(sales.createdAt, monthStart),
          lte(sales.createdAt, nextMonth),
        ),
      );

    const monthAtt = await db.select().from(attendance);
    const monthAdjs = await db
      .select()
      .from(payrollAdjustments)
      .where(eq(payrollAdjustments.month, month));
    const savedRuns = await db.select().from(payrollRuns).where(eq(payrollRuns.month, month));
    const savedMap = new Map(savedRuns.map((r) => [r.employeeId, r]));

    const sheets = emps.map((emp) => {
      const baseSalary = toNum(emp.baseSalary);
      const commissions = round2(
        monthSales
          .filter((s) => s.employeeId === emp.id)
          .reduce((acc, s) => acc + toNum(s.commissionTotal), 0),
      );
      const empAdjs = monthAdjs.filter((a) => a.employeeId === emp.id);
      const bonuses = round2(
        empAdjs.filter((a) => a.type === 'bonus').reduce((a, b) => a + toNum(b.amount), 0),
      );
      const deductions = round2(
        empAdjs.filter((a) => a.type === 'deduction').reduce((a, b) => a + toNum(b.amount), 0),
      );
      const advances = round2(
        empAdjs.filter((a) => a.type === 'advance').reduce((a, b) => a + toNum(b.amount), 0),
      );

      const empAtt = monthAtt.filter((a) => a.employeeId === emp.id && a.workDate.startsWith(month));
      const absentDays = empAtt.filter((a) => a.status === 'absent').length;
      const totalLateMinutes = empAtt.reduce((a, b) => a + b.lateMinutes, 0);
      const dailyRate = baseSalary > 0 ? baseSalary / 30 : 0;
      const absenceDeduction = round2(
        absentDays * dailyRate + (totalLateMinutes / 480) * dailyRate,
      );

      const netSalary = round2(
        Math.max(0, baseSalary + commissions + bonuses - deductions - advances - absenceDeduction),
      );
      const saved = savedMap.get(emp.id);

      return {
        employeeId: emp.id,
        employeeName: emp.name,
        jobTitle: emp.jobTitle,
        month,
        baseSalary,
        commissions,
        bonuses,
        deductions,
        advances,
        absentDays,
        totalLateMinutes,
        absenceDeduction,
        netSalary,
        status: saved?.status ?? 'draft',
        paidAt: saved?.paidAt ?? null,
      };
    });

    res.json({ month, sheets });
  } catch (err) {
    console.error('GET /payroll/calculate failed:', err);
    res.status(500).json({ error: 'تعذر حساب كشف المرتبات.' });
  }
});

// Mark payroll sheet paid (and automatically record expense!)
router.post('/payroll/pay', requirePermission('payroll'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      employeeId: z.coerce.number().int().positive(),
      month: z.string().regex(/^\d{4}-\d{2}$/),
      baseSalary: z.coerce.number().min(0),
      commissions: z.coerce.number().min(0),
      bonuses: z.coerce.number().min(0),
      deductions: z.coerce.number().min(0),
      advances: z.coerce.number().min(0),
      absenceDeduction: z.coerce.number().min(0),
      netSalary: z.coerce.number().min(0),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات صرف الراتب غير صالحة.' });
      return;
    }
    const d = parsed.data;

    const run = await db.transaction(async (tx) => {
      const [emp] = await tx.select().from(employees).where(eq(employees.id, d.employeeId)).limit(1);
      if (!emp) throw new Error('NOT_FOUND');

      const [existing] = await tx
        .select()
        .from(payrollRuns)
        .where(and(eq(payrollRuns.employeeId, d.employeeId), eq(payrollRuns.month, d.month)))
        .limit(1);
      if (existing?.status === 'paid') {
        throw new Error('ALREADY_PAID');
      }

      const [saved] = await tx
        .insert(payrollRuns)
        .values({
          employeeId: d.employeeId,
          month: d.month,
          baseSalary: moneyStr(d.baseSalary),
          commissions: moneyStr(d.commissions),
          bonuses: moneyStr(d.bonuses),
          deductions: moneyStr(d.deductions),
          advances: moneyStr(d.advances),
          absenceDeduction: moneyStr(d.absenceDeduction),
          netSalary: moneyStr(d.netSalary),
          status: 'paid',
          paidAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [payrollRuns.employeeId, payrollRuns.month],
          set: {
            baseSalary: moneyStr(d.baseSalary),
            commissions: moneyStr(d.commissions),
            bonuses: moneyStr(d.bonuses),
            deductions: moneyStr(d.deductions),
            advances: moneyStr(d.advances),
            absenceDeduction: moneyStr(d.absenceDeduction),
            netSalary: moneyStr(d.netSalary),
            status: 'paid',
            paidAt: new Date(),
          },
        })
        .returning();

      // Auto-record salary expense
      await tx.insert(expenses).values({
        category: 'المرتبات',
        title: `صرف راتب ${emp.name} (${d.month})`,
        amount: moneyStr(d.netSalary),
        expenseDate: todayDateStr(),
        paymentMethod: 'cash',
        note: `أساسي ${d.baseSalary} + عمولات ${d.commissions} + مكافآت ${d.bonuses}`,
        createdByUserId: req.dbUser?.id ?? null,
      });

      return saved;
    });

    await logAudit(req.dbUser, 'pay_salary', 'payroll', run.id, {
      employeeId: d.employeeId,
      month: d.month,
      netSalary: d.netSalary,
    });
    res.json({ run });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'الموظف غير موجود.' });
      return;
    }
    if (err instanceof Error && err.message === 'ALREADY_PAID') {
      res.status(400).json({ error: 'تم صرف راتب هذا الموظف لهذا الشهر بالفعل.' });
      return;
    }
    console.error('POST /payroll/pay failed:', err);
    res.status(500).json({ error: 'تعذر صرف الراتب.' });
  }
});

router.get('/payroll/history', requirePermission('payroll'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        run: payrollRuns,
        employeeName: employees.name,
      })
      .from(payrollRuns)
      .leftJoin(employees, eq(payrollRuns.employeeId, employees.id))
      .orderBy(desc(payrollRuns.month), desc(payrollRuns.createdAt));

    res.json({
      history: rows.map((r) => ({ ...r.run, employeeName: r.employeeName ?? '' })),
    });
  } catch (err) {
    console.error('GET /payroll/history failed:', err);
    res.status(500).json({ error: 'تعذر تحميل سجل المرتبات.' });
  }
});

export default router;
