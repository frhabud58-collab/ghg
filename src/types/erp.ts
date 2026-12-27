import type { ProductSpecs, RepairPartUsed, UserPermissions, UserRole } from '../db/schema.ts';

export interface AuthUser {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  photoUrl: string | null;
  role: UserRole;
  employeeId: number | null;
  permissionsJson: UserPermissions;
  isActive: boolean;
}

export interface StoreSettings {
  id: number;
  storeName: string;
  storePhone: string;
  storeAddress: string;
  currency: string;
  receiptFooter: string;
  defaultLabelSize: string;
  taxRate: string;
}

export interface Product {
  id: number;
  name: string;
  brand: string;
  model: string;
  category: string;
  description: string;
  specsJson: ProductSpecs;
  imageUrl: string;
  costPrice: string;
  salePrice: string;
  wholesalePrice: string;
  quantity: number;
  minStock: number;
  barcode: string;
  sku: string;
  storageLocation: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryCommission {
  id: number;
  employeeId: number;
  category: string;
  commissionType: 'percent' | 'fixed';
  commissionValue: string;
}

export interface Employee {
  id: number;
  name: string;
  phone: string;
  jobTitle: string;
  photoUrl: string | null;
  hireDate: string;
  baseSalary: string;
  commissionType: 'percent' | 'fixed_per_sale' | 'fixed_per_item';
  commissionRate: string;
  workDaysPerWeek: number;
  monthlyDayOffAllowance: number;
  shiftStart: string;
  shiftEnd: string;
  isActive: boolean;
  categoryCommissions?: CategoryCommission[];
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  notes: string;
  balanceDue: string;
  totalPurchases: string;
  createdAt: string;
}

export interface Supplier {
  id: number;
  name: string;
  phone: string;
  company: string;
  notes: string;
  balanceDue: string;
  createdAt: string;
}

export interface SaleItem {
  id?: number;
  productId: number | null;
  productName: string;
  category: string;
  quantity: number;
  unitCost: string | number;
  unitPrice: string | number;
  discount: string | number;
  lineTotal: string | number;
  lineProfit: string | number;
  commissionAmount: string | number;
}

export interface Sale {
  id: number;
  invoiceNumber: string;
  employeeId: number | null;
  employeeName: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  subtotal: string;
  discountAmount: string;
  total: string;
  paidAmount: string;
  remainingAmount: string;
  profitTotal: string;
  commissionTotal: string;
  paymentMethod: 'cash' | 'wallet' | 'transfer' | 'card' | 'credit';
  status: 'completed' | 'returned' | 'cancelled';
  notes: string;
  createdAt: string;
  items: SaleItem[];
}

export interface AttendanceRecord {
  id: number;
  employeeId: number;
  employeeName: string;
  jobTitle: string;
  workDate: string;
  checkIn: string | null;
  checkOut: string | null;
  status: 'present' | 'late' | 'absent' | 'leave';
  lateMinutes: number;
  workedHours: string;
  note: string;
}

export interface PrintingService {
  id: number;
  serviceType: string;
  description: string;
  quantity: number;
  unitPrice: string;
  unitCost: string;
  total: string;
  profit: string;
  employeeId: number | null;
  employeeName: string;
  paymentMethod: string;
  createdAt: string;
}

export interface RepairTicket {
  id: number;
  ticketNumber: string;
  customerName: string;
  customerPhone: string;
  deviceType: string;
  deviceModel: string;
  imei: string;
  issueDescription: string;
  receivedCondition: string;
  accessoriesReceived: string;
  repairCost: string;
  partsCost: string;
  paidAmount: string;
  partsUsedJson: RepairPartUsed[];
  technicianId: number | null;
  technicianName: string;
  status: 'received' | 'inspecting' | 'repairing' | 'ready' | 'delivered';
  expectedDelivery: string;
  receivedAt: string;
  deliveredAt: string | null;
  notes: string;
}

export interface Expense {
  id: number;
  category: string;
  title: string;
  amount: string;
  expenseDate: string;
  paymentMethod: string;
  note: string;
  createdAt: string;
}

export interface Purchase {
  id: number;
  invoiceNumber: string;
  supplierId: number;
  supplierName: string;
  subtotal: string;
  paidAmount: string;
  remainingAmount: string;
  paymentMethod: string;
  notes: string;
  createdAt: string;
  items: { id: number; productName: string; quantity: number; unitCost: string; lineTotal: string }[];
}

export interface UsbScannerSettings {
  enabled: boolean;
  beepEnabled: boolean;
  autoSwitchToPos: boolean;
  maxGapMs: number;
  minLength: number;
  suffix: 'enter' | 'tab' | 'none';
}

export interface UsbScanEvent {
  id: number;
  barcode: string;
  productId: number | null;
  productName: string;
  salePrice: string;
  availableQty: number;
  found: boolean;
  source: 'hid' | 'serial' | 'manual';
  avgGapMs: number | null;
  createdAt: string;
}

export type WalletProvider =
  | 'vodafone_cash'
  | 'instapay'
  | 'orange_cash'
  | 'etisalat_cash'
  | 'we_pay'
  | 'other';

export type WalletTxType =
  | 'send_to_customer'
  | 'receive_from_customer'
  | 'topup'
  | 'withdraw_owner';

export interface WalletAccount {
  id: number;
  name: string;
  provider: WalletProvider;
  accountNumber: string;
  isActive: boolean;
  sortOrder: number;
}

export interface WalletSummaryRow {
  wallet: WalletAccount;
  openingBalance: number;
  openingCashDrawer: number;
  actualClosingBalance: number | null;
  openingNotes: string;
  hasOpening: boolean;
  sentToCustomer: number;
  receivedFromCustomer: number;
  topups: number;
  ownerWithdraws: number;
  totalFees: number;
  txCount: number;
  expectedWalletBalance: number;
  cashDrawerDelta: number;
  expectedCashDrawer: number;
  discrepancy: number | null;
}

export interface WalletTransactionRow {
  id: number;
  walletId: number;
  walletName: string;
  walletProvider: WalletProvider;
  businessDate: string;
  txType: WalletTxType;
  amount: string;
  fee: string;
  counterparty: string;
  employeeId: number | null;
  employeeName: string;
  note: string;
  createdAt: string;
}

export interface DailyClosureReport {
  date: string;
  salesCount: number;
  salesRevenue: number;
  salesGrossProfit: number;
  salesCommissions: number;
  salesByPayment: {
    cash: number;
    wallet: number;
    transfer: number;
    card: number;
    credit: number;
  };
  salesPaidTotal: number;
  salesCashCollected: number;
  soldItemsSummary: {
    productName: string;
    category: string;
    quantity: number;
    revenue: number;
    profit: number;
  }[];
  sales: {
    id: number;
    invoiceNumber: string;
    employeeName: string;
    customerName: string;
    paymentMethod: string;
    total: string;
    paidAmount: string;
    remainingAmount: string;
    profitTotal: string;
    createdAt: string;
    items: {
      productName: string;
      quantity: number;
      unitPrice: string;
      lineTotal: string;
    }[];
  }[];
  printingCount: number;
  printingRevenue: number;
  printingProfit: number;
  printing: {
    id: number;
    serviceType: string;
    description: string;
    quantity: number;
    total: string;
    profit: string;
    paymentMethod: string;
    createdAt: string;
  }[];
  repairsCount: number;
  repairsRevenue: number;
  repairsProfit: number;
  repairsCashCollected: number;
  repairs: {
    id: number;
    ticketNumber: string;
    customerName: string;
    deviceType: string;
    repairCost: string;
    partsCost: string;
    paidAmount: string;
    status: string;
  }[];
  wallets: {
    txCount: number;
    totalSentToCustomer: number;
    totalReceivedFromCustomer: number;
    totalTopups: number;
    totalOwnerWithdraws: number;
    totalFees: number;
    netCashDrawerFromWallets: number;
    summaries: WalletSummaryRow[];
    transactions: WalletTransactionRow[];
  };
  fawry: FawryDaySummary;
  expensesCount: number;
  expensesTotal: number;
  expenses: {
    id: number;
    category: string;
    title: string;
    amount: string;
    paymentMethod: string;
  }[];
  totals: {
    grossRevenue: number;
    totalProfitBeforeExpenses: number;
    netProfit: number;
    expectedStoreCash: number;
  };
}

export type FawryServiceType =
  | 'mobile_balance'
  | 'electricity'
  | 'gas'
  | 'water'
  | 'internet'
  | 'other'
  | 'topup';

export interface FawryTransactionRow {
  id: number;
  businessDate: string;
  serviceType: FawryServiceType;
  provider: string;
  customerRef: string;
  amount: string;
  fee: string;
  employeeId: number | null;
  employeeName: string;
  note: string;
  createdAt: string;
}

export interface FawryServiceBreakdown {
  serviceType: FawryServiceType;
  count: number;
  amount: number;
  fees: number;
}

export interface FawryDaySummary {
  date: string;
  hasOpening: boolean;
  openingBalance: number;
  actualClosingBalance: number | null;
  openingNotes: string;
  txCount: number;
  serviceTxCount: number;
  totalServicesAmount: number;
  totalTopups: number;
  totalFees: number;
  expectedBalance: number;
  discrepancy: number | null;
  netCashDrawerFromFawry: number;
  breakdown: FawryServiceBreakdown[];
  transactions: FawryTransactionRow[];
}

export interface DailyClosureArchiveRow {
  id: number;
  businessDate: string;
  month: string;
  salesCount: number;
  salesRevenue: string;
  salesGrossProfit: string;
  salesCommissions: string;
  printingCount: number;
  printingRevenue: string;
  printingProfit: string;
  repairsCount: number;
  repairsRevenue: string;
  repairsProfit: string;
  walletFees: string;
  fawryFees: string;
  expensesTotal: string;
  grossRevenue: string;
  netProfit: string;
  expectedCash: string;
  detailsJson: {
    soldItemsSummary?: {
      productName: string;
      category: string;
      quantity: number;
      revenue: number;
      profit: number;
    }[];
    salesByPayment?: {
      cash: number;
      wallet: number;
      transfer: number;
      card: number;
      credit: number;
    };
    walletTxCount?: number;
    fawryTxCount?: number;
    expensesCount?: number;
    notes?: string;
  };
  closedByName: string;
  closedAt: string;
}

export interface MonthlyClosuresResponse {
  month: string;
  closures: DailyClosureArchiveRow[];
  availableMonths: string[];
  totals: {
    daysCount: number;
    salesCount: number;
    salesRevenue: number;
    printingRevenue: number;
    repairsRevenue: number;
    walletFees: number;
    fawryFees: number;
    grossRevenue: number;
    expensesTotal: number;
    salesCommissions: number;
    netProfit: number;
    expectedCash: number;
  };
}

export type ActiveTab =
  | 'dashboard'
  | 'pos'
  | 'wallets'
  | 'fawry'
  | 'usb-scanner'
  | 'products'
  | 'barcodes'
  | 'employees'
  | 'attendance'
  | 'commissions'
  | 'payroll'
  | 'printing'
  | 'repairs'
  | 'customers'
  | 'suppliers'
  | 'expenses'
  | 'reports'
  | 'daily-closure'
  | 'settings';
