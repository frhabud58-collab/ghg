import { Router } from 'express';
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  customerPayments,
  customers,
  employees,
  expenses,
  printingServices,
  products,
  purchaseItems,
  purchases,
  repairs,
  sales,
  stockMovements,
  supplierPayments,
  suppliers,
  users,
  type UserPermissions,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { DEFAULT_PERMISSIONS_BY_ROLE } from '../../shared/constants.ts';
import {
  getStoreSettings,
  logAudit,
  moneyStr,
  round2,
  sanitizePgError,
  todayDateStr,
  toNum,
  updateStoreSettings,
} from '../helpers.ts';

const router = Router();

// --- Printing Services ---
router.get('/printing', async (_req, res) => {
  try {
    const rows = await db
      .select({
        service: printingServices,
        employeeName: employees.name,
      })
      .from(printingServices)
      .leftJoin(employees, eq(printingServices.employeeId, employees.id))
      .orderBy(desc(printingServices.createdAt))
      .limit(200);

    res.json({
      services: rows.map((r) => ({ ...r.service, employeeName: r.employeeName ?? 'غير محدد' })),
    });
  } catch (err) {
    console.error('GET /printing failed:', err);
    res.status(500).json({ error: 'تعذر تحميل خدمات الطباعة.' });
  }
});

router.post('/printing', requirePermission('printing'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      serviceType: z.string().min(1),
      description: z.string().max(400).optional().default(''),
      quantity: z.coerce.number().int().positive().default(1),
      unitPrice: z.coerce.number().min(0),
      unitCost: z.coerce.number().min(0).default(0),
      employeeId: z.coerce.number().int().positive().nullable().optional(),
      paymentMethod: z.string().default('cash'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات خدمة الطباعة غير صالحة.' });
      return;
    }
    const d = parsed.data;
    const total = round2(d.unitPrice * d.quantity);
    const profit = round2(total - d.unitCost * d.quantity);

    const [created] = await db
      .insert(printingServices)
      .values({
        serviceType: d.serviceType,
        description: d.description.trim(),
        quantity: d.quantity,
        unitPrice: moneyStr(d.unitPrice),
        unitCost: moneyStr(d.unitCost),
        total: moneyStr(total),
        profit: moneyStr(profit),
        employeeId: d.employeeId ?? null,
        paymentMethod: d.paymentMethod,
      })
      .returning();

    await logAudit(req.dbUser, 'create_printing_service', 'printing', created.id, {
      serviceType: d.serviceType,
      total,
    });
    res.status(201).json({ service: created });
  } catch (err) {
    console.error('POST /printing failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل خدمة الطباعة.' });
  }
});

router.delete('/printing/:id', requirePermission('printing'), async (req, res) => {
  try {
    await db.delete(printingServices).where(eq(printingServices.id, Number(req.params.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /printing failed:', err);
    res.status(500).json({ error: 'تعذر حذف السجل.' });
  }
});

// --- Mobile Repairs ---
const repairSchema = z.object({
  customerName: z.string().min(1, 'اسم العميل مطلوب').max(150),
  customerPhone: z.string().min(5, 'رقم الهاتف مطلوب').max(40),
  deviceType: z.string().min(1, 'نوع الجهاز مطلوب').max(100),
  deviceModel: z.string().max(120).optional().default(''),
  imei: z.string().max(60).optional().default(''),
  issueDescription: z.string().min(1, 'وصف العطل مطلوب').max(1000),
  receivedCondition: z.string().max(300).optional().default('جيد'),
  accessoriesReceived: z.string().max(300).optional().default('بدون ملحقات'),
  repairCost: z.coerce.number().min(0).default(0),
  partsCost: z.coerce.number().min(0).default(0),
  paidAmount: z.coerce.number().min(0).default(0),
  partsUsedJson: z
    .array(
      z.object({
        productId: z.coerce.number().int().positive().optional(),
        name: z.string().min(1),
        qty: z.coerce.number().int().positive().default(1),
        unitCost: z.coerce.number().min(0).default(0),
      }),
    )
    .optional()
    .default([]),
  technicianId: z.coerce.number().int().positive().nullable().optional(),
  status: z.enum(['received', 'inspecting', 'repairing', 'ready', 'delivered']).default('received'),
  expectedDelivery: z.string().max(40).optional().default(''),
  notes: z.string().max(1000).optional().default(''),
});

router.get('/repairs', async (_req, res) => {
  try {
    const rows = await db
      .select({
        repair: repairs,
        technicianName: employees.name,
      })
      .from(repairs)
      .leftJoin(employees, eq(repairs.technicianId, employees.id))
      .orderBy(desc(repairs.receivedAt));

    res.json({
      repairs: rows.map((r) => ({ ...r.repair, technicianName: r.technicianName ?? 'غير محدد' })),
    });
  } catch (err) {
    console.error('GET /repairs failed:', err);
    res.status(500).json({ error: 'تعذر تحميل طلبات الصيانة.' });
  }
});

router.post('/repairs', requirePermission('repairs'), async (req: AuthRequest, res) => {
  try {
    const parsed = repairSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات الصيانة غير مكتملة.' });
      return;
    }
    const d = parsed.data;
    const ticketNumber = `REP-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(
      100 + Math.random() * 900,
    )}`;

    const computedPartsCost =
      d.partsUsedJson.length > 0
        ? round2(d.partsUsedJson.reduce((acc, p) => acc + p.unitCost * p.qty, 0))
        : d.partsCost;

    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(repairs)
        .values({
          ticketNumber,
          customerName: d.customerName.trim(),
          customerPhone: d.customerPhone.trim(),
          deviceType: d.deviceType.trim(),
          deviceModel: d.deviceModel.trim(),
          imei: d.imei.trim(),
          issueDescription: d.issueDescription.trim(),
          receivedCondition: d.receivedCondition.trim(),
          accessoriesReceived: d.accessoriesReceived.trim(),
          repairCost: moneyStr(d.repairCost),
          partsCost: moneyStr(computedPartsCost),
          paidAmount: moneyStr(d.paidAmount),
          partsUsedJson: d.partsUsedJson,
          technicianId: d.technicianId ?? null,
          status: d.status,
          expectedDelivery: d.expectedDelivery,
          notes: d.notes.trim(),
        })
        .returning();

      // Deduct spare parts linked to inventory products
      for (const part of d.partsUsedJson) {
        if (part.productId) {
          const [prod] = await tx
            .select()
            .from(products)
            .where(eq(products.id, part.productId))
            .limit(1);
          if (prod && prod.quantity >= part.qty) {
            const newQty = prod.quantity - part.qty;
            await tx
              .update(products)
              .set({ quantity: newQty, updatedAt: new Date() })
              .where(eq(products.id, prod.id));
            await tx.insert(stockMovements).values({
              productId: prod.id,
              type: 'repair',
              qtyChange: -part.qty,
              prevQty: prod.quantity,
              newQty,
              note: `استخدام قطعة غيار في صيانة ${ticketNumber}`,
              userId: req.dbUser?.id ?? null,
            });
          }
        }
      }

      return row;
    });

    await logAudit(req.dbUser, 'create_repair', 'repair', created.id, {
      ticketNumber,
      deviceType: d.deviceType,
    });
    res.status(201).json({ repair: created });
  } catch (err) {
    console.error('POST /repairs failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل طلب الصيانة.' });
  }
});

router.put('/repairs/:id', requirePermission('repairs'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [existing] = await db.select().from(repairs).where(eq(repairs.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'طلب الصيانة غير موجود.' });
      return;
    }
    const parsed = repairSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات التعديل غير صالحة.' });
      return;
    }
    const d = parsed.data;
    const isDeliveredNow = d.status === 'delivered' && existing.status !== 'delivered';

    const [updated] = await db
      .update(repairs)
      .set({
        customerName: d.customerName ?? existing.customerName,
        customerPhone: d.customerPhone ?? existing.customerPhone,
        deviceType: d.deviceType ?? existing.deviceType,
        deviceModel: d.deviceModel ?? existing.deviceModel,
        imei: d.imei ?? existing.imei,
        issueDescription: d.issueDescription ?? existing.issueDescription,
        receivedCondition: d.receivedCondition ?? existing.receivedCondition,
        accessoriesReceived: d.accessoriesReceived ?? existing.accessoriesReceived,
        repairCost: d.repairCost !== undefined ? moneyStr(d.repairCost) : existing.repairCost,
        partsCost: d.partsCost !== undefined ? moneyStr(d.partsCost) : existing.partsCost,
        paidAmount: d.paidAmount !== undefined ? moneyStr(d.paidAmount) : existing.paidAmount,
        technicianId: d.technicianId !== undefined ? d.technicianId : existing.technicianId,
        status: d.status ?? existing.status,
        expectedDelivery: d.expectedDelivery ?? existing.expectedDelivery,
        notes: d.notes ?? existing.notes,
        deliveredAt: isDeliveredNow ? new Date() : existing.deliveredAt,
        updatedAt: new Date(),
      })
      .where(eq(repairs.id, id))
      .returning();

    await logAudit(req.dbUser, 'update_repair', 'repair', id, {
      status: updated.status,
      repairCost: updated.repairCost,
    });
    res.json({ repair: updated });
  } catch (err) {
    console.error('PUT /repairs/:id failed:', err);
    res.status(500).json({ error: 'تعذر تحديث طلب الصيانة.' });
  }
});

// --- Customers & Debt Collection ---
router.get('/customers', async (_req, res) => {
  try {
    const rows = await db.select().from(customers).orderBy(desc(customers.balanceDue), customers.name);
    res.json({ customers: rows });
  } catch (err) {
    console.error('GET /customers failed:', err);
    res.status(500).json({ error: 'تعذر تحميل العملاء.' });
  }
});

router.get('/customers/:id/ledger', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const [cust] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!cust) {
      res.status(404).json({ error: 'العميل غير موجود.' });
      return;
    }
    const custSales = await db
      .select()
      .from(sales)
      .where(eq(sales.customerId, id))
      .orderBy(desc(sales.createdAt));
    const payments = await db
      .select()
      .from(customerPayments)
      .where(eq(customerPayments.customerId, id))
      .orderBy(desc(customerPayments.createdAt));
    res.json({ customer: cust, sales: custSales, payments });
  } catch (err) {
    console.error('GET /customers/:id/ledger failed:', err);
    res.status(500).json({ error: 'تعذر تحميل كشف حساب العميل.' });
  }
});

router.post('/customers', requirePermission('customers'), async (req, res) => {
  try {
    const schema = z.object({
      name: z.string().min(1, 'اسم العميل مطلوب').max(150),
      phone: z.string().max(40).optional().default(''),
      notes: z.string().max(500).optional().default(''),
      balanceDue: z.coerce.number().min(0).optional().default(0),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
      return;
    }
    const [created] = await db
      .insert(customers)
      .values({
        name: parsed.data.name.trim(),
        phone: parsed.data.phone.trim(),
        notes: parsed.data.notes.trim(),
        balanceDue: moneyStr(parsed.data.balanceDue),
      })
      .returning();
    res.status(201).json({ customer: created });
  } catch (err) {
    console.error('POST /customers failed:', err);
    res.status(500).json({ error: 'تعذر إضافة العميل.' });
  }
});

router.post('/customers/:id/payments', requirePermission('customers'), async (req: AuthRequest, res) => {
  try {
    const customerId = Number(req.params.id);
    const schema = z.object({
      amount: z.coerce.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
      paymentMethod: z.string().default('cash'),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'المبلغ غير صالح.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [cust] = await tx.select().from(customers).where(eq(customers.id, customerId)).limit(1);
      if (!cust) throw new Error('NOT_FOUND');

      await tx.insert(customerPayments).values({
        customerId,
        amount: moneyStr(parsed.data.amount),
        paymentMethod: parsed.data.paymentMethod,
        note: parsed.data.note.trim(),
        receivedByUserId: req.dbUser?.id ?? null,
      });

      const newBal = round2(Math.max(0, toNum(cust.balanceDue) - parsed.data.amount));
      const [resCust] = await tx
        .update(customers)
        .set({ balanceDue: moneyStr(newBal) })
        .where(eq(customers.id, customerId))
        .returning();
      return resCust;
    });

    await logAudit(req.dbUser, 'customer_payment', 'customer', customerId, {
      amount: parsed.data.amount,
    });
    res.json({ customer: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'العميل غير موجود.' });
      return;
    }
    console.error('POST /customers/:id/payments failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل الدفعة.' });
  }
});

// --- Suppliers & Purchases ---
router.get('/suppliers', requirePermission('suppliers'), async (_req, res) => {
  try {
    const rows = await db.select().from(suppliers).orderBy(desc(suppliers.balanceDue), suppliers.name);
    res.json({ suppliers: rows });
  } catch (err) {
    console.error('GET /suppliers failed:', err);
    res.status(500).json({ error: 'تعذر تحميل الموردين.' });
  }
});

router.post('/suppliers', requirePermission('suppliers'), async (req, res) => {
  try {
    const schema = z.object({
      name: z.string().min(1, 'اسم المورد مطلوب').max(150),
      phone: z.string().max(40).optional().default(''),
      company: z.string().max(150).optional().default(''),
      notes: z.string().max(500).optional().default(''),
      balanceDue: z.coerce.number().min(0).optional().default(0),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
      return;
    }
    const [created] = await db
      .insert(suppliers)
      .values({
        name: parsed.data.name.trim(),
        phone: parsed.data.phone.trim(),
        company: parsed.data.company.trim(),
        notes: parsed.data.notes.trim(),
        balanceDue: moneyStr(parsed.data.balanceDue),
      })
      .returning();
    res.status(201).json({ supplier: created });
  } catch (err) {
    console.error('POST /suppliers failed:', err);
    res.status(500).json({ error: 'تعذر إضافة المورد.' });
  }
});

router.post('/suppliers/:id/payments', requirePermission('suppliers'), async (req: AuthRequest, res) => {
  try {
    const supplierId = Number(req.params.id);
    const schema = z.object({
      amount: z.coerce.number().positive(),
      paymentMethod: z.string().default('cash'),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'المبلغ غير صالح.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId)).limit(1);
      if (!sup) throw new Error('NOT_FOUND');

      await tx.insert(supplierPayments).values({
        supplierId,
        amount: moneyStr(parsed.data.amount),
        paymentMethod: parsed.data.paymentMethod,
        note: parsed.data.note.trim(),
        createdByUserId: req.dbUser?.id ?? null,
      });

      const newBal = round2(Math.max(0, toNum(sup.balanceDue) - parsed.data.amount));
      const [resSup] = await tx
        .update(suppliers)
        .set({ balanceDue: moneyStr(newBal) })
        .where(eq(suppliers.id, supplierId))
        .returning();
      return resSup;
    });

    await logAudit(req.dbUser, 'supplier_payment', 'supplier', supplierId, {
      amount: parsed.data.amount,
    });
    res.json({ supplier: updated });
  } catch (err) {
    console.error('POST /suppliers/:id/payments failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل الدفعة للمورد.' });
  }
});

router.get('/purchases', requirePermission('suppliers'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        purchase: purchases,
        supplierName: suppliers.name,
      })
      .from(purchases)
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .orderBy(desc(purchases.createdAt))
      .limit(150);

    const items = await db.select().from(purchaseItems);
    const itemsByP = new Map<number, (typeof purchaseItems.$inferSelect)[]>();
    for (const it of items) {
      const list = itemsByP.get(it.purchaseId) ?? [];
      list.push(it);
      itemsByP.set(it.purchaseId, list);
    }

    res.json({
      purchases: rows.map((r) => ({
        ...r.purchase,
        supplierName: r.supplierName ?? '',
        items: itemsByP.get(r.purchase.id) ?? [],
      })),
    });
  } catch (err) {
    console.error('GET /purchases failed:', err);
    res.status(500).json({ error: 'تعذر تحميل المشتريات.' });
  }
});

// Create purchase (auto-increases inventory & updates costPrice & supplier balance!)
router.post('/purchases', requirePermission('suppliers'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      supplierId: z.coerce.number().int().positive(),
      paidAmount: z.coerce.number().min(0).default(0),
      paymentMethod: z.string().default('cash'),
      notes: z.string().max(500).optional().default(''),
      items: z
        .array(
          z.object({
            productId: z.coerce.number().int().positive(),
            quantity: z.coerce.number().int().positive(),
            unitCost: z.coerce.number().min(0),
          }),
        )
        .min(1, 'أضف منتجاً واحداً على الأقل'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات الشراء غير صالحة.' });
      return;
    }
    const d = parsed.data;

    const created = await db.transaction(async (tx) => {
      const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d.supplierId)).limit(1);
      if (!sup) throw new Error('SUPPLIER_NOT_FOUND');

      let subtotal = 0;
      const prepared: { productId: number; name: string; quantity: number; unitCost: number; lineTotal: number; prevQty: number }[] = [];
      for (const it of d.items) {
        const [prod] = await tx.select().from(products).where(eq(products.id, it.productId)).limit(1);
        if (!prod) throw new Error('PRODUCT_NOT_FOUND');
        const lineTotal = round2(it.unitCost * it.quantity);
        subtotal = round2(subtotal + lineTotal);
        prepared.push({
          productId: prod.id,
          name: prod.name,
          quantity: it.quantity,
          unitCost: it.unitCost,
          lineTotal,
          prevQty: prod.quantity,
        });
      }

      const paid = round2(Math.min(d.paidAmount, subtotal));
      const remaining = round2(Math.max(0, subtotal - paid));
      const invoiceNumber = `PUR-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(
        100 + Math.random() * 900,
      )}`;

      const [purchaseRow] = await tx
        .insert(purchases)
        .values({
          invoiceNumber,
          supplierId: sup.id,
          subtotal: moneyStr(subtotal),
          paidAmount: moneyStr(paid),
          remainingAmount: moneyStr(remaining),
          paymentMethod: d.paymentMethod,
          notes: d.notes.trim(),
          createdByUserId: req.dbUser?.id ?? null,
        })
        .returning();

      for (const pItem of prepared) {
        await tx.insert(purchaseItems).values({
          purchaseId: purchaseRow.id,
          productId: pItem.productId,
          productName: pItem.name,
          quantity: pItem.quantity,
          unitCost: moneyStr(pItem.unitCost),
          lineTotal: moneyStr(pItem.lineTotal),
        });

        const newQty = pItem.prevQty + pItem.quantity;
        await tx
          .update(products)
          .set({
            quantity: newQty,
            costPrice: moneyStr(pItem.unitCost),
            updatedAt: new Date(),
          })
          .where(eq(products.id, pItem.productId));

        await tx.insert(stockMovements).values({
          productId: pItem.productId,
          type: 'purchase',
          qtyChange: pItem.quantity,
          prevQty: pItem.prevQty,
          newQty,
          note: `شراء فاتورة ${invoiceNumber} من ${sup.name}`,
          userId: req.dbUser?.id ?? null,
        });
      }

      if (remaining > 0) {
        await tx
          .update(suppliers)
          .set({ balanceDue: moneyStr(toNum(sup.balanceDue) + remaining) })
          .where(eq(suppliers.id, sup.id));
      }

      return purchaseRow;
    });

    await logAudit(req.dbUser, 'create_purchase', 'purchase', created.id, {
      invoiceNumber: created.invoiceNumber,
      subtotal: created.subtotal,
    });
    res.status(201).json({ purchase: created });
  } catch (err) {
    console.error('POST /purchases failed:', err);
    const s = sanitizePgError(err, 'تعذر تسجيل فاتورة الشراء.');
    res.status(s.status).json({ error: s.message });
  }
});

// --- Expenses ---
router.get('/expenses', requirePermission('expenses'), async (req, res) => {
  try {
    const month = String(req.query.month ?? '').trim();
    const rows = await db.select().from(expenses).orderBy(desc(expenses.expenseDate), desc(expenses.id));
    const filtered = month ? rows.filter((r) => r.expenseDate.startsWith(month)) : rows;
    res.json({ expenses: filtered });
  } catch (err) {
    console.error('GET /expenses failed:', err);
    res.status(500).json({ error: 'تعذر تحميل المصروفات.' });
  }
});

router.post('/expenses', requirePermission('expenses'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      category: z.string().min(1),
      title: z.string().min(1, 'عنوان المصروف مطلوب').max(200),
      amount: z.coerce.number().positive('المبلغ يجب أن يكون أكبر من صفر'),
      expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      paymentMethod: z.string().default('cash'),
      note: z.string().max(400).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
      return;
    }
    const [created] = await db
      .insert(expenses)
      .values({
        category: parsed.data.category,
        title: parsed.data.title.trim(),
        amount: moneyStr(parsed.data.amount),
        expenseDate: parsed.data.expenseDate ?? todayDateStr(),
        paymentMethod: parsed.data.paymentMethod,
        note: parsed.data.note.trim(),
        createdByUserId: req.dbUser?.id ?? null,
      })
      .returning();

    await logAudit(req.dbUser, 'create_expense', 'expense', created.id, {
      category: created.category,
      amount: created.amount,
    });
    res.status(201).json({ expense: created });
  } catch (err) {
    console.error('POST /expenses failed:', err);
    res.status(500).json({ error: 'تعذر تسجيل المصروف.' });
  }
});

router.delete('/expenses/:id', requirePermission('expenses'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    await db.delete(expenses).where(eq(expenses.id, id));
    await logAudit(req.dbUser, 'delete_expense', 'expense', id);
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /expenses failed:', err);
    res.status(500).json({ error: 'تعذر حذف المصروف.' });
  }
});

// --- Users & Permissions Management (Owner / Settings) ---
router.get('/users', requirePermission('settings'), async (_req, res) => {
  try {
    const rows = await db.select().from(users).orderBy(users.id);
    res.json({ users: rows });
  } catch (err) {
    console.error('GET /users failed:', err);
    res.status(500).json({ error: 'تعذر تحميل المستخدمين.' });
  }
});

router.put('/users/:id', requirePermission('settings'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      role: z.enum(['owner', 'manager', 'cashier', 'accountant', 'technician']).optional(),
      employeeId: z.coerce.number().int().positive().nullable().optional(),
      permissionsJson: z.record(z.string(), z.boolean()).optional(),
      isActive: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الصلاحيات غير صالحة.' });
      return;
    }
    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }
    const newRole = parsed.data.role ?? existing.role;
    const newPerms: UserPermissions = parsed.data.permissionsJson
      ? ({ ...existing.permissionsJson, ...parsed.data.permissionsJson } as UserPermissions)
      : parsed.data.role
        ? DEFAULT_PERMISSIONS_BY_ROLE[newRole]
        : existing.permissionsJson;

    const [updated] = await db
      .update(users)
      .set({
        role: newRole,
        employeeId: parsed.data.employeeId !== undefined ? parsed.data.employeeId : existing.employeeId,
        permissionsJson: newPerms,
        isActive: parsed.data.isActive ?? existing.isActive,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();

    await logAudit(req.dbUser, 'update_user_permissions', 'user', id, { role: newRole });
    res.json({ user: updated });
  } catch (err) {
    console.error('PUT /users/:id failed:', err);
    res.status(500).json({ error: 'تعذر تحديث صلاحيات المستخدم.' });
  }
});

// --- Audit Logs ---
router.get('/audit-logs', requirePermission('settings'), async (_req, res) => {
  try {
    const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
    res.json({ logs: rows });
  } catch (err) {
    console.error('GET /audit-logs failed:', err);
    res.status(500).json({ error: 'تعذر تحميل سجل العمليات.' });
  }
});

// --- Store Settings ---
router.get('/settings', async (_req, res) => {
  try {
    const settings = await getStoreSettings();
    res.json({ settings });
  } catch (err) {
    console.error('GET /settings failed:', err);
    res.status(500).json({ error: 'تعذر تحميل الإعدادات.' });
  }
});

router.put('/settings', requirePermission('settings'), async (req: AuthRequest, res) => {
  try {
    const schema = z.object({
      storeName: z.string().min(1).max(150).optional(),
      storePhone: z.string().max(40).optional(),
      storeAddress: z.string().max(300).optional(),
      currency: z.string().max(20).optional(),
      receiptFooter: z.string().max(400).optional(),
      defaultLabelSize: z.enum(['40x25', '50x30', '60x40']).optional(),
      taxRate: z.coerce.number().min(0).max(50).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الإعدادات غير صالحة.' });
      return;
    }
    const patch = {
      ...parsed.data,
      taxRate: parsed.data.taxRate !== undefined ? moneyStr(parsed.data.taxRate) : undefined,
    };
    const updated = await updateStoreSettings(patch);
    await logAudit(req.dbUser, 'update_settings', 'settings', updated.id);
    res.json({ settings: updated });
  } catch (err) {
    console.error('PUT /settings failed:', err);
    res.status(500).json({ error: 'تعذر حفظ الإعدادات.' });
  }
});

// --- Database Backup Export ---
router.get('/backup/export', requirePermission('settings'), async (_req, res) => {
  try {
    const [
      allProducts,
      allEmployees,
      allCustomers,
      allSuppliers,
      allSales,
      allExpenses,
      allRepairs,
      allPrinting,
      settings,
    ] = await Promise.all([
      db.select().from(products),
      db.select().from(employees),
      db.select().from(customers),
      db.select().from(suppliers),
      db.select().from(sales),
      db.select().from(expenses),
      db.select().from(repairs),
      db.select().from(printingServices),
      getStoreSettings(),
    ]);

    res.setHeader('Content-Disposition', `attachment; filename="mobileplus-backup-${todayDateStr()}.json"`);
    res.json({
      exportedAt: new Date().toISOString(),
      settings,
      products: allProducts,
      employees: allEmployees,
      customers: allCustomers,
      suppliers: allSuppliers,
      sales: allSales,
      expenses: allExpenses,
      repairs: allRepairs,
      printingServices: allPrinting,
    });
  } catch (err) {
    console.error('GET /backup/export failed:', err);
    res.status(500).json({ error: 'تعذر إنشاء النسخة الاحتياطية.' });
  }
});

export default router;
