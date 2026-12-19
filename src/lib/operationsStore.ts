import type { PendingPosOrder, Product, Sale, ServiceTransaction } from '../types';
import type { StaffAssignment } from './staffReportsStore';

export type EmployeeRoleKey = 'cashier' | 'service' | 'warehouse' | 'owner';

export interface OperationalSchedule {
  isOpen: boolean;
  openTime: string; // HH:mm
  closeTime: string; // HH:mm
  activeDays: number[]; // 0=Min .. 6=Sab
  breakNote: string;
  currentSessionNo: string;
  lastOpenedAtIso?: string;
  lastClosedAtIso?: string;
  updatedAtIso: string;
}

export interface EmployeeClosingChecklistItem {
  id: string;
  label: string;
  checked: boolean;
}

export interface CashierClosingMetrics {
  transactionsCount: number;
  itemsSold: number;
  grossSales: number;
  cashSystem: number;
  cashActual: number;
  nonCashTotal: number;
  receiptsPrinted: number;
  voidOrCancelCount: number;
}

export interface ServiceClosingMetrics {
  assistedOrders: number;
  assistedSales: number;
  serviceTransactionsCount: number;
  serviceFeeTotal: number;
  complaintsCount: number;
  pendingQueueCount: number;
}

export interface WarehouseClosingMetrics {
  skuChecked: number;
  totalUnits: number;
  lowStockCount: number;
  outOfStockCount: number;
  adjustedItemsCount: number;
  physicalVarianceCount: number;
}

export interface OwnerClosingMetrics {
  totalRevenue: number;
  totalCogs: number;
  grossProfit: number;
  verifiedCashVariance: number;
  nextDayPlan: string;
}

export interface EmployeeClosingReport {
  role: EmployeeRoleKey;
  roleLabel: string;
  employeeName: string;
  status: 'draft' | 'submitted';
  cashierMetrics?: CashierClosingMetrics;
  serviceMetrics?: ServiceClosingMetrics;
  warehouseMetrics?: WarehouseClosingMetrics;
  ownerMetrics?: OwnerClosingMetrics;
  checklist: EmployeeClosingChecklistItem[];
  correctionNotes: string;
  recapConfirmed: boolean;
  correctionVerified: boolean;
  submittedAtIso?: string;
  updatedAtIso: string;
}

export interface OperationalClosingDraft {
  sessionNo: string;
  dateKey: string;
  startedAtIso: string;
  finalNote: string;
  reports: EmployeeClosingReport[];
}

export interface OperationalClosingRecord {
  id: string;
  sessionNo: string;
  dateKey: string;
  openTime: string;
  closeTime: string;
  closedAtIso: string;
  closedBy: string;
  totalSales: number;
  totalTransactions: number;
  cashSystem: number;
  cashActual: number;
  cashVariance: number;
  finalNote: string;
  reports: EmployeeClosingReport[];
}

export const DAY_OPTIONS: { value: number; short: string; full: string }[] = [
  { value: 1, short: 'Sen', full: 'Senin' },
  { value: 2, short: 'Sel', full: 'Selasa' },
  { value: 3, short: 'Rab', full: 'Rabu' },
  { value: 4, short: 'Kam', full: 'Kamis' },
  { value: 5, short: 'Jum', full: 'Jumat' },
  { value: 6, short: 'Sab', full: 'Sabtu' },
  { value: 0, short: 'Min', full: 'Minggu' },
];

export const EMPLOYEE_ROLE_ORDER: EmployeeRoleKey[] = ['cashier', 'service', 'warehouse', 'owner'];

export const EMPLOYEE_ROLE_LABELS: Record<EmployeeRoleKey, string> = {
  cashier: 'Kasir',
  service: 'Staf Layanan',
  warehouse: 'Pegawai Gudang',
  owner: 'Owner / Penanggung Jawab',
};

const SCHEDULE_KEY = 'vs3d_operational_schedule_v1';
const DRAFT_KEY = 'vs3d_closing_draft_v1';
const HISTORY_KEY = 'vs3d_closing_history_v1';

const SCHEDULE_EVENT = 'vs3d-operational-schedule-changed';
const DRAFT_EVENT = 'vs3d-closing-draft-changed';
const HISTORY_EVENT = 'vs3d-closing-history-changed';

export function getTodayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateSessionNo(date = new Date(), seq = 1): string {
  const key = getTodayDateKey(date).replace(/-/g, '');
  return `OPR-${key}-${String(seq).padStart(2, '0')}`;
}

export function getDefaultSchedule(): OperationalSchedule {
  const now = new Date();
  return {
    isOpen: true,
    openTime: '08:00',
    closeTime: '21:00',
    activeDays: [1, 2, 3, 4, 5, 6, 0],
    breakNote: 'Istirahat siang bergantian tanpa menutup kasir.',
    currentSessionNo: generateSessionNo(now, 1),
    lastOpenedAtIso: now.toISOString(),
    updatedAtIso: now.toISOString(),
  };
}

export function loadSchedule(): OperationalSchedule {
  try {
    const raw = window.localStorage.getItem(SCHEDULE_KEY);
    if (!raw) return getDefaultSchedule();
    const parsed = JSON.parse(raw) as Partial<OperationalSchedule>;
    const def = getDefaultSchedule();
    return {
      ...def,
      ...parsed,
      activeDays:
        Array.isArray(parsed.activeDays) && parsed.activeDays.length > 0
          ? parsed.activeDays
          : def.activeDays,
    };
  } catch {
    return getDefaultSchedule();
  }
}

export function saveSchedule(next: OperationalSchedule): OperationalSchedule {
  const stamped: OperationalSchedule = {
    ...next,
    updatedAtIso: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(SCHEDULE_KEY, JSON.stringify(stamped));
    window.dispatchEvent(new Event(SCHEDULE_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return stamped;
}

export function subscribeSchedule(listener: (schedule: OperationalSchedule) => void): () => void {
  const handler = () => listener(loadSchedule());
  window.addEventListener(SCHEDULE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(SCHEDULE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function isStoreWithinSchedule(schedule: OperationalSchedule, now = new Date()): boolean {
  if (!schedule.activeDays.includes(now.getDay())) return false;
  const [oh, om] = (schedule.openTime || '08:00').split(':').map(Number);
  const [ch, cm] = (schedule.closeTime || '21:00').split(':').map(Number);
  const curMins = now.getHours() * 60 + now.getMinutes();
  const openMins = (oh || 0) * 60 + (om || 0);
  const closeMins = (ch || 0) * 60 + (cm || 0);
  if (closeMins >= openMins) {
    return curMins >= openMins && curMins <= closeMins;
  }
  return curMins >= openMins || curMins <= closeMins;
}

export function loadActiveClosingDraft(): OperationalClosingDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OperationalClosingDraft;
    if (!parsed || !Array.isArray(parsed.reports) || parsed.reports.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveActiveClosingDraft(draft: OperationalClosingDraft): OperationalClosingDraft {
  try {
    window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    window.dispatchEvent(new Event(DRAFT_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return draft;
}

export function clearActiveClosingDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_KEY);
    window.dispatchEvent(new Event(DRAFT_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

export function subscribeActiveClosingDraft(
  listener: (draft: OperationalClosingDraft | null) => void,
): () => void {
  const handler = () => listener(loadActiveClosingDraft());
  window.addEventListener(DRAFT_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(DRAFT_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

export function loadClosingHistory(): OperationalClosingRecord[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OperationalClosingRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function archiveClosingRecord(record: OperationalClosingRecord): OperationalClosingRecord[] {
  const next = [record, ...loadClosingHistory().filter((r) => r.id !== record.id)].slice(0, 120);
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(HISTORY_EVENT));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function subscribeClosingHistory(
  listener: (history: OperationalClosingRecord[]) => void,
): () => void {
  const handler = () => listener(loadClosingHistory());
  window.addEventListener(HISTORY_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(HISTORY_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}

function getSaleDateKey(sale: Sale): string {
  const dt =
    sale.createdAt && typeof sale.createdAt.toDate === 'function'
      ? sale.createdAt.toDate()
      : new Date();
  return getTodayDateKey(dt);
}

function getServiceDateKey(svc: ServiceTransaction): string {
  const dt =
    svc.createdAt && typeof svc.createdAt.toDate === 'function'
      ? svc.createdAt.toDate()
      : new Date();
  return getTodayDateKey(dt);
}

export function buildClosingDraftFromLiveData(params: {
  sessionNo: string;
  dateKey?: string;
  salesHistory: Sale[];
  services: ServiceTransaction[];
  products: Product[];
  activeQueue: PendingPosOrder[];
  assignments: StaffAssignment[];
  overrideCount: number;
}): OperationalClosingDraft {
  const dateKey = params.dateKey || getTodayDateKey();
  const todaySales = params.salesHistory.filter((s) => getSaleDateKey(s) === dateKey);
  const postedSales = todaySales.filter((s) => s.status !== 'voided');
  const voidedCount = todaySales.filter((s) => s.status === 'voided').length;
  const todayServices = params.services.filter((sv) => getServiceDateKey(sv) === dateKey);

  let grossSales = 0;
  let totalCogs = 0;
  let itemsSold = 0;
  let cashSystem = 0;
  let nonCashTotal = 0;

  for (const s of postedSales) {
    grossSales += s.total;
    totalCogs += s.totalCogs;
    itemsSold += s.items.reduce((sum, it) => sum + it.qty, 0);
    for (const p of s.payments) {
      if (p.method === 'cash') cashSystem += p.amount;
      else nonCashTotal += p.amount;
    }
  }

  const assistedSalesList = postedSales.filter((s) =>
    (s.notes || '').toLowerCase().includes('staf layanan'),
  );
  const assistedSalesTotal = assistedSalesList.reduce((sum, s) => sum + s.total, 0);
  const serviceFeeTotal = todayServices.reduce((sum, sv) => sum + sv.serviceFee, 0);

  let totalUnits = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  for (const p of params.products) {
    totalUnits += p.stockQty;
    if (p.stockQty <= 0) outOfStockCount += 1;
    else if (p.stockQty <= p.minStock) lowStockCount += 1;
  }

  const nameFor = (role: EmployeeRoleKey, fallback: string) =>
    params.assignments.find((a) => a.role === role)?.displayName || fallback;
  const nowIso = new Date().toISOString();

  const reports: EmployeeClosingReport[] = [
    {
      role: 'cashier',
      roleLabel: EMPLOYEE_ROLE_LABELS.cashier,
      employeeName: nameFor('cashier', 'Kasir Utama'),
      status: 'draft',
      cashierMetrics: {
        transactionsCount: postedSales.length,
        itemsSold,
        grossSales,
        cashSystem,
        cashActual: cashSystem,
        nonCashTotal,
        receiptsPrinted: postedSales.length,
        voidOrCancelCount: voidedCount,
      },
      checklist: [
        { id: 'c_count', label: 'Hitung fisik uang tunai di laci kasir', checked: false },
        { id: 'c_noncash', label: 'Cocokkan bukti QRIS / transfer dengan mutasi', checked: false },
        { id: 'c_receipt', label: 'Pastikan seluruh nota & void/retur sudah tercatat', checked: false },
        { id: 'c_drawer', label: 'Kunci laci & siapkan modal awal untuk besok', checked: false },
      ],
      correctionNotes: '',
      recapConfirmed: false,
      correctionVerified: false,
      updatedAtIso: nowIso,
    },
    {
      role: 'service',
      roleLabel: EMPLOYEE_ROLE_LABELS.service,
      employeeName: nameFor('service', 'Staf Layanan'),
      status: 'draft',
      serviceMetrics: {
        assistedOrders: assistedSalesList.length,
        assistedSales: assistedSalesTotal,
        serviceTransactionsCount: todayServices.length,
        serviceFeeTotal,
        complaintsCount: 0,
        pendingQueueCount: params.activeQueue.length,
      },
      checklist: [
        { id: 's_queue', label: 'Pastikan tidak ada antrean layanan yang menggantung', checked: false },
        { id: 's_catalog', label: 'Rapikan katalog & meja konter layanan', checked: false },
        { id: 's_followup', label: 'Catat keluhan/pesanan tindak lanjut konsumen', checked: false },
      ],
      correctionNotes: '',
      recapConfirmed: false,
      correctionVerified: false,
      updatedAtIso: nowIso,
    },
    {
      role: 'warehouse',
      roleLabel: EMPLOYEE_ROLE_LABELS.warehouse,
      employeeName: nameFor('warehouse', 'Pegawai Gudang'),
      status: 'draft',
      warehouseMetrics: {
        skuChecked: params.products.length,
        totalUnits,
        lowStockCount,
        outOfStockCount,
        adjustedItemsCount: params.overrideCount,
        physicalVarianceCount: 0,
      },
      checklist: [
        { id: 'w_shelf', label: 'Periksa stok rak pajang & etalase utama', checked: false },
        { id: 'w_low', label: 'Catat produk menipis/habis untuk rencana restock', checked: false },
        { id: 'w_lock', label: 'Pastikan barang masuk/keluar tercatat & gudang terkunci', checked: false },
      ],
      correctionNotes: '',
      recapConfirmed: false,
      correctionVerified: false,
      updatedAtIso: nowIso,
    },
    {
      role: 'owner',
      roleLabel: EMPLOYEE_ROLE_LABELS.owner,
      employeeName: nameFor('owner', 'Owner / Manajer'),
      status: 'draft',
      ownerMetrics: {
        totalRevenue: grossSales + serviceFeeTotal,
        totalCogs,
        grossProfit: grossSales + serviceFeeTotal - totalCogs,
        verifiedCashVariance: 0,
        nextDayPlan: '',
      },
      checklist: [
        { id: 'o_review', label: 'Tinjau laporan kasir, layanan & gudang hari ini', checked: false },
        { id: 'o_cash', label: 'Verifikasi selisih kas & rencana setoran/modal', checked: false },
        { id: 'o_safe', label: 'Pastikan perangkat, listrik, printer & pintu toko aman', checked: false },
      ],
      correctionNotes: '',
      recapConfirmed: false,
      correctionVerified: false,
      updatedAtIso: nowIso,
    },
  ];

  return {
    sessionNo: params.sessionNo,
    dateKey,
    startedAtIso: nowIso,
    finalNote: '',
    reports,
  };
}

export function validateEmployeeClosingReport(report: EmployeeClosingReport): {
  ok: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (!report.employeeName.trim()) {
    errors.push('Nama pegawai wajib diisi.');
  }

  const unchecked = report.checklist.filter((c) => !c.checked);
  if (unchecked.length > 0) {
    errors.push(`${unchecked.length} butir checklist rekap & koreksi belum dicentang.`);
  }

  if (report.role === 'cashier' && report.cashierMetrics) {
    const variance = report.cashierMetrics.cashActual - report.cashierMetrics.cashSystem;
    if (variance !== 0 && report.correctionNotes.trim().length < 8) {
      errors.push(
        `Terdapat selisih kas Rp ${Math.abs(variance).toLocaleString('id-ID')}. Wajib tulis penjelasan koreksi (min. 8 karakter).`,
      );
    }
  }

  if (report.role === 'warehouse' && report.warehouseMetrics) {
    if (
      report.warehouseMetrics.physicalVarianceCount > 0 &&
      report.correctionNotes.trim().length < 8
    ) {
      errors.push(
        `Terdapat ${report.warehouseMetrics.physicalVarianceCount} selisih fisik stok. Wajib tulis catatan koreksi gudang.`,
      );
    }
  }

  if (report.role === 'service' && report.serviceMetrics) {
    if (report.serviceMetrics.complaintsCount > 0 && report.correctionNotes.trim().length < 8) {
      errors.push('Terdapat keluhan pelanggan. Wajib tulis detail tindak lanjut pada catatan koreksi.');
    }
  }

  if (!report.recapConfirmed) {
    errors.push('Wajib centang konfirmasi bahwa seluruh data telah direkap ulang.');
  }

  if (!report.correctionVerified) {
    errors.push('Wajib centang konfirmasi bahwa koreksi & pengecekan fisik telah selesai.');
  }

  return { ok: errors.length === 0, errors };
}
