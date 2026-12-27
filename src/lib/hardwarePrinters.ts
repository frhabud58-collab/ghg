import JsBarcode from 'jsbarcode';
import type { Product, Sale, StoreSettings } from '../types/erp.ts';
import { PAYMENT_METHOD_LABELS } from '../shared/constants.ts';
import { fmtDateTime, fmtMoney } from './api.ts';

export type PrinterTransport = 'system' | 'webusb' | 'serial';
export type ReceiptPaperWidth = '80mm' | '58mm';
export type LabelPaperSize = '40x25' | '50x30' | '60x40';
export type BarcodeProtocol = 'tspl' | 'escpos' | 'zpl';

export interface PrinterPrefs {
  receiptWidth: ReceiptPaperWidth;
  receiptTransport: PrinterTransport;
  autoPrintReceipt: boolean;
  labelSize: LabelPaperSize;
  barcodeTransport: PrinterTransport;
  barcodeProtocol: BarcodeProtocol;
  autoCutReceipt: boolean;
}

export const DEFAULT_PRINTER_PREFS: PrinterPrefs = {
  receiptWidth: '80mm',
  receiptTransport: 'system',
  autoPrintReceipt: false,
  labelSize: '50x30',
  barcodeTransport: 'system',
  barcodeProtocol: 'tspl',
  autoCutReceipt: true,
};

const PRINTER_PREFS_KEY = 'medo_obour_printer_prefs_v1';
const DEFAULT_STORE_NAME = 'موبايل ميدو العبور';

export function loadPrinterPrefs(): PrinterPrefs {
  try {
    const raw = window.localStorage.getItem(PRINTER_PREFS_KEY);
    if (!raw) return DEFAULT_PRINTER_PREFS;
    const p = JSON.parse(raw) as Partial<PrinterPrefs>;
    return {
      receiptWidth: p.receiptWidth === '58mm' ? '58mm' : '80mm',
      receiptTransport:
        p.receiptTransport === 'webusb' || p.receiptTransport === 'serial' ? p.receiptTransport : 'system',
      autoPrintReceipt: Boolean(p.autoPrintReceipt),
      labelSize:
        p.labelSize === '40x25' || p.labelSize === '60x40' ? p.labelSize : '50x30',
      barcodeTransport:
        p.barcodeTransport === 'webusb' || p.barcodeTransport === 'serial' ? p.barcodeTransport : 'system',
      barcodeProtocol:
        p.barcodeProtocol === 'escpos' || p.barcodeProtocol === 'zpl' ? p.barcodeProtocol : 'tspl',
      autoCutReceipt: typeof p.autoCutReceipt === 'boolean' ? p.autoCutReceipt : true,
    };
  } catch {
    return DEFAULT_PRINTER_PREFS;
  }
}

export function savePrinterPrefs(prefs: PrinterPrefs) {
  try {
    window.localStorage.setItem(PRINTER_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

// --- WebUSB & Web Serial Minimal Types ---
interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}
interface UsbAltInterfaceLike {
  alternateSetting: number;
  interfaceClass: number;
  endpoints: UsbEndpointLike[];
}
interface UsbInterfaceLike {
  interfaceNumber: number;
  alternates: UsbAltInterfaceLike[];
}
interface UsbDeviceLike {
  productName?: string;
  manufacturerName?: string;
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration: { interfaces: UsbInterfaceLike[] } | null;
  configurations?: { configurationValue: number; interfaces: UsbInterfaceLike[] }[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (n: number) => Promise<void>;
  claimInterface: (n: number) => Promise<void>;
  selectAlternateInterface?: (interfaceNumber: number, alternateSetting: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<unknown>;
}
interface SerialPortLike {
  writable: WritableStream<Uint8Array> | null;
  open: (opts: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

export interface PrinterDeviceHandle {
  kind: 'webusb' | 'serial';
  label: string;
  write: (bytes: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
}

const runtimeBlockedFeatures = new Set<'usb' | 'serial'>();

export function isRunningInIframe(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    return true;
  }
}

export function isFeatureBlockedByPolicy(feature: 'usb' | 'serial'): boolean {
  if (runtimeBlockedFeatures.has(feature)) return true;
  if (typeof document === 'undefined') return false;
  try {
    const doc = document as unknown as {
      permissionsPolicy?: { allowsFeature?: (name: string) => boolean };
      featurePolicy?: { allowsFeature?: (name: string) => boolean };
    };
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    if (policy && typeof policy.allowsFeature === 'function') {
      return !policy.allowsFeature(feature);
    }
  } catch {
    // ignore policy inspection errors
  }
  return false;
}

export function isWebUsbSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'usb' in navigator &&
    typeof (navigator as unknown as { usb?: { requestDevice?: unknown } }).usb?.requestDevice === 'function'
  );
}

export function isWebSerialSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serial' in navigator &&
    typeof (navigator as unknown as { serial?: { requestPort?: unknown } }).serial?.requestPort === 'function'
  );
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

let lastUsbDriverLock = false;
let lastUsbDiagnostic = '';

export function hasUsbDriverLockDetected(): boolean {
  return lastUsbDriverLock;
}

export function getLastUsbDiagnostic(): string {
  return lastUsbDiagnostic;
}

export function clearUsbDriverLockFlag(): void {
  lastUsbDriverLock = false;
  lastUsbDiagnostic = '';
}

function friendlyUsbError(err: unknown, feature: 'usb' | 'serial' = 'usb', context?: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (raw) {
    lastUsbDiagnostic = context ? `${context} | ${raw}` : raw;
  }
  if (/disallowed by permissions policy|permissions policy|feature.*not allowed/i.test(raw)) {
    runtimeBlockedFeatures.add(feature);
    return 'نافذة المعاينة المدمجة تمنع الربط المباشر بمنفذ USB. افتح النظام في تبويب مستقل لتفعيل الربط المباشر، أو استخدم «طباعة عبر تعريف الطابعة» أو «تحميل ملف الطباعة» — يعملان فوراً!';
  }
  if (/claimInterface|Unable to claim|Access denied|SecurityError/i.test(raw)) {
    lastUsbDriverLock = true;
    return 'النظام (Windows) لا يزال يمسك الطابعة بتعريفها الرسمي (usbprint) أو لم يتم فصل الكابل وإعادة فتح المتصفح بعد Zadig. راجع خطوات الحل الثابتة على الشاشة.';
  }
  if (/No device selected|No port selected|cancelled/i.test(raw)) {
    return raw;
  }
  if (/transferOut|disconnected|NetworkError|device was disconnected/i.test(raw)) {
    return 'انقطع الاتصال بكابل USB للطابعة. تأكد من توصيل الكابل وتشغيل الطابعة ثم أعد المحاولة.';
  }
  return raw || 'تعذر الاتصال بالطابعة.';
}

export async function requestUsbPrinter(kind: 'webusb' | 'serial', baudRate = 9600): Promise<PrinterDeviceHandle> {
  if (kind === 'webusb') {
    if (isFeatureBlockedByPolicy('usb')) {
      throw new Error(friendlyUsbError('disallowed by permissions policy', 'usb'));
    }
    const navUsb = (
      navigator as unknown as { usb?: { requestDevice: (opts: { filters: object[] }) => Promise<UsbDeviceLike> } }
    ).usb;
    if (!navUsb?.requestDevice) {
      throw new Error('المتصفح الحالي لا يدعم WebUSB. استخدم Chrome/Edge أو زر «طباعة عبر تعريف الطابعة».');
    }
    let device: UsbDeviceLike;
    try {
      device = await navUsb.requestDevice({ filters: [] });
    } catch (err) {
      throw new Error(friendlyUsbError(err, 'usb', 'requestDevice'));
    }

    const vidPid = `${device.vendorId.toString(16).toUpperCase().padStart(4, '0')}:${device.productId.toString(16).toUpperCase().padStart(4, '0')}`;
    const devLabel = [device.manufacturerName, device.productName].filter(Boolean).join(' ') || `USB ${vidPid}`;

    try {
      if (!device.opened) await device.open();
      if (!device.configuration) {
        const cfgVal = device.configurations?.[0]?.configurationValue ?? 1;
        await device.selectConfiguration(cfgVal);
      }
    } catch (err) {
      await device.close().catch(() => {});
      throw new Error(friendlyUsbError(err, 'usb', `open(${devLabel} / ${vidPid})`));
    }

    // Collect ALL candidate (configuration, interface, alt, endpoint) with an OUT endpoint across ALL configurations
    const allConfigs =
      device.configurations && device.configurations.length > 0
        ? device.configurations
        : device.configuration
          ? [{ configurationValue: 1, interfaces: device.configuration.interfaces }]
          : [];

    const candidates: {
      cfgVal: number;
      ifaceNum: number;
      altNum: number;
      epNum: number;
      ifaceClass: number;
      score: number;
    }[] = [];

    for (const cfg of allConfigs) {
      for (const iface of cfg.interfaces) {
        for (const alt of iface.alternates) {
          const bulkOut = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
          const anyOut = bulkOut ?? alt.endpoints.find((e) => e.direction === 'out');
          if (!anyOut) continue;
          const score = (alt.interfaceClass === 7 ? 10 : alt.interfaceClass === 255 ? 6 : 0) + (bulkOut ? 5 : 1);
          candidates.push({
            cfgVal: cfg.configurationValue,
            ifaceNum: iface.interfaceNumber,
            altNum: alt.alternateSetting ?? 0,
            epNum: anyOut.endpointNumber,
            ifaceClass: alt.interfaceClass,
            score,
          });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length === 0) {
      const summary =
        allConfigs
          .flatMap((c) =>
            c.interfaces.map((i) => {
              const alts = i.alternates
                .map((a) => `c${a.interfaceClass}[${a.endpoints.map((e) => e.direction).join(',') || 'none'}]`)
                .join('/');
              return `cfg${c.configurationValue}.if${i.interfaceNumber}:${alts}`;
            }),
          )
          .join(' ') || 'no-interfaces';
      lastUsbDiagnostic = `no-out(${devLabel} / ${vidPid} / ${summary})`;
      lastUsbDriverLock = true;
      await device.close().catch(() => {});
      throw new Error(
        `الجهاز الذي اخترته هو «${devLabel}» (${vidPid}) ولا يحتوي على منفذ طباعة (OUT). غالباً اخترت الماوس أو الكيبورد أو قارئ الباركود بالخطأ! اضغط «ربط WebUSB» مرة أخرى واختر اسم الطابعة (مثل Xprinter / TSC / 4BARCODE / Rongta / USB Printing).`,
      );
    }

    let claimed: (typeof candidates)[number] | null = null;
    let lastClaimErr: unknown = null;
    for (const cand of candidates) {
      try {
        await device.selectConfiguration(cand.cfgVal).catch(() => {});
        await device.claimInterface(cand.ifaceNum);
        if (cand.altNum !== 0 && device.selectAlternateInterface) {
          await device.selectAlternateInterface(cand.ifaceNum, cand.altNum).catch(() => {});
        }
        claimed = cand;
        break;
      } catch (err) {
        lastClaimErr = err;
      }
    }

    if (!claimed) {
      await device.close().catch(() => {});
      const tried = candidates.map((c) => `if${c.ifaceNum}(c${c.ifaceClass})`).join(',');
      throw new Error(friendlyUsbError(lastClaimErr, 'usb', `claim(${devLabel} / ${vidPid} / tried:${tried})`));
    }

    const bestEp = claimed.epNum;
    lastUsbDiagnostic = `connected: ${devLabel} (${vidPid}) if${claimed.ifaceNum}/ep${bestEp}/c${claimed.ifaceClass}`;
    const label = devLabel;

    return {
      kind: 'webusb',
      label,
      write: async (bytes: Uint8Array) => {
        try {
          const chunkSize = 2048;
          for (let i = 0; i < bytes.length; i += chunkSize) {
            const end = Math.min(bytes.length, i + chunkSize);
            const slice = new Uint8Array(bytes.subarray(i, end));
            await device.transferOut(bestEp, slice.buffer as ArrayBuffer);
            if (end < bytes.length) {
              await new Promise((r) => window.setTimeout(r, 10));
            }
          }
        } catch (err) {
          throw new Error(friendlyUsbError(err, 'usb'));
        }
      },
      close: async () => {
        await device.close().catch(() => {});
      },
    };
  }

  if (isFeatureBlockedByPolicy('serial')) {
    throw new Error(friendlyUsbError('disallowed by permissions policy', 'serial'));
  }
  const navSerial = (
    navigator as unknown as { serial?: { requestPort: () => Promise<SerialPortLike> } }
  ).serial;
  if (!navSerial?.requestPort) {
    throw new Error('المتصفح الحالي لا يدعم Web Serial. استخدم Chrome/Edge أو زر «طباعة عبر تعريف الطابعة».');
  }
  let port: SerialPortLike;
  try {
    port = await navSerial.requestPort();
  } catch (err) {
    throw new Error(friendlyUsbError(err, 'serial'));
  }
  try {
    await port.open({ baudRate });
  } catch (err) {
    throw new Error(friendlyUsbError(err, 'serial'));
  }
  const info = port.getInfo?.();
  const label =
    info?.usbVendorId && info?.usbProductId
      ? `USB Serial ${info.usbVendorId.toString(16).toUpperCase()}:${info.usbProductId.toString(16).toUpperCase()}`
      : 'طابعة USB Serial متصلة';

  return {
    kind: 'serial',
    label,
    write: async (bytes: Uint8Array) => {
      if (!port.writable) throw new Error('منفذ الطابعة غير قابل للكتابة.');
      const writer = port.writable.getWriter();
      try {
        const chunkSize = 1024;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          const end = Math.min(bytes.length, i + chunkSize);
          await writer.write(bytes.subarray(i, end));
          if (end < bytes.length) {
            await new Promise((r) => window.setTimeout(r, 15));
          }
        }
      } catch (err) {
        throw new Error(friendlyUsbError(err, 'serial'));
      } finally {
        writer.releaseLock();
      }
    },
    close: async () => {
      await port.close().catch(() => {});
    },
  };
}

// Live connected singleton handles
let activeReceiptPrinter: PrinterDeviceHandle | null = null;
let activeBarcodePrinter: PrinterDeviceHandle | null = null;

export function getActiveReceiptPrinter(): PrinterDeviceHandle | null {
  return activeReceiptPrinter;
}
export function setActiveReceiptPrinter(handle: PrinterDeviceHandle | null) {
  activeReceiptPrinter = handle;
}
export function getActiveBarcodePrinter(): PrinterDeviceHandle | null {
  return activeBarcodePrinter;
}
export function setActiveBarcodePrinter(handle: PrinterDeviceHandle | null) {
  activeBarcodePrinter = handle;
}

// --- Render REAL scannable barcode (EAN-13 / CODE128) to an offscreen canvas ---
function renderBarcodeCanvas(
  rawValue: string,
  targetHeightPx: number,
  displayValue = true,
  fontSize = 16,
  barWidth = 2,
): HTMLCanvasElement | null {
  const clean = (rawValue || '').trim() || '100001';
  const canvas = document.createElement('canvas');
  const isEan13 = /^\d{13}$/.test(clean);
  const opts = {
    height: targetHeightPx,
    width: barWidth,
    fontSize,
    displayValue,
    margin: 14,
    textMargin: 3,
    background: '#FFFFFF',
    lineColor: '#000000',
  };
  try {
    JsBarcode(canvas, clean, { format: isEan13 ? 'EAN13' : 'CODE128', ...opts });
    return canvas;
  } catch {
    try {
      JsBarcode(canvas, clean, { format: 'CODE128', ...opts });
      return canvas;
    } catch {
      return null;
    }
  }
}

function escapeHtml(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// --- Convert HTML5 Canvas to 1-bit monochrome raster rows ---
function canvasToMonoRaster(canvas: HTMLCanvasElement, invertBits = false): {
  bytesPerRow: number;
  height: number;
  data: Uint8Array;
} {
  const ctx = canvas.getContext('2d');
  if (!ctx) return { bytesPerRow: 0, height: 0, data: new Uint8Array(0) };
  const width = canvas.width;
  const height = canvas.height;
  const img = ctx.getImageData(0, 0, width, height).data;
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = img[idx + 3];
      const lum = a < 128 ? 255 : 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
      const isBlack = lum < 175;
      const bit = invertBits ? (isBlack ? 0 : 1) : isBlack ? 1 : 0;
      if (bit) {
        data[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return { bytesPerRow, height, data };
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [''];
}

// --- Shared high-DPI 203-DPI label canvas renderer (razor-sharp Arabic + REAL JsBarcode!) ---
function drawLabelCanvas(
  product: Product,
  settings: StoreSettings,
  labelSize: LabelPaperSize,
): { canvas: HTMLCanvasElement; wMm: number; hMm: number } {
  const [wMm, hMm] = labelSize === '40x25' ? [40, 25] : labelSize === '60x40' ? [60, 40] : [50, 30];
  const dotsW = wMm * 8; // 203 DPI = 8 dots/mm
  const dotsH = hMm * 8;
  const padX = Math.round(dotsW * 0.04);

  const canvas = document.createElement('canvas');
  canvas.width = dotsW;
  canvas.height = dotsH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dotsW, dotsH);
  ctx.fillStyle = '#000000';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';

  const storeTitle = settings.storeName?.trim() || DEFAULT_STORE_NAME;
  const storeFontPx = labelSize === '40x25' ? 18 : labelSize === '60x40' ? 28 : 22;
  const nameFontPx = labelSize === '40x25' ? 16 : labelSize === '60x40' ? 24 : 19;
  const priceFontPx = labelSize === '40x25' ? 22 : labelSize === '60x40' ? 32 : 26;

  // Store name header
  ctx.font = `900 ${storeFontPx}px Cairo, Arial, sans-serif`;
  ctx.fillText(storeTitle, dotsW / 2, Math.round(dotsH * 0.14), dotsW - padX * 2);

  // Subtle divider line
  ctx.fillRect(padX, Math.round(dotsH * 0.18), dotsW - padX * 2, 2);

  // Product name
  ctx.font = `700 ${nameFontPx}px Cairo, Arial, sans-serif`;
  const maxChars = labelSize === '40x25' ? 22 : labelSize === '60x40' ? 32 : 26;
  const shortName = product.name.length > maxChars ? `${product.name.slice(0, maxChars - 1)}…` : product.name;
  ctx.fillText(shortName, dotsW / 2, Math.round(dotsH * 0.31), dotsW - padX * 2);

  // Real scannable barcode centered cleanly within safe label area
  const code = (product.barcode || product.sku || '100001').trim();
  const barAreaTop = Math.round(dotsH * 0.35);
  const barAreaH = Math.round(dotsH * 0.43);
  const barCanvas = renderBarcodeCanvas(
    code,
    Math.max(42, Math.round(barAreaH * 0.68)),
    true,
    labelSize === '40x25' ? 15 : 19,
    labelSize === '60x40' ? 3 : 2,
  );
  if (barCanvas) {
    const maxW = dotsW - padX * 2;
    const scale = Math.min(maxW / barCanvas.width, barAreaH / barCanvas.height);
    const drawW = Math.round(barCanvas.width * scale);
    const drawH = Math.round(barCanvas.height * scale);
    const drawX = Math.round((dotsW - drawW) / 2);
    const drawY = barAreaTop + Math.round((barAreaH - drawH) / 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(barCanvas, drawX, drawY, drawW, drawH);
    ctx.imageSmoothingEnabled = true;
  } else {
    ctx.font = `700 20px monospace`;
    ctx.fillText(code, dotsW / 2, barAreaTop + Math.round(barAreaH / 2), dotsW - padX * 2);
  }

  // Price footer
  ctx.font = `900 ${priceFontPx}px Cairo, monospace`;
  ctx.fillText(
    fmtMoney(product.salePrice, settings.currency || 'ج.م'),
    dotsW / 2,
    Math.round(dotsH * 0.92),
    dotsW - padX * 2,
  );

  return { canvas, wMm, hMm };
}

// =========================================================================
// ESC/POS Raster Receipt Builder (80mm / 58mm with REAL scannable barcode!)
// =========================================================================
export function buildEscPosReceiptBytes(
  sale: Sale,
  settings: StoreSettings,
  width: ReceiptPaperWidth = '80mm',
  autoCut = true,
): Uint8Array {
  const dotsW = width === '58mm' ? 384 : 576;
  const pad = 14;
  const innerW = dotsW - pad * 2;
  const fontScale = width === '58mm' ? 0.85 : 1;

  const estimatedH = Math.max(660, 460 + sale.items.length * 68 + (settings.receiptFooter ? 80 : 0));
  const canvas = document.createElement('canvas');
  canvas.width = dotsW;
  canvas.height = estimatedH;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.direction = 'rtl';

  const drawRule = (y: number, dashed = true) => {
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    if (dashed) ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(dotsW - pad, y);
    ctx.stroke();
    ctx.restore();
  };

  const storeTitle = settings.storeName?.trim() || DEFAULT_STORE_NAME;

  let y = 14;
  const bannerH = Math.round((settings.storeAddress || settings.storePhone ? 104 : 66) * fontScale);
  ctx.fillStyle = '#000000';
  ctx.fillRect(pad, y, innerW, bannerH);

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.font = `900 ${Math.round(30 * fontScale)}px Cairo, Arial, sans-serif`;
  ctx.fillText(storeTitle, dotsW / 2, y + Math.round(36 * fontScale));

  ctx.font = `600 ${Math.round(15 * fontScale)}px Cairo, Arial, sans-serif`;
  ctx.fillText('للموبايلات والإكسسوارات والصيانة', dotsW / 2, y + Math.round(58 * fontScale));

  if (settings.storeAddress || settings.storePhone) {
    const contactLine = [settings.storeAddress, settings.storePhone].filter(Boolean).join(' • ');
    ctx.font = `600 ${Math.round(14 * fontScale)}px Cairo, Arial, sans-serif`;
    ctx.fillText(contactLine, dotsW / 2, y + Math.round(84 * fontScale));
  }

  ctx.fillStyle = '#000000';
  y += bannerH + Math.round(24 * fontScale);

  const metaRow = (label: string, value: string) => {
    ctx.font = `700 ${Math.round(17 * fontScale)}px Cairo, Arial, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText(label, dotsW - pad, y);
    ctx.textAlign = 'left';
    ctx.font = `700 ${Math.round(17 * fontScale)}px Cairo, monospace`;
    ctx.fillText(value, pad, y);
    y += Math.round(25 * fontScale);
  };

  metaRow('رقم الفاتورة:', `#${sale.invoiceNumber}`);
  metaRow('التاريخ:', fmtDateTime(sale.createdAt));
  metaRow('العميل:', sale.customerName || 'عميل نقدي');
  metaRow('الكاشير:', sale.employeeName || 'المدير');
  metaRow('طريقة الدفع:', PAYMENT_METHOD_LABELS[sale.paymentMethod] ?? sale.paymentMethod);

  y += 4;
  drawRule(y, false);
  y += Math.round(24 * fontScale);

  ctx.font = `800 ${Math.round(18 * fontScale)}px Cairo, Arial, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText('الصنف', dotsW - pad, y);
  ctx.textAlign = 'center';
  ctx.fillText('الكمية', Math.round(dotsW * 0.36), y);
  ctx.textAlign = 'left';
  ctx.fillText('الإجمالي', pad, y);
  y += 10;
  drawRule(y, false);
  y += Math.round(24 * fontScale);

  for (const item of sale.items) {
    ctx.font = `700 ${Math.round(17 * fontScale)}px Cairo, Arial, sans-serif`;
    const nameLines = wrapCanvasText(ctx, item.productName, innerW * 0.52);
    ctx.textAlign = 'right';
    ctx.fillText(nameLines[0], dotsW - pad, y);
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(17 * fontScale)}px monospace`;
    ctx.fillText(String(item.quantity), Math.round(dotsW * 0.36), y);
    ctx.textAlign = 'left';
    ctx.fillText(Number(item.lineTotal).toLocaleString('en-US'), pad, y);
    y += Math.round(22 * fontScale);
    for (let li = 1; li < nameLines.length; li++) {
      ctx.textAlign = 'right';
      ctx.font = `600 ${Math.round(15 * fontScale)}px Cairo, Arial, sans-serif`;
      ctx.fillText(nameLines[li], dotsW - pad, y);
      y += Math.round(19 * fontScale);
    }
    ctx.textAlign = 'right';
    ctx.font = `600 ${Math.round(13 * fontScale)}px monospace`;
    ctx.fillText(`سعر الوحدة: ${Number(item.unitPrice).toLocaleString('en-US')}`, dotsW - pad, y);
    y += Math.round(20 * fontScale);
  }

  y += 4;
  drawRule(y);
  y += Math.round(24 * fontScale);

  metaRow('المجموع الفرعي:', fmtMoney(sale.subtotal, settings.currency));
  if (Number(sale.discountAmount) > 0) {
    metaRow('الخصم:', `- ${fmtMoney(sale.discountAmount, settings.currency)}`);
  }

  const totalBoxH = Math.round(48 * fontScale);
  ctx.fillStyle = '#000000';
  ctx.fillRect(pad, y - Math.round(20 * fontScale), innerW, totalBoxH);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${Math.round(23 * fontScale)}px Cairo, Arial, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText('الإجمالي النهائي:', dotsW - pad - 12, y + Math.round(12 * fontScale));
  ctx.textAlign = 'left';
  ctx.font = `900 ${Math.round(23 * fontScale)}px monospace`;
  ctx.fillText(fmtMoney(sale.total, settings.currency), pad + 12, y + Math.round(12 * fontScale));
  ctx.fillStyle = '#000000';
  y += totalBoxH + Math.round(12 * fontScale);

  metaRow('المدفوع:', fmtMoney(sale.paidAmount, settings.currency));
  if (Number(sale.remainingAmount) > 0) {
    metaRow('المتبقي (آجل):', fmtMoney(sale.remainingAmount, settings.currency));
  }

  y += 8;
  drawRule(y);
  y += 14;

  // REAL scannable invoice barcode via JsBarcode
  const barCanvas = renderBarcodeCanvas(sale.invoiceNumber || '00001', 50, true, 16, 2);
  if (barCanvas) {
    const scale = Math.min(innerW / barCanvas.width, 1.0);
    const drawW = Math.round(barCanvas.width * scale);
    const drawH = Math.round(barCanvas.height * scale);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(barCanvas, Math.round((dotsW - drawW) / 2), y, drawW, drawH);
    ctx.imageSmoothingEnabled = true;
    y += drawH + 14;
  } else {
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(16 * fontScale)}px monospace`;
    ctx.fillText(sale.invoiceNumber, dotsW / 2, y + 18);
    y += 34;
  }

  ctx.textAlign = 'center';
  ctx.font = `800 ${Math.round(17 * fontScale)}px Cairo, Arial, sans-serif`;
  ctx.fillText(`شكراً لتسوقكم من ${storeTitle}`, dotsW / 2, y);
  y += Math.round(24 * fontScale);

  if (settings.receiptFooter) {
    ctx.font = `600 ${Math.round(15 * fontScale)}px Cairo, Arial, sans-serif`;
    const fLines = wrapCanvasText(ctx, settings.receiptFooter, innerW);
    for (const fl of fLines) {
      ctx.fillText(fl, dotsW / 2, y);
      y += Math.round(21 * fontScale);
    }
  }

  const finalH = Math.min(canvas.height, y + 36);
  const trimmed = document.createElement('canvas');
  trimmed.width = dotsW;
  trimmed.height = finalH;
  trimmed.getContext('2d')!.drawImage(canvas, 0, 0);

  const mono = canvasToMonoRaster(trimmed, false);
  const chunks: Uint8Array[] = [
    new Uint8Array([0x1b, 0x40]),
    new Uint8Array([
      0x1d,
      0x76,
      0x30,
      0x00,
      mono.bytesPerRow & 0xff,
      (mono.bytesPerRow >> 8) & 0xff,
      mono.height & 0xff,
      (mono.height >> 8) & 0xff,
    ]),
    mono.data,
    new Uint8Array([0x1b, 0x64, 0x04]),
  ];
  if (autoCut) {
    chunks.push(new Uint8Array([0x1d, 0x56, 0x42, 0x00]));
  }
  return concatBytes(chunks);
}

// =========================================================================
// TSPL2 / ESC-POS / ZPL Label Builders (High-DPI Arabic + REAL JsBarcode!)
// =========================================================================
export function buildTsplLabelBytes(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const entry of items) {
    const { product, copies } = entry;
    const { canvas, wMm, hMm } = drawLabelCanvas(product, settings, labelSize);
    // TSPL BITMAP expects 0 = black dot, 1 = white dot
    const mono = canvasToMonoRaster(canvas, true);
    const safeCopies = Math.max(1, Math.min(200, Math.round(copies || 1)));

    const header =
      `SIZE ${wMm} mm,${hMm} mm\r\n` +
      `GAP 2 mm,0 mm\r\n` +
      `SPEED 4\r\n` +
      `DENSITY 10\r\n` +
      `DIRECTION 1\r\n` +
      `REFERENCE 0,0\r\n` +
      `CLS\r\n` +
      `BITMAP 0,0,${mono.bytesPerRow},${mono.height},0,`;

    chunks.push(encoder.encode(header));
    chunks.push(mono.data);
    chunks.push(encoder.encode(`\r\nPRINT ${safeCopies},1\r\n`));
  }

  return concatBytes(chunks);
}

export function buildEscPosLabelBytes(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([0x1b, 0x40])];
  for (const entry of items) {
    const { product, copies } = entry;
    const { canvas } = drawLabelCanvas(product, settings, labelSize);
    const mono = canvasToMonoRaster(canvas, false);
    const safeCopies = Math.max(1, Math.min(200, Math.round(copies || 1)));
    for (let c = 0; c < safeCopies; c++) {
      // Center align ESC a 1
      chunks.push(new Uint8Array([0x1b, 0x61, 0x01]));
      chunks.push(
        new Uint8Array([
          0x1d,
          0x76,
          0x30,
          0x00,
          mono.bytesPerRow & 0xff,
          (mono.bytesPerRow >> 8) & 0xff,
          mono.height & 0xff,
          (mono.height >> 8) & 0xff,
        ]),
      );
      chunks.push(mono.data);
      chunks.push(new Uint8Array([0x1b, 0x64, 0x02]));
    }
  }
  return concatBytes(chunks);
}

export function buildZplLabelBytes(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const entry of items) {
    const { product, copies } = entry;
    const { canvas } = drawLabelCanvas(product, settings, labelSize);
    const mono = canvasToMonoRaster(canvas, false);
    const safeCopies = Math.max(1, Math.min(200, Math.round(copies || 1)));
    const hex = Array.from(mono.data, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const totalBytes = mono.data.length;
    const zpl =
      `^XA\r\n` +
      `^PW${canvas.width}\r\n` +
      `^LL${canvas.height}\r\n` +
      `^FO0,0^GFA,${totalBytes},${totalBytes},${mono.bytesPerRow},${hex}^FS\r\n` +
      `^PQ${safeCopies},0,1,Y\r\n` +
      `^XZ\r\n`;
    chunks.push(encoder.encode(zpl));
  }
  return concatBytes(chunks);
}

// =========================================================================
// Exact-Millimeter System Printer Driver Print (Pure 203-DPI PNG Images!)
// Zero flexbox/SVG/webfont bugs in Chrome/Windows thermal printer drivers.
// + Print-Ready HTML, High-DPI PNG & Raw .PRN downloads!
// =========================================================================
const LABEL_PORTAL_ID = 'medo-label-print-portal';
const LABEL_STYLE_ID = 'medo-label-page-style';

function getLabelDims(labelSize: LabelPaperSize) {
  const [wMm, hMm] = labelSize === '40x25' ? [40, 25] : labelSize === '60x40' ? [60, 40] : [50, 30];
  return { wMm, hMm };
}

export interface RenderedLabelPreview {
  key: string;
  name: string;
  barcode: string;
  copies: number;
  dataUrl: string;
  wMm: number;
  hMm: number;
}

export function renderLabelPreviewList(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): RenderedLabelPreview[] {
  return items.map(({ product, copies }, idx) => {
    const { canvas, wMm, hMm } = drawLabelCanvas(product, settings, labelSize);
    return {
      key: `${product.id}-${idx}`,
      name: product.name,
      barcode: (product.barcode || product.sku || '100001').trim(),
      copies: Math.max(1, Math.min(200, Math.round(copies || 1))),
      dataUrl: canvas.toDataURL('image/png'),
      wMm,
      hMm,
    };
  });
}

function buildLabelImagesMarkup(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize,
): string {
  return items
    .flatMap(({ product, copies }) => {
      const safeCopies = Math.max(1, Math.min(200, Math.round(copies || 1)));
      const { canvas } = drawLabelCanvas(product, settings, labelSize);
      const dataUrl = canvas.toDataURL('image/png');
      const alt = escapeHtml(product.name);
      const img = `<img class="medo-lbl-img" src="${dataUrl}" alt="${alt}" />`;
      return Array.from({ length: safeCopies }, () => img);
    })
    .join('');
}

function cleanupLabelPrintPortal() {
  document.getElementById(LABEL_PORTAL_ID)?.remove();
  document.getElementById(LABEL_STYLE_ID)?.remove();
}

export function printBarcodeLabelsViaDriver(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): void {
  if (items.length === 0) return;
  const { wMm, hMm } = getLabelDims(labelSize);

  cleanupLabelPrintPortal();

  const styleEl = document.createElement('style');
  styleEl.id = LABEL_STYLE_ID;
  styleEl.textContent = `
    @page { size: ${wMm}mm ${hMm}mm; margin: 0; }
    #${LABEL_PORTAL_ID} { display: none; }
    @media print {
      html, body {
        width: ${wMm}mm !important;
        height: auto !important;
        min-height: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #fff !important;
        overflow: visible !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      body > *:not(#${LABEL_PORTAL_ID}) {
        display: none !important;
      }
      #${LABEL_PORTAL_ID} {
        display: block !important;
        position: static !important;
        width: ${wMm}mm !important;
        margin: 0 !important;
        padding: 0 !important;
        background: #fff !important;
      }
      .medo-lbl-img {
        display: block !important;
        width: ${wMm}mm !important;
        height: ${hMm}mm !important;
        margin: 0 !important;
        padding: 0 !important;
        object-fit: contain !important;
        image-rendering: pixelated !important;
        page-break-after: always !important;
        break-after: page !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .medo-lbl-img:last-child {
        page-break-after: auto !important;
        break-after: auto !important;
      }
    }
  `;
  document.head.appendChild(styleEl);

  const portal = document.createElement('div');
  portal.id = LABEL_PORTAL_ID;
  portal.innerHTML = buildLabelImagesMarkup(items, settings, labelSize);
  document.body.appendChild(portal);

  const cleanup = () => {
    window.removeEventListener('afterprint', cleanup);
    cleanupLabelPrintPortal();
  };
  window.addEventListener('afterprint', cleanup);

  // Wait for embedded data-URL images to decode before triggering print
  const imgs = Array.from(portal.querySelectorAll('img'));
  const ready = Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          }),
    ),
  );

  void ready.then(() => {
    window.requestAnimationFrame(() => {
      window.setTimeout(() => {
        try {
          window.focus();
          window.print();
        } finally {
          window.setTimeout(cleanup, 60000);
        }
      }, 60);
    });
  });
}

export function downloadBarcodeLabelsHtml(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): void {
  if (items.length === 0) return;
  const { wMm, hMm } = getLabelDims(labelSize);
  const storeTitle = settings.storeName?.trim() || DEFAULT_STORE_NAME;
  const totalCount = items.reduce((a, b) => a + Math.max(1, Math.min(200, Math.round(b.copies || 1))), 0);

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>ملصقات باركود ${wMm}x${hMm}mm — ${escapeHtml(storeTitle)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: ${wMm}mm ${hMm}mm; margin: 0; }
    body {
      background: #f1f5f9;
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      padding: 20px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 10px;
      background: #0B192C;
      color: #fff;
      padding: 12px 18px;
      border-radius: 12px;
      font-size: 13px;
      max-width: 560px;
      text-align: center;
    }
    .toolbar button {
      background: #1D63DC;
      color: #fff;
      border: 0;
      border-radius: 8px;
      padding: 9px 20px;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    .tips {
      background: #fffbeb;
      border: 1px solid #fcd34d;
      color: #78350f;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 12px;
      line-height: 1.7;
      max-width: 560px;
    }
    .sheet {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
    }
    .medo-lbl-img {
      display: block;
      width: ${wMm}mm;
      height: ${hMm}mm;
      background: #fff;
      border: 1px dashed #94a3b8;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.14);
      object-fit: contain;
      image-rendering: pixelated;
      page-break-after: always;
      break-after: page;
    }
    .medo-lbl-img:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    @media print {
      body {
        display: block;
        background: #fff;
        padding: 0;
        margin: 0;
        width: ${wMm}mm;
      }
      .toolbar, .tips { display: none !important; }
      .sheet { display: block; gap: 0; }
      .medo-lbl-img {
        border: none !important;
        box-shadow: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>جاهز للطباعة: <strong>${totalCount} ملصق</strong> بمقاس <strong>${wMm} × ${hMm} mm</strong></span>
    <button onclick="window.print()">اطبع الآن (Ctrl+P)</button>
  </div>
  <div class="tips">
    <strong>إعدادات الطباعة الصحيحة لطابعة الباركود:</strong>
    اختر طابعة الباركود في خانة الطابعة (Destination) •
    اضبط الهوامش (Margins): <strong>None / بدون</strong> •
    اضبط المقياس (Scale): <strong>100%</strong> •
    اختر مقاس الورق <strong>${wMm} × ${hMm} mm</strong>.
  </div>
  <div class="sheet">${buildLabelImagesMarkup(items, settings, labelSize)}</div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `barcode-labels-${labelSize}mm.html`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadBarcodeLabelPng(
  product: Product,
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
): void {
  const { canvas } = drawLabelCanvas(product, settings, labelSize);
  const code = (product.barcode || product.sku || 'barcode').replace(/[^a-zA-Z0-9_-]/g, '');
  const dataUrl = canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `label-${code || 'item'}-${labelSize}mm.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function downloadBarcodeRawPrn(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize = '50x30',
  protocol: BarcodeProtocol = 'tspl',
): void {
  if (items.length === 0) return;
  const bytes =
    protocol === 'escpos'
      ? buildEscPosLabelBytes(items, settings, labelSize)
      : protocol === 'zpl'
        ? buildZplLabelBytes(items, settings, labelSize)
        : buildTsplLabelBytes(items, settings, labelSize);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `barcode-${labelSize}mm-${protocol}.prn`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function createTestBarcodeProduct(): Product {
  return {
    id: 0,
    name: 'ملصق اختبار باركود',
    brand: '',
    model: '',
    category: 'اختبار',
    description: '',
    specsJson: {},
    imageUrl: '',
    costPrice: '0',
    salePrice: '150',
    wholesalePrice: '0',
    quantity: 1,
    minStock: 1,
    barcode: '6221000012345',
    sku: 'TEST-01',
    storageLocation: '',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function printTestReceiptUsb(settings: StoreSettings, prefs: PrinterPrefs): Promise<void> {
  const handle = activeReceiptPrinter;
  if (!handle) {
    throw new Error('لم يتم ربط طابعة فواتير USB بعد. اضغط زر ربط الطابعة أولاً أو استخدم الطباعة القياسية.');
  }
  const sampleSale: Sale = {
    id: 0,
    invoiceNumber: 'TEST-1001',
    employeeId: null,
    employeeName: 'اختبار الكاشير',
    customerId: null,
    customerName: 'عميل تجريبي',
    customerPhone: '',
    subtotal: '250',
    discountAmount: '0',
    total: '250',
    paidAmount: '250',
    remainingAmount: '0',
    profitTotal: '0',
    commissionTotal: '0',
    paymentMethod: 'cash',
    status: 'completed',
    notes: '',
    createdAt: new Date().toISOString(),
    items: [
      {
        productId: null,
        productName: 'اختبار طباعة فاتورة حرارية',
        category: 'اختبار',
        quantity: 1,
        unitCost: '0',
        unitPrice: '250',
        discount: '0',
        lineTotal: '250',
        lineProfit: '0',
        commissionAmount: '0',
      },
    ],
  };
  const bytes = buildEscPosReceiptBytes(sampleSale, settings, prefs.receiptWidth, prefs.autoCutReceipt);
  await handle.write(bytes);
}

export async function printReceiptViaActiveUsb(
  sale: Sale,
  settings: StoreSettings,
  width: ReceiptPaperWidth,
  autoCut: boolean,
): Promise<boolean> {
  const handle = activeReceiptPrinter;
  if (!handle) return false;
  const bytes = buildEscPosReceiptBytes(sale, settings, width, autoCut);
  await handle.write(bytes);
  return true;
}

export async function printBarcodeLabelsViaActiveUsb(
  items: { product: Product; copies: number }[],
  settings: StoreSettings,
  labelSize: LabelPaperSize,
  protocol: BarcodeProtocol = 'tspl',
): Promise<boolean> {
  const handle = activeBarcodePrinter;
  if (!handle) return false;
  const bytes =
    protocol === 'escpos'
      ? buildEscPosLabelBytes(items, settings, labelSize)
      : protocol === 'zpl'
        ? buildZplLabelBytes(items, settings, labelSize)
        : buildTsplLabelBytes(items, settings, labelSize);
  await handle.write(bytes);
  return true;
}

export async function printTestBarcodeLabelUsb(settings: StoreSettings, prefs: PrinterPrefs): Promise<void> {
  const handle = activeBarcodePrinter;
  if (!handle) {
    throw new Error('لم يتم ربط طابعة باركود USB بعد. استخدم زر «ملصق تجريبي عبر تعريف الطابعة» أو اضغط ربط الطابعة.');
  }
  const sampleProduct = createTestBarcodeProduct();
  await printBarcodeLabelsViaActiveUsb(
    [{ product: sampleProduct, copies: 1 }],
    settings,
    prefs.labelSize,
    prefs.barcodeProtocol,
  );
}

// Pure native text + barcode test (NO binary BITMAP) to verify printer language (TSPL / ESC-POS / ZPL)
export async function sendRawFeedTestUsb(labelSize: LabelPaperSize, protocol: BarcodeProtocol): Promise<void> {
  const handle = activeBarcodePrinter;
  if (!handle) {
    throw new Error('لم يتم ربط طابعة باركود USB بعد.');
  }
  const encoder = new TextEncoder();
  const [wMm, hMm] = labelSize === '40x25' ? [40, 25] : labelSize === '60x40' ? [60, 40] : [50, 30];
  let payload: Uint8Array;
  if (protocol === 'escpos') {
    payload = concatBytes([
      new Uint8Array([0x1b, 0x40, 0x1b, 0x61, 0x01]),
      encoder.encode('TEST OK - MEDO OBOUR\r\n12345678\r\n\r\n\r\n'),
      new Uint8Array([0x1b, 0x64, 0x03]),
    ]);
  } else if (protocol === 'zpl') {
    payload = encoder.encode(
      `^XA\r\n^PW${wMm * 8}\r\n^LL${hMm * 8}\r\n^FO30,25^A0N,32,32^FDTEST OK^FS\r\n^FO30,75^BCN,60,Y,N,N^FD12345678^FS\r\n^PQ1\r\n^XZ\r\n`,
    );
  } else {
    payload = encoder.encode(
      `SIZE ${wMm} mm,${hMm} mm\r\nGAP 2 mm,0 mm\r\nCLS\r\nTEXT 30,25,"3",0,1,1,"TEST OK"\r\nBARCODE 30,70,"128",60,1,0,2,2,"12345678"\r\nPRINT 1,1\r\n`,
    );
  }
  await handle.write(payload);
}
