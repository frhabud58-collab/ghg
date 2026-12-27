import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { requireAuth } from './src/middleware/auth.ts';
import { ai } from './src/lib/gemini.ts';

dotenv.config();

async function fetchExternalJson(url: string, timeoutMs = 4500): Promise<Record<string, unknown> | null> {
  const parsed = new URL(url);
  const allowed = new Set(['world.openfoodfacts.org', 'api.upcitemdb.com']);
  if (parsed.protocol !== 'https:' || !allowed.has(parsed.hostname)) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'MobilePlusERP/1.0' },
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function guessCategory(text: string): string {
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

function safeImageUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT ?? 3000);
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, env: isProd ? 'production' : 'development', time: new Date().toISOString() });
  });

  // External barcode lookup proxy (SSRF-safe, avoids browser CORS)
  app.post('/api/barcode/external-lookup', requireAuth, async (req, res) => {
    try {
      const barcode = String(req.body?.barcode ?? '').trim().replace(/\s+/g, '');
      if (!barcode || !/^[A-Za-z0-9\-_]{3,64}$/.test(barcode)) {
        res.json({ found: false, sourcesChecked: [] });
        return;
      }

      const sourcesChecked: string[] = ['UPCitemdb'];
      const upcData = await fetchExternalJson(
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
          res.json({
            found: true,
            source: 'upcitemdb',
            sourcesChecked,
            suggestion: {
              name: title,
              brand,
              model,
              manufacturer: brand,
              category: guessCategory(`${title} ${desc} ${String(item.category ?? '')}`),
              description: desc.slice(0, 800),
              imageUrl: images.length > 0 ? safeImageUrl(String(images[0])) : '',
              specs: {
                color: item.color ? String(item.color) : undefined,
                manufacturer: brand || undefined,
              },
            },
          });
          return;
        }
      }

      sourcesChecked.push('Open Food Facts');
      const offData = await fetchExternalJson(
        `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`,
      );
      if (offData && offData.status === 1 && offData.product && typeof offData.product === 'object') {
        const p = offData.product as Record<string, unknown>;
        const name = String(p.product_name_ar ?? p.product_name ?? p.generic_name ?? '').trim();
        if (name) {
          const brand = String(p.brands ?? '').split(',')[0].trim();
          res.json({
            found: true,
            source: 'openfoodfacts',
            sourcesChecked,
            suggestion: {
              name,
              brand,
              model: '',
              manufacturer: String(p.manufacturing_places ?? brand ?? '').trim(),
              category: 'إكسسوارات أخرى',
              description: String(p.categories ?? '').trim(),
              imageUrl: safeImageUrl(String(p.image_front_url ?? p.image_url ?? '')),
              specs: {
                manufacturer: String(p.manufacturing_places ?? brand ?? '').trim() || undefined,
              },
            },
          });
          return;
        }
      }

      res.json({ found: false, sourcesChecked });
    } catch (err) {
      console.error('External barcode lookup error:', err);
      res.json({ found: false, sourcesChecked: [] });
    }
  });

  // Server-side Gemini product recognition
  app.post('/api/barcode/recognize', requireAuth, async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ على الخادم.' });
        return;
      }
      const imageBase64 = String(req.body?.imageBase64 ?? '');
      const mimeType = String(req.body?.mimeType ?? 'image/jpeg');
      const hintBarcode = String(req.body?.barcode ?? '').trim();
      const allowedMime = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
        ? mimeType
        : 'image/jpeg';
      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
      if (!cleanBase64 || cleanBase64.length > 8_000_000) {
        res.status(400).json({ error: 'الصورة غير صالحة أو حجمها كبير جداً.' });
        return;
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'أنت خبير تعرّف بصري على منتجات الموبايلات والإكسسوارات. افحص الصورة بدقة واقترح بيانات المنتج بالعربية الواضحة مع إبقاء اسم الماركة والموديل دقيقين.',
        input: [
          { type: 'image', mime_type: allowedMime, data: cleanBase64 },
          {
            type: 'text',
            text: `استخرج بيانات المنتج الظاهر في هذه الصورة (الاسم بالعربية، الماركة، الموديل، الشركة المصنعة، الوصف المختصر، المواصفات، وأي رقم باركود ظاهر). ${
              hintBarcode ? `رقم الباركود الممسوح: ${hintBarcode}` : ''
            } التصنيف من: موبايلات، جرابات، اسكرينات، شواحن، سماعات، كابلات، ساعات ذكية، باور بانك، قطع غيار، إكسسوارات أخرى.`,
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
        res.status(502).json({ error: 'لم يتمكن النظام من تحليل الصورة.' });
        return;
      }
      const parsed = JSON.parse(text) as Record<string, string>;
      const specs: Record<string, string> = {};
      if (parsed.color) specs.color = parsed.color;
      if (parsed.capacity) specs.capacity = parsed.capacity;
      if (parsed.power) specs.power = parsed.power;
      if (parsed.compatibility) specs.compatibility = parsed.compatibility;
      if (parsed.manufacturer) specs.manufacturer = parsed.manufacturer;

      res.json({
        name: parsed.name ?? '',
        brand: parsed.brand ?? '',
        model: parsed.model ?? '',
        manufacturer: parsed.manufacturer ?? '',
        category: parsed.category ?? 'إكسسوارات أخرى',
        description: parsed.description ?? '',
        detectedBarcode: (hintBarcode || parsed.detectedBarcode || '').trim(),
        specs,
      });
    } catch (err) {
      console.error('POST /api/barcode/recognize error:', err);
      res.status(500).json({ error: 'تعذر تحليل صورة المنتج بالذكاء الاصطناعي.' });
    }
  });

  // Server-side Gemini fast barcode OCR
  app.post('/api/barcode/ai-read', requireAuth, async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'مفتاح Gemini API غير مهيأ على الخادم.' });
        return;
      }
      const imageBase64 = String(req.body?.imageBase64 ?? '');
      const mimeType = String(req.body?.mimeType ?? 'image/jpeg');
      const allowedMime = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)
        ? mimeType
        : 'image/jpeg';
      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
      if (!cleanBase64 || cleanBase64.length > 4_000_000) {
        res.json({ found: false, barcode: '' });
        return;
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an ultra-fast barcode and QR OCR scanner. Return only the exact code string with no spaces. If none is clear, return found=false and barcode="".',
        input: [
          { type: 'image', mime_type: allowedMime, data: cleanBase64 },
          { type: 'text', text: 'Read the primary barcode number in this image right now.' },
        ],
        generation_config: { thinking_level: 'minimal' },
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
      if (!text) {
        res.json({ found: false, barcode: '' });
        return;
      }
      const parsed = JSON.parse(text) as { found?: boolean; barcode?: string };
      const rawCode = String(parsed.barcode ?? '')
        .trim()
        .replace(/\s+/g, '')
        .replace(/[^A-Za-z0-9\-_]/g, '');

      if (!parsed.found || rawCode.length < 4 || rawCode.length > 64) {
        res.json({ found: false, barcode: '' });
        return;
      }
      res.json({ found: true, barcode: rawCode });
    } catch (err) {
      console.error('POST /api/barcode/ai-read error:', err);
      res.json({ found: false, barcode: '' });
    }
  });

  // -------- Talabat / Mido Phone Importer Helpers --------
  const ALLOWED_CATS = [
    'موبايلات',
    'جرابات',
    'اسكرينات',
    'شواحن',
    'سماعات',
    'كابلات',
    'ساعات ذكية',
    'باور بانك',
    'قطع غيار',
    'إكسسوارات أخرى',
  ];

  interface ExtractedProduct {
    name: string;
    brand: string;
    category: string;
    description: string;
    salePrice: number;
    imageUrl: string;
  }

  function normalizeCategory(raw: string, fallbackText = ''): string {
    const t = String(raw ?? '').trim();
    if (ALLOWED_CATS.includes(t)) return t;
    return guessCategory(`${t} ${fallbackText}`);
  }

  function extractProductsFromJsonTree(node: unknown, inheritedCategory = '', out: ExtractedProduct[] = [], seen = new Set<string>()): ExtractedProduct[] {
    if (!node || out.length >= 300) return out;
    if (Array.isArray(node)) {
      for (const item of node) {
        extractProductsFromJsonTree(item, inheritedCategory, out, seen);
      }
      return out;
    }
    if (typeof node !== 'object') return out;
    const obj = node as Record<string, unknown>;

    // Track section/category headings when descending through menu trees
    let curCat = inheritedCategory;
    if (
      typeof obj.name === 'string' &&
      (Array.isArray(obj.items) || Array.isArray(obj.products) || Array.isArray(obj.menuItems))
    ) {
      curCat = obj.name.trim();
    } else if (typeof obj.categoryName === 'string' && obj.categoryName.trim()) {
      curCat = obj.categoryName.trim();
    } else if (typeof obj.sectionName === 'string' && obj.sectionName.trim()) {
      curCat = obj.sectionName.trim();
    }

    // Detect leaf product object (name + positive numeric price)
    const rawName =
      typeof obj.name === 'string'
        ? obj.name
        : typeof obj.title === 'string'
          ? obj.title
          : '';
    const hasChildItems = Array.isArray(obj.items) || Array.isArray(obj.products) || Array.isArray(obj.menuItems);
    const rawPrice =
      obj.price ??
      (obj.offers && typeof obj.offers === 'object' ? (obj.offers as Record<string, unknown>).price : undefined) ??
      obj.originalPrice ??
      obj.discountedPrice;
    const priceNum = Number(rawPrice);

    if (!hasChildItems && rawName.trim().length >= 3 && rawName.trim().length <= 160 && Number.isFinite(priceNum) && priceNum > 0 && priceNum < 500000) {
      const cleanName = rawName.trim();
      const key = `${cleanName.toLowerCase()}__${priceNum}`;
      if (!seen.has(key)) {
        seen.add(key);
        const desc = typeof obj.description === 'string' ? obj.description.trim().slice(0, 400) : '';
        const imgRaw =
          typeof obj.image === 'string'
            ? obj.image
            : typeof obj.imageUrl === 'string'
              ? obj.imageUrl
              : typeof obj.img === 'string'
                ? obj.img
                : '';
        out.push({
          name: cleanName,
          brand: typeof obj.brand === 'string' ? obj.brand.trim().slice(0, 60) : '',
          category: normalizeCategory(curCat, `${cleanName} ${desc}`),
          description: desc,
          salePrice: Math.round(priceNum * 100) / 100,
          imageUrl: safeImageUrl(imgRaw),
        });
      }
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') {
        extractProductsFromJsonTree(val, curCat, out, seen);
      }
    }
    return out;
  }

  async function extractSingleChunkWithAi(
    chunkText: string,
    images: { base64: string; mimeType: string }[] = [],
  ): Promise<ExtractedProduct[]> {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('مفتاح Gemini API غير مهيأ على الخادم.');
    }
    const contentParts: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mime_type: string; data: string }
    > = [];

    for (const img of images.slice(0, 5)) {
      const clean = img.base64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
      if (!clean || clean.length > 6_000_000) continue;
      const mime = ['image/jpeg', 'image/png', 'image/webp'].includes(img.mimeType)
        ? img.mimeType
        : 'image/jpeg';
      contentParts.push({ type: 'image', mime_type: mime, data: clean });
    }

    const promptText =
      `استخرج فقط المنتجات الحقيقية الظاهرة في ${images.length > 0 ? 'الصورة/الصور' : 'النص'} من متجر طلبات (مثل ميدو فون).\n` +
      `استخرج كل منتج بدون تخطي أي صنف.\n` +
      `لكل منتج استخرج: name (الاسم كما هو)، salePrice (السعر رقم فقط بدون ج.م أو EGP، ولو غير واضح ضعه 0)، brand (الماركة إن وجدت وإلا "")، description (وصف مختصر إن وجد وإلا "")، category (اختر الأقرب فقط من: ${ALLOWED_CATS.join('، ')}).\n` +
      `ممنوع اختراع أي منتجات غير موجودة في البيانات المرفقة.\n` +
      (chunkText.trim() ? `\n--- النص المنسوخ ---\n${chunkText}` : '');

    contentParts.push({ type: 'text', text: promptText });

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'أنت محلل قوائم منتجات لمتاجر الموبايلات والإكسسوارات على تطبيق طلبات. ترجع JSON دقيق فيه كل المنتجات الحقيقية الموجودة في النص/الصور فقط بدون أي اختراع أو حذف.',
      input: contentParts,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            products: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  brand: { type: 'string' },
                  category: { type: 'string' },
                  description: { type: 'string' },
                  salePrice: { type: 'number' },
                },
                required: ['name', 'category', 'salePrice'],
              },
            },
          },
          required: ['products'],
        },
      },
    });

    const outText = interaction.output_text?.trim();
    if (!outText) return [];
    const parsed = JSON.parse(outText) as { products?: Array<Record<string, unknown>> };
    const list = Array.isArray(parsed.products) ? parsed.products : [];
    const results: ExtractedProduct[] = [];
    for (const row of list) {
      const name = String(row.name ?? '').trim().slice(0, 160);
      if (name.length < 2) continue;
      const price = Number(row.salePrice ?? 0);
      results.push({
        name,
        brand: String(row.brand ?? '').trim().slice(0, 60),
        category: normalizeCategory(String(row.category ?? ''), name),
        description: String(row.description ?? '').trim().slice(0, 400),
        salePrice: Number.isFinite(price) && price >= 0 ? Math.round(price * 100) / 100 : 0,
        imageUrl: '',
      });
    }
    return results;
  }

  async function extractProductsWithAi(
    rawText: string,
    images: { base64: string; mimeType: string }[] = [],
  ): Promise<ExtractedProduct[]> {
    const dedup = new Set<string>();
    const results: ExtractedProduct[] = [];
    const pushUnique = (items: ExtractedProduct[]) => {
      for (const item of items) {
        const key = item.name.toLowerCase();
        if (dedup.has(key)) continue;
        dedup.add(key);
        results.push(item);
      }
    };

    if (images.length > 0 || rawText.length <= 20000) {
      pushUnique(await extractSingleChunkWithAi(rawText.slice(0, 22000), images));
      return results;
    }

    // Split large full-page copy into overlapping chunks (up to ~100,000 chars / 6 chunks)
    const clean = rawText.slice(0, 100000);
    const chunkSize = 18000;
    const overlap = 1200;
    for (let start = 0; start < clean.length; start += chunkSize - overlap) {
      const chunk = clean.slice(start, start + chunkSize);
      if (chunk.trim().length < 20) continue;
      pushUnique(await extractSingleChunkWithAi(chunk));
      if (start + chunkSize >= clean.length) break;
    }
    return results;
  }

  // Attempt live fetch from a Talabat store URL (SSRF-safe: strictly talabat.com HTTPS)
  app.post('/api/import/talabat', requireAuth, async (req, res) => {
    try {
      const rawUrl = String(req.body?.url ?? '').trim();
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).json({ ok: false, error: 'رابط متجر طلبات غير صحيح. انسخ الرابط كاملاً من المتصفح.' });
        return;
      }
      const host = parsed.hostname.toLowerCase();
      const allowedHost = host === 'talabat.com' || host === 'www.talabat.com';
      if (parsed.protocol !== 'https:' || !allowedHost) {
        res.status(400).json({
          ok: false,
          error: 'يجب أن يبدأ الرابط بـ https://www.talabat.com فقط.',
        });
        return;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let html = '';
      let status = 0;
      try {
        const resp = await fetch(parsed.toString(), {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ar-EG,ar;q=0.9,en-US;q=0.8,en;q=0.7',
          },
        });
        status = resp.status;
        if (resp.ok) {
          html = await resp.text();
        }
      } catch {
        status = 0;
      } finally {
        clearTimeout(timer);
      }

      if (!html || status === 403 || status === 429 || status === 503 || /cf-challenge|Access Denied|Attention Required/i.test(html)) {
        res.json({
          ok: false,
          blocked: true,
          error:
            'موقع طلبات يمنع السحب التلقائي من الخادم (حماية Cloudflare). استخدم تبويب «لصق نص الصفحة» أو «رفع سكرين شوت من طلبات» لاستيراد كل منتجات ميدو فون في ثوانٍ!',
        });
        return;
      }

      const extracted: ExtractedProduct[] = [];
      const seen = new Set<string>();

      // 1) Try __NEXT_DATA__ JSON
      const nextDataMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (nextDataMatch?.[1]) {
        try {
          const json = JSON.parse(nextDataMatch[1]);
          extractProductsFromJsonTree(json, '', extracted, seen);
        } catch {
          // ignore malformed JSON
        }
      }

      // 2) Try JSON-LD blocks
      if (extracted.length === 0) {
        const ldMatches = html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi);
        for (const m of ldMatches) {
          try {
            const json = JSON.parse(m[1]);
            extractProductsFromJsonTree(json, '', extracted, seen);
          } catch {
            // ignore
          }
        }
      }

      // 3) Fallback: strip HTML tags and extract via Gemini if text exists
      if (extracted.length === 0) {
        const plainText = html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (plainText.length >= 200 && process.env.GEMINI_API_KEY) {
          const aiItems = await extractProductsWithAi(plainText);
          extracted.push(...aiItems);
        }
      }

      if (extracted.length === 0) {
        res.json({
          ok: false,
          blocked: true,
          error:
            'تم فتح الرابط لكن لم تظهر قائمة المنتجات تلقائياً (طلبات يحمّلها عبر الجافاسكربت/الحماية). استخدم «لصق نص الصفحة» أو «رفع سكرين شوت» لاستيراد كل المنتجات فوراً.',
        });
        return;
      }

      res.json({ ok: true, products: extracted, count: extracted.length });
    } catch (err) {
      console.error('POST /api/import/talabat error:', err);
      res.status(500).json({ ok: false, error: 'تعذر جلب البيانات من رابط طلبات.' });
    }
  });

  // Extract real products from pasted Talabat page text or uploaded screenshots (AI-powered)
  app.post('/api/import/parse-menu', requireAuth, async (req, res) => {
    try {
      const rawText = String(req.body?.rawText ?? '').trim();
      const rawImages = Array.isArray(req.body?.images) ? req.body.images : [];
      const images = rawImages
        .filter((i: unknown) => i && typeof i === 'object' && typeof (i as { base64?: unknown }).base64 === 'string')
        .map((i: { base64: string; mimeType?: string }) => ({
          base64: i.base64,
          mimeType: String(i.mimeType ?? 'image/jpeg'),
        }))
        .slice(0, 5);

      if (!rawText && images.length === 0) {
        res.status(400).json({ ok: false, error: 'الصق نص قائمة المنتجات أو ارفع صورة/سكرين شوت من تطبيق طلبات أولاً.' });
        return;
      }

      const products = await extractProductsWithAi(rawText, images);
      if (products.length === 0) {
        res.json({
          ok: false,
          error: 'لم يتم العثور على منتجات واضحة في النص أو الصور. تأكد أن أسماء المنتجات وأسعارها ظاهرة بوضوح.',
        });
        return;
      }
      res.json({ ok: true, products, count: products.length });
    } catch (err) {
      console.error('POST /api/import/parse-menu error:', err);
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحليل المنتجات بالذكاء الاصطناعي.',
      });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    app.use('/@vite/client', (req, res, next) => {
      req.headers['accept-encoding'] = 'identity';
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
      res.setHeader('cache-control', 'no-store');
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      const chunks: Buffer[] = [];

      res.write = ((chunk: unknown) => {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      }) as typeof res.write;

      res.end = ((chunk?: unknown) => {
        if (chunk !== undefined && chunk !== null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const body = Buffer.concat(chunks).toString('utf8');
        const patched = body.replace(
          /transport\.connect\(createHMRHandler\(handleMessage\)\);/g,
          '/* HMR WebSocket disabled in preview */',
        );
        res.write = origWrite;
        res.end = origEnd;
        const out = Buffer.from(patched, 'utf8');
        res.removeHeader('content-encoding');
        res.removeHeader('etag');
        res.setHeader('content-length', String(out.byteLength));
        return origEnd(out);
      }) as typeof res.end;

      next();
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(import.meta.dirname, 'dist');
    const indexHtml = path.join(distPath, 'index.html');

    if (!fs.existsSync(indexHtml)) {
      throw new Error('ملفات البناء غير موجودة في dist/. يرجى تشغيل npm run build أولاً.');
    }

    app.use('/assets', express.static(path.join(distPath, 'assets'), { maxAge: '1y', immutable: true }));
    app.use(express.static(distPath, { maxAge: '1h', index: false }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'صيغة البيانات المرسلة (JSON) غير صحيحة.' });
      return;
    }
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'حجم البيانات المرسلة كبير جداً.' });
      return;
    }
    console.error('Unhandled server error:', err);
    res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
      error: 'حدث خطأ غير متوقع في الخادم.',
    });
  });

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Mobile Mido ERP server running on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
