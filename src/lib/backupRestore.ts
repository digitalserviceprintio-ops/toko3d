import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { DEFAULT_STORE_ID } from './storeService';
import { toIntIDR } from './format';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_SKU_RE = /^[A-Za-z0-9_-]{1,48}$/;
const VALID_COA_CODE_RE = /^[0-9]{4}$/;

const VALID_LOCATION_TYPES = new Set(['rack', 'display', 'cashier', 'warehouse', 'other']);
const VALID_ZONES = new Set([
  'entrance',
  'cashier',
  'service',
  'rack',
  'warehouse',
  'owner',
  'lounge',
]);
const VALID_CASH_TYPES = new Set(['cash', 'bank', 'ewallet', 'service', 'clearing']);
const VALID_COA_CATS = new Set(['asset', 'liability', 'equity', 'revenue', 'expense']);
const VALID_NORMAL_BAL = new Set(['debit', 'credit']);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cleanStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function cleanIntSigned(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

function cleanIntNonNeg(v: unknown): number {
  return Math.max(0, toIntIDR(typeof v === 'number' || typeof v === 'string' ? v : 0));
}

function cleanImageUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  const s = v.trim();
  if (s.length > 100000) return undefined;
  if (/^(https:\/\/|\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(s)) {
    return s;
  }
  return undefined;
}

function cleanLocationStocks(v: unknown): Record<string, number> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(v)) {
    if (VALID_ID_RE.test(k)) {
      out[k] = cleanIntNonNeg(val);
    }
  }
  return out;
}

function isValidDocId(v: unknown): v is string {
  return typeof v === 'string' && VALID_ID_RE.test(v);
}

export interface BackupPayloadPreview {
  exportedAt: string;
  backupVersion: number;
  storeSettings: Record<string, unknown> | null;
  categories: Record<string, unknown>[];
  suppliers: Record<string, unknown>[];
  stockLocations: Record<string, unknown>[];
  products: Record<string, unknown>[];
  cashAccounts: Record<string, unknown>[];
  chartOfAccounts: Record<string, unknown>[];
  immutableCounts: {
    sales: number;
    serviceTransactions: number;
    purchases: number;
    journalEntries: number;
    inventoryMovements: number;
    cashMovements: number;
    auditLogs: number;
  };
  totalRestorable: number;
}

export interface RestoreResult {
  restored: number;
  skipped: number;
  failed: number;
  errors: string[];
}

export function parseAndValidateBackup(rawJson: string): BackupPayloadPreview {
  if (rawJson.length > 25 * 1024 * 1024) {
    throw new Error('Ukuran file backup melebihi batas aman 25 MB.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Format file bukan JSON yang valid.');
  }

  if (!isRecord(parsed)) {
    throw new Error('Isi file backup tidak valid.');
  }

  const exportedAt = cleanStr(parsed.exportedAt, 64) || 'Tidak diketahui';
  const backupVersion = Number(parsed.backupVersion) || 1;

  const storeSettings = isRecord(parsed.storeSettings) ? parsed.storeSettings : null;
  const asArr = (key: string): Record<string, unknown>[] =>
    Array.isArray(parsed[key]) ? (parsed[key] as unknown[]).filter(isRecord) : [];

  const categories = asArr('categories').filter((r) => isValidDocId(r.id) && cleanStr(r.name, 80));
  const suppliers = asArr('suppliers').filter((r) => isValidDocId(r.id) && cleanStr(r.name, 120));
  const stockLocations = asArr('stockLocations').filter(
    (r) => isValidDocId(r.id) && cleanStr(r.code, 24) && cleanStr(r.name, 100),
  );
  const products = asArr('products').filter(
    (r) =>
      isValidDocId(r.id) &&
      VALID_SKU_RE.test(cleanStr(r.sku, 48)) &&
      cleanStr(r.name, 120),
  );
  const cashAccounts = asArr('cashAccounts').filter(
    (r) => isValidDocId(r.id) && cleanStr(r.code, 24) && cleanStr(r.name, 100),
  );
  const chartOfAccounts = asArr('chartOfAccounts').filter(
    (r) => VALID_COA_CODE_RE.test(cleanStr(r.code, 16)) && cleanStr(r.name, 100),
  );

  const countArr = (key: string) => (Array.isArray(parsed[key]) ? (parsed[key] as unknown[]).length : 0);

  const totalRestorable =
    (storeSettings ? 1 : 0) +
    categories.length +
    suppliers.length +
    stockLocations.length +
    products.length +
    cashAccounts.length +
    chartOfAccounts.length;

  if (totalRestorable === 0) {
    throw new Error('Tidak ditemukan data master yang dapat dipulihkan di file backup ini.');
  }

  return {
    exportedAt,
    backupVersion,
    storeSettings,
    categories,
    suppliers,
    stockLocations,
    products,
    cashAccounts,
    chartOfAccounts,
    immutableCounts: {
      sales: countArr('sales'),
      serviceTransactions: countArr('serviceTransactions'),
      purchases: countArr('purchases'),
      journalEntries: countArr('journalEntries'),
      inventoryMovements: countArr('inventoryMovements'),
      cashMovements: countArr('cashMovements'),
      auditLogs: countArr('auditLogs'),
    },
    totalRestorable,
  };
}

export async function restoreMasterDataFromBackup(
  preview: BackupPayloadPreview,
  ownerUid: string,
  onProgress?: (done: number, total: number) => void,
): Promise<RestoreResult> {
  const result: RestoreResult = { restored: 0, skipped: 0, failed: 0, errors: [] };
  let done = 0;
  const total = preview.totalRestorable;

  const bump = () => {
    done += 1;
    onProgress?.(done, total);
  };

  // 1. Store settings (preserve ownerUid on update)
  if (preview.storeSettings) {
    const s = preview.storeSettings;
    const storeName = cleanStr(s.storeName, 100);
    if (storeName) {
      try {
        const ref = doc(db, 'store_settings', DEFAULT_STORE_ID);
        const snap = await getDoc(ref);
        const baseFields = {
          storeName,
          tagline: cleanStr(s.tagline, 160),
          address: cleanStr(s.address, 240),
          phone: cleanStr(s.phone, 40),
          receiptFooter: cleanStr(s.receiptFooter, 200),
          requireApprovalForVoid: Boolean(s.requireApprovalForVoid),
          requireApprovalForAdjustment: Boolean(s.requireApprovalForAdjustment),
          expenseApprovalLimit: cleanIntNonNeg(s.expenseApprovalLimit),
          initialized: s.initialized !== false,
          ...(typeof s.demoSeeded === 'boolean' ? { demoSeeded: s.demoSeeded } : {}),
          updatedAt: serverTimestamp(),
        };
        if (snap.exists()) {
          await updateDoc(ref, baseFields);
        } else {
          await setDoc(ref, { ...baseFields, ownerUid });
        }
        result.restored += 1;
      } catch (err) {
        result.failed += 1;
        result.errors.push(`Pengaturan toko: ${err instanceof Error ? err.message : 'gagal'}`);
      }
    } else {
      result.skipped += 1;
    }
    bump();
  }

  // 2. Categories
  for (const r of preview.categories) {
    const id = r.id as string;
    try {
      const ref = doc(db, 'categories', id);
      const snap = await getDoc(ref);
      const fields = {
        name: cleanStr(r.name, 80),
        ...(typeof r.code === 'string' ? { code: cleanStr(r.code, 24) } : {}),
        ...(typeof r.description === 'string' ? { description: cleanStr(r.description, 200) } : {}),
        ...(typeof r.icon === 'string' ? { icon: cleanStr(r.icon, 40) } : {}),
        active: r.active !== false,
      };
      if (snap.exists()) {
        await updateDoc(ref, fields);
      } else {
        await setDoc(ref, { ...fields, createdAt: serverTimestamp() });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`Kategori ${id}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  // 3. Suppliers
  for (const r of preview.suppliers) {
    const id = r.id as string;
    try {
      const ref = doc(db, 'suppliers', id);
      const snap = await getDoc(ref);
      const fields = {
        name: cleanStr(r.name, 120),
        ...(typeof r.contact === 'string' ? { contact: cleanStr(r.contact, 80) } : {}),
        ...(typeof r.phone === 'string' ? { phone: cleanStr(r.phone, 40) } : {}),
        ...(typeof r.whatsapp === 'string' ? { whatsapp: cleanStr(r.whatsapp, 40) } : {}),
        ...(typeof r.email === 'string' ? { email: cleanStr(r.email, 160) } : {}),
        ...(typeof r.address === 'string' ? { address: cleanStr(r.address, 200) } : {}),
        ...(typeof r.notes === 'string' ? { notes: cleanStr(r.notes, 300) } : {}),
        active: r.active !== false,
      };
      if (snap.exists()) {
        await updateDoc(ref, fields);
      } else {
        await setDoc(ref, { ...fields, createdAt: serverTimestamp() });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`Supplier ${id}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  // 4. Stock Locations
  for (const r of preview.stockLocations) {
    const id = r.id as string;
    try {
      const ref = doc(db, 'stock_locations', id);
      const snap = await getDoc(ref);
      const locationType =
        typeof r.locationType === 'string' && VALID_LOCATION_TYPES.has(r.locationType)
          ? r.locationType
          : 'rack';
      const zone =
        typeof r.zone === 'string' && VALID_ZONES.has(r.zone) ? r.zone : 'rack';
      const fields = {
        code: cleanStr(r.code, 24),
        name: cleanStr(r.name, 100),
        ...(typeof r.description === 'string' ? { description: cleanStr(r.description, 200) } : {}),
        locationType,
        zone,
        active: r.active !== false,
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        await updateDoc(ref, fields);
      } else {
        await setDoc(ref, { ...fields, createdAt: serverTimestamp() });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`Lokasi ${id}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  // 5. Products
  for (const r of preview.products) {
    const id = r.id as string;
    const categoryId = cleanStr(r.categoryId, 64);
    const categoryName = cleanStr(r.categoryName, 80);
    const unit = cleanStr(r.unit, 24) || 'pcs';
    if (!categoryId || !categoryName) {
      result.skipped += 1;
      bump();
      continue;
    }
    try {
      const ref = doc(db, 'products', id);
      const snap = await getDoc(ref);
      const safeImg = cleanImageUrl(r.imageUrl);
      const safeLocStocks = cleanLocationStocks(r.locationStocks);
      const fields = {
        sku: cleanStr(r.sku, 48),
        ...(typeof r.barcode === 'string' ? { barcode: cleanStr(r.barcode, 48) } : {}),
        name: cleanStr(r.name, 120),
        ...(typeof r.description === 'string' ? { description: cleanStr(r.description, 400) } : {}),
        ...(safeImg ? { imageUrl: safeImg } : {}),
        categoryId,
        categoryName,
        ...(typeof r.brand === 'string' ? { brand: cleanStr(r.brand, 80) } : {}),
        unit,
        avgCost: cleanIntNonNeg(r.avgCost),
        ...(r.purchasePrice !== undefined ? { purchasePrice: cleanIntNonNeg(r.purchasePrice) } : {}),
        sellPrice: cleanIntNonNeg(r.sellPrice),
        stockQty: cleanIntNonNeg(r.stockQty),
        minStock: cleanIntNonNeg(r.minStock),
        ...(typeof r.isPhysical === 'boolean' ? { isPhysical: r.isPhysical } : {}),
        ...(typeof r.supplierId === 'string' ? { supplierId: cleanStr(r.supplierId, 64) } : {}),
        ...(typeof r.supplierName === 'string'
          ? { supplierName: cleanStr(r.supplierName, 120) }
          : {}),
        ...(typeof r.locationId === 'string' ? { locationId: cleanStr(r.locationId, 64) } : {}),
        ...(typeof r.locationName === 'string'
          ? { locationName: cleanStr(r.locationName, 100) }
          : {}),
        ...(safeLocStocks ? { locationStocks: safeLocStocks } : {}),
        active: r.active !== false,
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        await updateDoc(ref, fields);
      } else {
        await setDoc(ref, { ...fields, createdAt: serverTimestamp() });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`Produk ${id}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  // 6. Cash Accounts (preserve immutable code on update)
  for (const r of preview.cashAccounts) {
    const id = r.id as string;
    const coaCode = cleanStr(r.coaCode, 16);
    if (!coaCode) {
      result.skipped += 1;
      bump();
      continue;
    }
    try {
      const ref = doc(db, 'cash_accounts', id);
      const snap = await getDoc(ref);
      const type =
        typeof r.type === 'string' && VALID_CASH_TYPES.has(r.type) ? r.type : 'cash';
      const commonFields = {
        name: cleanStr(r.name, 100),
        type,
        coaCode,
        balance: cleanIntSigned(r.balance),
        ...(typeof r.accountNumber === 'string'
          ? { accountNumber: cleanStr(r.accountNumber, 64) }
          : {}),
        active: r.active !== false,
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        await updateDoc(ref, commonFields);
      } else {
        await setDoc(ref, { ...commonFields, code: cleanStr(r.code, 24) });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`Kas ${id}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  // 7. Chart of Accounts (preserve immutable code & isSystem on update)
  for (const r of preview.chartOfAccounts) {
    const code = cleanStr(r.code, 16);
    if (!VALID_COA_CODE_RE.test(code)) {
      result.skipped += 1;
      bump();
      continue;
    }
    try {
      const ref = doc(db, 'chart_of_accounts', code);
      const snap = await getDoc(ref);
      const category =
        typeof r.category === 'string' && VALID_COA_CATS.has(r.category)
          ? r.category
          : 'asset';
      const normalBalance =
        typeof r.normalBalance === 'string' && VALID_NORMAL_BAL.has(r.normalBalance)
          ? r.normalBalance
          : 'debit';
      const commonFields = {
        name: cleanStr(r.name, 100),
        category,
        normalBalance,
        balance: cleanIntSigned(r.balance),
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        await updateDoc(ref, commonFields);
      } else {
        await setDoc(ref, {
          ...commonFields,
          code,
          isSystem: Boolean(r.isSystem),
        });
      }
      result.restored += 1;
    } catch (err) {
      result.failed += 1;
      result.errors.push(`COA ${code}: ${err instanceof Error ? err.message : 'gagal'}`);
    }
    bump();
  }

  return result;
}
