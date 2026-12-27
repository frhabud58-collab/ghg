import { useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  MapPin,
  MessageCircle,
  Phone,
  Printer,
  Smartphone,
  Usb,
  X,
} from 'lucide-react';
import type { Sale, StoreSettings } from '../../types/erp.ts';
import { fmtDateTime, fmtMoney, formatWhatsAppUrl } from '../../lib/api.ts';
import {
  getActiveReceiptPrinter,
  printReceiptViaActiveUsb,
  type ReceiptPaperWidth,
} from '../../lib/hardwarePrinters.ts';
import { PAYMENT_METHOD_LABELS } from '../../shared/constants.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';

interface InvoiceModalProps {
  sale: Sale | null;
  settings: StoreSettings;
  onClose: () => void;
  defaultSize?: ReceiptPaperWidth;
  autoCut?: boolean;
  notify?: (msg: string, type?: 'success' | 'error') => void;
}

const BRAND_STORE_NAME = 'موبايل ميدو العبور';

export function InvoiceModal({
  sale,
  settings,
  onClose,
  defaultSize = '80mm',
  autoCut = true,
  notify,
}: InvoiceModalProps) {
  const [size, setSize] = useState<'80mm' | '58mm' | 'A4'>(defaultSize);
  const [usbPrinting, setUsbPrinting] = useState(false);
  const hasUsbPrinter = Boolean(getActiveReceiptPrinter());

  const storeTitle = settings.storeName?.trim() || BRAND_STORE_NAME;
  const currency = settings.currency || 'ج.م';

  const handleUsbPrint = async () => {
    if (!sale) return;
    setUsbPrinting(true);
    try {
      const ok = await printReceiptViaActiveUsb(
        sale,
        { ...settings, storeName: storeTitle },
        size === '58mm' ? '58mm' : '80mm',
        autoCut,
      );
      if (ok) {
        notify?.('تمت طباعة الفاتورة على طابعة الـ USB الحرارية!');
      } else {
        window.print();
      }
    } catch (err) {
      notify?.(err instanceof Error ? err.message : 'تعذرت الطباعة المباشرة على USB.', 'error');
    } finally {
      setUsbPrinting(false);
    }
  };

  if (!sale) return null;

  const isA4 = size === 'A4';
  const is58 = size === '58mm';
  const sizeClass = is58
    ? 'print-thermal-58 max-w-[270px]'
    : isA4
      ? 'print-a4 max-w-[780px]'
      : 'print-thermal-80 max-w-[360px]';

  const totalItemsQty = sale.items.reduce((acc, it) => acc + Number(it.quantity || 0), 0);
  const hasDiscount = Number(sale.discountAmount) > 0;
  const hasRemaining = Number(sale.remainingAmount) > 0;

  const waText =
    `*${storeTitle}*\n` +
    `فاتورة بيع رقم: ${sale.invoiceNumber}\n` +
    `التاريخ: ${fmtDateTime(sale.createdAt)}\n` +
    `------------------\n` +
    sale.items
      .map((it) => `• ${it.productName} ×${it.quantity} = ${fmtMoney(it.lineTotal, currency)}`)
      .join('\n') +
    `\n------------------\n` +
    `الإجمالي النهائي: ${fmtMoney(sale.total, currency)}\n` +
    `المدفوع: ${fmtMoney(sale.paidAmount, currency)}\n` +
    (hasRemaining ? `المتبقي (آجل): ${fmtMoney(sale.remainingAmount, currency)}\n` : '') +
    `شكراً لتسوقكم من ${storeTitle}`;

  return (
    <div className="print-modal-overlay fixed inset-0 z-50 bg-[#081220]/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="print-modal-card bg-slate-100 rounded-2xl w-full max-w-3xl shadow-2xl overflow-hidden my-auto border border-slate-200">
        {/* Modal Toolbar (Hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3.5 bg-[#0B192C] text-white">
          <div className="flex items-center gap-3">
            <div>
              <h3 className="font-extrabold text-sm sm:text-base leading-tight">
                فاتورة بيع #{sale.invoiceNumber}
              </h3>
              <p className="text-[11px] text-slate-300 mt-0.5">{storeTitle}</p>
            </div>
            <div className="flex items-center gap-1 bg-white/10 p-1 rounded-lg">
              {(['58mm', '80mm', 'A4'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                    size === s ? 'bg-[#1D63DC] text-white font-bold' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {sale.customerPhone && (
              <a
                href={formatWhatsAppUrl(sale.customerPhone, waText)}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                واتساب
              </a>
            )}
            {hasUsbPrinter && !isA4 && (
              <button
                type="button"
                onClick={() => void handleUsbPrint()}
                disabled={usbPrinting}
                className="h-9 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {usbPrinting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Usb className="w-4 h-4" />}
                طباعة USB
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="h-9 px-4 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-4 h-4" />
              طباعة الفاتورة
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Invoice Canvas */}
        <div className="print-modal-scroll p-4 sm:p-6 flex justify-center overflow-x-auto max-h-[80vh] overflow-y-auto">
          <article
            className={`print-sheet bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-md w-full overflow-hidden ${sizeClass}`}
          >
            {/* Branded Top Header */}
            <header
              className={`bg-[#0B192C] text-white text-center relative ${
                isA4 ? 'px-8 py-6' : is58 ? 'px-3 py-3.5' : 'px-5 py-4.5'
              }`}
            >
              <div className="flex flex-col items-center gap-1.5">
                <div
                  className={`rounded-2xl bg-[#1D63DC] text-white flex items-center justify-center shadow-inner border border-white/20 ${
                    isA4 ? 'w-12 h-12' : 'w-10 h-10'
                  }`}
                >
                  <Smartphone className={isA4 ? 'w-6 h-6' : 'w-5 h-5'} />
                </div>
                <h1
                  className={`font-extrabold tracking-tight leading-snug ${
                    isA4 ? 'text-2xl' : is58 ? 'text-base' : 'text-xl'
                  }`}
                >
                  {storeTitle}
                </h1>
                <p className={`text-blue-200 font-medium ${is58 ? 'text-[10px]' : 'text-[11px]'}`}>
                  للموبايلات والإكسسوارات وخدمات الصيانة والدفع الإلكتروني
                </p>

                <div
                  className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-slate-200 pt-1 ${
                    is58 ? 'text-[10px]' : 'text-[11px]'
                  }`}
                >
                  {settings.storeAddress && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-blue-300 shrink-0" />
                      {settings.storeAddress}
                    </span>
                  )}
                  {settings.storePhone && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums" dir="ltr">
                      <Phone className="w-3 h-3 text-blue-300 shrink-0" />
                      {settings.storePhone}
                    </span>
                  )}
                </div>
              </div>
              {/* Crisp bottom accent bar */}
              <div className="absolute bottom-0 inset-x-0 h-1 bg-[#1D63DC]" />
            </header>

            <div className={isA4 ? 'p-7 space-y-5' : is58 ? 'p-3 space-y-3' : 'p-4.5 space-y-4'}>
              {/* Invoice Title & Status Line */}
              <div className="flex items-center justify-between border-b border-dashed border-slate-300 pb-2.5">
                <div>
                  <p className={`font-extrabold text-[#0B192C] ${isA4 ? 'text-base' : 'text-xs'}`}>
                    فاتورة بيع ضريبية مبسطة
                  </p>
                  <p className="text-[11px] font-mono font-bold text-[#1D63DC] tabular-nums" dir="ltr">
                    #{sale.invoiceNumber}
                  </p>
                </div>
                <div className="text-left">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {hasRemaining ? 'دفع جزئي / آجل' : 'مدفوعة بالكامل'}
                  </span>
                  <p className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                    {fmtDateTime(sale.createdAt)}
                  </p>
                </div>
              </div>

              {/* Metadata Grid */}
              <div
                className={`rounded-xl bg-slate-50 border border-slate-200 grid gap-2 text-xs ${
                  isA4 ? 'grid-cols-4 p-3.5' : 'grid-cols-2 p-2.5'
                }`}
              >
                <div>
                  <span className="text-[10px] text-slate-500 block">العميل</span>
                  <strong className="text-[#0B192C] font-bold truncate block">
                    {sale.customerName || 'عميل نقدي'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">طريقة الدفع</span>
                  <strong className="text-[#0B192C] font-bold block">
                    {PAYMENT_METHOD_LABELS[sale.paymentMethod] ?? sale.paymentMethod}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">الكاشير / البائع</span>
                  <strong className="text-[#0B192C] font-bold truncate block">
                    {sale.employeeName || 'المدير'}
                  </strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">إجمالي القطع</span>
                  <strong className="text-[#0B192C] font-mono font-bold tabular-nums block">
                    {totalItemsQty} قطعة
                  </strong>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className={`w-full ${is58 ? 'text-[10.5px]' : 'text-xs'}`}>
                  <thead className="bg-[#0B192C] text-white">
                    <tr>
                      {isA4 && <th className="py-2.5 px-3 text-center font-bold w-10">#</th>}
                      <th className="py-2 px-2.5 text-right font-bold">الصنف</th>
                      <th className="py-2 px-2 text-center font-bold">الكمية</th>
                      <th className="py-2 px-2 text-left font-bold">السعر</th>
                      <th className="py-2 px-2.5 text-left font-bold">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sale.items.map((item, idx) => (
                      <tr key={idx} className={idx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'}>
                        {isA4 && (
                          <td className="py-2.5 px-3 text-center font-mono text-slate-400 tabular-nums">
                            {idx + 1}
                          </td>
                        )}
                        <td className="py-2 px-2.5 text-right">
                          <span className="font-bold text-slate-900 block leading-snug">
                            {item.productName}
                          </span>
                          {Number(item.discount) > 0 && (
                            <span className="text-[10px] text-emerald-700 font-semibold">
                              خصم صنف: {fmtMoney(item.discount, currency)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-center font-mono font-bold text-slate-700 tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="py-2 px-2 text-left font-mono text-slate-600 tabular-nums">
                          {Number(item.unitPrice).toLocaleString('en-US')}
                        </td>
                        <td className="py-2 px-2.5 text-left font-mono font-extrabold text-[#0B192C] tabular-nums">
                          {Number(item.lineTotal).toLocaleString('en-US')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Financial Summary */}
              <div className={isA4 ? 'flex justify-end' : ''}>
                <div className={`space-y-2 text-xs ${isA4 ? 'w-80' : 'w-full'}`}>
                  <div className="space-y-1.5 px-1">
                    <div className="flex justify-between text-slate-600">
                      <span>المجموع الفرعي</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {fmtMoney(sale.subtotal, currency)}
                      </span>
                    </div>
                    {hasDiscount && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>الخصم</span>
                        <span className="font-mono tabular-nums">
                          - {fmtMoney(sale.discountAmount, currency)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Highlighted Grand Total Box */}
                  <div className="rounded-xl bg-[#0B192C] text-white border-2 border-[#0B192C] px-3.5 py-2.5 flex items-center justify-between">
                    <span className={`font-extrabold ${isA4 ? 'text-sm' : 'text-xs'}`}>
                      الإجمالي النهائي
                    </span>
                    <span className={`font-mono font-extrabold tabular-nums ${isA4 ? 'text-lg' : 'text-base'}`}>
                      {fmtMoney(sale.total, currency)}
                    </span>
                  </div>

                  {/* Paid & Remaining */}
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 space-y-1">
                    <div className="flex justify-between text-slate-700 font-semibold">
                      <span>المدفوع</span>
                      <span className="font-mono font-bold tabular-nums text-emerald-700">
                        {fmtMoney(sale.paidAmount, currency)}
                      </span>
                    </div>
                    {hasRemaining && (
                      <div className="flex justify-between text-rose-700 font-extrabold border-t border-slate-200 pt-1">
                        <span>المتبقي (آجل)</span>
                        <span className="font-mono tabular-nums">
                          {fmtMoney(sale.remainingAmount, currency)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {sale.notes && (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-3 py-2 text-[11px] text-slate-700">
                  <strong className="text-[#0B192C]">ملاحظات:</strong> {sale.notes}
                </div>
              )}

              {/* Barcode & Branded Footer */}
              <footer className="flex flex-col items-center pt-3 border-t-2 border-dashed border-slate-200 text-center space-y-1.5">
                <BarcodeSvg value={sale.invoiceNumber} height={isA4 ? 42 : 34} width={is58 ? 1.05 : 1.3} fontSize={10} />
                <p className="font-extrabold text-xs text-[#0B192C] pt-1">
                  شكراً لتسوقكم من {storeTitle}
                </p>
                <p className="text-[10.5px] text-slate-500 leading-relaxed max-w-md">
                  {settings.receiptFooter || 'الاستبدال والاسترجاع والضمان سارٍ بإيصال الفاتورة'}
                </p>
              </footer>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
