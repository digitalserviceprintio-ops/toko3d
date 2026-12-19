import type { Timestamp } from 'firebase/firestore';

export type UserRole = 'owner' | 'kasir';

export interface UserProfile {
  uid: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  storeId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StoreSettings {
  id?: string;
  storeName: string;
  tagline: string;
  address: string;
  phone: string;
  receiptFooter: string;
  requireApprovalForVoid: boolean;
  requireApprovalForAdjustment: boolean;
  expenseApprovalLimit: number;
  initialized: boolean;
  demoSeeded?: boolean;
  ownerUid: string;
  updatedAt?: Timestamp;
}

export interface Category {
  id: string;
  name: string;
  code?: string;
  description?: string;
  icon?: string;
  active?: boolean;
  createdAt?: Timestamp;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  description?: string;
  imageUrl?: string;
  categoryId: string;
  categoryName: string;
  brand?: string;
  unit: string;
  avgCost: number;
  purchasePrice?: number;
  sellPrice: number;
  stockQty: number;
  minStock: number;
  isPhysical?: boolean;
  supplierId?: string;
  supplierName?: string;
  locationId?: string;
  locationName?: string;
  locationStocks?: Record<string, number>;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Supplier {
  id: string;
  name: string;
  contact?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  notes?: string;
  active?: boolean;
  createdAt?: Timestamp;
}

export interface StockLocation {
  id: string;
  code: string;
  name: string;
  description?: string;
  locationType: 'rack' | 'display' | 'cashier' | 'warehouse' | 'other';
  zone: StoreZone;
  active: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  sku: string;
  qty: number;
  receivedQty?: number;
  returnedQty?: number;
  unitCost: number;
  subtotal: number;
}

export type PurchasePaymentMethod = 'cash' | 'transfer' | 'credit';
export type PurchasePaymentStatus = 'unpaid' | 'partial' | 'paid';
export type PurchaseStatus = 'draft' | 'waiting' | 'partial' | 'received' | 'cancelled' | 'returned';

export interface Purchase {
  id: string;
  purchaseNo: string;
  purchaseDate?: string;
  supplierId: string;
  supplierName: string;
  paymentMethod: PurchasePaymentMethod;
  paymentStatus?: PurchasePaymentStatus;
  cashAccountId?: string;
  status: PurchaseStatus;
  subtotal?: number;
  discount?: number;
  taxAmount?: number;
  additionalCost?: number;
  totalAmount: number;
  notes?: string;
  receiptRef?: string;
  locationId?: string;
  locationName?: string;
  idempotencyKey: string;
  items: PurchaseItem[];
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type InventoryMovementType =
  | 'IN'
  | 'OUT'
  | 'ADJUST'
  | 'PURCHASE_RETURN'
  | 'SALE_RETURN'
  | 'OPNAME'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT';

export interface InventoryMovement {
  id: string;
  docNo?: string;
  productId: string;
  productName: string;
  categoryName?: string;
  locationId?: string;
  locationName?: string;
  type: InventoryMovementType;
  source?: string;
  reason?: string;
  qtyDelta: number;
  qtyIn?: number;
  qtyOut?: number;
  qtyBefore: number;
  qtyAfter: number;
  unitCost: number;
  totalValue?: number;
  referenceType: string;
  referenceId: string;
  receiptRef?: string;
  notes?: string;
  createdBy: string;
  actorName?: string;
  createdAt?: Timestamp;
}

export interface StockTransferItem {
  productId: string;
  productName: string;
  sku: string;
  qty: number;
}

export interface StockTransfer {
  id: string;
  transferNo: string;
  transferDate: string;
  sourceLocationId: string;
  sourceLocationName: string;
  destinationLocationId: string;
  destinationLocationName: string;
  status: 'draft' | 'in_progress' | 'completed' | 'cancelled';
  items: StockTransferItem[];
  notes?: string;
  createdBy: string;
  createdByName: string;
  approvedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StockOpnameItem {
  productId: string;
  sku: string;
  productName: string;
  categoryName: string;
  unit: string;
  systemQty: number;
  physicalQty: number;
  diffQty: number;
  unitCost: number;
  diffValue: number;
  notes?: string;
}

export interface StockOpname {
  id: string;
  opnameNo: string;
  opnameDate: string;
  scope: 'all' | 'category';
  categoryId?: string;
  categoryName?: string;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  items: StockOpnameItem[];
  totalDiffValue: number;
  notes?: string;
  createdBy: string;
  createdByName: string;
  approvedBy?: string;
  approvedAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CashAccountType = 'cash' | 'bank' | 'ewallet' | 'service' | 'clearing';

export interface CashAccount {
  id: string;
  code: string;
  name: string;
  type: CashAccountType;
  coaCode: string;
  balance: number;
  accountNumber?: string;
  active: boolean;
  updatedAt?: Timestamp;
}

export type CashMovementType =
  | 'IN'
  | 'OUT'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'CAPITAL'
  | 'EXPENSE'
  | 'ADJUST';

export interface CashMovement {
  id: string;
  accountId: string;
  accountName: string;
  type: CashMovementType;
  amount: number;
  balanceAfter: number;
  referenceType: string;
  referenceId: string;
  description: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface Expense {
  id: string;
  expenseNo: string;
  category: string;
  description: string;
  amount: number;
  cashAccountId: string;
  cashAccountName: string;
  status: 'pending_approval' | 'posted' | 'rejected';
  receiptRef?: string;
  createdBy: string;
  approvedBy?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Shift {
  id: string;
  shiftNo: string;
  cashierUid: string;
  cashierName: string;
  openingCash: number;
  expectedCash: number;
  physicalCash?: number;
  variance?: number;
  varianceNote?: string;
  status: 'open' | 'submitted' | 'approved';
  cashSalesTotal: number;
  cashWithdrawalsOut: number;
  cashDepositsIn: number;
  openedAt?: Timestamp;
  closedAt?: Timestamp;
  approvedBy?: string;
  approvedAt?: Timestamp;
}

export interface SaleItem {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  subtotal: number;
}

export type PaymentMethod = 'cash' | 'transfer' | 'qris';

export interface SalePayment {
  method: PaymentMethod;
  accountId: string;
  accountName: string;
  amount: number;
  referenceNo?: string;
}

export interface Sale {
  id: string;
  invoiceNo: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  customerName: string;
  items: SaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  totalCogs: number;
  payments: SalePayment[];
  cashReceived: number;
  changeAmount: number;
  status: 'posted' | 'void_pending' | 'voided' | 'returned';
  notes?: string;
  idempotencyKey: string;
  journalId?: string;
  reversalJournalId?: string;
  voidReason?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type ServiceType =
  | 'pulsa'
  | 'token_listrik'
  | 'tagihan'
  | 'transfer'
  | 'ewallet'
  | 'tarik_tunai';

export type ServiceStatus = 'draft' | 'pending' | 'success' | 'failed' | 'cancelled';

export interface ServiceTransaction {
  id: string;
  trxNo: string;
  idempotencyKey: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  serviceType: ServiceType;
  provider: string;
  destination: string;
  customerName?: string;
  principalAmount: number;
  costAmount: number;
  serviceFee: number;
  totalCustomerPay: number;
  sourceAccountId: string;
  sourceAccountName: string;
  settlementAccountId?: string;
  handoverMethod: PaymentMethod;
  referenceNo: string;
  status: ServiceStatus;
  notes?: string;
  journalId?: string;
  reversalJournalId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CoaCategory = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';

export interface ChartOfAccount {
  code: string;
  name: string;
  category: CoaCategory;
  normalBalance: 'debit' | 'credit';
  isSystem: boolean;
  balance: number;
  updatedAt?: Timestamp;
}

export interface JournalLine {
  coaCode: string;
  coaName: string;
  debit: number;
  credit: number;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  journalNo: string;
  date: string;
  description: string;
  referenceType: string;
  referenceId: string;
  totalDebit: number;
  totalCredit: number;
  isReversal: boolean;
  reversesJournalId?: string;
  idempotencyKey: string;
  lines: JournalLine[];
  createdBy: string;
  createdAt?: Timestamp;
}

export type ApprovalType =
  | 'void_sale'
  | 'return_sale'
  | 'stock_opname'
  | 'stock_adjust'
  | 'expense'
  | 'shift_variance'
  | 'balance_adjust';

export interface Approval {
  id: string;
  type: ApprovalType;
  referenceType: string;
  referenceId: string;
  title: string;
  reason: string;
  amount: number;
  requestedBy: string;
  requestedByName: string;
  status: 'pending' | 'approved' | 'rejected';
  decisionNote?: string;
  decidedBy?: string;
  decidedAt?: Timestamp;
  createdAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  actorUid: string;
  actorName: string;
  actorRole: UserRole;
  createdAt?: Timestamp;
}

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  level: 'info' | 'warning' | 'alert';
  targetRole: 'all' | 'owner' | 'kasir';
  read: boolean;
  referenceType?: string;
  referenceId?: string;
  createdAt?: Timestamp;
}

export type StoreEventType =
  | 'SALE_CREATED'
  | 'PRODUCT_ADDED'
  | 'PAYMENT_SUCCESS'
  | 'CASH_WITHDRAWAL'
  | 'DIGITAL_SERVICE'
  | 'STOCK_IN'
  | 'STOCK_OUT'
  | 'STOCK_TRANSFER'
  | 'STOCK_OPNAME'
  | 'SHIFT_OPENED'
  | 'SHIFT_CLOSED'
  | 'REVERSAL_POSTED';

export type StoreZone =
  | 'entrance'
  | 'cashier'
  | 'service'
  | 'rack'
  | 'warehouse'
  | 'owner'
  | 'lounge';

export interface StoreEvent {
  id: string;
  eventType: StoreEventType;
  label: string;
  amount: number;
  zone: StoreZone;
  referenceId: string;
  actorName: string;
  createdAt?: Timestamp;
}

export type InventorySubRoute =
  | 'inv_dashboard'
  | 'inv_products'
  | 'inv_categories'
  | 'inv_suppliers'
  | 'inv_purchases'
  | 'inv_stock_in'
  | 'inv_stock_out'
  | 'inv_transfers'
  | 'inv_opname'
  | 'inv_min_stock'
  | 'inv_history'
  | 'inv_labels'
  | 'inv_reports';

export type NavRoute =
  | 'dashboard'
  | 'pos'
  | 'services'
  | 'inventory'
  | InventorySubRoute
  | 'finance'
  | 'accounting'
  | 'shifts'
  | 'audit'
  | 'store3d'
  | 'settings';

export type CrowdLevel = 'sepi' | 'sedang' | 'ramai';
export type CatalogServerRole = 'cashier' | 'service' | 'owner' | 'warehouse';

export interface PendingPosOrder {
  id: string;
  customerName: string;
  servedBy: CatalogServerRole;
  crowdLevel: CrowdLevel;
  items: { productId: string; qty: number }[];
  paidAmount?: number;
}

