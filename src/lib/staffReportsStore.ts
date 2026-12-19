import type { CatalogServerRole, Product } from '../types';

export type ReportPeriodType = 'harian' | 'bulanan';

export interface CashierReportSubmission {
  id: string;
  periodType: ReportPeriodType;
  periodKey: string; // YYYY-MM-DD or YYYY-MM
  periodLabel: string;
  cashierName: string;
  totalTransactions: number;
  totalItemsSold: number;
  grossSales: number;
  totalCogs: number;
  grossProfit: number;
  cashTotal: number;
  nonCashTotal: number;
  cashReceived: number;
  changeAmount: number;
  notes: string;
  status: 'submitted' | 'reviewed';
  submittedAtIso: string;
  reviewedAtIso?: string;
}

export interface StaffAssignment {
  role: CatalogServerRole;
  displayName: string;
  title: string;
  task: string;
  shiftStatus: 'aktif' | 'istirahat' | 'inspeksi';
  updatedAtIso: string;
}

export interface ProductStockOverride {
  stockQty?: number;
  minStock?: number;
  avgCost?: number;
  sellPrice?: number;
  note?: string;
  updatedAtIso: string;
}

export type StockOverrideMap = Record<string, ProductStockOverride>;

const REPORTS_KEY = 'vs3d_cashier_reports_v1';
const ASSIGNMENTS_KEY = 'vs3d_staff_assignments_v1';
const OVERRIDES_KEY = 'vs3d_stock_overrides_v1';

const REPORTS_EVENT = 'vs3d-cashier-reports-changed';
const ASSIGNMENTS_EVENT = 'vs3d-staff-assignments-changed';
const OVERRIDES_EVENT = 'vs3d-stock-overrides-changed';

export const DEFAULT_STAFF_ASSIGNMENTS: StaffAssignment[] = [
  {
    role: 'owner',
    displayName: 'Owner / Manajer',
    title: 'Pemilik Toko',
    task: 'Kelola pegawai, cek barang & pantau laporan',
    shiftStatus: 'aktif',
    updatedAtIso: new Date().toISOString(),
  },
  {
    role: 'cashier',
    displayName: 'Kasir Utama',
    title: 'Kasir POS',
    task: 'Proses transaksi, cetak struk & kirim laporan ke Owner',
    shiftStatus: 'aktif',
    updatedAtIso: new Date().toISOString(),
  },
  {
    role: 'service',
    displayName: 'Staf Layanan',
    title: 'Konter Layanan',
    task: 'Bantu katalog konsumen & transaksi layanan',
    shiftStatus: 'aktif',
    updatedAtIso: new Date().toISOString(),
  },
  {
    role: 'warehouse',
    displayName: 'Pegawai Gudang',
    title: 'Stok & Inventori',
    task: 'Kelola detail produk, restock & audit stok minimum',
    shiftStatus: 'aktif',
    updatedAtIso: new Date().toISOString(),
  },
];

export function loadCashierReports(): CashierReportSubmission[] {
  try {
    const raw = window.localStorage.getItem(REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CashierReportSubmission[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function submitCashierReport(
  report: Omit<CashierReportSubmission, 'id' | 'status' | 'submittedAtIso'>,
): CashierReportSubmission[] {
  const entry: CashierReportSubmission = {
    ...report,
    id: `rpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    status: 'submitted',
    submittedAtIso: new Date().toISOString(),
  };
  const next = [entry, ...loadCashierReports()].slice(0, 100);
  try {
    window.localStorage.setItem(REPORTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(REPORTS_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function markCashierReportReviewed(reportId: string): CashierReportSubmission[] {
  const next = loadCashierReports().map((r) =>
    r.id === reportId
      ? { ...r, status: 'reviewed' as const, reviewedAtIso: new Date().toISOString() }
      : r,
  );
  try {
    window.localStorage.setItem(REPORTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(REPORTS_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function subscribeCashierReports(
  listener: (reports: CashierReportSubmission[]) => void,
): () => void {
  const handler = () => listener(loadCashierReports());
  window.addEventListener(REPORTS_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(REPORTS_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function loadStaffAssignments(): StaffAssignment[] {
  try {
    const raw = window.localStorage.getItem(ASSIGNMENTS_KEY);
    if (!raw) return DEFAULT_STAFF_ASSIGNMENTS;
    const parsed = JSON.parse(raw) as StaffAssignment[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_STAFF_ASSIGNMENTS;
    return DEFAULT_STAFF_ASSIGNMENTS.map((def) => {
      const found = parsed.find((item) => item.role === def.role);
      return found ? { ...def, ...found } : def;
    });
  } catch {
    return DEFAULT_STAFF_ASSIGNMENTS;
  }
}

export function updateStaffAssignment(
  role: CatalogServerRole,
  patch: Partial<Pick<StaffAssignment, 'displayName' | 'task' | 'shiftStatus'>>,
): StaffAssignment[] {
  const next = loadStaffAssignments().map((item) =>
    item.role === role
      ? { ...item, ...patch, updatedAtIso: new Date().toISOString() }
      : item,
  );
  try {
    window.localStorage.setItem(ASSIGNMENTS_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(ASSIGNMENTS_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function subscribeStaffAssignments(
  listener: (list: StaffAssignment[]) => void,
): () => void {
  const handler = () => listener(loadStaffAssignments());
  window.addEventListener(ASSIGNMENTS_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(ASSIGNMENTS_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function loadStockOverrides(): StockOverrideMap {
  try {
    const raw = window.localStorage.getItem(OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StockOverrideMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStockOverride(
  productId: string,
  patch: Omit<ProductStockOverride, 'updatedAtIso'>,
): StockOverrideMap {
  const current = loadStockOverrides();
  const next: StockOverrideMap = {
    ...current,
    [productId]: {
      ...current[productId],
      ...patch,
      updatedAtIso: new Date().toISOString(),
    },
  };
  try {
    window.localStorage.setItem(OVERRIDES_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(OVERRIDES_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function subscribeStockOverrides(
  listener: (map: StockOverrideMap) => void,
): () => void {
  const handler = () => listener(loadStockOverrides());
  window.addEventListener(OVERRIDES_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(OVERRIDES_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function applyStockOverrides(products: Product[], overrides: StockOverrideMap): Product[] {
  if (!overrides || Object.keys(overrides).length === 0) return products;
  return products.map((p) => {
    const ov = overrides[p.id];
    if (!ov) return p;
    return {
      ...p,
      stockQty: typeof ov.stockQty === 'number' ? Math.max(0, Math.round(ov.stockQty)) : p.stockQty,
      minStock: typeof ov.minStock === 'number' ? Math.max(0, Math.round(ov.minStock)) : p.minStock,
      avgCost: typeof ov.avgCost === 'number' ? Math.max(0, Math.round(ov.avgCost)) : p.avgCost,
      sellPrice: typeof ov.sellPrice === 'number' ? Math.max(0, Math.round(ov.sellPrice)) : p.sellPrice,
    };
  });
}
