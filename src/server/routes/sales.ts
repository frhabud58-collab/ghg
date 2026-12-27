import { Router } from 'express';
import { z } from 'zod';
import { desc, eq, and } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  categoryCommissions,
  customers,
  employees,
  products,
  saleItems,
  sales,
  stockMovements,
} from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import { logAudit, moneyStr, round2, toNum } from '../helpers.ts';

const router = Router();

const createSaleSchema = z.object({
  employeeId: z.coerce.number().int().positive('يجب تحديد الموظف المسؤول عن البيع'),
  customerId: z.coerce.number().int().positive().nullable().optional(),
  paymentMethod: z.enum(['cash', 'wallet', 'transfer', 'card', 'credit']).default('cash'),
  invoiceDiscount: z.coerce.number().min(0).default(0),
  paidAmount: z.coerce.number().min(0).optional(),
  notes: z.string().max(1000).optional().default(''),
  items: z
    .array(
      z.object({
        productId: z.coerce.number().int().positive(),
        quantity: z.coerce.number().int().positive(),
        unitPrice: z.coerce.number().min(0).optional(),
        discount: z.coerce.number().min(0).default(0),
      }),
    )
    .min(1, 'الفاتورة فارغة، أضف منتجاً واحداً على الأقل'),
});

// List sales with employee/customer names and items
router.get('/sales', async (req, res) => {
  try {
    const statusFilter = String(req.query.status ?? '').trim();
    const employeeIdParam = req.query.employeeId ? Number(req.query.employeeId) : null;
    const dateFrom = String(req.query.from ?? '').trim();
    const dateTo = String(req.query.to ?? '').trim();

    const rows = await db
      .select({
        sale: sales,
        employeeName: employees.name,
        customerName: customers.name,
        customerPhone: customers.phone,
      })
      .from(sales)
      .leftJoin(employees, eq(sales.employeeId, employees.id))
      .leftJoin(customers, eq(sales.customerId, customers.id))
      .orderBy(desc(sales.createdAt))
      .limit(300);

    const filtered = rows.filter((r) => {
      if (statusFilter && statusFilter !== 'all' && r.sale.status !== statusFilter) return false;
      if (employeeIdParam && r.sale.employeeId !== employeeIdParam) return false;
      const saleDate = new Date(r.sale.createdAt).toISOString().slice(0, 10);
      if (dateFrom && saleDate < dateFrom) return false;
      if (dateTo && saleDate > dateTo) return false;
      return true;
    });

    const itemsRows = await db.select().from(saleItems);
    const itemsBySale = new Map<number, (typeof saleItems.$inferSelect)[]>();
    for (const item of itemsRows) {
      const list = itemsBySale.get(item.saleId) ?? [];
      list.push(item);
      itemsBySale.set(item.saleId, list);
    }

    res.json({
      sales: filtered.map((r) => ({
        ...r.sale,
        employeeName: r.employeeName ?? 'غير محدد',
        customerName: r.customerName ?? 'عميل نقدي',
        customerPhone: r.customerPhone ?? '',
        items: itemsBySale.get(r.sale.id) ?? [],
      })),
    });
  } catch (err) {
    console.error('GET /sales failed:', err);
    res.status(500).json({ error: 'تعذر تحميل الفواتير.' });
  }
});

// Single sale detail
router.get('/sales/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await db
      .select({
        sale: sales,
        employeeName: employees.name,
        customerName: customers.name,
        customerPhone: customers.phone,
      })
      .from(sales)
      .leftJoin(employees, eq(sales.employeeId, employees.id))
      .leftJoin(customers, eq(sales.customerId, customers.id))
      .where(eq(sales.id, id))
      .limit(1);

    if (!rows[0]) {
      res.status(404).json({ error: 'الفاتورة غير موجودة.' });
      return;
    }
    const items = await db.select().from(saleItems).where(eq(saleItems.saleId, id));
    res.json({
      sale: {
        ...rows[0].sale,
        employeeName: rows[0].employeeName ?? 'غير محدد',
        customerName: rows[0].customerName ?? 'عميل نقدي',
        customerPhone: rows[0].customerPhone ?? '',
        items,
      },
    });
  } catch (err) {
    console.error('GET /sales/:id failed:', err);
    res.status(500).json({ error: 'تعذر تحميل تفاصيل الفاتورة.' });
  }
});

// Create sale (POS Checkout) - atomic PostgreSQL transaction!
router.post('/sales', requirePermission('pos'), async (req: AuthRequest, res) => {
  try {
    const parsed = createSaleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات الفاتورة غير صحيحة.' });
      return;
    }
    const d = parsed.data;
    const canEditPrice =
      req.dbUser?.role === 'owner' || Boolean(req.dbUser?.permissionsJson?.editSalePrice);
    const canSellOutOfStock =
      req.dbUser?.role === 'owner' || Boolean(req.dbUser?.permissionsJson?.sellOutOfStock);

    if (d.paymentMethod === 'credit' && !d.customerId) {
      res.status(400).json({ error: 'للبيع الآجل يجب اختيار عميل مسجل أولاً.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      // Load responsible employee
      const [emp] = await tx
        .select()
        .from(employees)
        .where(eq(employees.id, d.employeeId))
        .limit(1);
      if (!emp) {
        throw new Error('EMPLOYEE_NOT_FOUND');
      }

      // Load employee category commission overrides
      const empCatComms = await tx
        .select()
        .from(categoryCommissions)
        .where(eq(categoryCommissions.employeeId, emp.id));
      const catCommMap = new Map(empCatComms.map((c) => [c.category, c]));

      let subtotal = 0;
      let totalProfit = 0;
      let totalCommission = 0;

      const preparedItems: {
        productId: number;
        productName: string;
        category: string;
        quantity: number;
        unitCost: number;
        unitPrice: number;
        discount: number;
        lineTotal: number;
        lineProfit: number;
        commissionAmount: number;
        prevQty: number;
      }[] = [];

      for (const reqItem of d.items) {
        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, reqItem.productId))
          .limit(1);
        if (!prod || !prod.isActive) {
          throw new Error(`PRODUCT_NOT_FOUND:${reqItem.productId}`);
        }
        if (!canSellOutOfStock && prod.quantity < reqItem.quantity) {
          throw new Error(`INSUFFICIENT_STOCK:${prod.name}:${prod.quantity}`);
        }

        const unitCost = toNum(prod.costPrice);
        const defaultPrice = toNum(prod.salePrice);
        const effectiveUnitPrice =
          canEditPrice && reqItem.unitPrice !== undefined ? reqItem.unitPrice : defaultPrice;
        const itemDiscount = round2(Math.min(reqItem.discount, effectiveUnitPrice * reqItem.quantity));
        const lineTotal = round2(Math.max(0, effectiveUnitPrice * reqItem.quantity - itemDiscount));
        const lineProfit = round2(lineTotal - unitCost * reqItem.quantity);

        // Compute commission per item (category override takes priority!)
        let itemComm = 0;
        const catOverride = catCommMap.get(prod.category);
        if (catOverride) {
          const val = toNum(catOverride.commissionValue);
          itemComm =
            catOverride.commissionType === 'percent'
              ? round2((lineTotal * val) / 100)
              : round2(val * reqItem.quantity);
        } else if (emp.commissionType === 'percent') {
          itemComm = round2((lineTotal * toNum(emp.commissionRate)) / 100);
        } else if (emp.commissionType === 'fixed_per_item') {
          itemComm = round2(toNum(emp.commissionRate) * reqItem.quantity);
        }

        subtotal = round2(subtotal + lineTotal);
        totalProfit = round2(totalProfit + lineProfit);
        totalCommission = round2(totalCommission + itemComm);

        preparedItems.push({
          productId: prod.id,
          productName: prod.name,
          category: prod.category,
          quantity: reqItem.quantity,
          unitCost,
          unitPrice: effectiveUnitPrice,
          discount: itemDiscount,
          lineTotal,
          lineProfit,
          commissionAmount: itemComm,
          prevQty: prod.quantity,
        });
      }

      // If employee has fixed commission per sale (and no category override replaced everything)
      if (emp.commissionType === 'fixed_per_sale') {
        const hasOverrides = preparedItems.some((it) => catCommMap.has(it.category));
        if (!hasOverrides) {
          totalCommission = round2(toNum(emp.commissionRate));
        }
      }

      const invoiceDiscount = round2(Math.min(d.invoiceDiscount, subtotal));
      const finalTotal = round2(Math.max(0, subtotal - invoiceDiscount));
      const finalProfit = round2(totalProfit - invoiceDiscount);
      const paid =
        d.paymentMethod === 'credit'
          ? round2(Math.min(d.paidAmount ?? 0, finalTotal))
          : d.paidAmount !== undefined
            ? round2(Math.min(d.paidAmount, finalTotal))
            : finalTotal;
      const remaining = round2(Math.max(0, finalTotal - paid));

      if (remaining > 0 && !d.customerId) {
        throw new Error('CREDIT_NEEDS_CUSTOMER');
      }

      const invoiceNumber = `INV-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(
        1000 + Math.random() * 9000,
      )}`;

      const [saleRow] = await tx
        .insert(sales)
        .values({
          invoiceNumber,
          employeeId: emp.id,
          customerId: d.customerId ?? null,
          subtotal: moneyStr(subtotal),
          discountAmount: moneyStr(invoiceDiscount),
          total: moneyStr(finalTotal),
          paidAmount: moneyStr(paid),
          remainingAmount: moneyStr(remaining),
          profitTotal: moneyStr(finalProfit),
          commissionTotal: moneyStr(totalCommission),
          paymentMethod: remaining > 0 ? 'credit' : d.paymentMethod,
          status: 'completed',
          notes: d.notes.trim(),
          createdByUserId: req.dbUser?.id ?? null,
        })
        .returning();

      for (const item of preparedItems) {
        await tx.insert(saleItems).values({
          saleId: saleRow.id,
          productId: item.productId,
          productName: item.productName,
          category: item.category,
          quantity: item.quantity,
          unitCost: moneyStr(item.unitCost),
          unitPrice: moneyStr(item.unitPrice),
          discount: moneyStr(item.discount),
          lineTotal: moneyStr(item.lineTotal),
          lineProfit: moneyStr(item.lineProfit),
          commissionAmount: moneyStr(item.commissionAmount),
        });

        const newQty = item.prevQty - item.quantity;
        await tx
          .update(products)
          .set({ quantity: newQty, updatedAt: new Date() })
          .where(eq(products.id, item.productId));

        await tx.insert(stockMovements).values({
          productId: item.productId,
          type: 'sale',
          qtyChange: -item.quantity,
          prevQty: item.prevQty,
          newQty,
          note: `بيع فاتورة ${invoiceNumber} (${emp.name})`,
          userId: req.dbUser?.id ?? null,
        });
      }

      // Update customer stats and debt
      let customerName = 'عميل نقدي';
      let customerPhone = '';
      if (d.customerId) {
        const [cust] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, d.customerId))
          .limit(1);
        if (cust) {
          customerName = cust.name;
          customerPhone = cust.phone;
          await tx
            .update(customers)
            .set({
              totalPurchases: moneyStr(toNum(cust.totalPurchases) + finalTotal),
              balanceDue: moneyStr(toNum(cust.balanceDue) + remaining),
            })
            .where(eq(customers.id, cust.id));
        }
      }

      return {
        ...saleRow,
        employeeName: emp.name,
        customerName,
        customerPhone,
        items: preparedItems,
      };
    });

    await logAudit(req.dbUser, 'create_sale', 'sale', result.id, {
      invoiceNumber: result.invoiceNumber,
      employeeName: result.employeeName,
      total: result.total,
      commissionTotal: result.commissionTotal,
    });

    res.status(201).json({ sale: result });
  } catch (err) {
    if (err instanceof Error) {
      if (err.message === 'EMPLOYEE_NOT_FOUND') {
        res.status(400).json({ error: 'الموظف المحدد غير موجود.' });
        return;
      }
      if (err.message === 'CREDIT_NEEDS_CUSTOMER') {
        res.status(400).json({ error: 'عند وجود مبلغ متبقٍ آجل يجب اختيار عميل مسجل.' });
        return;
      }
      if (err.message.startsWith('INSUFFICIENT_STOCK:')) {
        const [, name, qty] = err.message.split(':');
        res.status(400).json({
          error: `الكمية غير كافية للمنتج "${name}" (المتاح: ${qty}). لا يمكن البيع أكثر من المخزون إلا بصلاحية المدير.`,
        });
        return;
      }
      if (err.message.startsWith('PRODUCT_NOT_FOUND:')) {
        res.status(404).json({ error: 'أحد المنتجات في السلة غير موجود.' });
        return;
      }
    }
    console.error('POST /sales failed:', err);
    res.status(500).json({ error: 'تعذر إتمام عملية البيع.' });
  }
});

// Return / Cancel Sale (restores stock + reverses debt)
router.post('/sales/:id/status', requirePermission('cancelOrReturnSale'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      status: z.enum(['returned', 'cancelled']),
      note: z.string().max(300).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'الحالة غير صالحة.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [saleRow] = await tx.select().from(sales).where(eq(sales.id, id)).limit(1);
      if (!saleRow) throw new Error('NOT_FOUND');
      if (saleRow.status !== 'completed') throw new Error('ALREADY_REVERSED');

      const items = await tx.select().from(saleItems).where(eq(saleItems.saleId, id));
      for (const item of items) {
        if (!item.productId) continue;
        const [prod] = await tx.select().from(products).where(eq(products.id, item.productId)).limit(1);
        if (prod) {
          const newQty = prod.quantity + item.quantity;
          await tx
            .update(products)
            .set({ quantity: newQty, updatedAt: new Date() })
            .where(eq(products.id, prod.id));

          await tx.insert(stockMovements).values({
            productId: prod.id,
            type: 'return',
            qtyChange: item.quantity,
            prevQty: prod.quantity,
            newQty,
            note: `${parsed.data.status === 'returned' ? 'مرتجع' : 'إلغاء'} فاتورة ${saleRow.invoiceNumber}`,
            userId: req.dbUser?.id ?? null,
          });
        }
      }

      if (saleRow.customerId) {
        const [cust] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, saleRow.customerId))
          .limit(1);
        if (cust) {
          await tx
            .update(customers)
            .set({
              balanceDue: moneyStr(Math.max(0, toNum(cust.balanceDue) - toNum(saleRow.remainingAmount))),
              totalPurchases: moneyStr(Math.max(0, toNum(cust.totalPurchases) - toNum(saleRow.total))),
            })
            .where(eq(customers.id, cust.id));
        }
      }

      const [resSale] = await tx
        .update(sales)
        .set({
          status: parsed.data.status,
          notes: parsed.data.note ? `${saleRow.notes} | ${parsed.data.note}` : saleRow.notes,
        })
        .where(and(eq(sales.id, id)))
        .returning();

      return resSale;
    });

    await logAudit(req.dbUser, `sale_${parsed.data.status}`, 'sale', id, {
      invoiceNumber: updated.invoiceNumber,
      note: parsed.data.note,
    });

    res.json({ sale: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'الفاتورة غير موجودة.' });
      return;
    }
    if (err instanceof Error && err.message === 'ALREADY_REVERSED') {
      res.status(400).json({ error: 'تم إرجاع أو إلغاء هذه الفاتورة مسبقاً.' });
      return;
    }
    console.error('POST /sales/:id/status failed:', err);
    res.status(500).json({ error: 'تعذر تحديث حالة الفاتورة.' });
  }
});

export default router;
