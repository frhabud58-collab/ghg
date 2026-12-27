import { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  AlertCircle,
  Camera,
  Flashlight,
  ImagePlus,
  Keyboard,
  Loader2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { apiPost, fileToBase64 } from '../../lib/api.ts';
import { normalizeBarcodeText } from '../../hooks/useUsbBarcodeScanner.ts';

interface CameraScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
  title?: string;
}

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement | ImageBitmap | HTMLImageElement): Promise<NativeBarcodeResult[]>;
}

type NativeBarcodeDetectorCtor = new (opts?: { formats?: string[] }) => NativeBarcodeDetector;

const RETAIL_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.CODABAR,
  Html5QrcodeSupportedFormats.QR_CODE,
];

const NATIVE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'code_93',
  'itf',
  'codabar',
  'qr_code',
  'data_matrix',
];

function playScanBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1650, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.09);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // ignore audio block
  }
}

function captureVideoFrame(video: HTMLVideoElement): { base64: string; mimeType: string } | null {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const maxWidth = 900;
  const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
  const base64 = dataUrl.split(',')[1] ?? '';
  if (!base64 || base64.length < 100) return null;
  return { base64, mimeType: 'image/jpeg' };
}

function enforceMobileVideoAttrs(video: HTMLVideoElement) {
  video.setAttribute('playsinline', 'true');
  video.setAttribute('webkit-playsinline', 'true');
  video.setAttribute('muted', 'true');
  video.setAttribute('autoplay', 'true');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
}

export function CameraScannerModal({
  open,
  onClose,
  onDetected,
  title = 'مسح الباركود الفوري',
}: CameraScannerModalProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileSnapRef = useRef<HTMLInputElement | null>(null);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  const detectedOnceRef = useRef(false);
  const startingPromiseRef = useRef<Promise<unknown> | null>(null);
  const activeRef = useRef(false);
  const aiBusyRef = useRef(false);
  const aiEnabledRef = useRef(true);
  const regionId = 'mobileplus-qr-reader';

  const [error, setError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [starting, setStarting] = useState(true);
  const [aiAuto, setAiAuto] = useState(true);
  const [aiScanning, setAiScanning] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanHint, setScanHint] = useState<string>('قرّب المنتج من الكاميرا للالتقاط الفوري');

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    aiEnabledRef.current = aiAuto;
  }, [aiAuto]);

  const stopMediaTracksSafely = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const videos = el.querySelectorAll('video');
    videos.forEach((video) => {
      try {
        video.pause();
        const stream = video.srcObject as MediaStream | null;
        if (stream && typeof stream.getTracks === 'function') {
          stream.getTracks().forEach((track) => track.stop());
        }
        video.srcObject = null;
      } catch {
        // ignore cleanup errors
      }
    });
  }, []);

  const stopScannerSafely = useCallback(async () => {
    const pendingStart = startingPromiseRef.current;
    startingPromiseRef.current = null;
    if (pendingStart) {
      await pendingStart.catch(() => {});
    }
    const instance = scannerRef.current;
    scannerRef.current = null;
    if (instance) {
      try {
        if (instance.isScanning) {
          await instance.stop();
        }
      } catch {
        // ignore benign stop errors
      }
      try {
        instance.clear();
      } catch {
        // ignore clear errors if DOM already unmounted
      }
    }
    stopMediaTracksSafely();
  }, [stopMediaTracksSafely]);

  const finishWithCode = useCallback(
    (rawCode: string, source: 'laser' | 'ai' | 'manual' | 'photo') => {
      const clean = normalizeBarcodeText(rawCode);
      if (!clean || detectedOnceRef.current) return;
      detectedOnceRef.current = true;
      activeRef.current = false;
      if (navigator.vibrate) navigator.vibrate(source === 'ai' ? [45, 30, 45] : 50);
      playScanBeep();
      void stopScannerSafely().finally(() => {
        onDetectedRef.current(clean);
      });
    },
    [stopScannerSafely],
  );

  const getActiveVideo = useCallback((): HTMLVideoElement | null => {
    return containerRef.current?.querySelector('video') ?? null;
  }, []);

  const runAiBarcodeRead = useCallback(
    async (manualTrigger = false) => {
      if (!activeRef.current || detectedOnceRef.current || aiBusyRef.current) return;
      if (!manualTrigger && !aiEnabledRef.current) return;
      const video = getActiveVideo();
      if (!video) return;
      const frame = captureVideoFrame(video);
      if (!frame) return;

      aiBusyRef.current = true;
      setAiScanning(true);
      if (manualTrigger) {
        setScanHint('جاري قراءة الباركود بالذكاء الاصطناعي...');
      }
      try {
        const res = await apiPost<{ found: boolean; barcode: string }>('/api/barcode/ai-read', {
          imageBase64: frame.base64,
          mimeType: frame.mimeType,
        });
        if (!activeRef.current || detectedOnceRef.current) return;
        if (res.found && res.barcode) {
          finishWithCode(res.barcode, 'ai');
        } else if (manualTrigger) {
          setScanHint('لم يظهر باركود واضح — قرّب الكاميرا أو التقط صورة مباشرة');
        }
      } catch {
        if (manualTrigger && activeRef.current) {
          setScanHint('تعذر الفحص التلقائي الآن — استخدم زر التصوير المباشر بالأسفل');
        }
      } finally {
        aiBusyRef.current = false;
        if (activeRef.current) setAiScanning(false);
      }
    },
    [finishWithCode, getActiveVideo],
  );

  // Guaranteed mobile fallback: open native camera app & read barcode locally + with AI
  const handleNativePhotoSnap = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setPhotoBusy(true);
    setScanHint('جاري قراءة الباركود من الصورة...');
    try {
      // 1. Try native BarcodeDetector on bitmap first (instant!)
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
      ).BarcodeDetector;
      if (DetectorCtor && typeof createImageBitmap === 'function') {
        try {
          const bitmap = await createImageBitmap(file);
          const detector = new DetectorCtor({ formats: NATIVE_FORMATS });
          const hits = await detector.detect(bitmap);
          bitmap.close?.();
          const hit = hits.find((r) => (r.rawValue ?? '').trim().length >= 4);
          if (hit?.rawValue) {
            finishWithCode(hit.rawValue, 'photo');
            return;
          }
        } catch {
          // fall through to AI
        }
      }

      // 2. Try local offline Html5Qrcode ZXing file decoder before hitting network/AI
      const tempId = `qr-file-tmp-${Date.now()}`;
      const tempDiv = document.createElement('div');
      tempDiv.id = tempId;
      tempDiv.style.display = 'none';
      document.body.appendChild(tempDiv);
      try {
        const fileScanner = new Html5Qrcode(tempId, {
          formatsToSupport: RETAIL_FORMATS,
          verbose: false,
        });
        const decoded = await fileScanner.scanFile(file, false);
        try {
          fileScanner.clear();
        } catch {
          // ignore
        }
        const cleanDecoded = normalizeBarcodeText(decoded);
        if (cleanDecoded.length >= 4) {
          finishWithCode(cleanDecoded, 'photo');
          return;
        }
      } catch {
        // fall through to AI OCR
      } finally {
        tempDiv.remove();
      }

      // 3. Fallback to Gemini fast AI OCR
      const { base64, mimeType } = await fileToBase64(file);
      const aiRes = await apiPost<{ found: boolean; barcode: string }>('/api/barcode/ai-read', {
        imageBase64: base64,
        mimeType,
      });
      if (aiRes.found && aiRes.barcode) {
        finishWithCode(aiRes.barcode, 'photo');
        return;
      }

      setScanHint('لم نتمكن من قراءة باركود واضح في الصورة — صوّر الباركود عن قرب بإضاءة واضحة.');
    } catch (err) {
      setScanHint(
        err instanceof Error
          ? err.message
          : 'تعذر تحليل الصورة، حاول مرة أخرى أو اكتب الرقم يدوياً.',
      );
    } finally {
      setPhotoBusy(false);
    }
  };

  const toggleTorch = async () => {
    const video = getActiveVideo();
    const stream = video?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks?.()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    activeRef.current = true;
    detectedOnceRef.current = false;
    aiBusyRef.current = false;
    setError(null);
    setStarting(true);
    setAiScanning(false);
    setPhotoBusy(false);
    setTorchSupported(false);
    setTorchOn(false);
    setScanHint('قرّب المنتج من الكاميرا للالتقاط الفوري');

    let nativeTimer: number | null = null;
    let aiInterval: number | null = null;
    let aiWarmupTimer: number | null = null;

    // Ensure every <video> injected by html5-qrcode plays inline on iOS Safari
    const observer = new MutationObserver(() => {
      const el = containerRef.current;
      if (!el) return;
      el.querySelectorAll('video').forEach(enforceMobileVideoAttrs);
    });
    if (containerRef.current) {
      observer.observe(containerRef.current, { childList: true, subtree: true });
    }

    const configureCameraTrack = () => {
      const video = containerRef.current?.querySelector('video');
      if (video) enforceMobileVideoAttrs(video);
      const stream = video?.srcObject as MediaStream | null;
      const track = stream?.getVideoTracks?.()[0];
      if (!track || typeof track.getCapabilities !== 'function') return;
      try {
        const caps = track.getCapabilities() as MediaTrackCapabilities & {
          focusMode?: string[];
          torch?: boolean;
        };
        if (caps.torch) setTorchSupported(true);
        if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
          void track
            .applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }
      } catch {
        // ignore unsupported capability errors
      }
    };

    const startNativeDetectorLoop = () => {
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
      ).BarcodeDetector;
      if (!DetectorCtor) return;
      let detector: NativeBarcodeDetector | null = null;
      try {
        detector = new DetectorCtor({ formats: NATIVE_FORMATS });
      } catch {
        try {
          detector = new DetectorCtor();
        } catch {
          return;
        }
      }

      let busy = false;
      nativeTimer = window.setInterval(() => {
        if (!activeRef.current || detectedOnceRef.current || busy || !detector) return;
        const video = containerRef.current?.querySelector('video');
        if (!video || video.readyState < 2) return;
        busy = true;
        detector
          .detect(video)
          .then((results) => {
            if (!activeRef.current || detectedOnceRef.current) return;
            const hit = results.find((r) => (r.rawValue ?? '').trim().length >= 4);
            if (hit?.rawValue) {
              finishWithCode(hit.rawValue, 'laser');
            }
          })
          .catch(() => {})
          .finally(() => {
            busy = false;
          });
      }, 70);
    };

    const startAiAutoLoop = () => {
      aiWarmupTimer = window.setTimeout(() => {
        if (!activeRef.current || detectedOnceRef.current) return;
        if (aiEnabledRef.current) {
          void runAiBarcodeRead(false);
        }
        aiInterval = window.setInterval(() => {
          if (!activeRef.current || detectedOnceRef.current) return;
          if (aiEnabledRef.current) {
            void runAiBarcodeRead(false);
          }
        }, 1800);
      }, 1000);
    };

    const startWithTarget = async (
      html5QrCode: Html5Qrcode,
      target: string | MediaTrackConstraints,
    ) => {
      await html5QrCode.start(
        target,
        {
          fps: 18,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const w = Math.max(180, Math.floor(viewfinderWidth * 0.85));
            const h = Math.max(110, Math.floor(viewfinderHeight * 0.55));
            return { width: w, height: h };
          },
          aspectRatio: 1.333,
          disableFlip: false,
        },
        (decodedText) => {
          if (!activeRef.current || detectedOnceRef.current) return;
          if (decodedText.trim().length >= 3) {
            finishWithCode(decodedText, 'laser');
          }
        },
        () => {},
      );
    };

    const startScanner = async () => {
      if (!activeRef.current || !document.getElementById(regionId)) return;

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        if (activeRef.current) {
          setStarting(false);
          setError(
            'المتصفح الحالي لا يدعم البث المباشر للكاميرا. اضغط زر "تصوير الباركود بكاميرا الهاتف" بالأسفل أو اكتب الرقم يدوياً.',
          );
        }
        return;
      }

      const html5QrCode = new Html5Qrcode(regionId, {
        formatsToSupport: RETAIL_FORMATS,
        // Disable built-in BarcodeDetector inside html5-qrcode so ZXing runs cleanly alongside our dedicated native loop
        experimentalFeatures: { useBarCodeDetectorIfSupported: false },
        verbose: false,
      });
      scannerRef.current = html5QrCode;

      const run = async () => {
        // Attempt 1: Rear camera directly (no conflicting getCameras() pre-call or extra videoConstraints!)
        try {
          await startWithTarget(html5QrCode, { facingMode: 'environment' });
          return;
        } catch (err1) {
          const msg1 = err1 instanceof Error ? err1.message : String(err1 ?? '');
          if (!activeRef.current || /interrupted|removed from the document|AbortError/i.test(msg1)) {
            return;
          }
          if (/NotAllowedError|Permission denied/i.test(msg1)) {
            throw err1;
          }
        }

        if (!activeRef.current) return;

        // Attempt 2: Any available camera (front cam on laptops/tablets)
        try {
          await startWithTarget(html5QrCode, { facingMode: 'user' });
          return;
        } catch (err2) {
          const msg2 = err2 instanceof Error ? err2.message : String(err2 ?? '');
          if (!activeRef.current || /interrupted|removed from the document|AbortError/i.test(msg2)) {
            return;
          }
        }

        // Attempt 3: Explicit device ID list
        const devices = await Html5Qrcode.getCameras();
        if (!activeRef.current || devices.length === 0) {
          throw new Error('NO_CAMERA');
        }
        const backCam = devices.find((d) => /back|rear|environment|خلف/i.test(d.label));
        await startWithTarget(html5QrCode, backCam ? backCam.id : devices[0].id);
      };

      const startPromise = run();
      startingPromiseRef.current = startPromise;

      try {
        await startPromise;
        if (activeRef.current) {
          setStarting(false);
          configureCameraTrack();
          startNativeDetectorLoop();
          startAiAutoLoop();
        }
      } catch (err) {
        if (activeRef.current) {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          setStarting(false);
          setError(
            /NotAllowedError|Permission/i.test(msg)
              ? 'تم رفض إذن الكاميرا. اسمح للمتصفح بالوصول للكاميرا أو استخدم زر "تصوير الباركود بكاميرا الهاتف" بالأسفل.'
              : 'تعذر تشغيل البث المباشر للكاميرا على هذا المتصفح. يمكنك استخدام زر "تصوير الباركود بكاميرا الهاتف" بالأسفل ويعمل فوراً!',
          );
        }
      }
    };

    const timer = window.setTimeout(() => {
      void startScanner();
    }, 100);

    return () => {
      activeRef.current = false;
      observer.disconnect();
      window.clearTimeout(timer);
      if (nativeTimer !== null) window.clearInterval(nativeTimer);
      if (aiInterval !== null) window.clearInterval(aiInterval);
      if (aiWarmupTimer !== null) window.clearTimeout(aiWarmupTimer);
      stopMediaTracksSafely();
      void stopScannerSafely();
    };
  }, [open, finishWithCode, runAiBarcodeRead, stopMediaTracksSafely, stopScannerSafely]);

  if (!open) return null;

  const handleClose = () => {
    activeRef.current = false;
    void stopScannerSafely().finally(() => {
      onCloseRef.current();
    });
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualCode.trim();
    if (!clean) return;
    setManualCode('');
    finishWithCode(clean, 'manual');
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#081220]/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 no-print">
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[94dvh] overflow-y-auto shadow-2xl border border-slate-200">
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 sm:px-5 py-3.5 bg-[#0B192C] text-white">
          <div className="flex items-center gap-2.5">
            <Zap className="w-5 h-5 text-amber-400" />
            <h3 className="font-bold text-sm sm:text-base">{title}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            {torchSupported && !error && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  torchOn ? 'bg-amber-400 text-[#0B192C]' : 'hover:bg-white/10 text-white'
                }`}
                title="الفلاش"
                aria-label="الفلاش"
              >
                <Flashlight className="w-4.5 h-4.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-3">
          {/* Hidden Native Phone Camera Input (works 100% on iOS/Android/WebViews!) */}
          <input
            ref={fileSnapRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleNativePhotoSnap}
            className="hidden"
          />

          <div
            ref={containerRef}
            className="relative rounded-2xl overflow-hidden bg-[#0F172A] h-[250px] sm:h-[270px] flex items-center justify-center [&_video]:w-full [&_video]:h-full [&_video]:object-cover [&_#qr-shaded-region]:hidden"
          >
            <div id={regionId} className="w-full h-full" />

            {/* Live Laser Scan Overlay */}
            {!starting && !error && (
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute inset-x-5 inset-y-7 border border-white/25 rounded-xl">
                  <div className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-blue-400 rounded-tr-lg" />
                  <div className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-blue-400 rounded-tl-lg" />
                  <div className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-blue-400 rounded-br-lg" />
                  <div className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-blue-400 rounded-bl-lg" />
                </div>
                <div className="absolute inset-x-7 h-0.5 bg-gradient-to-l from-transparent via-rose-400 to-transparent shadow-[0_0_12px_#fb7185] animate-scan-laser" />
              </div>
            )}

            {starting && !error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-white/85 text-sm gap-2 bg-[#0F172A]">
                <Camera className="w-8 h-8 animate-pulse text-blue-400" />
                <span>جاري تشغيل كاميرا الموبايل...</span>
              </div>
            )}

            {error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4 bg-slate-900 text-slate-200 gap-2.5">
                <AlertCircle className="w-8 h-8 text-amber-400 shrink-0" />
                <p className="text-xs leading-relaxed">{error}</p>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-600 text-center font-medium leading-relaxed">{scanHint}</p>

          {/* Direct Native Phone Camera Capture (100% reliable on every phone!) */}
          <button
            type="button"
            onClick={() => fileSnapRef.current?.click()}
            disabled={photoBusy}
            className="w-full h-11 rounded-xl bg-[#1D63DC] hover:bg-[#154FB5] disabled:opacity-60 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {photoBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ImagePlus className="w-4 h-4" />
            )}
            {photoBusy ? 'جاري قراءة الباركود من الصورة...' : 'تصوير الباركود بكاميرا الهاتف مباشرة'}
          </button>

          {/* AI Turbo Controls for Live Stream */}
          {!error && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void runAiBarcodeRead(true)}
                disabled={starting || aiScanning}
                className="flex-1 h-10 rounded-xl bg-[#0B192C] hover:bg-[#132945] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {aiScanning ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                ) : (
                  <Sparkles className="w-4 h-4 text-amber-400" />
                )}
                {aiScanning ? 'جاري الالتقاط...' : 'قراءة بالذكاء الاصطناعي الآن'}
              </button>
              <button
                type="button"
                onClick={() => setAiAuto((v) => !v)}
                className={`h-10 px-3 rounded-xl border text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  aiAuto
                    ? 'bg-blue-50 border-[#1D63DC] text-[#1D63DC]'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                {aiAuto ? 'AI تلقائي' : 'AI يدوي'}
              </button>
            </div>
          )}

          <form onSubmit={handleManualSubmit} className="flex gap-2">
            <div className="relative flex-1">
              <Keyboard className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                dir="ltr"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="أو اكتب / الصق رقم الباركود..."
                className="w-full h-11 pr-9 pl-3 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#1D63DC]"
              />
            </div>
            <button
              type="submit"
              className="h-11 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              بحث
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
