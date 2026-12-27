import {
  pgTable,
  serial,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// --- Shared Role & Permission Types ---
export type UserRole = 'owner' | 'manager' | 'cashier' | 'accountant' | 'technician';

export interface UserPermissions {
  dashboard: boolean;
  pos: boolean;
  editSalePrice: boolean;
  cancelOrReturnSale: boolean;
  sellOutOfStock: boolean;
  products: boolean;
  editStockAndCost: boolean;
  barcodes: boolean;
  employees: boolean;
  attendance: boolean;
  commissions: boolean;
  payroll: boolean;
  printing: boolean;
  repairs: boolean;
  customers: boolean;
  suppliers: boolean;
  expenses: boolean;
  reports: boolean;
  settings: boolean;
}

export interface ProductSpecs {
  color?: string;
  capacity?: string;
  power?: string;
  compatibility?: string;
  warranty?: string;
  manufacturer?: string;
  notes?: string;
  [key: string]: string | undefined;
}

export interface RepairPartUsed {
  productId?: number;
  name: string;
  qty: number;
  unitCost: number;
}

// 1. Users (Firebase Auth + RBAC)
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default(''),
  photoUrl: text('photo_url').default(''),
  role: text('role').$type<UserRole>().notNull().default('cashier'),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  permissionsJson: jsonb('permissions_json').$type<UserPermissions>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Employees
export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  jobTitle: text('job_title').notNull().default('موظف مبيعات'),
  photoUrl: text('photo_url').default(''),
  hireDate: text('hire_date').notNull(), // YYYY-MM-DD
  baseSalary: numeric('base_salary', { precision: 12, scale: 2 }).notNull().default('0'),
  commissionType: text('commission_type')
    .$type<'percent' | 'fixed_per_sale' | 'fixed_per_item'>()
    .notNull()
    .default('percent'),
  commissionRate: numeric('commission_rate', { precision: 10, scale: 2 }).notNull().default('2'),
  workDaysPerWeek: integer('work_days_per_week').notNull().default(6),
  monthlyDayOffAllowance: integer('monthly_day_off_allowance').notNull().default(4),
  shiftStart: text('shift_start').notNull().default('10:00'),
  shiftEnd: text('shift_end').notNull().default('22:00'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 3. Category Commissions (custom per employee & category)
export const categoryCommissions = pgTable(
  'category_commissions',
  {
    id: serial('id').primaryKey(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull(),
    commissionType: text('commission_type').$type<'percent' | 'fixed'>().notNull().default('percent'),
    commissionValue: numeric('commission_value', { precision: 10, scale: 2 }).notNull().default('0'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('cat_comm_emp_cat_idx').on(table.employeeId, table.category)],
);

// 4. Categories
export const categories = pgTable('categories', {
  id: serial('id').primaryKey(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull().default(''),
  slug: text('slug').notNull().unique(),
  colorHex: text('color_hex').notNull().default('#1D63DC'),
  sortOrder: integer('sort_order').notNull().default(0),
});

// 5. Products
export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  brand: text('brand').notNull().default(''),
  model: text('model').notNull().default(''),
  category: text('category').notNull().default('إكسسوارات'),
  description: text('description').notNull().default(''),
  specsJson: jsonb('specs_json').$type<ProductSpecs>().notNull().default({}),
  imageUrl: text('image_url').notNull().default(''),
  costPrice: numeric('cost_price', { precision: 12, scale: 2 }).notNull().default('0'),
  salePrice: numeric('sale_price', { precision: 12, scale: 2 }).notNull().default('0'),
  wholesalePrice: numeric('wholesale_price', { precision: 12, scale: 2 }).notNull().default('0'),
  quantity: integer('quantity').notNull().default(0),
  minStock: integer('min_stock').notNull().default(5),
  barcode: text('barcode').notNull().unique(),
  sku: text('sku').notNull().unique(),
  storageLocation: text('storage_location').notNull().default('المخزن الرئيسي'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 6. Smart Barcode Recognition Registry (cache)
export const barcodeRegistry = pgTable('barcode_registry', {
  id: serial('id').primaryKey(),
  barcode: text('barcode').notNull().unique(),
  name: text('name').notNull().default(''),
  brand: text('brand').notNull().default(''),
  model: text('model').notNull().default(''),
  manufacturer: text('manufacturer').notNull().default(''),
  category: text('category').notNull().default('إكسسوارات'),
  description: text('description').notNull().default(''),
  specsJson: jsonb('specs_json').$type<ProductSpecs>().notNull().default({}),
  imageUrl: text('image_url').notNull().default(''),
  source: text('source')
    .$type<'local_inventory' | 'openfoodfacts' | 'upcitemdb' | 'gemini_vision' | 'manual'>()
    .notNull()
    .default('manual'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 7. Stock Movements
export const stockMovements = pgTable('stock_movements', {
  id: serial('id').primaryKey(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'cascade' })
    .notNull(),
  type: text('type')
    .$type<'sale' | 'return' | 'purchase' | 'adjustment' | 'repair' | 'initial'>()
    .notNull(),
  qtyChange: integer('qty_change').notNull(),
  prevQty: integer('prev_qty').notNull(),
  newQty: integer('new_qty').notNull(),
  note: text('note').notNull().default(''),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 8. Customers
export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  notes: text('notes').notNull().default(''),
  balanceDue: numeric('balance_due', { precision: 12, scale: 2 }).notNull().default('0'),
  totalPurchases: numeric('total_purchases', { precision: 12, scale: 2 }).notNull().default('0'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Suppliers
export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  company: text('company').notNull().default(''),
  notes: text('notes').notNull().default(''),
  balanceDue: numeric('balance_due', { precision: 12, scale: 2 }).notNull().default('0'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 10. Purchases & Purchase Items
export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id, { onDelete: 'restrict' })
    .notNull(),
  subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0'),
  paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  remainingAmount: numeric('remaining_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  paymentMethod: text('payment_method').notNull().default('cash'),
  notes: text('notes').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const purchaseItems = pgTable('purchase_items', {
  id: serial('id').primaryKey(),
  purchaseId: integer('purchase_id')
    .references(() => purchases.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id')
    .references(() => products.id, { onDelete: 'restrict' })
    .notNull(),
  productName: text('product_name').notNull(),
  quantity: integer('quantity').notNull(),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
});

// 11. Sales & Sale Items
export const sales = pgTable('sales', {
  id: serial('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  customerId: integer('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0'),
  discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0'),
  paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  remainingAmount: numeric('remaining_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  profitTotal: numeric('profit_total', { precision: 12, scale: 2 }).notNull().default('0'),
  commissionTotal: numeric('commission_total', { precision: 12, scale: 2 }).notNull().default('0'),
  paymentMethod: text('payment_method')
    .$type<'cash' | 'wallet' | 'transfer' | 'card' | 'credit'>()
    .notNull()
    .default('cash'),
  status: text('status')
    .$type<'completed' | 'returned' | 'cancelled'>()
    .notNull()
    .default('completed'),
  notes: text('notes').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const saleItems = pgTable('sale_items', {
  id: serial('id').primaryKey(),
  saleId: integer('sale_id')
    .references(() => sales.id, { onDelete: 'cascade' })
    .notNull(),
  productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
  productName: text('product_name').notNull(),
  category: text('category').notNull().default('إكسسوارات'),
  quantity: integer('quantity').notNull(),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull(),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
  discount: numeric('discount', { precision: 12, scale: 2 }).notNull().default('0'),
  lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
  lineProfit: numeric('line_profit', { precision: 12, scale: 2 }).notNull(),
  commissionAmount: numeric('commission_amount', { precision: 12, scale: 2 }).notNull().default('0'),
});

// 12. Customer & Supplier Payments
export const customerPayments = pgTable('customer_payments', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id')
    .references(() => customers.id, { onDelete: 'cascade' })
    .notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'),
  note: text('note').notNull().default(''),
  receivedByUserId: integer('received_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const supplierPayments = pgTable('supplier_payments', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id')
    .references(() => suppliers.id, { onDelete: 'cascade' })
    .notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paymentMethod: text('payment_method').notNull().default('cash'),
  note: text('note').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 13. Attendance
export const attendance = pgTable(
  'attendance',
  {
    id: serial('id').primaryKey(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    workDate: text('work_date').notNull(), // YYYY-MM-DD
    checkIn: text('check_in').default(''), // HH:MM
    checkOut: text('check_out').default(''), // HH:MM
    status: text('status')
      .$type<'present' | 'late' | 'absent' | 'leave'>()
      .notNull()
      .default('present'),
    lateMinutes: integer('late_minutes').notNull().default(0),
    workedHours: numeric('worked_hours', { precision: 6, scale: 2 }).notNull().default('0'),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('attendance_emp_date_idx').on(table.employeeId, table.workDate)],
);

// 14. Payroll Adjustments (bonuses, deductions, advances)
export const payrollAdjustments = pgTable('payroll_adjustments', {
  id: serial('id').primaryKey(),
  employeeId: integer('employee_id')
    .references(() => employees.id, { onDelete: 'cascade' })
    .notNull(),
  month: text('month').notNull(), // YYYY-MM
  type: text('type').$type<'bonus' | 'deduction' | 'advance'>().notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  note: text('note').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 15. Payroll Runs
export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: serial('id').primaryKey(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    month: text('month').notNull(), // YYYY-MM
    baseSalary: numeric('base_salary', { precision: 12, scale: 2 }).notNull().default('0'),
    commissions: numeric('commissions', { precision: 12, scale: 2 }).notNull().default('0'),
    bonuses: numeric('bonuses', { precision: 12, scale: 2 }).notNull().default('0'),
    deductions: numeric('deductions', { precision: 12, scale: 2 }).notNull().default('0'),
    advances: numeric('advances', { precision: 12, scale: 2 }).notNull().default('0'),
    absenceDeduction: numeric('absence_deduction', { precision: 12, scale: 2 }).notNull().default('0'),
    netSalary: numeric('net_salary', { precision: 12, scale: 2 }).notNull().default('0'),
    status: text('status').$type<'draft' | 'paid'>().notNull().default('draft'),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('payroll_emp_month_idx').on(table.employeeId, table.month)],
);

// 16. Printing Services
export const printingServices = pgTable('printing_services', {
  id: serial('id').primaryKey(),
  serviceType: text('service_type').notNull(),
  description: text('description').notNull().default(''),
  quantity: integer('quantity').notNull().default(1),
  unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull().default('0'),
  unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull().default('0'),
  total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0'),
  profit: numeric('profit', { precision: 12, scale: 2 }).notNull().default('0'),
  employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  paymentMethod: text('payment_method').notNull().default('cash'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 17. Mobile Repairs
export const repairs = pgTable('repairs', {
  id: serial('id').primaryKey(),
  ticketNumber: text('ticket_number').notNull().unique(),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  deviceType: text('device_type').notNull(),
  deviceModel: text('device_model').notNull().default(''),
  imei: text('imei').notNull().default(''),
  issueDescription: text('issue_description').notNull(),
  receivedCondition: text('received_condition').notNull().default('جيد'),
  accessoriesReceived: text('accessories_received').notNull().default('بدون ملحقات'),
  repairCost: numeric('repair_cost', { precision: 12, scale: 2 }).notNull().default('0'),
  partsCost: numeric('parts_cost', { precision: 12, scale: 2 }).notNull().default('0'),
  paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0'),
  partsUsedJson: jsonb('parts_used_json').$type<RepairPartUsed[]>().notNull().default([]),
  technicianId: integer('technician_id').references(() => employees.id, { onDelete: 'set null' }),
  status: text('status')
    .$type<'received' | 'inspecting' | 'repairing' | 'ready' | 'delivered'>()
    .notNull()
    .default('received'),
  expectedDelivery: text('expected_delivery').notNull().default(''),
  receivedAt: timestamp('received_at').defaultNow().notNull(),
  deliveredAt: timestamp('delivered_at'),
  notes: text('notes').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 18. Expenses
export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  expenseDate: text('expense_date').notNull(), // YYYY-MM-DD
  paymentMethod: text('payment_method').notNull().default('cash'),
  note: text('note').notNull().default(''),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 19. Audit Logs
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userEmail: text('user_email').notNull().default(''),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull().default(''),
  detailsJson: jsonb('details_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 20. Store Settings
export const storeSettings = pgTable('store_settings', {
  id: serial('id').primaryKey(),
  storeName: text('store_name').notNull().default('موبايل ميدو العبور'),
  storePhone: text('store_phone').notNull().default('01000000000'),
  storeAddress: text('store_address').notNull().default('الشارع الرئيسي - وسط البلد'),
  currency: text('currency').notNull().default('ج.م'),
  receiptFooter: text('receipt_footer').notNull().default('شكراً لتسوقكم معنا — الضمان سارٍ بإيصال الفاتورة'),
  defaultLabelSize: text('default_label_size').notNull().default('50x30'),
  taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 21. Wireless Scanner Pairing Sessions (Phone -> Computer POS Bridge)
export const scannerSessions = pgTable(
  'scanner_sessions',
  {
    id: serial('id').primaryKey(),
    code: text('code').notNull().unique(),
    secretToken: text('secret_token').notNull(),
    ownerUserId: integer('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('كاشير 1'),
    isActive: boolean('is_active').notNull().default(true),
    phoneConnectedAt: timestamp('phone_connected_at'),
    lastSeenAt: timestamp('last_seen_at'),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('scanner_sessions_owner_idx').on(table.ownerUserId, table.isActive)],
);

// 22. Wireless Scanner Events (Barcodes scanned by paired mobile phone)
export const scannerEvents = pgTable(
  'scanner_events',
  {
    id: serial('id').primaryKey(),
    sessionId: integer('session_id')
      .notNull()
      .references(() => scannerSessions.id, { onDelete: 'cascade' }),
    barcode: text('barcode').notNull(),
    productId: integer('product_id').references(() => products.id, { onDelete: 'set null' }),
    productName: text('product_name').notNull().default(''),
    salePrice: numeric('sale_price', { precision: 12, scale: 2 }).notNull().default('0'),
    availableQty: integer('available_qty').notNull().default(0),
    found: boolean('found').notNull().default(false),
    source: text('source').notNull().default('phone'),
    consumed: boolean('consumed').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('scanner_events_session_id_idx').on(table.sessionId, table.id)],
);

// 23. Mobile Wallet & Transfer Accounts (Vodafone Cash, InstaPay, etc.)
export const walletAccounts = pgTable('wallet_accounts', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  provider: text('provider')
    .$type<'vodafone_cash' | 'instapay' | 'orange_cash' | 'etisalat_cash' | 'we_pay' | 'other'>()
    .notNull()
    .default('vodafone_cash'),
  accountNumber: text('account_number').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 24. Wallet Daily Opening & Closing Reconciliation
export const walletDailyOpenings = pgTable(
  'wallet_daily_openings',
  {
    id: serial('id').primaryKey(),
    walletId: integer('wallet_id')
      .notNull()
      .references(() => walletAccounts.id, { onDelete: 'cascade' }),
    businessDate: text('business_date').notNull(), // YYYY-MM-DD
    openingBalance: numeric('opening_balance', { precision: 12, scale: 2 }).notNull().default('0'),
    openingCashDrawer: numeric('opening_cash_drawer', { precision: 12, scale: 2 }).notNull().default('0'),
    actualClosingBalance: numeric('actual_closing_balance', { precision: 12, scale: 2 }),
    notes: text('notes').notNull().default(''),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('wallet_opening_wallet_date_idx').on(table.walletId, table.businessDate)],
);

// 25. Wallet Transactions (Send / Receive / Top-up / Owner Withdraw)
export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: serial('id').primaryKey(),
    walletId: integer('wallet_id')
      .notNull()
      .references(() => walletAccounts.id, { onDelete: 'cascade' }),
    businessDate: text('business_date').notNull(), // YYYY-MM-DD
    txType: text('tx_type')
      .$type<'send_to_customer' | 'receive_from_customer' | 'topup' | 'withdraw_owner'>()
      .notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    fee: numeric('fee', { precision: 12, scale: 2 }).notNull().default('0'),
    counterparty: text('counterparty').notNull().default(''),
    employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    note: text('note').notNull().default(''),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('wallet_tx_date_wallet_idx').on(table.businessDate, table.walletId)],
);

// 26. Fawry Machine Daily Opening & Closing Reconciliation
export const fawryDailyOpenings = pgTable('fawry_daily_openings', {
  id: serial('id').primaryKey(),
  businessDate: text('business_date').notNull().unique(), // YYYY-MM-DD
  openingBalance: numeric('opening_balance', { precision: 12, scale: 2 }).notNull().default('0'),
  actualClosingBalance: numeric('actual_closing_balance', { precision: 12, scale: 2 }),
  notes: text('notes').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 27. Fawry Machine Transactions (Mobile Balance, Electricity, Gas, Water, Internet, Top-up, Other)
export type FawryServiceType =
  | 'mobile_balance'
  | 'electricity'
  | 'gas'
  | 'water'
  | 'internet'
  | 'other'
  | 'topup';

export const fawryTransactions = pgTable(
  'fawry_transactions',
  {
    id: serial('id').primaryKey(),
    businessDate: text('business_date').notNull(), // YYYY-MM-DD
    serviceType: text('service_type').$type<FawryServiceType>().notNull(),
    provider: text('provider').notNull().default(''), // e.g. فودافون، WE، شركة الكهرباء...
    customerRef: text('customer_ref').notNull().default(''), // phone number / meter / account
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    fee: numeric('fee', { precision: 12, scale: 2 }).notNull().default('0'),
    employeeId: integer('employee_id').references(() => employees.id, { onDelete: 'set null' }),
    note: text('note').notNull().default(''),
    createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('fawry_tx_date_idx').on(table.businessDate, table.serviceType)],
);

// 28. Daily Closures Archive (Saves each day's sales & profit snapshot when closing the day)
export interface DailyClosureSnapshotJson {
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
}

export const dailyClosures = pgTable(
  'daily_closures',
  {
    id: serial('id').primaryKey(),
    businessDate: text('business_date').notNull(), // YYYY-MM-DD
    month: text('month').notNull(), // YYYY-MM
    salesCount: integer('sales_count').notNull().default(0),
    salesRevenue: numeric('sales_revenue', { precision: 12, scale: 2 }).notNull().default('0'),
    salesGrossProfit: numeric('sales_gross_profit', { precision: 12, scale: 2 }).notNull().default('0'),
    salesCommissions: numeric('sales_commissions', { precision: 12, scale: 2 }).notNull().default('0'),
    printingCount: integer('printing_count').notNull().default(0),
    printingRevenue: numeric('printing_revenue', { precision: 12, scale: 2 }).notNull().default('0'),
    printingProfit: numeric('printing_profit', { precision: 12, scale: 2 }).notNull().default('0'),
    repairsCount: integer('repairs_count').notNull().default(0),
    repairsRevenue: numeric('repairs_revenue', { precision: 12, scale: 2 }).notNull().default('0'),
    repairsProfit: numeric('repairs_profit', { precision: 12, scale: 2 }).notNull().default('0'),
    walletFees: numeric('wallet_fees', { precision: 12, scale: 2 }).notNull().default('0'),
    fawryFees: numeric('fawry_fees', { precision: 12, scale: 2 }).notNull().default('0'),
    expensesTotal: numeric('expenses_total', { precision: 12, scale: 2 }).notNull().default('0'),
    grossRevenue: numeric('gross_revenue', { precision: 12, scale: 2 }).notNull().default('0'),
    netProfit: numeric('net_profit', { precision: 12, scale: 2 }).notNull().default('0'),
    expectedCash: numeric('expected_cash', { precision: 12, scale: 2 }).notNull().default('0'),
    detailsJson: jsonb('details_json').$type<DailyClosureSnapshotJson>().notNull().default({}),
    closedByUserId: integer('closed_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at').defaultNow().notNull(),
  },
  (table) => [index('daily_closures_month_date_idx').on(table.month, table.businessDate)],
);
