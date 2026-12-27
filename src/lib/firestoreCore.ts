import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  setDoc,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';
import { auth, enableNetwork, firestoreDb, handleFirestoreError, OperationType } from './firebase.ts';
import { DEFAULT_PERMISSIONS_BY_ROLE, PRODUCT_CATEGORIES } from '../shared/constants.ts';
import type { AuthUser, StoreSettings } from '../types/erp.ts';
import type { UserRole } from '../db/schema.ts';

export const STORE_NAME_DEFAULT = 'موبايل ميدو العبور';
export const SETTINGS_DOC_ID = 'main';

export const BOOTSTRAPPED_OWNERS = new Set([
  'frhabud58@gmail.com',
  'frhoo7644@gmail.com',
  'oxford123y@gmail.com',
]);

export function toNum(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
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

export function safeDocId(raw: string | number): string {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'doc';
}

export function generateBarcodeEAN13(): string {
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

export function isSafeImageUrl(raw: string | undefined | null): string {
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

export async function nextId(counterName: string): Promise<number> {
  const path = `counters/${counterName}`;
  const ref = doc(firestoreDb, 'counters', safeDocId(counterName));
  try {
    return await runTransaction(firestoreDb, async (tx) => {
      const snap = await tx.get(ref);
      const current = snap.exists() ? Number(snap.data().value ?? 0) : 0;
      const next = current + 1;
      tx.set(ref, { value: next });
      return next;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function getAllDocs<T = DocumentData>(colName: string): Promise<T[]> {
  try {
    const snap = await getDocs(collection(firestoreDb, colName));
    return snap.docs.map((d) => ({ ...d.data(), _docId: d.id }) as unknown as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colName);
  }
}

export async function deleteDocsInChunks(colName: string, docIds: string[]): Promise<void> {
  if (docIds.length === 0) return;
  const CHUNK = 400;
  for (let i = 0; i < docIds.length; i += CHUNK) {
    const batch = writeBatch(firestoreDb);
    const slice = docIds.slice(i, i + CHUNK);
    for (const id of slice) {
      batch.delete(doc(firestoreDb, colName, id));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, colName);
    }
  }
}

export async function logAuditClient(
  user: AuthUser | null,
  action: string,
  entityType: string,
  entityId: string | number,
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    const id = await nextId('audit_logs');
    await setDoc(doc(firestoreDb, 'audit_logs', String(id)), {
      id,
      userId: user?.id ?? null,
      userEmail: user?.email ?? auth.currentUser?.email ?? '',
      action: action.slice(0, 150),
      entityType: entityType.slice(0, 70),
      entityId: String(entityId).slice(0, 70),
      detailsJson: details,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Non-blocking audit logging
  }
}

export async function getOrCreateAuthUser(): Promise<AuthUser> {
  await auth.authStateReady();
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('يجب تسجيل الدخول أولاً.');
  }
  const ref = doc(firestoreDb, 'users', fbUser.uid);
  const email = (fbUser.email ?? '').toLowerCase();
  let activeOp: OperationType = OperationType.GET;
  try {
    let snap;
    try {
      snap = await getDoc(ref);
    } catch (readErr) {
      const msg = readErr instanceof Error ? readErr.message : String(readErr ?? '');
      if (/client is offline|unavailable|network/i.test(msg)) {
        await enableNetwork(firestoreDb).catch(() => {});
        await new Promise((r) => setTimeout(r, 600));
        snap = await getDoc(ref);
      } else {
        throw readErr;
      }
    }
    activeOp = OperationType.WRITE;
    if (snap.exists()) {
      const data = snap.data();
      const storedRole = (data.role as UserRole) || 'cashier';
      const isBootstrapped = BOOTSTRAPPED_OWNERS.has(email);
      const effectiveRole: UserRole = isBootstrapped ? 'owner' : storedRole;
      const effectivePerms =
        isBootstrapped
          ? DEFAULT_PERMISSIONS_BY_ROLE.owner
          : data.permissionsJson && typeof data.permissionsJson === 'object'
            ? data.permissionsJson
            : DEFAULT_PERMISSIONS_BY_ROLE[effectiveRole];

      if (isBootstrapped && (storedRole !== 'owner' || data.isActive === false)) {
        await setDoc(
          ref,
          {
            role: 'owner',
            permissionsJson: DEFAULT_PERMISSIONS_BY_ROLE.owner,
            isActive: true,
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
      }

      const userObj: AuthUser = {
        id: Number(data.id ?? 1),
        uid: fbUser.uid,
        email: String(data.email ?? fbUser.email ?? ''),
        displayName: String(data.displayName ?? fbUser.displayName ?? email.split('@')[0] ?? 'مستخدم'),
        photoUrl: data.photoUrl ? String(data.photoUrl) : fbUser.photoURL ?? null,
        role: effectiveRole,
        employeeId: data.employeeId ? Number(data.employeeId) : null,
        permissionsJson: effectivePerms,
        isActive: isBootstrapped ? true : data.isActive !== false,
      };
      if (!userObj.isActive) {
        throw new Error('تم تعطيل هذا الحساب من قبل المدير الرئيسي.');
      }
      return userObj;
    }

    const isOwner = BOOTSTRAPPED_OWNERS.has(email);
    const role: UserRole = isOwner ? 'owner' : 'cashier';
    const now = new Date().toISOString();
    const numericId = Date.now() % 1_000_000;
    const payload = {
      id: numericId,
      uid: fbUser.uid,
      email: fbUser.email ?? '',
      displayName: fbUser.displayName ?? email.split('@')[0] ?? 'مستخدم',
      photoUrl: fbUser.photoURL ?? '',
      role,
      employeeId: null,
      permissionsJson: DEFAULT_PERMISSIONS_BY_ROLE[role],
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await setDoc(ref, payload);
    return { ...payload, photoUrl: payload.photoUrl || null };
  } catch (err) {
    if (err instanceof Error && err.message.includes('تعطيل')) throw err;
    handleFirestoreError(err, activeOp, `users/${fbUser.uid}`);
  }
}

export function defaultSettings(): StoreSettings {
  return {
    id: 1,
    storeName: STORE_NAME_DEFAULT,
    storePhone: '01000000000',
    storeAddress: 'العبور - الشارع الرئيسي',
    currency: 'ج.م',
    receiptFooter: 'شكراً لتعاملكم مع موبايل ميدو العبور — الضمان سارٍ بإيصال الفاتورة',
    defaultLabelSize: '50x30',
    taxRate: '0',
  };
}

export async function getOrCreateStoreSettings(): Promise<StoreSettings> {
  const ref = doc(firestoreDb, 'store_settings', SETTINGS_DOC_ID);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        id: 1,
        storeName: String(d.storeName ?? '').trim() || STORE_NAME_DEFAULT,
        storePhone: String(d.storePhone ?? ''),
        storeAddress: String(d.storeAddress ?? ''),
        currency: String(d.currency ?? 'ج.م') || 'ج.م',
        receiptFooter: String(d.receiptFooter ?? ''),
        defaultLabelSize: String(d.defaultLabelSize ?? '50x30'),
        taxRate: String(d.taxRate ?? '0'),
      };
    }
    const base = defaultSettings();
    try {
      await setDoc(ref, { ...base, updatedAt: new Date().toISOString() });
    } catch {
      // Non-owners can still read default settings cleanly
    }
    return base;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `store_settings/${SETTINGS_DOC_ID}`);
  }
}

export async function ensureDefaultCategories() {
  const existing = await getAllDocs('categories');
  if (existing.length > 0) {
    return existing.sort((a, b) => toNum(a.sortOrder) - toNum(b.sortOrder));
  }
  const batch = writeBatch(firestoreDb);
  const created: Record<string, unknown>[] = [];
  PRODUCT_CATEGORIES.forEach((c, idx) => {
    const item = {
      id: idx + 1,
      nameAr: c.nameAr,
      nameEn: c.slug,
      slug: c.slug,
      colorHex: c.colorHex,
      sortOrder: idx + 1,
    };
    batch.set(doc(firestoreDb, 'categories', c.slug), item);
    created.push(item);
  });
  try {
    await batch.commit();
  } catch {
    // ignore if non-writable
  }
  return created;
}

export const STARTER_PRODUCTS = [
  {
    name: 'سامسونج Galaxy A55 5G 256GB',
    brand: 'Samsung',
    model: 'SM-A556E',
    category: 'موبايلات',
    description: 'شاشة Super AMOLED 120Hz، كاميرا 50MP، بطارية 5000mAh، ضمان محلي.',
    imageUrl: '/src/assets/images/prod_smartphone_1798284606273.jpg',
    costPrice: 17500,
    salePrice: 19900,
    wholesalePrice: 18900,
    quantity: 6,
    minStock: 2,
    barcode: '8806095450011',
    sku: 'SAM-A55-256',
    storageLocation: 'فاترينة A1',
    specsJson: { capacity: '256GB / 8GB RAM', color: 'كحلي' },
  },
  {
    name: 'شاحن Anker 65W GaN سريع',
    brand: 'Anker',
    model: 'A2663',
    category: 'شواحن',
    description: 'شاحن حائط بتقنية GaN منفذين USB-C ومنفذ USB-A مع حماية حرارية.',
    imageUrl: '/src/assets/images/prod_charger_1798284606423.jpg',
    costPrice: 1150,
    salePrice: 1450,
    wholesalePrice: 1320,
    quantity: 14,
    minStock: 4,
    barcode: '0194644088019',
    sku: 'ANK-65W-GAN',
    storageLocation: 'رف B2',
    specsJson: { power: '65W PD', color: 'أسود' },
  },
  {
    name: 'سماعة بلوتوث لاسلكية ANC Pro',
    brand: 'SoundCore',
    model: 'R50i NC',
    category: 'سماعات',
    description: 'عزل ضوضاء نشط، بطارية حتى 36 ساعة مع العلبة، مقاومة للماء IPX5.',
    imageUrl: '/src/assets/images/prod_earbuds_1798284604117.jpg',
    costPrice: 820,
    salePrice: 1150,
    wholesalePrice: 990,
    quantity: 18,
    minStock: 5,
    barcode: '0194644150228',
    sku: 'SC-R50INC',
    storageLocation: 'رف C1',
    specsJson: { color: 'أسود', compatibility: 'Bluetooth 5.3' },
  },
  {
    name: 'باور بانك 20000mAh شحن سريع 22.5W',
    brand: 'Anker',
    model: 'Zolo 20K',
    category: 'باور بانك',
    description: 'سعة كبيرة تكفي 4 شحنات مع شاشة رقمية لنسبة البطارية.',
    imageUrl: '/src/assets/images/prod_powerbank_1798284605616.jpg',
    costPrice: 1350,
    salePrice: 1750,
    wholesalePrice: 1580,
    quantity: 10,
    minStock: 3,
    barcode: '0194644123451',
    sku: 'PB-20K-22W',
    storageLocation: 'رف B4',
    specsJson: { capacity: '20000mAh', power: '22.5W' },
  },
  {
    name: 'جراب سيليكون أصلي MagSafe',
    brand: 'Apple',
    model: 'iPhone 15 Pro',
    category: 'جرابات',
    description: 'جراب مبطن من الداخل ببطانة ناعمة مع حلقة ماج سيف قوية.',
    imageUrl: '/src/assets/images/prod_case_1798284606583.jpg',
    costPrice: 180,
    salePrice: 320,
    wholesalePrice: 250,
    quantity: 30,
    minStock: 8,
    barcode: '6221000001501',
    sku: 'CASE-15P-MS',
    storageLocation: 'حامل D1',
    specsJson: { color: 'كحلي', compatibility: 'iPhone 15 Pro' },
  },
  {
    name: 'ساعة ذكية Watch Ultra Clone AMOLED',
    brand: 'HK',
    model: 'Ultra 9',
    category: 'ساعات ذكية',
    description: 'شاشة AMOLED عالية الوضوح، مكالمات بلوتوث، قياس نبض القلب.',
    imageUrl: '/src/assets/images/prod_smartwatch_1798284607179.jpg',
    costPrice: 950,
    salePrice: 1350,
    wholesalePrice: 1180,
    quantity: 8,
    minStock: 3,
    barcode: '6221000009004',
    sku: 'SW-HK-U9',
    storageLocation: 'فاترينة A3',
    specsJson: { color: 'تيتانيوم', compatibility: 'iOS / Android' },
  },
];
