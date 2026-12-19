import { Timestamp } from 'firebase/firestore';
import type {
  PendingPosOrder,
  Product,
  Sale,
  SaleItem,
  ServiceTransaction,
  ServiceType,
} from '../types';

const STORAGE_KEY = 'vs3d_customer_history_v1';
const CHANGE_EVENT = 'vs3d-customer-history-changed';
const MAX_HISTORY_ITEMS = 150;

const QUEUE_STORAGE_KEY = 'vs3d_active_queue_v1';
const QUEUE_CHANGE_EVENT = 'vs3d-active-queue-changed';
const MAX_QUEUE_ITEMS = 25;

const SERVICE_STORAGE_KEY = 'vs3d_direct_services_v1';
const SERVICE_CHANGE_EVENT = 'vs3d-direct-services-changed';
const MAX_SERVICE_ITEMS = 150;

interface StoredGuestSale {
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
  payments: Sale['payments'];
  cashReceived: number;
  changeAmount: number;
  status: Sale['status'];
  notes?: string;
  idempotencyKey: string;
  createdAtIso: string;
}

interface StoredDirectService {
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
  handoverMethod: ServiceTransaction['handoverMethod'];
  referenceNo: string;
  status: ServiceTransaction['status'];
  notes?: string;
  createdAtIso: string;
}

export function loadActiveQueue(): PendingPosOrder[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PendingPosOrder[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (o) =>
          o &&
          typeof o.id === 'string' &&
          typeof o.customerName === 'string' &&
          Array.isArray(o.items) &&
          o.items.length > 0,
      )
      .slice(0, MAX_QUEUE_ITEMS)
      .map((o) => ({
        id: o.id,
        customerName: o.customerName,
        servedBy: (o.servedBy === 'cashier' ? 'cashier' : 'service') as PendingPosOrder['servedBy'],
        crowdLevel: o.crowdLevel || 'sepi',
        items: o.items
          .filter((it) => it && typeof it.productId === 'string' && Number(it.qty) > 0)
          .map((it) => ({ productId: it.productId, qty: Math.max(1, Math.round(Number(it.qty))) })),
        paidAmount:
          typeof o.paidAmount === 'number' && o.paidAmount > 0 ? Math.round(o.paidAmount) : undefined,
      }))
      .filter((o) => o.items.length > 0);
  } catch {
    return [];
  }
}

export function saveActiveQueue(orders: PendingPosOrder[]): void {
  try {
    const trimmed = orders.slice(0, MAX_QUEUE_ITEMS);
    window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
    window.dispatchEvent(new Event(QUEUE_CHANGE_EVENT));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function subscribeActiveQueue(listener: (orders: PendingPosOrder[]) => void): () => void {
  const handler = () => listener(loadActiveQueue());
  window.addEventListener(QUEUE_CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(QUEUE_CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function loadDirectServices(): ServiceTransaction[] {
  try {
    const raw = window.localStorage.getItem(SERVICE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredDirectService[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.id === 'string' && typeof s.trxNo === 'string')
      .map((s) => {
        const dt = s.createdAtIso ? new Date(s.createdAtIso) : new Date();
        return {
          id: s.id,
          trxNo: s.trxNo,
          idempotencyKey: s.idempotencyKey || s.id,
          shiftId: s.shiftId || 'konter_langsung',
          cashierUid: s.cashierUid || 'staf_layanan',
          cashierName: s.cashierName || 'Staf Layanan',
          serviceType: s.serviceType,
          provider: s.provider || 'Umum',
          destination: s.destination || '-',
          customerName: s.customerName || 'Pelanggan Umum',
          principalAmount: Number(s.principalAmount) || 0,
          costAmount: Number(s.costAmount) || 0,
          serviceFee: Number(s.serviceFee) || 0,
          totalCustomerPay: Number(s.totalCustomerPay) || 0,
          sourceAccountId: s.sourceAccountId || 'kas_tunai',
          sourceAccountName: s.sourceAccountName || 'Kas Konter Layanan',
          handoverMethod: s.handoverMethod || 'cash',
          referenceNo: s.referenceNo || s.trxNo,
          status: s.status || 'success',
          notes: s.notes,
          createdAt: Timestamp.fromDate(Number.isNaN(dt.getTime()) ? new Date() : dt),
        };
      });
  } catch {
    return [];
  }
}

export function saveDirectService(trx: ServiceTransaction): ServiceTransaction[] {
  const existing = loadDirectServices();
  const next = [trx, ...existing.filter((s) => s.id !== trx.id)].slice(0, MAX_SERVICE_ITEMS);
  try {
    const serialized: StoredDirectService[] = next.map((s) => ({
      id: s.id,
      trxNo: s.trxNo,
      idempotencyKey: s.idempotencyKey,
      shiftId: s.shiftId,
      cashierUid: s.cashierUid,
      cashierName: s.cashierName,
      serviceType: s.serviceType,
      provider: s.provider,
      destination: s.destination,
      customerName: s.customerName,
      principalAmount: s.principalAmount,
      costAmount: s.costAmount,
      serviceFee: s.serviceFee,
      totalCustomerPay: s.totalCustomerPay,
      sourceAccountId: s.sourceAccountId,
      sourceAccountName: s.sourceAccountName,
      handoverMethod: s.handoverMethod,
      referenceNo: s.referenceNo,
      status: s.status,
      notes: s.notes,
      createdAtIso: s.createdAt ? s.createdAt.toDate().toISOString() : new Date().toISOString(),
    }));
    window.localStorage.setItem(SERVICE_STORAGE_KEY, JSON.stringify(serialized));
    window.dispatchEvent(new Event(SERVICE_CHANGE_EVENT));
  } catch {
    // Ignore storage quota errors gracefully
  }
  return next;
}

export function subscribeDirectServices(
  listener: (services: ServiceTransaction[]) => void,
): () => void {
  const handler = () => listener(loadDirectServices());
  window.addEventListener(SERVICE_CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SERVICE_CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function buildDirectServiceTransaction(params: {
  customerName: string;
  serviceType: ServiceType;
  provider: string;
  destination: string;
  principalAmount: number;
  serviceFee: number;
  handoverMethod: ServiceTransaction['handoverMethod'];
  notes?: string;
}): ServiceTransaction {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = String((loadDirectServices().length + 1) % 1000).padStart(3, '0');
  const prefix = params.serviceType === 'tarik_tunai' ? 'TRK' : 'LYN';
  const id = `svc_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
  const trxNo = `${prefix}-${y}${m}${d}-${seq}`;
  const principal = Math.max(0, Math.round(params.principalAmount));
  const fee = Math.max(0, Math.round(params.serviceFee));

  return {
    id,
    trxNo,
    idempotencyKey: id,
    shiftId: 'konter_langsung',
    cashierUid: 'staf_layanan',
    cashierName: 'Staf Layanan',
    serviceType: params.serviceType,
    provider: params.provider.trim() || 'Umum',
    destination: params.destination.trim() || '-',
    customerName: params.customerName.trim() || 'Pelanggan Umum',
    principalAmount: principal,
    costAmount: principal,
    serviceFee: fee,
    totalCustomerPay: params.serviceType === 'tarik_tunai' ? principal + fee : principal + fee,
    sourceAccountId: params.serviceType === 'tarik_tunai' ? 'kas_tunai' : 'saldo_konter',
    sourceAccountName:
      params.serviceType === 'tarik_tunai' ? 'Kas Tunai Konter' : 'Saldo Layanan Konter',
    handoverMethod: params.handoverMethod,
    referenceNo: trxNo,
    status: 'success',
    notes:
      params.notes?.trim() ||
      `Layanan dari katalog Staf Layanan (${params.serviceType === 'tarik_tunai' ? 'Tarik Tunai' : 'Konter'}).`,
    createdAt: Timestamp.fromDate(now),
  };
}

export function loadGuestCustomerHistory(): Sale[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredGuestSale[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.id === 'string' && typeof s.invoiceNo === 'string')
      .map((s) => {
        const dt = s.createdAtIso ? new Date(s.createdAtIso) : new Date();
        return {
          id: s.id,
          invoiceNo: s.invoiceNo,
          shiftId: s.shiftId || 'kasir_langsung',
          cashierUid: s.cashierUid || 'kasir_toko',
          cashierName: s.cashierName || 'Kasir Toko',
          customerName: s.customerName || 'Pelanggan Umum',
          items: Array.isArray(s.items) ? s.items : [],
          subtotal: Number(s.subtotal) || 0,
          discount: Number(s.discount) || 0,
          total: Number(s.total) || 0,
          totalCogs: Number(s.totalCogs) || 0,
          payments: Array.isArray(s.payments) ? s.payments : [],
          cashReceived: Number(s.cashReceived) || 0,
          changeAmount: Number(s.changeAmount) || 0,
          status: s.status || 'posted',
          notes: s.notes,
          idempotencyKey: s.idempotencyKey || s.id,
          createdAt: Timestamp.fromDate(Number.isNaN(dt.getTime()) ? new Date() : dt),
        };
      });
  } catch {
    return [];
  }
}

export function saveGuestCustomerSale(sale: Sale): Sale[] {
  const existing = loadGuestCustomerHistory();
  const next = [sale, ...existing.filter((s) => s.id !== sale.id)].slice(0, MAX_HISTORY_ITEMS);
  try {
    const serialized: StoredGuestSale[] = next.map((s) => ({
      id: s.id,
      invoiceNo: s.invoiceNo,
      shiftId: s.shiftId,
      cashierUid: s.cashierUid,
      cashierName: s.cashierName,
      customerName: s.customerName,
      items: s.items,
      subtotal: s.subtotal,
      discount: s.discount,
      total: s.total,
      totalCogs: s.totalCogs,
      payments: s.payments,
      cashReceived: s.cashReceived,
      changeAmount: s.changeAmount,
      status: s.status,
      notes: s.notes,
      idempotencyKey: s.idempotencyKey,
      createdAtIso: s.createdAt ? s.createdAt.toDate().toISOString() : new Date().toISOString(),
    }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(serialized));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Ignore storage quota errors gracefully
  }
  return next;
}

export function subscribeGuestCustomerHistory(listener: (sales: Sale[]) => void): () => void {
  const handler = () => listener(loadGuestCustomerHistory());
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function buildDirectCashierSale(
  order: PendingPosOrder,
  rows: { product: Product; qty: number; subtotal: number }[],
  paidAmount: number,
): Sale {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const seq = String((loadGuestCustomerHistory().length + 1) % 1000).padStart(3, '0');
  const id = `direct_${now.getTime()}_${Math.random().toString(36).slice(2, 6)}`;
  const invoiceNo = `TRX-${y}${m}${d}-${seq}`;

  const items: SaleItem[] = rows.map(({ product, qty, subtotal }) => ({
    productId: product.id,
    sku: product.sku,
    name: product.name,
    unit: product.unit,
    qty,
    unitPrice: product.sellPrice,
    unitCost: product.avgCost,
    discount: 0,
    subtotal,
  }));

  const total = items.reduce((sum, it) => sum + it.subtotal, 0);
  const totalCogs = items.reduce((sum, it) => sum + it.qty * it.unitCost, 0);
  const cashReceived = paidAmount >= total ? paidAmount : total;
  const changeAmount = Math.max(0, cashReceived - total);

  const serverLabel = order.servedBy === 'service' ? 'Staf Layanan' : 'Kasir';

  return {
    id,
    invoiceNo,
    shiftId: 'kasir_langsung',
    cashierUid: 'kasir_toko',
    cashierName: 'Kasir Toko',
    customerName: order.customerName.trim() || 'Pelanggan Umum',
    items,
    subtotal: total,
    discount: 0,
    total,
    totalCogs,
    payments: [
      {
        method: 'cash',
        accountId: 'kas_tunai',
        accountName: 'Kas Tunai Kasir',
        amount: total,
      },
    ],
    cashReceived,
    changeAmount,
    status: 'posted',
    notes: `Pelayanan langsung kasir 3D (katalog oleh ${serverLabel} · kondisi ${order.crowdLevel})`,
    idempotencyKey: id,
    createdAt: Timestamp.fromDate(now),
  };
}
