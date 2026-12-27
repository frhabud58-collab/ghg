import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Award,
  Barcode,
  BarChart3,
  Building2,
  Clock,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Printer,
  ReceiptText,
  RefreshCw,
  ScanLine,
  Settings,
  ShoppingCart,
  Usb,
  Users,
  Wallet,
  Wrench,
  X,
  Zap,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { auth, logOut } from './lib/firebase.ts';
import { apiGet, todayIso } from './lib/api.ts';
import { playScanBeep } from './lib/scanAudio.ts';
import {
  loadUsbScannerSettings,
  matchProductByBarcode,
  normalizeBarcodeText,
  saveUsbScannerSettings,
  useUsbBarcodeScanner,
} from './hooks/useUsbBarcodeScanner.ts';
import {
  getActiveBarcodePrinter,
  getActiveReceiptPrinter,
  loadPrinterPrefs,
  requestUsbPrinter,
  savePrinterPrefs,
  setActiveBarcodePrinter,
  setActiveReceiptPrinter,
  type PrinterPrefs,
} from './lib/hardwarePrinters.ts';
import { ROLE_LABELS_AR } from './shared/constants.ts';
import type {
  ActiveTab,
  AuthUser,
  Customer,
  Employee,
  Expense,
  PrintingService,
  Product,
  Purchase,
  RepairTicket,
  Sale,
  StoreSettings,
  Supplier,
  UsbScanEvent,
  UsbScannerSettings,
} from './types/erp.ts';
import { LoginScreen } from './components/auth/LoginScreen.tsx';
import { OfflineIndicator } from './components/ui/OfflineIndicator.tsx';
import { PWAInstallButton } from './components/ui/PWAInstallButton.tsx';
import { SmartBarcodeModal } from './components/ui/SmartBarcodeModal.tsx';
import { DashboardView } from './components/views/DashboardView.tsx';
import { PosView } from './components/views/PosView.tsx';
import { ProductsView } from './components/views/ProductsView.tsx';
import { BarcodesView } from './components/views/BarcodesView.tsx';
import { EmployeesHrView } from './components/views/EmployeesHrView.tsx';
import { RepairsView } from './components/views/RepairsView.tsx';
import { PrintingView } from './components/views/PrintingView.tsx';
import { CustomersSuppliersView } from './components/views/CustomersSuppliersView.tsx';
import { ExpensesReportsView } from './components/views/ExpensesReportsView.tsx';
import { SettingsView } from './components/views/SettingsView.tsx';
import { UsbScannerView } from './components/views/UsbScannerView.tsx';
import { WalletsView } from './components/views/WalletsView.tsx';
import { FawryView } from './components/views/FawryView.tsx';
import { DailyClosureView } from './components/views/DailyClosureView.tsx';

const DEFAULT_SETTINGS: StoreSettings = {
  id: 1,
  storeName: 'موبايل ميدو العبور',
  storePhone: '01000000000',
  storeAddress: 'الشارع الرئيسي',
  currency: 'ج.م',
  receiptFooter: 'شكراً لتسوقكم معنا',
  defaultLabelSize: '50x30',
  taxRate: '0',
};

const NAV_ITEMS: { id: ActiveTab; label: string; icon: typeof LayoutDashboard; perm?: keyof AuthUser['permissionsJson'] }[] = [
  { id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard, perm: 'dashboard' },
  { id: 'pos', label: 'الكاشير POS', icon: ShoppingCart, perm: 'pos' },
  { id: 'wallets', label: 'المحافظ والتحويلات', icon: Wallet, perm: 'pos' },
  { id: 'fawry', label: 'ماكينة فوري', icon: Zap, perm: 'pos' },
  { id: 'daily-closure', label: 'تقفيل اليوم وسجل الأرباح', icon: ReceiptText, perm: 'pos' },
  { id: 'usb-scanner', label: 'الأجهزة والطابعات USB', icon: Usb, perm: 'pos' },
  { id: 'products', label: 'المنتجات والمخزون', icon: Package, perm: 'products' },
  { id: 'barcodes', label: 'طباعة الباركود', icon: Barcode, perm: 'barcodes' },
  { id: 'employees', label: 'الموظفون', icon: Users, perm: 'employees' },
  { id: 'attendance', label: 'الحضور والانصراف', icon: Clock, perm: 'attendance' },
  { id: 'commissions', label: 'العمولات اليومية', icon: Award, perm: 'commissions' },
  { id: 'payroll', label: 'المرتبات', icon: Wallet, perm: 'payroll' },
  { id: 'printing', label: 'خدمات الطباعة', icon: Printer, perm: 'printing' },
  { id: 'repairs', label: 'صيانة الموبايلات', icon: Wrench, perm: 'repairs' },
  { id: 'customers', label: 'العملاء والديون', icon: Users, perm: 'customers' },
  { id: 'suppliers', label: 'الموردون والمشتريات', icon: Building2, perm: 'suppliers' },
  { id: 'expenses', label: 'المصروفات', icon: FileText, perm: 'expenses' },
  { id: 'reports', label: 'التقارير والأرباح', icon: BarChart3, perm: 'reports' },
  { id: 'settings', label: 'الإعدادات والصلاحيات', icon: Settings, perm: 'settings' },
];

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [tab, setTab] = useState<ActiveTab>('dashboard');
  const [queuedBarcodeProducts, setQueuedBarcodeProducts] = useState<Product[] | null>(null);
  const [closureDate, setClosureDate] = useState<string>(() => todayIso());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // USB Barcode Scanner & Printers State
  const [usbSettings, setUsbSettings] = useState<UsbScannerSettings>(() => loadUsbScannerSettings());
  const [usbScanEvents, setUsbScanEvents] = useState<UsbScanEvent[]>([]);
  const [pendingUsbScans, setPendingUsbScans] = useState<UsbScanEvent[]>([]);
  const usbEventSeqRef = useRef<number>(1);
  const [printerPrefs, setPrinterPrefs] = useState<PrinterPrefs>(() => loadPrinterPrefs());
  const [receiptPrinterLabel, setReceiptPrinterLabel] = useState<string | null>(
    () => getActiveReceiptPrinter()?.label ?? null,
  );
  const [barcodePrinterLabel, setBarcodePrinterLabel] = useState<string | null>(
    () => getActiveBarcodePrinter()?.label ?? null,
  );

  // Shared live PostgreSQL state
  const [products, setProducts] = useState<Product[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [repairs, setRepairs] = useState<RepairTicket[]>([]);
  const [printing, setPrinting] = useState<PrintingService[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);

  const isSyncingRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);
  const scannerOpenRef = useRef(false);

  useEffect(() => {
    scannerOpenRef.current = scannerOpen;
  }, [scannerOpen]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, type === 'error' ? 8000 : 4000);
  }, []);

  const fetchAllData = useCallback(
    async (options?: { silent?: boolean }) => {
      const isSilent = options?.silent === true;
      if (isSyncingRef.current) return;
      if (
        isSilent &&
        (document.visibilityState === 'hidden' ||
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          scannerOpenRef.current)
      ) {
        return;
      }

      isSyncingRef.current = true;
      if (!isSilent) setSyncing(true);
      try {
        const me = await apiGet<{ user: AuthUser; settings: StoreSettings }>('/api/auth/me');
        setUser(me.user);
        if (me.settings) setSettings(me.settings);

        const perms = me.user.permissionsJson;
        const isOwner = me.user.role === 'owner';

        const [pRes, eRes, cRes, sRes, repRes, prRes] = await Promise.allSettled([
          apiGet<{ products: Product[] }>('/api/products'),
          apiGet<{ employees: Employee[] }>('/api/employees'),
          apiGet<{ customers: Customer[] }>('/api/customers'),
          apiGet<{ sales: Sale[] }>('/api/sales'),
          apiGet<{ repairs: RepairTicket[] }>('/api/repairs'),
          apiGet<{ services: PrintingService[] }>('/api/printing'),
        ]);

        if (pRes.status === 'fulfilled') setProducts(pRes.value.products);
        if (eRes.status === 'fulfilled') setEmployees(eRes.value.employees);
        if (cRes.status === 'fulfilled') setCustomers(cRes.value.customers);
        if (sRes.status === 'fulfilled') setSales(sRes.value.sales);
        if (repRes.status === 'fulfilled') setRepairs(repRes.value.repairs);
        if (prRes.status === 'fulfilled') setPrinting(prRes.value.services);

        if (isOwner || perms?.suppliers) {
          const [supRes, purRes] = await Promise.allSettled([
            apiGet<{ suppliers: Supplier[] }>('/api/suppliers'),
            apiGet<{ purchases: Purchase[] }>('/api/purchases'),
          ]);
          if (supRes.status === 'fulfilled') setSuppliers(supRes.value.suppliers);
          if (purRes.status === 'fulfilled') setPurchases(purRes.value.purchases);
        }

        if (isOwner || perms?.expenses) {
          const expRes = await apiGet<{ expenses: Expense[] }>('/api/expenses').catch(() => null);
          if (expRes) setExpenses(expRes.expenses);
        }

        setRefreshKey((k) => k + 1);
      } catch (err) {
        if (!isSilent) {
          notify(
            err instanceof Error
              ? err.message
              : 'تعذر مزامنة البيانات حالياً، يرجى المحاولة مرة أخرى.',
            'error',
          );
        }
      } finally {
        isSyncingRef.current = false;
        if (!isSilent) setSyncing(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setSignedIn(Boolean(fbUser));
      setAuthReady(true);
      if (fbUser) {
        void fetchAllData({ silent: false });
      } else {
        setUser(null);
      }
    });
    return () => unsub();
  }, [fetchAllData]);

  // Light silent background sync every 30s so phone & computer stay synchronized
  useEffect(() => {
    if (!signedIn) return;
    const timer = setInterval(() => {
      void fetchAllData({ silent: true });
    }, 30000);
    return () => clearInterval(timer);
  }, [signedIn, fetchAllData]);

  const updateUsbSettings = useCallback((patch: Partial<UsbScannerSettings>) => {
    setUsbSettings((prev) => {
      const next = { ...prev, ...patch };
      saveUsbScannerSettings(next);
      return next;
    });
  }, []);

  const updatePrinterPrefs = useCallback((patch: Partial<PrinterPrefs>) => {
    setPrinterPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePrinterPrefs(next);
      return next;
    });
  }, []);

  const connectReceiptPrinter = useCallback(
    async (kind: 'webusb' | 'serial') => {
      try {
        const old = getActiveReceiptPrinter();
        if (old) await old.close().catch(() => {});
        const handle = await requestUsbPrinter(kind);
        setActiveReceiptPrinter(handle);
        setReceiptPrinterLabel(handle.label);
        updatePrinterPrefs({ receiptTransport: kind });
        notify(`تم ربط طابعة الفواتير: ${handle.label}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (!/No device selected|No port selected|cancelled/i.test(msg)) {
          notify(msg || 'تعذر ربط طابعة الفواتير.', 'error');
        }
      }
    },
    [notify, updatePrinterPrefs],
  );

  const disconnectReceiptPrinter = useCallback(async () => {
    const old = getActiveReceiptPrinter();
    if (old) await old.close().catch(() => {});
    setActiveReceiptPrinter(null);
    setReceiptPrinterLabel(null);
    notify('تم فصل طابعة الفواتير USB.');
  }, [notify]);

  const connectBarcodePrinter = useCallback(
    async (kind: 'webusb' | 'serial') => {
      try {
        const old = getActiveBarcodePrinter();
        if (old) await old.close().catch(() => {});
        const handle = await requestUsbPrinter(kind);
        setActiveBarcodePrinter(handle);
        setBarcodePrinterLabel(handle.label);
        updatePrinterPrefs({ barcodeTransport: kind });
        notify(`تم ربط طابعة الباركود: ${handle.label}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (!/No device selected|No port selected|cancelled/i.test(msg)) {
          notify(msg || 'تعذر ربط طابعة الباركود.', 'error');
        }
      }
    },
    [notify, updatePrinterPrefs],
  );

  const disconnectBarcodePrinter = useCallback(async () => {
    const old = getActiveBarcodePrinter();
    if (old) await old.close().catch(() => {});
    setActiveBarcodePrinter(null);
    setBarcodePrinterLabel(null);
    notify('تم فصل طابعة الباركود USB.');
  }, [notify]);

  const handleUsbBarcodeDetected = useCallback(
    (rawBarcode: string, source: 'hid' | 'serial' | 'manual', avgGapMs: number | null) => {
      const barcode = normalizeBarcodeText(rawBarcode);
      if (!barcode) return;
      const match = matchProductByBarcode(products, barcode);
      const ev: UsbScanEvent = {
        id: usbEventSeqRef.current++,
        barcode,
        productId: match?.id ?? null,
        productName: match?.name ?? '',
        salePrice: match?.salePrice ?? '0',
        availableQty: match?.quantity ?? 0,
        found: Boolean(match),
        source,
        avgGapMs,
        createdAt: new Date().toISOString(),
      };

      setUsbScanEvents((prev) => [ev, ...prev].slice(0, 60));

      if (match) {
        if (usbSettings.beepEnabled) playScanBeep('ok');
        setPendingUsbScans((prev) => [...prev, ev]);
        if (usbSettings.autoSwitchToPos && tab !== 'pos') {
          setTab('pos');
        }
        notify(`تمت قراءة المنتج (USB): ${match.name}`);
      } else {
        if (usbSettings.beepEnabled) playScanBeep('warn');
        notify(`باركود غير مسجل: ${barcode}`, 'error');
      }
    },
    [notify, products, tab, usbSettings.autoSwitchToPos, usbSettings.beepEnabled],
  );

  const consumeUsbScans = useCallback((ids: number[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setPendingUsbScans((prev) => prev.filter((ev) => !idSet.has(ev.id)));
  }, []);

  const canUseUsbScanner =
    signedIn &&
    !scannerOpen &&
    Boolean(
      user?.role === 'owner' ||
        user?.permissionsJson?.pos ||
        user?.permissionsJson?.products ||
        user?.permissionsJson?.barcodes,
    );

  const usbSerial = useUsbBarcodeScanner({
    settings: usbSettings,
    active: canUseUsbScanner,
    onScan: handleUsbBarcodeDetected,
  });

  const usbScannerActive = usbSettings.enabled || usbSerial.serialConnected;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B192C] flex items-center justify-center text-white gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
        <span className="font-semibold">جاري تحميل النظام...</span>
      </div>
    );
  }

  if (!signedIn) {
    return <LoginScreen />;
  }

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.perm || user?.role === 'owner' || user?.permissionsJson?.[item.perm],
  );

  const currentTabTitle = NAV_ITEMS.find((n) => n.id === tab)?.label ?? 'لوحة التحكم';

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex">
      {/* Desktop Navy Sidebar (RTL Right Side) */}
      <aside className="hidden lg:flex w-[248px] shrink-0 bg-[#0B192C] text-white flex-col sticky top-0 h-screen no-print">
        <div className="px-5 py-5 border-b border-white/10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#1D63DC] flex items-center justify-center font-extrabold text-lg shrink-0">
            م
          </div>
          <div className="min-w-0">
            <h1 className="font-extrabold text-base truncate leading-tight">{settings.storeName}</h1>
            <p className="text-[11px] text-slate-400 truncate">نظام ERP و POS متكامل</p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full h-10 px-3 rounded-xl text-sm font-semibold flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#1D63DC] text-white shadow-sm'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 space-y-2">
          <PWAInstallButton variant="sidebar" />
          <button
            onClick={() => setScannerOpen(true)}
            className="w-full h-11 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
          >
            <ScanLine className="w-4 h-4 text-blue-400" />
            مسح وإضافة بالباركود
          </button>

          {user && (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">{user.displayName}</p>
                <p className="text-[10px] text-slate-400 truncate">{ROLE_LABELS_AR[user.role]}</p>
              </div>
              <button
                onClick={() => logOut()}
                className="p-2 rounded-lg hover:bg-white/10 text-slate-300 hover:text-rose-300 cursor-pointer shrink-0"
                title="تسجيل الخروج"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Compact Top Header */}
        <header className="sticky top-0 z-30 min-h-14 pt-[env(safe-area-inset-top)] bg-white border-b border-slate-200 px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden w-10 h-10 rounded-xl flex items-center justify-center hover:bg-slate-100 text-[#0B192C] cursor-pointer shrink-0"
              aria-label="القائمة"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h2 className="font-extrabold text-sm sm:text-base text-[#0B192C] truncate">{currentTabTitle}</h2>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton variant="header" />
            <button
              onClick={() => fetchAllData()}
              className="h-9 px-2.5 sm:px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="مزامنة الآن"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin text-[#1D63DC]' : ''}`} />
              <span className="hidden sm:inline">تحديث</span>
            </button>
            <button
              onClick={() => setScannerOpen(true)}
              className="h-9 px-3 sm:px-3.5 rounded-lg bg-[#1D63DC] hover:bg-[#154FB5] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ScanLine className="w-4 h-4" />
              <span className="hidden sm:inline">باركود ذكي</span>
            </button>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 p-3 sm:p-4 lg:p-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-[1600px] w-full mx-auto">
          {tab === 'dashboard' && (
            <DashboardView
              user={user}
              settings={settings}
              refreshKey={refreshKey}
              onNavigate={setTab}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {tab === 'pos' && user && (
            <PosView
              user={user}
              products={products}
              employees={employees}
              customers={customers}
              sales={sales}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
              pendingUsbScans={pendingUsbScans}
              onConsumeUsbScans={consumeUsbScans}
              usbScannerActive={usbScannerActive}
              onOpenUsbScanner={() => setTab('usb-scanner')}
              printerPrefs={printerPrefs}
            />
          )}
          {tab === 'wallets' && (
            <WalletsView
              employees={employees}
              settings={settings}
              onOpenDailyClosure={(d) => {
                setClosureDate(d);
                setTab('daily-closure');
              }}
              notify={notify}
            />
          )}
          {tab === 'fawry' && (
            <FawryView
              employees={employees}
              settings={settings}
              onOpenDailyClosure={(d) => {
                setClosureDate(d);
                setTab('daily-closure');
              }}
              notify={notify}
            />
          )}
          {tab === 'daily-closure' && (
            <DailyClosureView
              user={user}
              initialDate={closureDate}
              settings={settings}
              printerPrefs={printerPrefs}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {tab === 'usb-scanner' && (
            <UsbScannerView
              usbSettings={usbSettings}
              onUpdateSettings={updateUsbSettings}
              events={usbScanEvents}
              onClearEvents={() => setUsbScanEvents([])}
              onManualScan={(code) => handleUsbBarcodeDetected(code, 'manual', null)}
              onAddEventToPos={(ev) => handleUsbBarcodeDetected(ev.barcode, 'manual', null)}
              onOpenPos={() => setTab('pos')}
              onAddUnknownBarcode={() => setScannerOpen(true)}
              settings={settings}
              serialSupported={usbSerial.serialSupported}
              serialConnected={usbSerial.serialConnected}
              serialPortLabel={usbSerial.serialPortLabel}
              serialError={usbSerial.serialError}
              serialBusy={usbSerial.serialBusy}
              onConnectSerial={usbSerial.connectSerialPort}
              onDisconnectSerial={usbSerial.disconnectSerialPort}
              printerPrefs={printerPrefs}
              onUpdatePrinterPrefs={updatePrinterPrefs}
              receiptPrinterLabel={receiptPrinterLabel}
              barcodePrinterLabel={barcodePrinterLabel}
              onConnectReceiptPrinter={connectReceiptPrinter}
              onDisconnectReceiptPrinter={disconnectReceiptPrinter}
              onConnectBarcodePrinter={connectBarcodePrinter}
              onDisconnectBarcodePrinter={disconnectBarcodePrinter}
              notify={notify}
            />
          )}
          {tab === 'products' && user && (
            <ProductsView
              user={user}
              products={products}
              settings={settings}
              onRefresh={fetchAllData}
              onOpenScanner={() => setScannerOpen(true)}
              onImportedAndPrint={(created) => {
                void fetchAllData();
                setQueuedBarcodeProducts(created);
                setTab('barcodes');
              }}
              notify={notify}
            />
          )}
          {tab === 'barcodes' && (
            <BarcodesView
              products={products}
              settings={settings}
              notify={notify}
              barcodePrinterConnected={Boolean(barcodePrinterLabel)}
              barcodePrinterLabel={barcodePrinterLabel}
              defaultLabelSize={printerPrefs.labelSize}
              printerPrefs={printerPrefs}
              onUpdatePrinterPrefs={updatePrinterPrefs}
              onConnectBarcodePrinter={connectBarcodePrinter}
              onDisconnectBarcodePrinter={disconnectBarcodePrinter}
              initialPrintProducts={queuedBarcodeProducts}
              onConsumeInitialPrint={() => setQueuedBarcodeProducts(null)}
            />
          )}
          {(tab === 'employees' || tab === 'attendance' || tab === 'commissions' || tab === 'payroll') && (
            <EmployeesHrView
              initialSection={tab}
              employees={employees}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {tab === 'printing' && (
            <PrintingView
              services={printing}
              employees={employees}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {tab === 'repairs' && (
            <RepairsView
              repairs={repairs}
              employees={employees}
              products={products}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {(tab === 'customers' || tab === 'suppliers') && (
            <CustomersSuppliersView
              initialSection={tab}
              customers={customers}
              suppliers={suppliers}
              purchases={purchases}
              products={products}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {(tab === 'expenses' || tab === 'reports') && (
            <ExpensesReportsView
              initialSection={tab}
              expenses={expenses}
              sales={sales}
              products={products}
              customers={customers}
              repairs={repairs}
              printing={printing}
              settings={settings}
              onRefresh={fetchAllData}
              notify={notify}
            />
          )}
          {tab === 'settings' && (
            <SettingsView settings={settings} onRefresh={fetchAllData} notify={notify} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb Tab Bar with Center Barcode Scan Action */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 items-center px-1 no-print">
        {[
          { id: 'dashboard' as ActiveTab, label: 'الرئيسية', icon: LayoutDashboard },
          { id: 'pos' as ActiveTab, label: 'الكاشير', icon: ShoppingCart },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 cursor-pointer ${
                active ? 'text-[#1D63DC]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-bold">{item.label}</span>
            </button>
          );
        })}

        {/* Center Scan FAB */}
        <div className="flex justify-center">
          <button
            onClick={() => setScannerOpen(true)}
            className="-mt-6 w-14 h-14 rounded-full bg-[#1D63DC] text-white shadow-lg shadow-blue-600/35 border-4 border-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
            aria-label="مسح باركود"
          >
            <ScanLine className="w-6 h-6" />
          </button>
        </div>

        {[
          { id: 'products' as ActiveTab, label: 'المخزون', icon: Package },
          { id: 'more' as const, label: 'المزيد', icon: Menu },
        ].map((item) => {
          const Icon = item.icon;
          const active = item.id !== 'more' && tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => (item.id === 'more' ? setDrawerOpen(true) : setTab(item.id))}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 cursor-pointer ${
                active ? 'text-[#1D63DC]' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-bold">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Mobile Full Navigation Drawer */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-[#081220]/70 backdrop-blur-sm flex justify-start no-print">
          <div className="w-[280px] max-w-[85vw] bg-[#0B192C] text-white h-full flex flex-col">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <span className="font-extrabold text-base">{settings.storeName}</span>
              <button onClick={() => setDrawerOpen(false)} className="cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setTab(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`w-full h-11 px-3.5 rounded-xl text-sm font-semibold flex items-center gap-3 cursor-pointer ${
                      tab === item.id ? 'bg-[#1D63DC] text-white' : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4.5 h-4.5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <div className="p-4 border-t border-white/10 space-y-2">
              <PWAInstallButton variant="sidebar" />
              <button
                onClick={() => logOut()}
                className="w-full h-10 rounded-xl bg-white/10 text-rose-300 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Smart Barcode Recognition Modal */}
      <SmartBarcodeModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        currency={settings.currency}
        onSaved={(_prod, msg) => {
          notify(msg);
          fetchAllData();
        }}
      />

      <OfflineIndicator />

      {/* Toast Notifications */}
      {toast && (
        <div className="fixed bottom-[calc(5.2rem+env(safe-area-inset-bottom))] lg:bottom-6 left-4 right-4 sm:left-6 sm:right-auto z-50 no-print">
          <div
            className={`px-4 py-3 rounded-xl shadow-xl border text-sm font-semibold flex items-center gap-2.5 max-w-md ${
              toast.type === 'error'
                ? 'bg-rose-950 text-rose-100 border-rose-800'
                : 'bg-[#0B192C] text-white border-slate-700'
            }`}
          >
            {toast.type === 'error' ? (
              <AlertCircle className="w-4.5 h-4.5 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4.5 h-4.5 text-emerald-400 shrink-0" />
            )}
            <span>{toast.msg}</span>
          </div>
        </div>
      )}
    </div>
  );
}
