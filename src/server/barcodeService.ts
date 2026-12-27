import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { barcodeRegistry, products, type ProductSpecs } from '../db/schema.ts';
import { ai } from '../lib/gemini.ts';
import { isSafeHttpUrl } from './helpers.ts';

export interface BarcodeLookupResult {
  foundInInventory: boolean;
  existingProduct?: typeof products.$inferSelect;
  foundInRegistry: boolean;
  source: 'local_inventory' | 'barcode_registry' | 'openfoodfacts' | 'upcitemdb' | 'gemini_vision' | 'not_found';
  barcode: string;
  suggestion: {
    name: string;
    brand: string;
    model: string;
    manufacturer: string;
    category: string;
    description: string;
    imageUrl: string;
    specs: ProductSpecs;
  };
  externalSourcesChecked: string[];
}

function guessCategoryFromText(text: string): string {
  const t = text.toLowerCase();
  if (/charger|adapter|gan|شاحن|power adapter/.test(t)) return 'شواحن';
  if (/cable|cord|usb-c|lightning|كابل|سلك/.test(t)) return 'كابلات';
  if (/power bank|portable charger|battery pack|باور بانك|مخزن طاقة/.test(t)) return 'باور بانك';
  if (/earbud|headphone|airpods|buds|headset|speaker|سماعة|سماعات/.test(t)) return 'سماعات';
  if (/watch|band|smartwatch|ساعة/.test(t)) return 'ساعات ذكية';
  if (/case|cover|shell|silicone|جراب|كفر/.test(t)) return 'جرابات';
  if (/screen|protector|tempered glass|glass|اسكرينة|شاشة حماية/.test(t)) return 'اسكرينات';
  if (/iphone|samsung|galaxy|xiaomi|redmi|oppo|realme|phone|smartphone|موبايل|هاتف/.test(t)) return 'موبايلات';
  if (/battery|lcd|flex|display|spare|بطارية|شاشة|قطعة غيار/.test(t)) return 'قطع غيار';
  return 'إكسسوارات أخرى';
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<Record<string, unknown> | null> {
  const parsed = new URL(url);
  // Strict allowlist to prevent SSRF
  const ALLOWED_HOSTS = new Set(['world.openfoodfacts.org', 'api.upcitemdb.com']);
  if (parsed.protocol !== 'https:' || !ALLOWED_HOSTS.has(parsed.hostname)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'MobilePlusERP/1.0',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function smartLookupBarcode(rawBarcode: string): Promise<BarcodeLookupResult> {
  const barcode = rawBarcode.trim().replace(/\s+/g, '');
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

  if (!barcode || !/^[A-Za-z0-9\-_]{3,64}$/.test(barcode)) {
    return {
      foundInInventory: false,
      foundInRegistry: false,
      source: 'not_found',
      barcode,
      suggestion: emptySuggestion,
      externalSourcesChecked: [],
    };
  }

  // 1. Check local inventory first (Duplicate prevention!)
  const existingProducts = await db
    .select()
    .from(products)
    .where(eq(products.barcode, barcode))
    .limit(1);

  if (existingProducts[0]) {
    const p = existingProducts[0];
    return {
      foundInInventory: true,
      existingProduct: p,
      foundInRegistry: true,
      source: 'local_inventory',
      barcode,
      suggestion: {
        name: p.name,
        brand: p.brand,
        model: p.model,
        manufacturer: p.specsJson?.manufacturer ?? p.brand,
        category: p.category,
        description: p.description,
        imageUrl: p.imageUrl,
        specs: p.specsJson ?? {},
      },
      externalSourcesChecked: ['المخزون المحلي'],
    };
  }

  // 2. Check cached barcode_registry (previously recognized!)
  const cached = await db
    .select()
    .from(barcodeRegistry)
    .where(eq(barcodeRegistry.barcode, barcode))
    .limit(1);

  if (cached[0] && cached[0].name) {
    const c = cached[0];
    return {
      foundInInventory: false,
      foundInRegistry: true,
      source: 'barcode_registry',
      barcode,
      suggestion: {
        name: c.name,
        brand: c.brand,
        model: c.model,
        manufacturer: c.manufacturer,
        category: c.category || 'إكسسوارات أخرى',
        description: c.description,
        imageUrl: isSafeHttpUrl(c.imageUrl),
        specs: c.specsJson ?? {},
      },
      externalSourcesChecked: ['ذاكرة الباركود المحلية'],
    };
  }

  const sourcesChecked: string[] = [];

  // 3. Query UPCitemdb trial API (electronics & retail UPC/EAN products)
  sourcesChecked.push('UPCitemdb');
  const upcData = await fetchJsonWithTimeout(
    `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`,
  );
  if (upcData && Array.isArray(upcData.items) && upcData.items.length > 0) {
    const item = upcData.items[0] as Record<string, unknown>;
    const title = String(item.title ?? '').trim();
    if (title) {
      const brand = String(item.brand ?? '').trim();
      const model = String(item.model ?? '').trim();
      const desc = String(item.description ?? '').trim();
      const images = Array.isArray(item.images) ? item.images : [];
      const firstImage = images.length > 0 ? isSafeHttpUrl(String(images[0])) : '';
      const category = guessCategoryFromText(`${title} ${desc} ${String(item.category ?? '')}`);
      const specs: ProductSpecs = {
        color: item.color ? String(item.color) : undefined,
        manufacturer: brand || undefined,
      };

      await db
        .insert(barcodeRegistry)
        .values({
          barcode,
          name: title,
          brand,
          model,
          manufacturer: brand,
          category,
          description: desc.slice(0, 800),
          specsJson: specs,
          imageUrl: firstImage,
          source: 'upcitemdb',
        })
        .onConflictDoUpdate({
          target: barcodeRegistry.barcode,
          set: {
            name: title,
            brand,
            model,
            description: desc.slice(0, 800),
            imageUrl: firstImage,
            category,
            specsJson: specs,
            source: 'upcitemdb',
            updatedAt: new Date(),
          },
        });

      return {
        foundInInventory: false,
        foundInRegistry: false,
        source: 'upcitemdb',
        barcode,
        suggestion: {
          name: title,
          brand,
          model,
          manufacturer: brand,
          category,
          description: desc.slice(0, 800),
          imageUrl: firstImage,
          specs,
        },
        externalSourcesChecked: sourcesChecked,
      };
    }
  }

  // 4. Query Open Food Facts (if applicable)
  sourcesChecked.push('Open Food Facts');
  const offData = await fetchJsonWithTimeout(
    `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`,
  );
  if (offData && offData.status === 1 && offData.product && typeof offData.product === 'object') {
    const p = offData.product as Record<string, unknown>;
    const name = String(p.product_name_ar ?? p.product_name ?? p.generic_name ?? '').trim();
    if (name) {
      const brand = String(p.brands ?? '').split(',')[0].trim();
      const imageUrl = isSafeHttpUrl(String(p.image_front_url ?? p.image_url ?? ''));
      const desc = String(p.categories ?? '').trim();
      const specs: ProductSpecs = {
        manufacturer: String(p.manufacturing_places ?? brand ?? '').trim() || undefined,
      };

      await db
        .insert(barcodeRegistry)
        .values({
          barcode,
          name,
          brand,
          model: '',
          manufacturer: specs.manufacturer ?? '',
          category: 'إكسسوارات أخرى',
          description: desc,
          specsJson: specs,
          imageUrl,
          source: 'openfoodfacts',
        })
        .onConflictDoUpdate({
          target: barcodeRegistry.barcode,
          set: {
            name,
            brand,
            description: desc,
            imageUrl,
            specsJson: specs,
            source: 'openfoodfacts',
            updatedAt: new Date(),
          },
        });

      return {
        foundInInventory: false,
        foundInRegistry: false,
        source: 'openfoodfacts',
        barcode,
        suggestion: {
          name,
          brand,
          model: '',
          manufacturer: specs.manufacturer ?? '',
          category: 'إكسسوارات أخرى',
          description: desc,
          imageUrl,
          specs,
        },
        externalSourcesChecked: sourcesChecked,
      };
    }
  }

  // Save barcode skeleton in registry so it's tracked even if not found externally
  await db
    .insert(barcodeRegistry)
    .values({ barcode, name: '', source: 'manual' })
    .onConflictDoNothing({ target: barcodeRegistry.barcode });

  return {
    foundInInventory: false,
    foundInRegistry: false,
    source: 'not_found',
    barcode,
    suggestion: emptySuggestion,
    externalSourcesChecked: sourcesChecked,
  };
}

export async function recognizeProductFromImage(
  imageBase64: string,
  mimeType: string,
  hintBarcode?: string,
): Promise<{
  name: string;
  brand: string;
  model: string;
  manufacturer: string;
  category: string;
  description: string;
  detectedBarcode: string;
  specs: ProductSpecs;
}> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('مفتاح Gemini API غير مهيأ على الخادم.');
  }

  const allowedMime = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
    ? mimeType
    : 'image/jpeg';

  const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleanBase64 || cleanBase64.length > 8_000_000) {
    throw new Error('الصورة غير صالحة أو حجمها كبير جداً (الحد الأقصى 6MB).');
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'أنت خبير تعرّف بصري على منتجات الموبايلات والإكسسوارات (شواحن، كابلات، جرابات، اسكرينات، سماعات، ساعات ذكية، باور بانك، قطع غيار). افحص الصورة بدقة واقترح بيانات المنتج بالعربية الواضحة مع إبقاء اسم الماركة والموديل دقيقين.',
    input: [
      {
        type: 'image',
        mime_type: allowedMime,
        data: cleanBase64,
      },
      {
        type: 'text',
        text: `استخرج بيانات المنتج الظاهر في هذه الصورة أو على العلبة (الاسم المقترح بالعربية، الماركة، الموديل، الشركة المصنعة، الوصف المختصر، المواصفات مثل القدرة/السعة/اللون/التوافق، وأي رقم باركود ظاهر). ${
          hintBarcode ? `رقم الباركود الممسوح: ${hintBarcode}` : ''
        } اختر التصنيف الأنسب من القائمة: موبايلات، جرابات، اسكرينات، شواحن، سماعات، كابلات، ساعات ذكية، باور بانك، قطع غيار، إكسسوارات أخرى.`,
      },
    ],
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          brand: { type: 'string' },
          model: { type: 'string' },
          manufacturer: { type: 'string' },
          category: { type: 'string' },
          description: { type: 'string' },
          detectedBarcode: { type: 'string' },
          color: { type: 'string' },
          capacity: { type: 'string' },
          power: { type: 'string' },
          compatibility: { type: 'string' },
        },
        required: ['name', 'brand', 'model', 'category', 'description'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('لم يتمكن النظام من تحليل الصورة.');
  }
  const parsed = JSON.parse(text) as Record<string, string>;
  const specs: ProductSpecs = {};
  if (parsed.color) specs.color = parsed.color;
  if (parsed.capacity) specs.capacity = parsed.capacity;
  if (parsed.power) specs.power = parsed.power;
  if (parsed.compatibility) specs.compatibility = parsed.compatibility;
  if (parsed.manufacturer) specs.manufacturer = parsed.manufacturer;

  const barcodeToCache = (hintBarcode || parsed.detectedBarcode || '').trim();
  if (barcodeToCache && parsed.name && /^[A-Za-z0-9\-_]{3,64}$/.test(barcodeToCache)) {
    await db
      .insert(barcodeRegistry)
      .values({
        barcode: barcodeToCache,
        name: parsed.name,
        brand: parsed.brand ?? '',
        model: parsed.model ?? '',
        manufacturer: parsed.manufacturer ?? '',
        category: parsed.category ?? 'إكسسوارات أخرى',
        description: parsed.description ?? '',
        specsJson: specs,
        imageUrl: '',
        source: 'gemini_vision',
      })
      .onConflictDoUpdate({
        target: barcodeRegistry.barcode,
        set: {
          name: parsed.name,
          brand: parsed.brand ?? '',
          model: parsed.model ?? '',
          manufacturer: parsed.manufacturer ?? '',
          category: parsed.category ?? 'إكسسوارات أخرى',
          description: parsed.description ?? '',
          specsJson: specs,
          source: 'gemini_vision',
          updatedAt: new Date(),
        },
      });
  }

  return {
    name: parsed.name ?? '',
    brand: parsed.brand ?? '',
    model: parsed.model ?? '',
    manufacturer: parsed.manufacturer ?? '',
    category: parsed.category ?? 'إكسسوارات أخرى',
    description: parsed.description ?? '',
    detectedBarcode: barcodeToCache,
    specs,
  };
}

export async function readBarcodeFastWithAI(
  imageBase64: string,
  mimeType = 'image/jpeg',
): Promise<{ found: boolean; barcode: string }> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('مفتاح Gemini API غير مهيأ على الخادم.');
  }

  const allowedMime = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
    ? mimeType
    : 'image/jpeg';

  const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleanBase64 || cleanBase64.length > 4_000_000) {
    throw new Error('الصورة غير صالحة أو حجمها كبير جداً.');
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are an ultra-fast barcode and QR OCR scanner. Look strictly for any barcode digits (EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39, IMEI/SN barcode) or QR code text visible in the image. Return only the exact code string with no spaces. If no clear barcode or code is visible, return found=false and barcode="".',
    input: [
      {
        type: 'image',
        mime_type: allowedMime,
        data: cleanBase64,
      },
      {
        type: 'text',
        text: 'Read the primary barcode number in this image right now.',
      },
    ],
    generation_config: {
      thinking_level: 'minimal',
    },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          found: { type: 'boolean' },
          barcode: { type: 'string' },
        },
        required: ['found', 'barcode'],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) return { found: false, barcode: '' };

  let parsed: { found?: boolean; barcode?: string };
  try {
    parsed = JSON.parse(text) as { found?: boolean; barcode?: string };
  } catch {
    return { found: false, barcode: '' };
  }

  const rawCode = String(parsed.barcode ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/[^A-Za-z0-9\-_]/g, '');

  if (!parsed.found || rawCode.length < 4 || rawCode.length > 64) {
    return { found: false, barcode: '' };
  }

  return { found: true, barcode: rawCode };
}

