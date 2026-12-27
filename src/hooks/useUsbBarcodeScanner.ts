import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsbScannerSettings } from '../types/erp.ts';

export const DEFAULT_USB_SCANNER_SETTINGS: UsbScannerSettings = {
  enabled: true,
  beepEnabled: true,
  autoSwitchToPos: false,
  maxGapMs: 120,
  minLength: 4,
  suffix: 'enter',
};

export function normalizeBarcodeText(raw: string): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim()
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, '');
}

export function matchProductByBarcode<T extends { barcode: string; sku: string }>(
  products: T[],
  rawCode: string,
): T | undefined {
  const clean = normalizeBarcodeText(rawCode);
  if (!clean) return undefined;
  const low = clean.toLowerCase();

  // 1. Exact barcode or SKU match
  const exact = products.find(
    (p) =>
      normalizeBarcodeText(p.barcode).toLowerCase() === low ||
      normalizeBarcodeText(p.sku).toLowerCase() === low,
  );
  if (exact) return exact;

  // 2. UPC-A (12 digits) <-> EAN-13 (13 digits with leading 0) & leading-zero normalization
  if (/^\d{8,14}$/.test(clean)) {
    const stripped = clean.replace(/^0+/, '');
    const withZero = clean.length === 12 ? `0${clean}` : clean;
    const withoutZero = clean.length === 13 && clean.startsWith('0') ? clean.slice(1) : clean;
    return products.find((p) => {
      const pb = normalizeBarcodeText(p.barcode);
      if (!/^\d{8,14}$/.test(pb)) return false;
      return (
        pb === withZero ||
        pb === withoutZero ||
        (stripped.length >= 8 && pb.replace(/^0+/, '') === stripped)
      );
    });
  }

  return undefined;
}

function decodeScannerKey(e: KeyboardEvent): string | null {
  // Always prefer physical key codes for digits/letters so USB guns work even when Windows keyboard is set to Arabic!
  if (/^Digit[0-9]$/.test(e.code)) return e.code.slice(5);
  if (/^Numpad[0-9]$/.test(e.code)) return e.code.slice(6);
  if (/^Key[A-Z]$/.test(e.code)) {
    const ch = e.code.slice(3);
    return e.shiftKey ? ch : ch.toLowerCase();
  }
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') return e.shiftKey ? '_' : '-';
  if (e.code === 'Slash' || e.code === 'NumpadDivide') return '/';
  if (e.code === 'Period' || e.code === 'NumpadDecimal') return '.';

  // Fallback for single printable chars
  if (e.key && e.key.length === 1) {
    const norm = normalizeBarcodeText(e.key);
    if (/^[A-Za-z0-9\-_/.]$/.test(norm)) return norm;
  }

  // Fallback for older USB scanners / Arabic IME that leave e.code empty or emit e.key='Process'
  const kc = e.keyCode || e.which || 0;
  if (kc >= 48 && kc <= 57) return String.fromCharCode(kc);
  if (kc >= 96 && kc <= 105) return String(kc - 96);
  if (kc >= 65 && kc <= 90) {
    const ch = String.fromCharCode(kc);
    return e.shiftKey ? ch : ch.toLowerCase();
  }
  if (kc === 189 || kc === 109) return e.shiftKey ? '_' : '-';
  if (kc === 191 || kc === 111) return '/';
  if (kc === 190 || kc === 110) return '.';
  return null;
}

const STORAGE_KEY = 'mobileplus_usb_scanner_settings_v1';

export function loadUsbScannerSettings(): UsbScannerSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_USB_SCANNER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UsbScannerSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      beepEnabled: typeof parsed.beepEnabled === 'boolean' ? parsed.beepEnabled : true,
      autoSwitchToPos: typeof parsed.autoSwitchToPos === 'boolean' ? parsed.autoSwitchToPos : false,
      maxGapMs:
        typeof parsed.maxGapMs === 'number' && parsed.maxGapMs >= 100 && parsed.maxGapMs <= 350
          ? parsed.maxGapMs
          : 120,
      minLength:
        typeof parsed.minLength === 'number' && parsed.minLength >= 2 && parsed.minLength <= 20
          ? parsed.minLength
          : 4,
      suffix:
        parsed.suffix === 'tab' || parsed.suffix === 'none' || parsed.suffix === 'enter'
          ? parsed.suffix
          : 'enter',
    };
  } catch {
    return DEFAULT_USB_SCANNER_SETTINGS;
  }
}

export function saveUsbScannerSettings(settings: UsbScannerSettings) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  open: (opts: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface NavigatorSerialLike {
  requestPort: () => Promise<SerialPortLike>;
}

interface UseUsbBarcodeScannerOptions {
  settings: UsbScannerSettings;
  active: boolean;
  onScan: (barcode: string, source: 'hid' | 'serial', avgGapMs: number | null) => void;
}

export function useUsbBarcodeScanner({ settings, active, onScan }: UseUsbBarcodeScannerOptions) {
  const onScanRef = useRef(onScan);
  const settingsRef = useRef(settings);
  const activeRef = useRef(active);

  const [serialSupported, setSerialSupported] = useState(false);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialPortLabel, setSerialPortLabel] = useState<string>('');
  const [serialError, setSerialError] = useState<string | null>(null);
  const [serialBusy, setSerialBusy] = useState(false);

  const serialPortRef = useRef<SerialPortLike | null>(null);
  const serialReaderRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const serialClosingRef = useRef(false);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    setSerialSupported(
      typeof navigator !== 'undefined' &&
        'serial' in navigator &&
        typeof (navigator as unknown as { serial?: NavigatorSerialLike }).serial?.requestPort ===
          'function',
    );
  }, []);

  // Global HID (Keyboard-Wedge) USB / Bluetooth Barcode Gun Listener
  // Works everywhere — including Arabic keyboard layout, focused search inputs, Tab suffix, delayed Enter, and no-suffix scanners!
  useEffect(() => {
    if (!active || !settings.enabled) return;

    let buffer = '';
    let gaps: number[] = [];
    let lastKeyTime = 0;
    let idleTimer: number | null = null;
    let startedInInput = false;
    let lastTargetInput: HTMLInputElement | null = null;

    const clearInputElement = (el: HTMLInputElement | null) => {
      if (!el || !el.isConnected) return;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(el, '');
      } else {
        el.value = '';
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const reset = () => {
      buffer = '';
      gaps = [];
      lastKeyTime = 0;
      startedInInput = false;
      lastTargetInput = null;
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const flush = (explicitEndKey: boolean, autoIdleBurst = false) => {
      const s = settingsRef.current;
      const code = normalizeBarcodeText(buffer);
      const avgGap =
        gaps.length > 0 ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
      const wasInInput = startedInInput;
      const targetInput = lastTargetInput;
      reset();
      if (code.length < s.minLength || code.length > 64) return false;

      if (autoIdleBurst) {
        // Only auto-flush when suffix='enter' if it's unmistakably a fast hardware barcode burst
        if (code.length < 6 || avgGap === null || avgGap > 85) return false;
      } else if (wasInInput) {
        // Inside an input box, allow fast-to-moderate wireless/Bluetooth/Windows HID bursts (still way faster than human typing!)
        const maxInputAvg = Math.max(135, s.maxGapMs);
        if (avgGap === null || avgGap > maxInputAvg) {
          return false;
        }
      } else {
        const maxAllowedAvg = explicitEndKey ? Math.max(260, s.maxGapMs * 2.2) : Math.max(200, s.maxGapMs * 1.7);
        if (avgGap !== null && avgGap > maxAllowedAvg) {
          return false;
        }
      }

      if (targetInput && (autoIdleBurst || explicitEndKey)) {
        clearInputElement(targetInput);
      }
      onScanRef.current(code, 'hid', avgGap);
      return true;
    };

    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
      return target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeRef.current || !settingsRef.current.enabled) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      // Ignore modifier-only keys so Shift doesn't disrupt timing
      if (e.key === 'Shift' || e.key === 'CapsLock' || e.key === 'NumLock' || e.key === 'Dead') {
        return;
      }

      // Ignore textareas/selects completely — only intercept global or <input> fields
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        reset();
        return;
      }

      const targetEditable = isEditableElement(e.target);
      const s = settingsRef.current;
      const now = performance.now();
      const gap = lastKeyTime > 0 ? now - lastKeyTime : 0;
      const currentAvgGap =
        gaps.length > 0 ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;

      const isEnter =
        e.key === 'Enter' ||
        e.code === 'Enter' ||
        e.code === 'NumpadEnter' ||
        e.keyCode === 13 ||
        e.which === 13;
      const isTab = e.key === 'Tab' || e.code === 'Tab' || e.keyCode === 9;

      // Check END KEY *BEFORE* wiping the buffer on a single gap — many scanners pause 100-250ms before sending Enter/Tab!
      const isFastTabBurst =
        isTab &&
        buffer.length >= s.minLength &&
        currentAvgGap !== null &&
        currentAvgGap <= Math.max(110, s.maxGapMs);
      const isEndKey =
        (isEnter && buffer.length >= s.minLength) ||
        (s.suffix === 'tab' && isTab && buffer.length >= s.minLength) ||
        isFastTabBurst;

      if (isEndKey) {
        const handled = flush(true, false);
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      const maxSingleGap = targetEditable ? Math.max(150, s.maxGapMs * 1.4) : Math.max(280, s.maxGapMs * 2.4);

      // If too much time elapsed since last char, start a fresh buffer
      if (lastKeyTime > 0 && gap > maxSingleGap) {
        buffer = '';
        gaps = [];
        startedInInput = targetEditable;
        lastTargetInput = e.target instanceof HTMLInputElement ? e.target : null;
      }

      const ch = decodeScannerKey(e);
      if (ch) {
        if (buffer.length === 0) {
          startedInInput = targetEditable;
          lastTargetInput = e.target instanceof HTMLInputElement ? e.target : null;
        } else if (e.target instanceof HTMLInputElement) {
          lastTargetInput = e.target;
        }
        if (lastKeyTime > 0 && gap <= maxSingleGap) {
          gaps.push(gap);
        }
        buffer += ch;
        lastKeyTime = now;

        if (idleTimer !== null) window.clearTimeout(idleTimer);
        if (s.suffix === 'none' && !targetEditable) {
          idleTimer = window.setTimeout(() => {
            if (buffer.length >= s.minLength) flush(false, false);
            else reset();
          }, Math.max(200, s.maxGapMs * 2));
        } else {
          // Smart fallback: if the scanner has NO suffix configured despite setting='enter', auto-flush genuine fast bursts!
          idleTimer = window.setTimeout(() => {
            if (buffer.length >= 6) {
              const ok = flush(false, true);
              if (!ok) reset();
            } else {
              reset();
            }
          }, Math.max(260, s.maxGapMs * 2.2));
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      reset();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [active, settings.enabled, settings.maxGapMs, settings.minLength, settings.suffix]);

  const disconnectSerialPort = useCallback(async () => {
    serialClosingRef.current = true;
    try {
      if (serialReaderRef.current) {
        await serialReaderRef.current.cancel().catch(() => {});
        serialReaderRef.current.releaseLock();
        serialReaderRef.current = null;
      }
      if (serialPortRef.current) {
        await serialPortRef.current.close().catch(() => {});
        serialPortRef.current = null;
      }
    } finally {
      serialClosingRef.current = false;
      setSerialConnected(false);
      setSerialPortLabel('');
    }
  }, []);

  const connectSerialPort = useCallback(
    async (baudRate = 9600) => {
      setSerialError(null);
      const navSerial = (navigator as unknown as { serial?: NavigatorSerialLike }).serial;
      if (!navSerial?.requestPort) {
        setSerialError(
          'المتصفح الحالي لا يدعم منفذ USB Serial مباشرةً. لكن قارئات الباركود USB العادية (HID) تعمل فوراً بدون أي إعداد عبر التوصيل فقط!',
        );
        return false;
      }

      setSerialBusy(true);
      try {
        await disconnectSerialPort();
        const port = await navSerial.requestPort();
        await port.open({ baudRate });
        serialPortRef.current = port;

        const info = port.getInfo?.();
        const label =
          info?.usbVendorId && info?.usbProductId
            ? `USB ${info.usbVendorId.toString(16).toUpperCase()}:${info.usbProductId.toString(16).toUpperCase()}`
            : 'جهاز USB Serial متصل';
        setSerialPortLabel(label);
        setSerialConnected(true);
        serialClosingRef.current = false;

        // Start background line reader
        if (port.readable) {
          const reader = port.readable.getReader();
          serialReaderRef.current = reader;
          const decoder = new TextDecoder();
          let lineBuffer = '';

          void (async () => {
            try {
              while (!serialClosingRef.current) {
                const { value, done } = await reader.read();
                if (done) break;
                if (!value) continue;
                lineBuffer += decoder.decode(value, { stream: true });
                const parts = lineBuffer.split(/[\r\n\t]+/);
                lineBuffer = parts.pop() ?? '';
                for (const part of parts) {
                  const clean = part.trim();
                  if (clean.length >= settingsRef.current.minLength && clean.length <= 64) {
                    onScanRef.current(clean, 'serial', null);
                  }
                }
              }
            } catch {
              // port unplugged or closed
            } finally {
              if (!serialClosingRef.current) {
                setSerialConnected(false);
                setSerialPortLabel('');
                try {
                  reader.releaseLock();
                } catch {
                  // ignore
                }
                serialReaderRef.current = null;
                serialPortRef.current = null;
              }
            }
          })();
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (/No port selected|cancelled|NotFoundError/i.test(msg)) {
          setSerialError(null);
        } else if (/disallowed by permissions policy|permissions policy/i.test(msg)) {
          setSerialError(
            'نافذة المعاينة المدمجة تمنع الوصول المباشر لمنفذ Serial. افتح النظام في تبويب مستقل، أو استخدم قارئ الباركود USB العادي (HID) — يعمل فوراً بمجرد توصيل الكابل!',
          );
        } else {
          setSerialError(
            'تعذر فتح منفذ USB Serial. تأكد أن الجهاز غير مستخدم من برنامج آخر أو استخدم وضع HID العادي (توصيل مباشر ويعمل فوراً).',
          );
        }
        return false;
      } finally {
        setSerialBusy(false);
      }
    },
    [disconnectSerialPort],
  );

  useEffect(() => {
    return () => {
      void disconnectSerialPort();
    };
  }, [disconnectSerialPort]);

  return {
    serialSupported,
    serialConnected,
    serialPortLabel,
    serialError,
    serialBusy,
    connectSerialPort,
    disconnectSerialPort,
  };
}
