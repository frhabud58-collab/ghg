import {
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, authFetch, firestoreDb, handleFirestoreError, OperationType } from './firebase.ts';
import {
  currentMonthStr,
  deleteDocsInChunks,
  ensureDefaultCategories,
  generateBarcodeEAN13,
  generateSKU,
  getAllDocs,
  getOrCreateAuthUser,
  getOrCreateStoreSettings,
  isSafeImageUrl,
  logAuditClient,
  moneyStr,
  nextId,
  round2,
  safeDocId,
  SETTINGS_DOC_ID,
  STARTER_PRODUCTS,
  STORE_NAME_DEFAULT,
  todayDateStr,
  toNum,
} from './firestoreCore.ts';
import {
  computeDailyClosureReport,
  computeDashboard,
  computeFawryDay,
  computeFinancialReport,
  computeMonthlyClosures,
  computeWalletDay,
} from './firestoreReports.ts';
import { DEFAULT_PERMISSIONS_BY_ROLE } from '../shared/constants.ts';
import type { AuthUser, CategoryCommission, Product, SaleItem } from '../types/erp.ts';
import type { UserRole } from '../db/schema.ts';

function isoDay(val: unknown): string {
  return val ? String(val).slice(0, 10) : '';
}

function asErr(message: string, status = 400): Error {
  const err = new Error(message) as Error & { status?: number };
  err.status = status;
  return err;
}

async function currentUser(): Promise<AuthUser | null> {
  if (!auth.currentUser) return null;
  try {
    return await getOrCreateAuthUser();
  } catch {
    return null;
  }
}

function mapProduct(raw: Record<string, unknown>): Product {
  return {
    id: toNum(raw.id),
    name: String(raw.name ?? ''),
    brand: String(raw.brand ?? ''),
    model: String(raw.model ?? ''),
    category: String(raw.category ?? 'إكسسوارات أخرى'),
    description: String(raw.description ?? ''),
    specsJson: (raw.specsJson && typeof raw.specsJson === 'object' ? raw.specsJson : {}) as Product['specsJson'],
    imageUrl: String(raw.imageUrl ?? ''),
    costPrice: moneyStr(toNum(raw.costPrice)),
    salePrice: moneyStr(toNum(raw.salePrice)),
    wholesalePrice: moneyStr(toNum(raw.wholesalePrice || raw.salePrice)),
    quantity: toNum(raw.quantity),
    minStock: toNum(raw.minStock, 5),
    barcode: String(raw.barcode ?? ''),
    sku: String(raw.sku ?? ''),
    storageLocation: String(raw.storageLocation ?? ''),
    isActive: raw.isActive !== false,
    createdAt: String(raw.createdAt ?? ''),
    updatedAt: String(raw.updatedAt ?? ''),
  };
}

export async function exportBackupJson(): Promise<Record<string, unknown>> {
  const collections = [
    'store_settings',
    'categories',
    'products',
    'stock_movements',
    'barcode_registry',
    'employees',
    'attendance',
    'payroll_adjustments',
    'payroll_payments',
    'customers',
    'customer_payments',
    'suppliers',
    'supplier_payments',
    'purchases',
    'sales',
    'printing_services',
    'repairs',
    'expenses',
    'wallet_accounts',
    'wallet_openings',
    'wallet_transactions',
    'fawry_openings',
    'fawry_transactions',
    'daily_closures',
  ];
  const entries = await Promise.all(
    collections.map(async (c) => [c, await getAllDocs(c)] as const),
  );
  return {
    exportedAt: new Date().toISOString(),
    store: STORE_NAME_DEFAULT,
    data: Object.fromEntries(entries),
  };
}

async function forwardToServer<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await authFetch(url, {
    method,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: 'استجابة غير متوقعة من الخادم.' };
  }
  if (!res.ok) {
    throw asErr(String(data.error ?? `خطأ ${res.status}`), res.status);
  }
  return data as T;
}

export async function firestoreApiRequest<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  rawUrl: string,
  body?: unknown,
): Promise<T> {
  const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const parsedUrl = new URL(rawUrl, 'http://local');
  const path = parsedUrl.pathname;
  const qp = parsedUrl.searchParams;

  // Forward AI / external server-only proxy routes directly to Express
  if (
    path === '/api/health' ||
    path === '/api/barcode/ai-read' ||
    path === '/api/barcode/recognize' ||
    path === '/api/import/talabat' ||
    path === '/api/import/parse-menu'
  ) {
    return forwardToServer<T>(method, rawUrl, body);
  }

  // Wait for Firebase Auth
  await auth.authStateReady();
  if (!auth.currentUser) {
    throw asErr('يجب تسجيل الدخول أولاً.', 401);
  }

  // -------- AUTH / SETTINGS --------
  if (method === 'GET' && path === '/api/auth/me') {
    const user = await getOrCreateAuthUser();
    const [settings] = await Promise.all([
      getOrCreateStoreSettings(),
      ensureDefaultCategories(),
    ]);
    return { user, settings } as T;
  }

  if (method === 'GET' && path === '/api/settings') {
    const settings = await getOrCreateStoreSettings();
    return { settings } as T;
  }

  if (method === 'PUT' && path === '/api/settings') {
    const user = await currentUser();
    const cur = await getOrCreateStoreSettings();
    const next = {
      ...cur,
      storeName: String(payload.storeName ?? cur.storeName).trim() || STORE_NAME_DEFAULT,
      storePhone: String(payload.storePhone ?? cur.storePhone).trim(),
      storeAddress: String(payload.storeAddress ?? cur.storeAddress).trim(),
      currency: String(payload.currency ?? cur.currency).trim() || 'ج.م',
      receiptFooter: String(payload.receiptFooter ?? cur.receiptFooter).trim(),
      defaultLabelSize: String(payload.defaultLabelSize ?? cur.defaultLabelSize).trim() || '50x30',
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(firestoreDb, 'store_settings', SETTINGS_DOC_ID), next);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'store_settings/main');
    }
    await logAuditClient(user, 'تحديث إعدادات المتجر', 'settings', SETTINGS_DOC_ID);
    return { settings: next } as T;
  }

  if (method === 'GET' && path === '/api/users') {
    const rows = await getAllDocs('users');
    const users = rows.map((u) => ({
      id: toNum(u.id),
      uid: String(u.uid ?? u._docId ?? ''),
      email: String(u.email ?? ''),
      displayName: String(u.displayName ?? ''),
      photoUrl: u.photoUrl ? String(u.photoUrl) : null,
      role: (u.role ?? 'cashier') as UserRole,
      employeeId: u.employeeId ? toNum(u.employeeId) : null,
      permissionsJson: (u.permissionsJson ?? DEFAULT_PERMISSIONS_BY_ROLE.cashier) as AuthUser['permissionsJson'],
      isActive: u.isActive !== false,
    }));
    return { users } as T;
  }

  const userUpdateMatch = path.match(/^\/api\/users\/(\d+)$/);
  if (method === 'PUT' && userUpdateMatch) {
    const targetId = toNum(userUpdateMatch[1]);
    const rows = await getAllDocs('users');
    const found = rows.find((r) => toNum(r.id) === targetId);
    if (!found || !found._docId) throw asErr('المستخدم غير موجود.', 404);
    const role = (payload.role ?? found.role ?? 'cashier') as UserRole;
    await updateDoc(doc(firestoreDb, 'users', String(found._docId)), {
      role,
      permissionsJson: DEFAULT_PERMISSIONS_BY_ROLE[role],
      updatedAt: new Date().toISOString(),
    });
    return { ok: true } as T;
  }

  if (method === 'GET' && path === '/api/audit-logs') {
    const rows = await getAllDocs('audit_logs');
    const logs = rows
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      .slice(0, 200)
      .map((l) => ({
        id: toNum(l.id),
        userEmail: String(l.userEmail ?? ''),
        action: String(l.action ?? ''),
        entityType: String(l.entityType ?? ''),
        entityId: String(l.entityId ?? ''),
        createdAt: String(l.createdAt ?? ''),
      }));
    return { logs } as T;
  }

  // -------- CATEGORIES & PRODUCTS --------
  if (method === 'GET' && path === '/api/categories') {
    const categories = await ensureDefaultCategories();
    return { categories } as T;
  }

  if (method === 'GET' && path === '/api/products/generate-codes') {
    return { barcode: generateBarcodeEAN13(), sku: generateSKU() } as T;
  }

  const prodByBarcodeMatch = path.match(/^\/api\/products\/by-barcode\/(.+)$/);
  if (method === 'GET' && prodByBarcodeMatch) {
    const code = decodeURIComponent(prodByBarcodeMatch[1]).trim();
    const rows = await getAllDocs('products');
    const match = rows.find((p) => String(p.barcode ?? '').trim() === code);
    return { product: match ? mapProduct(match) : null } as T;
  }

  if (method === 'GET' && path === '/api/products') {
    const rows = await getAllDocs('products');
    const q = (qp.get('q') ?? '').trim().toLowerCase();
    const category = (qp.get('category') ?? '').trim();
    let products = rows.map(mapProduct).sort((a, b) => b.id - a.id);
    if (category) products = products.filter((p) => p.category === category);
    if (q) {
      products = products.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.barcode.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.brand.toLowerCase().includes(q),
      );
    }
    return { products } as T;
  }

  if (method === 'POST' && path === '/api/products') {
    const user = await currentUser();
    const name = String(payload.name ?? '').trim();
    if (!name) throw asErr('اسم المنتج مطلوب.');
    const barcode = String(payload.barcode ?? '').trim() || generateBarcodeEAN13();
    const existing = await getAllDocs('products');
    if (existing.some((p) => String(p.barcode ?? '').trim() === barcode)) {
      throw asErr('هذا الباركود مسجل لمنتج آخر بالفعل.', 409);
    }
    const id = await nextId('products');
    const now = new Date().toISOString();
    const prod = {
      id,
      name,
      brand: String(payload.brand ?? '').trim(),
      model: String(payload.model ?? '').trim(),
      category: String(payload.category ?? 'إكسسوارات أخرى').trim() || 'إكسسوارات أخرى',
      description: String(payload.description ?? '').trim(),
      specsJson: payload.specsJson && typeof payload.specsJson === 'object' ? payload.specsJson : {},
      imageUrl: isSafeImageUrl(String(payload.imageUrl ?? '')),
      costPrice: moneyStr(toNum(payload.costPrice as number | string)),
      salePrice: moneyStr(toNum(payload.salePrice as number | string)),
      wholesalePrice: moneyStr(toNum((payload.wholesalePrice ?? payload.salePrice) as number | string)),
      quantity: Math.max(0, Math.round(toNum(payload.quantity as number | string))),
      minStock: Math.max(0, Math.round(toNum(payload.minStock as number | string, 5))),
      barcode,
      sku: String(payload.sku ?? '').trim() || generateSKU(),
      storageLocation: String(payload.storageLocation ?? '').trim(),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(doc(firestoreDb, 'products', String(id)), prod);
    if (prod.quantity > 0) {
      const mId = await nextId('stock_movements');
      await setDoc(doc(firestoreDb, 'stock_movements', String(mId)), {
        id: mId,
        productId: id,
        changeQty: prod.quantity,
        newQty: prod.quantity,
        reason: 'رصيد افتتاحي عند الإضافة',
        createdAt: now,
      });
    }
    await logAuditClient(user, `إضافة منتج: ${name}`, 'product', id);
    return { product: mapProduct(prod) } as T;
  }

  if (method === 'POST' && path === '/api/products/seed-starter') {
    const user = await currentUser();
    const existing = await getAllDocs('products');
    const existingBarcodes = new Set(existing.map((p) => String(p.barcode ?? '')));
    const created: Product[] = [];
    const now = new Date().toISOString();
    for (const sp of STARTER_PRODUCTS) {
      if (existingBarcodes.has(sp.barcode)) continue;
      const id = await nextId('products');
      const prod = {
        ...sp,
        id,
        costPrice: moneyStr(sp.costPrice),
        salePrice: moneyStr(sp.salePrice),
        wholesalePrice: moneyStr(sp.wholesalePrice),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(firestoreDb, 'products', String(id)), prod);
      created.push(mapProduct(prod));
    }
    await logAuditClient(user, `إضافة ${created.length} أصناف بداية`, 'product', 'seed');
    return { products: created, added: created.length } as T;
  }

  if (method === 'POST' && path === '/api/products/bulk') {
    const user = await currentUser();
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0) throw asErr('لا توجد منتجات للإضافة.');
    const capped = rawItems.slice(0, 250);
    const existing = await getAllDocs('products');
    const existingNames = new Set(existing.map((p) => String(p.name ?? '').trim().toLowerCase()));
    const existingBarcodes = new Set(existing.map((p) => String(p.barcode ?? '').trim()));

    const created: Product[] = [];
    let skipped = 0;
    const now = new Date().toISOString();

    for (const raw of capped) {
      if (!raw || typeof raw !== 'object') {
        skipped++;
        continue;
      }
      const item = raw as Record<string, unknown>;
      const name = String(item.name ?? '').trim().slice(0, 160);
      if (!name) {
        skipped++;
        continue;
      }
      const nameKey = name.toLowerCase();
      if (payload.skipDuplicates !== false && existingNames.has(nameKey)) {
        skipped++;
        continue;
      }
      let barcode = String(item.barcode ?? '').trim();
      if (!barcode || existingBarcodes.has(barcode)) {
        barcode = generateBarcodeEAN13();
      }
      const id = await nextId('products');
      const salePrice = Math.max(0, toNum(item.salePrice as number | string));
      const costPrice = Math.max(0, toNum(item.costPrice as number | string));
      const quantity = Math.max(0, Math.round(toNum(item.quantity as number | string, 1)));
      const prod = {
        id,
        name,
        brand: String(item.brand ?? '').trim().slice(0, 60),
        model: String(item.model ?? '').trim().slice(0, 80),
        category: String(item.category ?? 'إكسسوارات أخرى').trim() || 'إكسسوارات أخرى',
        description: String(item.description ?? '').trim().slice(0, 400),
        specsJson: {},
        imageUrl: isSafeImageUrl(String(item.imageUrl ?? '')),
        costPrice: moneyStr(costPrice),
        salePrice: moneyStr(salePrice),
        wholesalePrice: moneyStr(toNum((item.wholesalePrice ?? salePrice) as number | string)),
        quantity,
        minStock: Math.max(0, Math.round(toNum(item.minStock as number | string, 5))),
        barcode,
        sku: String(item.sku ?? '').trim() || generateSKU(),
        storageLocation: String(item.storageLocation ?? 'المخزن الرئيسي').trim(),
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await setDoc(doc(firestoreDb, 'products', String(id)), prod);
      if (quantity > 0) {
        const mId = await nextId('stock_movements');
        await setDoc(doc(firestoreDb, 'stock_movements', String(mId)), {
          id: mId,
          productId: id,
          changeQty: quantity,
          newQty: quantity,
          reason: 'استيراد من متجر طلبات (ميدو فون)',
          createdAt: now,
        });
      }
      existingNames.add(nameKey);
      existingBarcodes.add(barcode);
      created.push(mapProduct(prod));
    }

    await logAuditClient(user, `استيراد ${created.length} منتج دفعة واحدة`, 'product', 'bulk-import');
    return { products: created, added: created.length, skipped } as T;
  }

  const prodStockMatch = path.match(/^\/api\/products\/(\d+)\/stock$/);
  if (method === 'POST' && prodStockMatch) {
    const id = toNum(prodStockMatch[1]);
    const ref = doc(firestoreDb, 'products', String(id));
    const delta = Math.round(toNum((payload.delta ?? payload.changeQty ?? payload.quantity) as number | string));
    const reason = String(payload.reason ?? 'تعديل مخزون').trim();
    const updatedProd = await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw asErr('المنتج غير موجود.', 404);
      const cur = snap.data();
      const newQty = Math.max(0, toNum(cur.quantity) + delta);
      const patch = { quantity: newQty, updatedAt: new Date().toISOString() };
      tx.update(ref, patch);
      return { ...cur, ...patch };
    });
    const mId = await nextId('stock_movements');
    await setDoc(doc(firestoreDb, 'stock_movements', String(mId)), {
      id: mId,
      productId: id,
      changeQty: delta,
      newQty: toNum(updatedProd.quantity),
      reason,
      createdAt: new Date().toISOString(),
    });
    return { product: mapProduct(updatedProd) } as T;
  }

  const prodMovementsMatch = path.match(/^\/api\/products\/(\d+)\/movements$/);
  if (method === 'GET' && prodMovementsMatch) {
    const id = toNum(prodMovementsMatch[1]);
    const rows = await getAllDocs('stock_movements');
    const movements = rows
      .filter((m) => toNum(m.productId) === id)
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    return { movements } as T;
  }

  const prodIdMatch = path.match(/^\/api\/products\/(\d+)$/);
  if (method === 'PUT' && prodIdMatch) {
    const id = toNum(prodIdMatch[1]);
    const ref = doc(firestoreDb, 'products', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw asErr('المنتج غير موجود.', 404);
    const cur = snap.data();
    const patch = {
      name: String(payload.name ?? cur.name ?? '').trim(),
      brand: String(payload.brand ?? cur.brand ?? '').trim(),
      model: String(payload.model ?? cur.model ?? '').trim(),
      category: String(payload.category ?? cur.category ?? 'إكسسوارات أخرى').trim(),
      description: String(payload.description ?? cur.description ?? '').trim(),
      specsJson: payload.specsJson && typeof payload.specsJson === 'object' ? payload.specsJson : cur.specsJson ?? {},
      imageUrl: payload.imageUrl !== undefined ? isSafeImageUrl(String(payload.imageUrl)) : String(cur.imageUrl ?? ''),
      costPrice: payload.costPrice !== undefined ? moneyStr(toNum(payload.costPrice as number | string)) : String(cur.costPrice ?? '0'),
      salePrice: payload.salePrice !== undefined ? moneyStr(toNum(payload.salePrice as number | string)) : String(cur.salePrice ?? '0'),
      wholesalePrice:
        payload.wholesalePrice !== undefined
          ? moneyStr(toNum(payload.wholesalePrice as number | string))
          : String(cur.wholesalePrice ?? cur.salePrice ?? '0'),
      quantity: payload.quantity !== undefined ? Math.max(0, Math.round(toNum(payload.quantity as number | string))) : toNum(cur.quantity),
      minStock: payload.minStock !== undefined ? Math.max(0, Math.round(toNum(payload.minStock as number | string, 5))) : toNum(cur.minStock, 5),
      barcode: String(payload.barcode ?? cur.barcode ?? '').trim(),
      sku: String(payload.sku ?? cur.sku ?? '').trim(),
      storageLocation: String(payload.storageLocation ?? cur.storageLocation ?? '').trim(),
      updatedAt: new Date().toISOString(),
    };
    await updateDoc(ref, patch);
    return { product: mapProduct({ ...cur, ...patch }) } as T;
  }

  if (method === 'DELETE' && prodIdMatch) {
    const id = toNum(prodIdMatch[1]);
    await deleteDoc(doc(firestoreDb, 'products', String(id)));
    return { ok: true } as T;
  }

  // -------- BARCODE --------
  if (method === 'GET' && path === '/api/barcode/registry') {
    const rows = await getAllDocs('barcode_registry');
    return {
      registry: rows
        .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
        .map((r) => ({
          id: toNum(r.id),
          barcode: String(r.barcode ?? ''),
          name: String(r.name ?? ''),
          brand: String(r.brand ?? ''),
          model: String(r.model ?? ''),
          category: String(r.category ?? ''),
          source: String(r.source ?? 'manual'),
        })),
    } as T;
  }

  if (method === 'POST' && path === '/api/barcode/lookup') {
    const barcode = String(payload.barcode ?? '')
      .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .trim()
      .replace(/^\*+|\*+$/g, '')
      .replace(/\s+/g, '');
    const emptySuggestion = {
      name: '',
      brand: '',
      model: '',
      manufacturer: '',
      category: 'إكسسوارات أخرى',
      description: '',
      imageUrl: '',
      specs: {},
    };
    if (!barcode) {
      return {
        foundInInventory: false,
        foundInRegistry: false,
        source: 'not_found',
        barcode,
        suggestion: emptySuggestion,
        externalSourcesChecked: [],
      } as T;
    }

    const prods = await getAllDocs('products');
    const low = barcode.toLowerCase();
    const stripped = /^\d{8,14}$/.test(barcode) ? barcode.replace(/^0+/, '') : '';
    const existing = prods.find((p) => {
      const pb = String(p.barcode ?? '').trim();
      const ps = String(p.sku ?? '').trim();
      if (pb.toLowerCase() === low || ps.toLowerCase() === low) return true;
      if (stripped.length >= 8 && /^\d{8,14}$/.test(pb) && pb.replace(/^0+/, '') === stripped) {
        return true;
      }
      return false;
    });
    if (existing) {
      const mp = mapProduct(existing);
      return {
        foundInInventory: true,
        existingProduct: mp,
        foundInRegistry: true,
        source: 'local_inventory',
        barcode,
        suggestion: {
          name: mp.name,
          brand: mp.brand,
          model: mp.model,
          manufacturer: mp.specsJson?.manufacturer ?? mp.brand,
          category: mp.category,
          description: mp.description,
          imageUrl: mp.imageUrl,
          specs: mp.specsJson ?? {},
        },
        externalSourcesChecked: ['المخزون المحلي'],
      } as T;
    }

    const regSnap = await getDoc(doc(firestoreDb, 'barcode_registry', safeDocId(barcode)));
    if (regSnap.exists() && regSnap.data().name) {
      const c = regSnap.data();
      return {
        foundInInventory: false,
        foundInRegistry: true,
        source: 'barcode_registry',
        barcode,
        suggestion: {
          name: String(c.name ?? ''),
          brand: String(c.brand ?? ''),
          model: String(c.model ?? ''),
          manufacturer: String(c.manufacturer ?? ''),
          category: String(c.category ?? 'إكسسوارات أخرى'),
          description: String(c.description ?? ''),
          imageUrl: isSafeImageUrl(String(c.imageUrl ?? '')),
          specs: c.specsJson ?? {},
        },
        externalSourcesChecked: ['ذاكرة الباركود المحلية'],
      } as T;
    }

    try {
      const ext = await forwardToServer<{
        found: boolean;
        source?: string;
        sourcesChecked?: string[];
        suggestion?: Record<string, unknown>;
      }>('POST', '/api/barcode/external-lookup', { barcode });
      if (ext.found && ext.suggestion) {
        const regId = await nextId('barcode_registry');
        await setDoc(doc(firestoreDb, 'barcode_registry', safeDocId(barcode)), {
          id: regId,
          barcode,
          name: String(ext.suggestion.name ?? ''),
          brand: String(ext.suggestion.brand ?? ''),
          model: String(ext.suggestion.model ?? ''),
          manufacturer: String(ext.suggestion.manufacturer ?? ''),
          category: String(ext.suggestion.category ?? 'إكسسوارات أخرى'),
          description: String(ext.suggestion.description ?? ''),
          imageUrl: String(ext.suggestion.imageUrl ?? ''),
          specsJson: ext.suggestion.specs ?? {},
          source: ext.source ?? 'external',
          updatedAt: new Date().toISOString(),
        });
        return {
          foundInInventory: false,
          foundInRegistry: false,
          source: ext.source ?? 'upcitemdb',
          barcode,
          suggestion: ext.suggestion,
          externalSourcesChecked: ext.sourcesChecked ?? [],
        } as T;
      }
      return {
        foundInInventory: false,
        foundInRegistry: false,
        source: 'not_found',
        barcode,
        suggestion: emptySuggestion,
        externalSourcesChecked: ext.sourcesChecked ?? [],
      } as T;
    } catch {
      return {
        foundInInventory: false,
        foundInRegistry: false,
        source: 'not_found',
        barcode,
        suggestion: emptySuggestion,
        externalSourcesChecked: [],
      } as T;
    }
  }

  // -------- EMPLOYEES / HR --------
  if (method === 'GET' && path === '/api/employees') {
    const rows = await getAllDocs('employees');
    const employees = rows.sort((a, b) => toNum(a.id) - toNum(b.id));
    return { employees } as T;
  }

  if (method === 'POST' && path === '/api/employees') {
    const id = await nextId('employees');
    const emp = {
      id,
      name: String(payload.name ?? '').trim(),
      phone: String(payload.phone ?? '').trim(),
      jobTitle: String(payload.jobTitle ?? 'موظف مبيعات').trim(),
      photoUrl: null,
      hireDate: String(payload.hireDate ?? todayDateStr()),
      baseSalary: moneyStr(toNum(payload.baseSalary as number | string)),
      commissionType: String(payload.commissionType ?? 'percent'),
      commissionRate: moneyStr(toNum(payload.commissionRate as number | string)),
      workDaysPerWeek: toNum(payload.workDaysPerWeek as number | string, 6),
      monthlyDayOffAllowance: toNum(payload.monthlyDayOffAllowance as number | string, 4),
      shiftStart: String(payload.shiftStart ?? '10:00'),
      shiftEnd: String(payload.shiftEnd ?? '22:00'),
      isActive: true,
      categoryCommissions: [] as CategoryCommission[],
    };
    await setDoc(doc(firestoreDb, 'employees', String(id)), emp);
    return { employee: emp } as T;
  }

  const empCatMatch = path.match(/^\/api\/employees\/(\d+)\/category-commissions$/);
  if (method === 'POST' && empCatMatch) {
    const id = toNum(empCatMatch[1]);
    const ref = doc(firestoreDb, 'employees', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw asErr('الموظف غير موجود.', 404);
    const cur = snap.data();
    const list: CategoryCommission[] = Array.isArray(cur.categoryCommissions)
      ? [...cur.categoryCommissions]
      : [];
    const category = String(payload.category ?? '');
    const filtered = list.filter((c) => c.category !== category);
    filtered.push({
      id: Date.now(),
      employeeId: id,
      category,
      commissionType: payload.commissionType === 'fixed' ? 'fixed' : 'percent',
      commissionValue: moneyStr(toNum(payload.commissionValue as number | string)),
    });
    await updateDoc(ref, { categoryCommissions: filtered });
    return { ok: true, categoryCommissions: filtered } as T;
  }

  const empIdMatch = path.match(/^\/api\/employees\/(\d+)$/);
  if (method === 'PUT' && empIdMatch) {
    const id = toNum(empIdMatch[1]);
    const ref = doc(firestoreDb, 'employees', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw asErr('الموظف غير موجود.', 404);
    const cur = snap.data();
    const patch = {
      name: String(payload.name ?? cur.name ?? '').trim(),
      phone: String(payload.phone ?? cur.phone ?? '').trim(),
      jobTitle: String(payload.jobTitle ?? cur.jobTitle ?? '').trim(),
      hireDate: String(payload.hireDate ?? cur.hireDate ?? todayDateStr()),
      baseSalary: payload.baseSalary !== undefined ? moneyStr(toNum(payload.baseSalary as number | string)) : String(cur.baseSalary ?? '0'),
      commissionType: String(payload.commissionType ?? cur.commissionType ?? 'percent'),
      commissionRate: payload.commissionRate !== undefined ? moneyStr(toNum(payload.commissionRate as number | string)) : String(cur.commissionRate ?? '0'),
      workDaysPerWeek: toNum((payload.workDaysPerWeek ?? cur.workDaysPerWeek) as number | string, 6),
      monthlyDayOffAllowance: toNum((payload.monthlyDayOffAllowance ?? cur.monthlyDayOffAllowance) as number | string, 4),
      shiftStart: String(payload.shiftStart ?? cur.shiftStart ?? '10:00'),
      shiftEnd: String(payload.shiftEnd ?? cur.shiftEnd ?? '22:00'),
      isActive: payload.isActive !== undefined ? Boolean(payload.isActive) : cur.isActive !== false,
    };
    await updateDoc(ref, patch);
    return { employee: { ...cur, ...patch } } as T;
  }

  if (method === 'GET' && path === '/api/attendance') {
    const date = qp.get('date') ?? todayDateStr();
    const [records, emps] = await Promise.all([getAllDocs('attendance'), getAllDocs('employees')]);
    const empMap = new Map(emps.map((e) => [toNum(e.id), e]));
    const attendance = records
      .filter((r) => String(r.workDate ?? '') === date)
      .map((r) => {
        const emp = empMap.get(toNum(r.employeeId));
        return {
          ...r,
          id: toNum(r.id),
          employeeId: toNum(r.employeeId),
          employeeName: String(emp?.name ?? r.employeeName ?? ''),
          jobTitle: String(emp?.jobTitle ?? ''),
        };
      });
    return { attendance } as T;
  }

  if (method === 'POST' && path === '/api/attendance/clock') {
    const employeeId = toNum(payload.employeeId as number | string);
    const action = String(payload.action ?? 'in');
    const date = todayDateStr();
    const now = new Date().toISOString();
    const key = `${employeeId}_${date}`;
    const ref = doc(firestoreDb, 'attendance', key);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const cur = snap.data();
      if (action === 'out') {
        const checkIn = cur.checkIn ? new Date(String(cur.checkIn)).getTime() : Date.now();
        const workedHours = Math.max(0, (Date.now() - checkIn) / 3_600_000).toFixed(2);
        await updateDoc(ref, { checkOut: now, workedHours });
      } else {
        await updateDoc(ref, { checkIn: now, status: 'present' });
      }
    } else {
      const id = await nextId('attendance');
      await setDoc(ref, {
        id,
        employeeId,
        workDate: date,
        checkIn: now,
        checkOut: null,
        status: 'present',
        lateMinutes: 0,
        workedHours: '0.00',
        note: '',
      });
    }
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/attendance') {
    const employeeId = toNum(payload.employeeId as number | string);
    const workDate = String(payload.workDate ?? todayDateStr());
    const status = String(payload.status ?? 'present');
    const key = `${employeeId}_${workDate}`;
    const id = await nextId('attendance');
    await setDoc(
      doc(firestoreDb, 'attendance', key),
      {
        id,
        employeeId,
        workDate,
        status,
        lateMinutes: toNum(payload.lateMinutes as number | string),
        workedHours: '0.00',
        note: String(payload.note ?? ''),
      },
      { merge: true },
    );
    return { ok: true } as T;
  }

  if (method === 'GET' && path === '/api/commissions/summary') {
    const from = qp.get('from') ?? todayDateStr();
    const to = qp.get('to') ?? todayDateStr();
    const [emps, sales] = await Promise.all([getAllDocs('employees'), getAllDocs('sales')]);
    const validSales = sales.filter((s) => {
      const d = isoDay(s.createdAt);
      return s.status === 'completed' && d >= from && d <= to;
    });
    const summary = emps
      .filter((e) => e.isActive !== false)
      .map((e) => {
        const eid = toNum(e.id);
        const es = validSales.filter((s) => toNum(s.employeeId) === eid);
        return {
          employeeId: eid,
          name: String(e.name ?? ''),
          jobTitle: String(e.jobTitle ?? ''),
          commissionType: String(e.commissionType ?? 'percent'),
          commissionRate: toNum(e.commissionRate),
          salesCount: es.length,
          itemsSold: es.reduce(
            (a, s) => a + (Array.isArray(s.items) ? s.items.reduce((x, it) => x + toNum(it.quantity), 0) : 0),
            0,
          ),
          totalSales: round2(es.reduce((a, s) => a + toNum(s.total), 0)),
          totalProfit: round2(es.reduce((a, s) => a + toNum(s.profitTotal), 0)),
          totalCommission: round2(es.reduce((a, s) => a + toNum(s.commissionTotal), 0)),
          details: es.map((s) => ({
            invoiceNumber: String(s.invoiceNumber ?? ''),
            date: String(s.createdAt ?? ''),
            total: round2(toNum(s.total)),
            profit: round2(toNum(s.profitTotal)),
            commission: round2(toNum(s.commissionTotal)),
            itemsCount: Array.isArray(s.items) ? s.items.length : 0,
          })),
        };
      });
    return { summary } as T;
  }

  if (method === 'GET' && path === '/api/payroll/adjustments') {
    const month = qp.get('month') ?? currentMonthStr();
    const rows = await getAllDocs('payroll_adjustments');
    return { adjustments: rows.filter((r) => String(r.month ?? '') === month) } as T;
  }

  if (method === 'POST' && path === '/api/payroll/adjustments') {
    const id = await nextId('payroll_adjustments');
    const adj = {
      id,
      employeeId: toNum(payload.employeeId as number | string),
      month: String(payload.month ?? currentMonthStr()),
      type: String(payload.type ?? 'bonus'),
      amount: moneyStr(toNum(payload.amount as number | string)),
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'payroll_adjustments', String(id)), adj);
    return { adjustment: adj } as T;
  }

  if (method === 'GET' && path === '/api/payroll/calculate') {
    const month = qp.get('month') ?? currentMonthStr();
    const [emps, sales, adjs, att, paid] = await Promise.all([
      getAllDocs('employees'),
      getAllDocs('sales'),
      getAllDocs('payroll_adjustments'),
      getAllDocs('attendance'),
      getAllDocs('payroll_payments'),
    ]);
    const sheets = emps
      .filter((e) => e.isActive !== false)
      .map((e) => {
        const eid = toNum(e.id);
        const baseSalary = toNum(e.baseSalary);
        const commissions = sales
          .filter((s) => s.status === 'completed' && toNum(s.employeeId) === eid && isoDay(s.createdAt).startsWith(month))
          .reduce((a, s) => a + toNum(s.commissionTotal), 0);
        const empAdjs = adjs.filter((a) => toNum(a.employeeId) === eid && String(a.month ?? '') === month);
        const bonuses = empAdjs.filter((a) => a.type === 'bonus').reduce((x, a) => x + toNum(a.amount), 0);
        const deductions = empAdjs.filter((a) => a.type === 'deduction').reduce((x, a) => x + toNum(a.amount), 0);
        const advances = empAdjs.filter((a) => a.type === 'advance').reduce((x, a) => x + toNum(a.amount), 0);
        const empAtt = att.filter((r) => toNum(r.employeeId) === eid && String(r.workDate ?? '').startsWith(month));
        const absentDays = empAtt.filter((r) => r.status === 'absent').length;
        const totalLateMinutes = empAtt.reduce((x, r) => x + toNum(r.lateMinutes), 0);
        const absenceDeduction = round2((baseSalary / 30) * absentDays);
        const netSalary = round2(baseSalary + commissions + bonuses - deductions - advances - absenceDeduction);
        const paidRow = paid.find((p) => toNum(p.employeeId) === eid && String(p.month ?? '') === month);
        return {
          employeeId: eid,
          employeeName: String(e.name ?? ''),
          jobTitle: String(e.jobTitle ?? ''),
          month,
          baseSalary: round2(baseSalary),
          commissions: round2(commissions),
          bonuses: round2(bonuses),
          deductions: round2(deductions),
          advances: round2(advances),
          absentDays,
          totalLateMinutes,
          absenceDeduction,
          netSalary,
          status: paidRow ? 'paid' : 'draft',
          paidAt: paidRow ? String(paidRow.paidAt ?? '') : null,
        };
      });
    return { sheets } as T;
  }

  if (method === 'POST' && path === '/api/payroll/pay') {
    const eid = toNum(payload.employeeId as number | string);
    const month = String(payload.month ?? currentMonthStr());
    const id = await nextId('payroll_payments');
    const now = new Date().toISOString();
    await setDoc(doc(firestoreDb, 'payroll_payments', `${eid}_${month}`), {
      id,
      employeeId: eid,
      month,
      netSalary: moneyStr(toNum(payload.netSalary as number | string)),
      paidAt: now,
    });
    return { ok: true, paidAt: now } as T;
  }

  // -------- CUSTOMERS / SUPPLIERS / PURCHASES --------
  if (method === 'GET' && path === '/api/customers') {
    const rows = await getAllDocs('customers');
    return { customers: rows.sort((a, b) => toNum(b.id) - toNum(a.id)) } as T;
  }

  if (method === 'POST' && path === '/api/customers') {
    const id = await nextId('customers');
    const cust = {
      id,
      name: String(payload.name ?? '').trim(),
      phone: String(payload.phone ?? '').trim(),
      notes: String(payload.notes ?? '').trim(),
      balanceDue: moneyStr(toNum(payload.balanceDue as number | string)),
      totalPurchases: '0.00',
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'customers', String(id)), cust);
    return { customer: cust } as T;
  }

  const custLedgerMatch = path.match(/^\/api\/customers\/(\d+)\/ledger$/);
  if (method === 'GET' && custLedgerMatch) {
    const id = toNum(custLedgerMatch[1]);
    const [custSnap, allSales, allPays] = await Promise.all([
      getDoc(doc(firestoreDb, 'customers', String(id))),
      getAllDocs('sales'),
      getAllDocs('customer_payments'),
    ]);
    if (!custSnap.exists()) throw asErr('العميل غير موجود.', 404);
    return {
      customer: custSnap.data(),
      sales: allSales
        .filter((s) => toNum(s.customerId) === id)
        .map((s) => ({
          id: toNum(s.id),
          invoiceNumber: String(s.invoiceNumber ?? ''),
          total: moneyStr(toNum(s.total)),
          remainingAmount: moneyStr(toNum(s.remainingAmount)),
          createdAt: String(s.createdAt ?? ''),
        })),
      payments: allPays
        .filter((p) => toNum(p.customerId) === id)
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''))),
    } as T;
  }

  const custPayMatch = path.match(/^\/api\/customers\/(\d+)\/payments$/);
  if (method === 'POST' && custPayMatch) {
    const id = toNum(custPayMatch[1]);
    const amount = toNum(payload.amount as number | string);
    if (amount <= 0) throw asErr('المبلغ يجب أن يكون أكبر من صفر.');
    const custRef = doc(firestoreDb, 'customers', String(id));
    await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(custRef);
      if (!snap.exists()) throw asErr('العميل غير موجود.', 404);
      const nextBal = Math.max(0, round2(toNum(snap.data().balanceDue) - amount));
      tx.update(custRef, { balanceDue: moneyStr(nextBal) });
    });
    const payId = await nextId('customer_payments');
    await setDoc(doc(firestoreDb, 'customer_payments', String(payId)), {
      id: payId,
      customerId: id,
      amount: moneyStr(amount),
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    });
    return { ok: true } as T;
  }

  if (method === 'GET' && path === '/api/suppliers') {
    const rows = await getAllDocs('suppliers');
    return { suppliers: rows.sort((a, b) => toNum(b.id) - toNum(a.id)) } as T;
  }

  if (method === 'POST' && path === '/api/suppliers') {
    const id = await nextId('suppliers');
    const sup = {
      id,
      name: String(payload.name ?? '').trim(),
      phone: String(payload.phone ?? '').trim(),
      company: String(payload.company ?? '').trim(),
      notes: String(payload.notes ?? '').trim(),
      balanceDue: moneyStr(toNum(payload.balanceDue as number | string)),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'suppliers', String(id)), sup);
    return { supplier: sup } as T;
  }

  const supPayMatch = path.match(/^\/api\/suppliers\/(\d+)\/payments$/);
  if (method === 'POST' && supPayMatch) {
    const id = toNum(supPayMatch[1]);
    const amount = toNum(payload.amount as number | string);
    if (amount <= 0) throw asErr('المبلغ يجب أن يكون أكبر من صفر.');
    const supRef = doc(firestoreDb, 'suppliers', String(id));
    await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(supRef);
      if (!snap.exists()) throw asErr('المورد غير موجود.', 404);
      const nextBal = Math.max(0, round2(toNum(snap.data().balanceDue) - amount));
      tx.update(supRef, { balanceDue: moneyStr(nextBal) });
    });
    const payId = await nextId('supplier_payments');
    await setDoc(doc(firestoreDb, 'supplier_payments', String(payId)), {
      id: payId,
      supplierId: id,
      amount: moneyStr(amount),
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    });
    return { ok: true } as T;
  }

  if (method === 'GET' && path === '/api/purchases') {
    const rows = await getAllDocs('purchases');
    return { purchases: rows.sort((a, b) => toNum(b.id) - toNum(a.id)) } as T;
  }

  if (method === 'POST' && path === '/api/purchases') {
    const supplierId = toNum(payload.supplierId as number | string);
    const supSnap = await getDoc(doc(firestoreDb, 'suppliers', String(supplierId)));
    if (!supSnap.exists()) throw asErr('المورد غير موجود.', 404);
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0) throw asErr('أضف صنفاً واحداً على الأقل.');
    const id = await nextId('purchases');
    const now = new Date().toISOString();
    let subtotal = 0;
    const items: { id: number; productName: string; quantity: number; unitCost: string; lineTotal: string }[] = [];

    for (let idx = 0; idx < rawItems.length; idx++) {
      const ri = rawItems[idx] as Record<string, unknown>;
      const pid = toNum(ri.productId as number | string);
      const qty = Math.max(1, Math.round(toNum(ri.quantity as number | string, 1)));
      const unitCost = Math.max(0, toNum(ri.unitCost as number | string));
      const lineTotal = round2(qty * unitCost);
      subtotal += lineTotal;
      const pRef = doc(firestoreDb, 'products', String(pid));
      const pSnap = await getDoc(pRef);
      const pName = pSnap.exists() ? String(pSnap.data().name ?? '') : `منتج #${pid}`;
      if (pSnap.exists()) {
        const newQty = toNum(pSnap.data().quantity) + qty;
        await updateDoc(pRef, { quantity: newQty, costPrice: moneyStr(unitCost), updatedAt: now });
        const mId = await nextId('stock_movements');
        await setDoc(doc(firestoreDb, 'stock_movements', String(mId)), {
          id: mId,
          productId: pid,
          changeQty: qty,
          newQty,
          reason: `مشتريات فاتورة PUR-${id}`,
          createdAt: now,
        });
      }
      items.push({ id: idx + 1, productName: pName, quantity: qty, unitCost: moneyStr(unitCost), lineTotal: moneyStr(lineTotal) });
    }

    const paidAmount = Math.max(0, toNum(payload.paidAmount as number | string));
    const remainingAmount = Math.max(0, round2(subtotal - paidAmount));
    if (remainingAmount > 0) {
      await updateDoc(doc(firestoreDb, 'suppliers', String(supplierId)), {
        balanceDue: moneyStr(toNum(supSnap.data().balanceDue) + remainingAmount),
      });
    }
    const purchase = {
      id,
      invoiceNumber: `PUR-${String(id).padStart(4, '0')}`,
      supplierId,
      supplierName: String(supSnap.data().name ?? ''),
      subtotal: moneyStr(subtotal),
      paidAmount: moneyStr(paidAmount),
      remainingAmount: moneyStr(remainingAmount),
      paymentMethod: String(payload.paymentMethod ?? 'cash'),
      notes: String(payload.notes ?? ''),
      createdAt: now,
      items,
    };
    await setDoc(doc(firestoreDb, 'purchases', String(id)), purchase);
    return { purchase } as T;
  }

  // -------- SALES / POS --------
  if (method === 'GET' && path === '/api/sales') {
    const rows = await getAllDocs('sales');
    return {
      sales: rows
        .sort((a, b) => toNum(b.id) - toNum(a.id))
        .slice(0, 300),
    } as T;
  }

  if (method === 'POST' && path === '/api/sales') {
    const user = await currentUser();
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0) throw asErr('السلة فارغة.');

    const employeeId = payload.employeeId ? toNum(payload.employeeId as number | string) : null;
    const customerId = payload.customerId ? toNum(payload.customerId as number | string) : null;
    const empSnap = employeeId ? await getDoc(doc(firestoreDb, 'employees', String(employeeId))) : null;
    const custSnap = customerId ? await getDoc(doc(firestoreDb, 'customers', String(customerId))) : null;
    const empData = empSnap?.exists() ? empSnap.data() : null;
    const catOverrides: CategoryCommission[] = Array.isArray(empData?.categoryCommissions)
      ? empData.categoryCommissions
      : [];

    const id = await nextId('sales');
    const now = new Date().toISOString();
    const invoiceDiscount = Math.max(0, toNum(payload.invoiceDiscount as number | string));
    let subtotal = 0;
    let profitTotal = 0;
    let commissionTotal = 0;
    const saleItems: SaleItem[] = [];

    for (let i = 0; i < rawItems.length; i++) {
      const ri = rawItems[i] as Record<string, unknown>;
      const pid = toNum(ri.productId as number | string);
      const qty = Math.max(1, Math.round(toNum(ri.quantity as number | string, 1)));
      const pRef = doc(firestoreDb, 'products', String(pid));
      const pSnap = await getDoc(pRef);
      if (!pSnap.exists()) throw asErr(`المنتج #${pid} غير موجود.`);
      const p = pSnap.data();
      const unitCost = toNum(p.costPrice);
      const unitPrice = ri.unitPrice !== undefined ? toNum(ri.unitPrice as number | string) : toNum(p.salePrice);
      const discount = Math.max(0, toNum(ri.discount as number | string));
      const lineTotal = Math.max(0, round2(unitPrice * qty - discount));
      const lineProfit = round2(lineTotal - unitCost * qty);
      subtotal += lineTotal;
      profitTotal += lineProfit;

      let comm = 0;
      if (empData) {
        const override = catOverrides.find((c) => c.category === String(p.category ?? ''));
        if (override) {
          comm =
            override.commissionType === 'fixed'
              ? toNum(override.commissionValue) * qty
              : (lineTotal * toNum(override.commissionValue)) / 100;
        } else {
          const cType = String(empData.commissionType ?? 'percent');
          const cRate = toNum(empData.commissionRate);
          if (cType === 'percent') comm = (lineTotal * cRate) / 100;
          else if (cType === 'fixed_per_item') comm = cRate * qty;
        }
      }
      comm = Math.max(0, round2(comm));
      commissionTotal += comm;

      const newQty = Math.max(0, toNum(p.quantity) - qty);
      await updateDoc(pRef, { quantity: newQty, updatedAt: now });
      const mId = await nextId('stock_movements');
      await setDoc(doc(firestoreDb, 'stock_movements', String(mId)), {
        id: mId,
        productId: pid,
        changeQty: -qty,
        newQty,
        reason: `بيع فاتورة INV-${String(id).padStart(5, '0')}`,
        createdAt: now,
      });

      saleItems.push({
        id: i + 1,
        productId: pid,
        productName: String(p.name ?? ''),
        category: String(p.category ?? 'إكسسوارات أخرى'),
        quantity: qty,
        unitCost: moneyStr(unitCost),
        unitPrice: moneyStr(unitPrice),
        discount: moneyStr(discount),
        lineTotal: moneyStr(lineTotal),
        lineProfit: moneyStr(lineProfit),
        commissionAmount: moneyStr(comm),
      });
    }

    if (empData && String(empData.commissionType ?? '') === 'fixed_per_sale') {
      commissionTotal = round2(commissionTotal + toNum(empData.commissionRate));
    }

    const total = Math.max(0, round2(subtotal - invoiceDiscount));
    profitTotal = round2(profitTotal - invoiceDiscount);
    const paymentMethod = String(payload.paymentMethod ?? 'cash');
    const paidAmount =
      payload.paidAmount !== undefined ? Math.max(0, toNum(payload.paidAmount as number | string)) : total;
    const remainingAmount = Math.max(0, round2(total - paidAmount));

    if (custSnap?.exists()) {
      await updateDoc(doc(firestoreDb, 'customers', String(customerId)), {
        totalPurchases: moneyStr(toNum(custSnap.data().totalPurchases) + total),
        balanceDue: moneyStr(toNum(custSnap.data().balanceDue) + remainingAmount),
      });
    }

    const sale = {
      id,
      invoiceNumber: `INV-${String(id).padStart(5, '0')}`,
      employeeId,
      employeeName: empData ? String(empData.name ?? '') : '',
      customerId,
      customerName: custSnap?.exists() ? String(custSnap.data().name ?? '') : '',
      customerPhone: custSnap?.exists() ? String(custSnap.data().phone ?? '') : '',
      subtotal: moneyStr(subtotal),
      discountAmount: moneyStr(invoiceDiscount),
      total: moneyStr(total),
      paidAmount: moneyStr(paidAmount),
      remainingAmount: moneyStr(remainingAmount),
      profitTotal: moneyStr(profitTotal),
      commissionTotal: moneyStr(commissionTotal),
      paymentMethod,
      status: 'completed',
      notes: String(payload.notes ?? ''),
      createdAt: now,
      items: saleItems,
    };
    await setDoc(doc(firestoreDb, 'sales', String(id)), sale);
    await logAuditClient(user, `إصدار فاتورة بيع ${sale.invoiceNumber}`, 'sale', id, { total });
    return { sale } as T;
  }

  const saleStatusMatch = path.match(/^\/api\/sales\/(\d+)\/status$/);
  if (method === 'POST' && saleStatusMatch) {
    const id = toNum(saleStatusMatch[1]);
    const status = String(payload.status ?? 'returned');
    const sRef = doc(firestoreDb, 'sales', String(id));
    const snap = await getDoc(sRef);
    if (!snap.exists()) throw asErr('الفاتورة غير موجودة.', 404);
    const sale = snap.data();
    if (sale.status === 'completed' && (status === 'returned' || status === 'cancelled')) {
      for (const it of Array.isArray(sale.items) ? sale.items : []) {
        if (!it.productId) continue;
        const pRef = doc(firestoreDb, 'products', String(it.productId));
        const pSnap = await getDoc(pRef);
        if (pSnap.exists()) {
          await updateDoc(pRef, {
            quantity: toNum(pSnap.data().quantity) + toNum(it.quantity),
            updatedAt: new Date().toISOString(),
          });
        }
      }
      if (sale.customerId && toNum(sale.remainingAmount) > 0) {
        const cRef = doc(firestoreDb, 'customers', String(sale.customerId));
        const cSnap = await getDoc(cRef);
        if (cSnap.exists()) {
          await updateDoc(cRef, {
            balanceDue: moneyStr(Math.max(0, toNum(cSnap.data().balanceDue) - toNum(sale.remainingAmount))),
          });
        }
      }
    }
    await updateDoc(sRef, { status });
    return { ok: true } as T;
  }

  // -------- PRINTING --------
  if (method === 'GET' && path === '/api/printing') {
    const rows = await getAllDocs('printing_services');
    return { services: rows.sort((a, b) => toNum(b.id) - toNum(a.id)) } as T;
  }

  if (method === 'POST' && path === '/api/printing') {
    const id = await nextId('printing_services');
    const qty = Math.max(1, Math.round(toNum(payload.quantity as number | string, 1)));
    const unitPrice = Math.max(0, toNum(payload.unitPrice as number | string));
    const unitCost = Math.max(0, toNum(payload.unitCost as number | string));
    const total = round2(qty * unitPrice);
    const profit = round2(total - qty * unitCost);
    const service = {
      id,
      serviceType: String(payload.serviceType ?? 'طباعة أوراق'),
      description: String(payload.description ?? ''),
      quantity: qty,
      unitPrice: moneyStr(unitPrice),
      unitCost: moneyStr(unitCost),
      total: moneyStr(total),
      profit: moneyStr(profit),
      employeeId: payload.employeeId ? toNum(payload.employeeId as number | string) : null,
      employeeName: String(payload.employeeName ?? ''),
      paymentMethod: String(payload.paymentMethod ?? 'cash'),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'printing_services', String(id)), service);
    return { service } as T;
  }

  const printDelMatch = path.match(/^\/api\/printing\/(\d+)$/);
  if (method === 'DELETE' && printDelMatch) {
    await deleteDoc(doc(firestoreDb, 'printing_services', String(toNum(printDelMatch[1]))));
    return { ok: true } as T;
  }

  // -------- REPAIRS --------
  if (method === 'GET' && path === '/api/repairs') {
    const rows = await getAllDocs('repairs');
    return { repairs: rows.sort((a, b) => toNum(b.id) - toNum(a.id)) } as T;
  }

  if (method === 'POST' && path === '/api/repairs') {
    const id = await nextId('repairs');
    const now = new Date().toISOString();
    const repair = {
      id,
      ticketNumber: `REP-${String(id).padStart(4, '0')}`,
      customerName: String(payload.customerName ?? '').trim(),
      customerPhone: String(payload.customerPhone ?? '').trim(),
      deviceType: String(payload.deviceType ?? '').trim(),
      deviceModel: String(payload.deviceModel ?? '').trim(),
      imei: String(payload.imei ?? '').trim(),
      issueDescription: String(payload.issueDescription ?? '').trim(),
      receivedCondition: String(payload.receivedCondition ?? '').trim(),
      accessoriesReceived: String(payload.accessoriesReceived ?? '').trim(),
      repairCost: moneyStr(toNum(payload.repairCost as number | string)),
      partsCost: moneyStr(toNum(payload.partsCost as number | string)),
      paidAmount: moneyStr(toNum(payload.paidAmount as number | string)),
      partsUsedJson: Array.isArray(payload.partsUsedJson) ? payload.partsUsedJson : [],
      technicianId: payload.technicianId ? toNum(payload.technicianId as number | string) : null,
      technicianName: String(payload.technicianName ?? ''),
      status: 'received',
      expectedDelivery: String(payload.expectedDelivery ?? ''),
      receivedAt: now,
      deliveredAt: null,
      notes: String(payload.notes ?? ''),
    };
    await setDoc(doc(firestoreDb, 'repairs', String(id)), repair);
    return { repair } as T;
  }

  const repairMatch = path.match(/^\/api\/repairs\/(\d+)$/);
  if (method === 'PUT' && repairMatch) {
    const id = toNum(repairMatch[1]);
    const ref = doc(firestoreDb, 'repairs', String(id));
    const snap = await getDoc(ref);
    if (!snap.exists()) throw asErr('إيصال الصيانة غير موجود.', 404);
    const status = String(payload.status ?? snap.data().status ?? 'received');
    const patch: Record<string, unknown> = { ...payload, status };
    if (status === 'delivered' && !snap.data().deliveredAt) {
      patch.deliveredAt = new Date().toISOString();
    }
    await updateDoc(ref, patch);
    return { repair: { ...snap.data(), ...patch } } as T;
  }

  // -------- EXPENSES --------
  if (method === 'GET' && path === '/api/expenses') {
    const rows = await getAllDocs('expenses');
    return {
      expenses: rows.sort((a, b) => String(b.expenseDate ?? '').localeCompare(String(a.expenseDate ?? '')) || toNum(b.id) - toNum(a.id)),
    } as T;
  }

  if (method === 'POST' && path === '/api/expenses') {
    const id = await nextId('expenses');
    const expense = {
      id,
      category: String(payload.category ?? 'المصروفات اليومية'),
      title: String(payload.title ?? '').trim(),
      amount: moneyStr(toNum(payload.amount as number | string)),
      expenseDate: String(payload.expenseDate ?? todayDateStr()),
      paymentMethod: String(payload.paymentMethod ?? 'cash'),
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'expenses', String(id)), expense);
    return { expense } as T;
  }

  const expDelMatch = path.match(/^\/api\/expenses\/(\d+)$/);
  if (method === 'DELETE' && expDelMatch) {
    await deleteDoc(doc(firestoreDb, 'expenses', String(toNum(expDelMatch[1]))));
    return { ok: true } as T;
  }

  // -------- WALLETS --------
  if (method === 'GET' && path === '/api/wallets/day') {
    return (await computeWalletDay(qp.get('date') ?? todayDateStr())) as T;
  }

  if (method === 'POST' && path === '/api/wallets/accounts') {
    const id = await nextId('wallet_accounts');
    const account = {
      id,
      name: String(payload.name ?? '').trim(),
      provider: String(payload.provider ?? 'vodafone_cash'),
      accountNumber: String(payload.accountNumber ?? '').trim(),
      isActive: true,
      sortOrder: id,
    };
    await setDoc(doc(firestoreDb, 'wallet_accounts', String(id)), account);
    return { account } as T;
  }

  const walletAccDelMatch = path.match(/^\/api\/wallets\/accounts\/(\d+)$/);
  if (method === 'DELETE' && walletAccDelMatch) {
    await deleteDoc(doc(firestoreDb, 'wallet_accounts', String(toNum(walletAccDelMatch[1]))));
    return { ok: true } as T;
  }

  if (method === 'PUT' && path === '/api/wallets/opening') {
    const walletId = toNum(payload.walletId as number | string);
    const businessDate = String(payload.businessDate ?? todayDateStr());
    const docId = `${walletId}_${businessDate}`;
    await setDoc(doc(firestoreDb, 'wallet_openings', docId), {
      walletId,
      businessDate,
      openingBalance: moneyStr(toNum(payload.openingBalance as number | string)),
      openingCashDrawer: moneyStr(toNum(payload.openingCashDrawer as number | string)),
      actualClosingBalance:
        payload.actualClosingBalance === null || payload.actualClosingBalance === undefined || payload.actualClosingBalance === ''
          ? null
          : moneyStr(toNum(payload.actualClosingBalance as number | string)),
      notes: String(payload.notes ?? ''),
    });
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/wallets/transactions') {
    const id = await nextId('wallet_transactions');
    const tx = {
      id,
      walletId: toNum(payload.walletId as number | string),
      businessDate: String(payload.businessDate ?? todayDateStr()),
      txType: String(payload.txType ?? 'send_to_customer'),
      amount: moneyStr(toNum(payload.amount as number | string)),
      fee: moneyStr(toNum(payload.fee as number | string)),
      counterparty: String(payload.counterparty ?? ''),
      employeeId: payload.employeeId ? toNum(payload.employeeId as number | string) : null,
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'wallet_transactions', String(id)), tx);
    return { transaction: tx } as T;
  }

  const walletTxDelMatch = path.match(/^\/api\/wallets\/transactions\/(\d+)$/);
  if (method === 'DELETE' && walletTxDelMatch) {
    await deleteDoc(doc(firestoreDb, 'wallet_transactions', String(toNum(walletTxDelMatch[1]))));
    return { ok: true } as T;
  }

  // -------- FAWRY --------
  if (method === 'GET' && path === '/api/fawry/day') {
    return (await computeFawryDay(qp.get('date') ?? todayDateStr())) as T;
  }

  if (method === 'PUT' && path === '/api/fawry/opening') {
    const businessDate = String(payload.businessDate ?? todayDateStr());
    await setDoc(doc(firestoreDb, 'fawry_openings', businessDate), {
      businessDate,
      openingBalance: moneyStr(toNum(payload.openingBalance as number | string)),
      actualClosingBalance:
        payload.actualClosingBalance === null || payload.actualClosingBalance === undefined || payload.actualClosingBalance === ''
          ? null
          : moneyStr(toNum(payload.actualClosingBalance as number | string)),
      notes: String(payload.notes ?? ''),
    });
    return { ok: true } as T;
  }

  if (method === 'POST' && path === '/api/fawry/transactions') {
    const id = await nextId('fawry_transactions');
    const tx = {
      id,
      businessDate: String(payload.businessDate ?? todayDateStr()),
      serviceType: String(payload.serviceType ?? 'mobile_balance'),
      provider: String(payload.provider ?? ''),
      customerRef: String(payload.customerRef ?? ''),
      amount: moneyStr(toNum(payload.amount as number | string)),
      fee: moneyStr(toNum(payload.fee as number | string)),
      employeeId: payload.employeeId ? toNum(payload.employeeId as number | string) : null,
      note: String(payload.note ?? ''),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(firestoreDb, 'fawry_transactions', String(id)), tx);
    return { transaction: tx } as T;
  }

  const fawryTxDelMatch = path.match(/^\/api\/fawry\/transactions\/(\d+)$/);
  if (method === 'DELETE' && fawryTxDelMatch) {
    await deleteDoc(doc(firestoreDb, 'fawry_transactions', String(toNum(fawryTxDelMatch[1]))));
    return { ok: true } as T;
  }

  // -------- ANALYTICS / REPORTS / DAILY CLOSURE --------
  if (method === 'GET' && path === '/api/dashboard') {
    const p = (qp.get('period') ?? 'month') as 'day' | 'week' | 'month';
    return (await computeDashboard(p)) as T;
  }

  if (method === 'GET' && path === '/api/reports/financial') {
    return (await computeFinancialReport(qp.get('month') ?? currentMonthStr())) as T;
  }

  if (method === 'GET' && path === '/api/reports/daily-closure') {
    return (await computeDailyClosureReport(qp.get('date') ?? todayDateStr())) as T;
  }

  if (method === 'GET' && path === '/api/daily-closures') {
    return (await computeMonthlyClosures(qp.get('month') ?? currentMonthStr())) as T;
  }

  if (method === 'POST' && path === '/api/daily-closures/close') {
    const user = await currentUser();
    const date = String(payload.date ?? todayDateStr());
    const allowEmpty = Boolean(payload.allowEmpty);
    const notes = String(payload.notes ?? '').trim();
    const report = await computeDailyClosureReport(date);

    const hasActivity =
      report.salesCount > 0 ||
      report.printingCount > 0 ||
      report.repairsCount > 0 ||
      report.expensesCount > 0 ||
      report.wallets.txCount > 0 ||
      report.fawry.txCount > 0;

    if (!hasActivity && !allowEmpty) {
      throw asErr('لا توجد مبيعات أو عمليات لتقفيلها في هذا اليوم.');
    }

    const id = await nextId('daily_closures');
    const now = new Date().toISOString();
    const closure = {
      id,
      businessDate: date,
      month: date.slice(0, 7),
      salesCount: report.salesCount,
      salesRevenue: moneyStr(report.salesRevenue),
      salesGrossProfit: moneyStr(report.salesGrossProfit),
      salesCommissions: moneyStr(report.salesCommissions),
      printingCount: report.printingCount,
      printingRevenue: moneyStr(report.printingRevenue),
      printingProfit: moneyStr(report.printingProfit),
      repairsCount: report.repairsCount,
      repairsRevenue: moneyStr(report.repairsRevenue),
      repairsProfit: moneyStr(report.repairsProfit),
      walletFees: moneyStr(report.wallets.totalFees),
      fawryFees: moneyStr(report.fawry.totalFees),
      expensesTotal: moneyStr(report.expensesTotal),
      grossRevenue: moneyStr(report.totals.grossRevenue),
      netProfit: moneyStr(report.totals.netProfit),
      expectedCash: moneyStr(report.totals.expectedStoreCash),
      detailsJson: {
        soldItemsSummary: report.soldItemsSummary,
        salesByPayment: report.salesByPayment,
        walletTxCount: report.wallets.txCount,
        fawryTxCount: report.fawry.txCount,
        expensesCount: report.expensesCount,
        notes,
      },
      closedByName: user?.displayName ?? user?.email ?? 'المدير',
      closedAt: now,
    };

    await setDoc(doc(firestoreDb, 'daily_closures', String(id)), closure);

    // Clear the day's live transactions so dashboard resets to 0 immediately
    const [salesDocs, printDocs, repairDocs, expDocs, walletDocs, fawryDocs] = await Promise.all([
      getAllDocs('sales'),
      getAllDocs('printing_services'),
      getAllDocs('repairs'),
      getAllDocs('expenses'),
      getAllDocs('wallet_transactions'),
      getAllDocs('fawry_transactions'),
    ]);

    await Promise.all([
      deleteDocsInChunks(
        'sales',
        salesDocs.filter((s) => isoDay(s.createdAt) === date).map((s) => String(s._docId)),
      ),
      deleteDocsInChunks(
        'printing_services',
        printDocs.filter((p) => isoDay(p.createdAt) === date).map((p) => String(p._docId)),
      ),
      deleteDocsInChunks(
        'repairs',
        repairDocs
          .filter((r) => r.status === 'delivered' && (isoDay(r.deliveredAt) === date || isoDay(r.receivedAt) === date))
          .map((r) => String(r._docId)),
      ),
      deleteDocsInChunks(
        'expenses',
        expDocs.filter((e) => String(e.expenseDate ?? '') === date || isoDay(e.createdAt) === date).map((e) => String(e._docId)),
      ),
      deleteDocsInChunks(
        'wallet_transactions',
        walletDocs.filter((w) => String(w.businessDate ?? '') === date).map((w) => String(w._docId)),
      ),
      deleteDocsInChunks(
        'fawry_transactions',
        fawryDocs.filter((f) => String(f.businessDate ?? '') === date).map((f) => String(f._docId)),
      ),
    ]);

    await logAuditClient(user, `تقفيل يوم ${date} وحفظ الأرباح`, 'daily_closure', id, {
      netProfit: report.totals.netProfit,
      grossRevenue: report.totals.grossRevenue,
    });

    return { closure, message: `تم تقفيل يوم ${date} وحفظ الأرباح في سجل الشهر وتصفير العداد بنجاح.` } as T;
  }

  const closureDelMatch = path.match(/^\/api\/daily-closures\/(\d+)$/);
  if (method === 'DELETE' && closureDelMatch) {
    await deleteDoc(doc(firestoreDb, 'daily_closures', String(toNum(closureDelMatch[1]))));
    return { ok: true } as T;
  }

  // -------- ADMIN RESET / CLEAR --------
  if (method === 'POST' && path === '/api/admin/clear-products') {
    const user = await currentUser();
    const [prods, purs, moves] = await Promise.all([
      getAllDocs('products'),
      getAllDocs('purchases'),
      getAllDocs('stock_movements'),
    ]);
    await Promise.all([
      deleteDocsInChunks('products', prods.map((d) => String(d._docId))),
      deleteDocsInChunks('purchases', purs.map((d) => String(d._docId))),
      deleteDocsInChunks('stock_movements', moves.map((d) => String(d._docId))),
    ]);
    await logAuditClient(user, 'حذف جميع المنتجات', 'admin', 'clear-products');
    return { ok: true, deleted: prods.length, message: 'تم حذف جميع المنتجات بنجاح.' } as T;
  }

  if (method === 'POST' && path === '/api/admin/reset-dashboard') {
    const user = await currentUser();
    const clearProducts = Boolean(payload.clearProducts);
    const clearArchive = payload.clearArchive !== false;

    const toClear = [
      'sales',
      'printing_services',
      'repairs',
      'expenses',
      'wallet_transactions',
      'fawry_transactions',
    ];
    if (clearArchive) toClear.push('daily_closures');
    if (clearProducts) toClear.push('products', 'purchases', 'stock_movements');

    await Promise.all(
      toClear.map(async (colName) => {
        const docs = await getAllDocs(colName);
        await deleteDocsInChunks(colName, docs.map((d) => String(d._docId)));
      }),
    );

    const [customers, suppliers] = await Promise.all([getAllDocs('customers'), getAllDocs('suppliers')]);
    const batch = writeBatch(firestoreDb);
    customers.forEach((c) => {
      batch.update(doc(firestoreDb, 'customers', String(c._docId)), {
        balanceDue: '0.00',
        totalPurchases: '0.00',
      });
    });
    suppliers.forEach((s) => {
      batch.update(doc(firestoreDb, 'suppliers', String(s._docId)), { balanceDue: '0.00' });
    });
    if (customers.length + suppliers.length > 0 && customers.length + suppliers.length <= 450) {
      await batch.commit();
    }

    const curSettings = await getOrCreateStoreSettings();
    await setDoc(doc(firestoreDb, 'store_settings', SETTINGS_DOC_ID), {
      ...curSettings,
      storeName: STORE_NAME_DEFAULT,
      updatedAt: new Date().toISOString(),
    });

    await logAuditClient(user, 'تصفير النظام ولوحة التحكم', 'admin', 'reset-dashboard', {
      clearProducts,
      clearArchive,
    });
    return { ok: true, message: 'تم تصفير النظام ولوحة التحكم بنجاح.' } as T;
  }

  throw asErr(`المسار غير مدعوم: ${method} ${path}`, 404);
}
