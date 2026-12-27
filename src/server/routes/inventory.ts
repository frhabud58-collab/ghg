import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, ilike, lte, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { barcodeRegistry, categories, products, stockMovements } from '../../db/schema.ts';
import { requirePermission, type AuthRequest } from '../../middleware/auth.ts';
import {
  generateBarcodeEAN13,
  generateSKU,
  isSafeHttpUrl,
  logAudit,
  moneyStr,
  sanitizePgError,
  toNum,
} from '../helpers.ts';
import {
  readBarcodeFastWithAI,
  recognizeProductFromImage,
  smartLookupBarcode,
} from '../barcodeService.ts';

const router = Router();

const productSchema = z.object({
  name: z.string().min(1, 'اسم المنتج مطلوب').max(200),
  brand: z.string().max(120).optional().default(''),
  model: z.string().max(120).optional().default(''),
  category: z.string().min(1).max(100).default('إكسسوارات أخرى'),
  description: z.string().max(2000).optional().default(''),
  specsJson: z.record(z.string(), z.string().optional()).optional().default({}),
  imageUrl: z.string().max(2_500_000).optional().default(''),
  costPrice: z.coerce.number().min(0).default(0),
  salePrice: z.coerce.number().min(0).default(0),
  wholesalePrice: z.coerce.number().min(0).optional().default(0),
  quantity: z.coerce.number().int().min(0).default(0),
  minStock: z.coerce.number().int().min(0).default(5),
  barcode: z.string().max(64).optional().default(''),
  sku: z.string().max(64).optional().default(''),
  storageLocation: z.string().max(120).optional().default('المخزن الرئيسي'),
});

// Categories
router.get('/categories', async (_req, res) => {
  try {
    const rows = await db.select().from(categories).orderBy(categories.sortOrder, categories.id);
    res.json({ categories: rows });
  } catch (err) {
    console.error('GET /categories failed:', err);
    res.status(500).json({ error: 'تعذر تحميل التصنيفات.' });
  }
});

// Products list
router.get('/products', async (req, res) => {
  try {
    const search = String(req.query.search ?? '').trim();
    const category = String(req.query.category ?? '').trim();
    const lowStock = req.query.lowStock === 'true';

    const conditions = [eq(products.isActive, true)];
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(products.name, pattern),
          ilike(products.barcode, pattern),
          ilike(products.sku, pattern),
          ilike(products.brand, pattern),
          ilike(products.model, pattern),
        )!,
      );
    }
    if (category && category !== 'الكل') {
      conditions.push(eq(products.category, category));
    }
    if (lowStock) {
      conditions.push(lte(products.quantity, products.minStock));
    }

    const rows = await db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(desc(products.updatedAt));

    res.json({ products: rows });
  } catch (err) {
    console.error('GET /products failed:', err);
    res.status(500).json({ error: 'تعذر تحميل المنتجات.' });
  }
});

// Product by barcode (fast POS / scanner check)
router.get('/products/by-barcode/:barcode', async (req, res) => {
  try {
    const code = String(req.params.barcode ?? '').trim();
    if (!code) {
      res.status(400).json({ error: 'رقم الباركود غير صالح.' });
      return;
    }
    const rows = await db.select().from(products).where(eq(products.barcode, code)).limit(1);
    if (!rows[0]) {
      res.status(404).json({ error: 'المنتج غير موجود في المخزون.' });
      return;
    }
    res.json({ product: rows[0] });
  } catch (err) {
    console.error('GET /products/by-barcode failed:', err);
    res.status(500).json({ error: 'خطأ في البحث عن الباركود.' });
  }
});

// Generate unique barcode + SKU
router.get('/products/generate-codes', requirePermission('barcodes'), async (_req, res) => {
  try {
    let barcode = generateBarcodeEAN13();
    for (let i = 0; i < 5; i++) {
      const exists = await db.select({ id: products.id }).from(products).where(eq(products.barcode, barcode)).limit(1);
      if (exists.length === 0) break;
      barcode = generateBarcodeEAN13();
    }
    const sku = generateSKU('MP');
    res.json({ barcode, sku });
  } catch (err) {
    console.error('generate-codes failed:', err);
    res.status(500).json({ error: 'تعذر توليد الباركود.' });
  }
});

// Create product
router.post('/products', requirePermission('products'), async (req: AuthRequest, res) => {
  try {
    const parsed = productSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات المنتج غير مكتملة.' });
      return;
    }
    const d = parsed.data;
    const finalBarcode = d.barcode.trim() || generateBarcodeEAN13();
    const finalSku = d.sku.trim() || generateSKU('MP');
    const safeImage = isSafeHttpUrl(d.imageUrl);

    // Check duplicate barcode explicitly for clear Arabic message
    const dup = await db.select().from(products).where(eq(products.barcode, finalBarcode)).limit(1);
    if (dup[0]) {
      res.status(409).json({
        error: `هذا الباركود (${finalBarcode}) مسجل بالفعل للمنتج: ${dup[0].name}. يمكنك زيادة الكمية أو تعديله بدلاً من تكراره.`,
        existingProduct: dup[0],
      });
      return;
    }

    const created = await db.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(products)
        .values({
          name: d.name.trim(),
          brand: d.brand.trim(),
          model: d.model.trim(),
          category: d.category,
          description: d.description.trim(),
          specsJson: d.specsJson ?? {},
          imageUrl: safeImage,
          costPrice: moneyStr(d.costPrice),
          salePrice: moneyStr(d.salePrice),
          wholesalePrice: moneyStr(d.wholesalePrice || d.salePrice),
          quantity: d.quantity,
          minStock: d.minStock,
          barcode: finalBarcode,
          sku: finalSku,
          storageLocation: d.storageLocation.trim() || 'المخزن الرئيسي',
        })
        .returning();

      if (d.quantity > 0) {
        await tx.insert(stockMovements).values({
          productId: inserted.id,
          type: 'initial',
          qtyChange: d.quantity,
          prevQty: 0,
          newQty: d.quantity,
          note: 'رصيد افتتاحي عند إضافة المنتج',
          userId: req.dbUser?.id ?? null,
        });
      }

      // Cache into smart barcode registry so future scans know it immediately
      await tx
        .insert(barcodeRegistry)
        .values({
          barcode: finalBarcode,
          name: inserted.name,
          brand: inserted.brand,
          model: inserted.model,
          manufacturer: d.specsJson?.manufacturer ?? inserted.brand,
          category: inserted.category,
          description: inserted.description,
          specsJson: inserted.specsJson ?? {},
          imageUrl: safeImage,
          source: 'local_inventory',
        })
        .onConflictDoUpdate({
          target: barcodeRegistry.barcode,
          set: {
            name: inserted.name,
            brand: inserted.brand,
            model: inserted.model,
            category: inserted.category,
            description: inserted.description,
            imageUrl: safeImage,
            specsJson: inserted.specsJson ?? {},
            updatedAt: new Date(),
          },
        });

      return inserted;
    });

    await logAudit(req.dbUser, 'create_product', 'product', created.id, {
      name: created.name,
      barcode: created.barcode,
      quantity: created.quantity,
    });

    res.status(201).json({ product: created });
  } catch (err) {
    console.error('POST /products failed:', err);
    const s = sanitizePgError(err, 'تعذر حفظ المنتج.');
    res.status(s.status).json({ error: s.message });
  }
});

// Update product
router.put('/products/:id', requirePermission('products'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرف المنتج غير صحيح.' });
      return;
    }

    const existingRows = await db.select().from(products).where(eq(products.id, id)).limit(1);
    const existing = existingRows[0];
    if (!existing) {
      res.status(404).json({ error: 'المنتج غير موجود.' });
      return;
    }

    const parsed = productSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات التعديل غير صحيحة.' });
      return;
    }
    const d = parsed.data;

    // Check barcode uniqueness if changed
    if (d.barcode && d.barcode.trim() !== existing.barcode) {
      const dup = await db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(eq(products.barcode, d.barcode.trim()))
        .limit(1);
      if (dup[0] && dup[0].id !== id) {
        res.status(409).json({ error: `الباركود مستخدم بالفعل للمنتج: ${dup[0].name}` });
        return;
      }
    }

    const canEditCostStock =
      req.dbUser?.role === 'owner' || req.dbUser?.permissionsJson?.editStockAndCost;

    const newQty = d.quantity !== undefined && canEditCostStock ? d.quantity : existing.quantity;
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(products)
        .set({
          name: d.name !== undefined ? d.name.trim() : existing.name,
          brand: d.brand !== undefined ? d.brand.trim() : existing.brand,
          model: d.model !== undefined ? d.model.trim() : existing.model,
          category: d.category !== undefined ? d.category : existing.category,
          description: d.description !== undefined ? d.description.trim() : existing.description,
          specsJson: d.specsJson !== undefined ? d.specsJson : existing.specsJson,
          imageUrl: d.imageUrl !== undefined ? isSafeHttpUrl(d.imageUrl) : existing.imageUrl,
          costPrice:
            d.costPrice !== undefined && canEditCostStock ? moneyStr(d.costPrice) : existing.costPrice,
          salePrice:
            d.salePrice !== undefined && canEditCostStock ? moneyStr(d.salePrice) : existing.salePrice,
          wholesalePrice:
            d.wholesalePrice !== undefined && canEditCostStock
              ? moneyStr(d.wholesalePrice)
              : existing.wholesalePrice,
          quantity: newQty,
          minStock: d.minStock !== undefined ? d.minStock : existing.minStock,
          barcode: d.barcode !== undefined && d.barcode.trim() ? d.barcode.trim() : existing.barcode,
          sku: d.sku !== undefined && d.sku.trim() ? d.sku.trim() : existing.sku,
          storageLocation:
            d.storageLocation !== undefined ? d.storageLocation.trim() : existing.storageLocation,
          updatedAt: new Date(),
        })
        .where(eq(products.id, id))
        .returning();

      if (newQty !== existing.quantity) {
        await tx.insert(stockMovements).values({
          productId: id,
          type: 'adjustment',
          qtyChange: newQty - existing.quantity,
          prevQty: existing.quantity,
          newQty,
          note: 'تعديل يدوي للكمية',
          userId: req.dbUser?.id ?? null,
        });
      }

      return row;
    });

    await logAudit(req.dbUser, 'update_product', 'product', id, {
      prevPrice: existing.salePrice,
      newPrice: updated.salePrice,
      prevQty: existing.quantity,
      newQty: updated.quantity,
    });

    res.json({ product: updated });
  } catch (err) {
    console.error('PUT /products/:id failed:', err);
    const s = sanitizePgError(err, 'تعذر تعديل المنتج.');
    res.status(s.status).json({ error: s.message });
  }
});

// Quick stock adjustment (from mobile scanner!)
router.post('/products/:id/stock', requirePermission('editStockAndCost'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const schema = z.object({
      qtyChange: z.coerce.number().int().refine((n) => n !== 0, 'أدخل كمية غير صفرية'),
      note: z.string().max(300).optional().default('تعديل مخزون من المسح'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'بيانات غير صالحة.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const rows = await tx.select().from(products).where(eq(products.id, id)).limit(1);
      const p = rows[0];
      if (!p) throw new Error('NOT_FOUND');
      const newQty = p.quantity + parsed.data.qtyChange;
      if (newQty < 0) throw new Error('NEGATIVE_STOCK');

      const [resProd] = await tx
        .update(products)
        .set({ quantity: newQty, updatedAt: new Date() })
        .where(eq(products.id, id))
        .returning();

      await tx.insert(stockMovements).values({
        productId: id,
        type: 'adjustment',
        qtyChange: parsed.data.qtyChange,
        prevQty: p.quantity,
        newQty,
        note: parsed.data.note,
        userId: req.dbUser?.id ?? null,
      });

      return resProd;
    });

    await logAudit(req.dbUser, 'stock_adjustment', 'product', id, {
      qtyChange: parsed.data.qtyChange,
      newQty: updated.quantity,
    });

    res.json({ product: updated });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'المنتج غير موجود.' });
      return;
    }
    if (err instanceof Error && err.message === 'NEGATIVE_STOCK') {
      res.status(400).json({ error: 'لا يمكن أن تصبح الكمية أقل من صفر.' });
      return;
    }
    console.error('POST /products/:id/stock failed:', err);
    res.status(500).json({ error: 'تعذر تحديث الكمية.' });
  }
});

// Delete (soft delete) product
router.delete('/products/:id', requirePermission('editStockAndCost'), async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    const [updated] = await db
      .update(products)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'المنتج غير موجود.' });
      return;
    }
    await logAudit(req.dbUser, 'delete_product', 'product', id, { name: updated.name });
    res.json({ ok: true });
  } catch (err) {
    console.error('DELETE /products/:id failed:', err);
    res.status(500).json({ error: 'تعذر حذف المنتج.' });
  }
});

// Stock movements history
router.get('/products/:id/movements', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const rows = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.productId, id))
      .orderBy(desc(stockMovements.createdAt))
      .limit(50);
    res.json({ movements: rows });
  } catch (err) {
    console.error('GET /movements failed:', err);
    res.status(500).json({ error: 'تعذر تحميل حركة المخزون.' });
  }
});

// Smart Barcode Lookup (Local -> Cache -> UPCitemdb -> OpenFoodFacts)
router.post('/barcode/lookup', async (req, res) => {
  try {
    const schema = z.object({ barcode: z.string().min(2).max(64) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إدخال رقم باركود صحيح.' });
      return;
    }
    const result = await smartLookupBarcode(parsed.data.barcode);
    res.json(result);
  } catch (err) {
    console.error('POST /barcode/lookup failed:', err);
    res.status(500).json({ error: 'تعذر البحث عن الباركود.' });
  }
});

// Smart Visual Recognition from product/box photo (server-side Gemini!)
router.post('/barcode/recognize', requirePermission('products'), async (req, res) => {
  try {
    const schema = z.object({
      imageBase64: z.string().min(50),
      mimeType: z.string().default('image/jpeg'),
      hintBarcode: z.string().max(64).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'يرجى إرسال صورة صالحة للتعرف على المنتج.' });
      return;
    }
    const result = await recognizeProductFromImage(
      parsed.data.imageBase64,
      parsed.data.mimeType,
      parsed.data.hintBarcode,
    );
    res.json(result);
  } catch (err) {
    console.error('POST /barcode/recognize failed:', err);
    const msg = err instanceof Error ? err.message : 'تعذر تحليل الصورة.';
    res.status(500).json({ error: msg });
  }
});

// Ultra-fast AI Barcode Frame Reader (server-side Gemini minimal thinking)
router.post('/barcode/ai-read', async (req, res) => {
  try {
    const schema = z.object({
      imageBase64: z.string().min(50).max(4_000_000),
      mimeType: z.string().default('image/jpeg'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'بيانات الصورة غير صالحة.' });
      return;
    }
    const result = await readBarcodeFastWithAI(parsed.data.imageBase64, parsed.data.mimeType);
    res.json(result);
  } catch (err) {
    console.error('POST /barcode/ai-read failed:', err);
    const msg = err instanceof Error ? err.message : 'تعذر قراءة الباركود بالذكاء الاصطناعي.';
    res.status(500).json({ error: msg });
  }
});

// Barcode Registry list (previously recognized items)
router.get('/barcode/registry', async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(barcodeRegistry)
      .orderBy(desc(barcodeRegistry.updatedAt))
      .limit(100);
    res.json({ registry: rows });
  } catch (err) {
    console.error('GET /barcode/registry failed:', err);
    res.status(500).json({ error: 'تعذر تحميل سجل الباركود.' });
  }
});

// Optional starter catalog loader (explicitly triggered by user click!)
router.post('/products/seed-starter', requirePermission('products'), async (req: AuthRequest, res) => {
  try {
    const existingCount = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(products);
    if ((existingCount[0]?.cnt ?? 0) > 0) {
      res.status(400).json({ error: 'المخزون يحتوي بالفعل على منتجات.' });
      return;
    }

    const starters = [
      {
        name: 'هاتف تيتانيوم برو 256GB',
        brand: 'ProPhone',
        model: '16 Pro',
        category: 'موبايلات',
        description: 'هاتف ذكي بشاشة OLED وكاميرا ثلاثية احترافية وسعة 256 جيجابايت.',
        imageUrl: '/src/assets/images/prod_smartphone_1798284606273.jpg',
        costPrice: 38000,
        salePrice: 43500,
        wholesalePrice: 41500,
        quantity: 6,
        minStock: 2,
        barcode: '2001002003018',
        sku: 'PH-16P256',
        storageLocation: 'فاترينة A - رف 1',
      },
      {
        name: 'شاحن سريع 65W GaN + كابل USB-C',
        brand: 'Anker',
        model: 'A2663',
        category: 'شواحن',
        description: 'شاحن حائطي فائق السرعة بتقنية GaN مع كابل مضفر أصلي.',
        imageUrl: '/src/assets/images/prod_charger_1798284606423.jpg',
        costPrice: 480,
        salePrice: 750,
        wholesalePrice: 640,
        quantity: 18,
        minStock: 5,
        barcode: '2001002003025',
        sku: 'CH-GAN65',
        storageLocation: 'ستاند الشواحن 1',
      },
      {
        name: 'سماعة بلوتوث لاسلكية عازلة للضوضاء',
        brand: 'SoundCore',
        model: 'R50i Pro',
        category: 'سماعات',
        description: 'سماعة TWS بصوت نقي وبطارية تدوم حتى 30 ساعة مع علبة شحن.',
        imageUrl: '/src/assets/images/prod_earbuds_1798284604117.jpg',
        costPrice: 650,
        salePrice: 990,
        wholesalePrice: 850,
        quantity: 14,
        minStock: 4,
        barcode: '2001002003032',
        sku: 'EB-R50IP',
        storageLocation: 'ستاند السماعات 2',
      },
      {
        name: 'جراب مغناطيسي سيليكون كحلي MagSafe',
        brand: 'Spigen',
        model: 'MagArmor',
        category: 'جرابات',
        description: 'جراب سيليكون فاخر مبطن بالمايكروفايبر مع حلقة مغناطيسية قوية.',
        imageUrl: '/src/assets/images/prod_case_1798284606583.jpg',
        costPrice: 120,
        salePrice: 280,
        wholesalePrice: 200,
        quantity: 25,
        minStock: 6,
        barcode: '2001002003049',
        sku: 'CS-MAGNAVY',
        storageLocation: 'حائط الجرابات B',
      },
      {
        name: 'ساعة ذكية ألومنيوم بسوار كحلي',
        brand: 'Amazfit',
        model: 'Active S',
        category: 'ساعات ذكية',
        description: 'ساعة ذكية مقاومة للماء مع متابعة النبض والإشعارات.',
        imageUrl: '/src/assets/images/prod_smartwatch_1798284607179.jpg',
        costPrice: 1850,
        salePrice: 2550,
        wholesalePrice: 2300,
        quantity: 5,
        minStock: 2,
        barcode: '2001002003056',
        sku: 'SW-ACTS',
        storageLocation: 'فاترينة الساعات 1',
      },
      {
        name: 'باور بانك 20000mAh شحن سريع PD',
        brand: 'Baseus',
        model: 'Bipow 20W',
        category: 'باور بانك',
        description: 'بطارية متنقلة بمنفذين USB-C ومؤشر LED ذكي للشحن.',
        imageUrl: '/src/assets/images/prod_powerbank_1798284605616.jpg',
        costPrice: 540,
        salePrice: 890,
        wholesalePrice: 750,
        quantity: 12,
        minStock: 4,
        barcode: '2001002003063',
        sku: 'PB-20KPD',
        storageLocation: 'رف الإكسسوارات 3',
      },
    ];

    const inserted = await db.transaction(async (tx) => {
      const results = [];
      for (const s of starters) {
        const [p] = await tx
          .insert(products)
          .values({
            ...s,
            costPrice: moneyStr(s.costPrice),
            salePrice: moneyStr(s.salePrice),
            wholesalePrice: moneyStr(s.wholesalePrice),
            specsJson: {},
          })
          .returning();
        await tx.insert(stockMovements).values({
          productId: p.id,
          type: 'initial',
          qtyChange: p.quantity,
          prevQty: 0,
          newQty: p.quantity,
          note: 'إضافة أصناف البداية',
          userId: req.dbUser?.id ?? null,
        });
        results.push(p);
      }
      return results;
    });

    await logAudit(req.dbUser, 'seed_starter_products', 'product', 'batch', {
      count: toNum(inserted.length),
    });

    res.status(201).json({ products: inserted });
  } catch (err) {
    console.error('seed-starter failed:', err);
    res.status(500).json({ error: 'تعذر إضافة أصناف البداية.' });
  }
});

export default router;
