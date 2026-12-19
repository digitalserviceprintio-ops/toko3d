import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildReversalLines,
  calcMovingAverageCost,
  computeCoaDelta,
  DEFAULT_CASH_ACCOUNTS,
  DEFAULT_COA,
  expenseCategoryToCoa,
  validateBalancedJournal,
} from './accounting';
import {
  formatDateOnly,
  generateDocNo,
  generateIdempotencyKey,
  SERVICE_TYPE_LABELS,
  toIntIDR,
} from './format';
import {
  buildLocationStocksAfterDelta,
  DEFAULT_STOCK_LOCATIONS,
} from './inventoryUtils';
import {
  SAMPLE_CATEGORIES,
  SAMPLE_PRODUCTS_50,
  SAMPLE_SUPPLIERS,
} from './sampleCatalog';
import type {
  Approval,
  ApprovalType,
  CashAccount,
  Category,
  ChartOfAccount,
  JournalEntry,
  JournalLine,
  PaymentMethod,
  Product,
  PurchaseItem,
  PurchasePaymentMethod,
  Sale,
  SaleItem,
  SalePayment,
  ServiceStatus,
  ServiceTransaction,
  ServiceType,
  Shift,
  StoreEventType,
  StoreSettings,
  StoreZone,
  UserProfile,
} from '../types';

export const DEFAULT_STORE_ID = 'default-store';

function coaNameLookup(coaList: ChartOfAccount[], code: string): string {
  return coaList.find((c) => c.code === code)?.name ?? DEFAULT_COA.find((c) => c.code === code)?.name ?? `Akun ${code}`;
}

function coaNormalLookup(coaList: ChartOfAccount[], code: string): 'debit' | 'credit' {
  return (
    coaList.find((c) => c.code === code)?.normalBalance ??
    DEFAULT_COA.find((c) => c.code === code)?.normalBalance ??
    (code.startsWith('1') || code.startsWith('5') ? 'debit' : 'credit')
  );
}

function enqueueJournalAndCoaUpdates(
  batch: WriteBatch,
  params: {
    coaList: ChartOfAccount[];
    description: string;
    referenceType: string;
    referenceId: string;
    lines: JournalLine[];
    createdBy: string;
    idempotencyKey: string;
    isReversal?: boolean;
    reversesJournalId?: string;
  },
): string {
  const cleanLines = params.lines.filter((l) => toIntIDR(l.debit) > 0 || toIntIDR(l.credit) > 0);
  const check = validateBalancedJournal(cleanLines);
  if (!check.valid) {
    throw new Error(check.error || 'Jurnal tidak seimbang.');
  }

  const journalRef = doc(collection(db, 'journal_entries'));
  const journalPayload: Record<string, unknown> = {
    journalNo: generateDocNo(params.isReversal ? 'REV' : 'JRN'),
    date: formatDateOnly(),
    description: params.description.slice(0, 260),
    referenceType: params.referenceType.slice(0, 40),
    referenceId: params.referenceId.slice(0, 64),
    totalDebit: check.totalDebit,
    totalCredit: check.totalCredit,
    isReversal: Boolean(params.isReversal),
    idempotencyKey: params.idempotencyKey.slice(0, 80),
    lines: cleanLines.map((l) => ({
      coaCode: l.coaCode,
      coaName: l.coaName,
      debit: toIntIDR(l.debit),
      credit: toIntIDR(l.credit),
      ...(l.memo ? { memo: l.memo.slice(0, 120) } : {}),
    })),
    createdBy: params.createdBy,
    createdAt: serverTimestamp(),
  };
  if (params.reversesJournalId) {
    journalPayload.reversesJournalId = params.reversesJournalId;
  }
  batch.set(journalRef, journalPayload);

  // Aggregate deltas per COA code so each COA doc is updated at most once per batch
  const deltaMap = new Map<string, number>();
  for (const line of cleanLines) {
    const nb = coaNormalLookup(params.coaList, line.coaCode);
    const delta = computeCoaDelta(nb, line.debit, line.credit);
    deltaMap.set(line.coaCode, (deltaMap.get(line.coaCode) ?? 0) + delta);
  }
  for (const [code, delta] of deltaMap.entries()) {
    const existing = params.coaList.find((c) => c.code === code);
    if (existing) {
      batch.update(doc(db, 'chart_of_accounts', code), {
        balance: toIntIDR(existing.balance) + delta,
        updatedAt: serverTimestamp(),
      });
    }
  }
  return journalRef.id;
}

function enqueueAuditLog(
  batch: WriteBatch,
  actor: UserProfile,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
) {
  const ref = doc(collection(db, 'audit_logs'));
  batch.set(ref, {
    action: action.slice(0, 64),
    entityType: entityType.slice(0, 40),
    entityId: entityId.slice(0, 64),
    summary: summary.slice(0, 260),
    actorUid: actor.uid,
    actorName: actor.name.slice(0, 100),
    actorRole: actor.role,
    createdAt: serverTimestamp(),
  });
}

function enqueueNotification(
  batch: WriteBatch,
  title: string,
  message: string,
  level: 'info' | 'warning' | 'alert',
  targetRole: 'all' | 'owner' | 'kasir',
  referenceType?: string,
  referenceId?: string,
) {
  const ref = doc(collection(db, 'notifications'));
  const payload: Record<string, unknown> = {
    title: title.slice(0, 120),
    message: message.slice(0, 240),
    level,
    targetRole,
    read: false,
    createdAt: serverTimestamp(),
  };
  if (referenceType) payload.referenceType = referenceType.slice(0, 40);
  if (referenceId) payload.referenceId = referenceId.slice(0, 64);
  batch.set(ref, payload);
}

function enqueueStoreEvent(
  batch: WriteBatch,
  eventType: StoreEventType,
  label: string,
  amount: number,
  zone: StoreZone,
  referenceId: string,
  actorName: string,
) {
  const ref = doc(collection(db, 'store_events'));
  batch.set(ref, {
    eventType,
    label: label.slice(0, 160),
    amount: Math.max(0, toIntIDR(amount)),
    zone,
    referenceId: referenceId.slice(0, 64),
    actorName: actorName.slice(0, 100),
    createdAt: serverTimestamp(),
  });
}

async function assertIdempotencyUnique(colName: string, key: string): Promise<boolean> {
  try {
    const q = query(collection(db, colName), where('idempotencyKey', '==', key), limit(1));
    const snap = await getDocs(q);
    return snap.empty;
  } catch (err) {
    // Allow cashier reads if scoped queries differ; rely on batch key generation
    console.warn('Idempotency pre-check skipped:', err);
    return true;
  }
}

export async function ensureUserProfile(user: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<UserProfile> {
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const isOwnerEmail = user.email === 'digitalserviceprint.io@gmail.com';
    const profile: UserProfile = {
      uid: user.uid,
      name: (user.displayName || user.email?.split('@')[0] || 'Pengguna').slice(0, 100),
      email: (user.email || '').slice(0, 160),
      role: isOwnerEmail ? 'owner' : 'kasir',
      active: true,
      storeId: DEFAULT_STORE_ID,
    };
    await setDoc(userRef, {
      ...profile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return profile;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function initializeStoreBaseData(owner: UserProfile): Promise<void> {
  if (owner.role !== 'owner') return;
  try {
    const settingsRef = doc(db, 'store_settings', DEFAULT_STORE_ID);
    const settingsSnap = await getDoc(settingsRef);
    const batch = writeBatch(db);
    let hasWrites = false;

    if (!settingsSnap.exists()) {
      batch.set(settingsRef, {
        storeName: 'Konter SmartCell 3D',
        tagline: 'Kelola konter lebih cerdas, pantau operasional toko dalam dunia 3D',
        address: 'Jl. Merdeka Raya No. 18, Jakarta',
        phone: '0812-3456-7890',
        receiptFooter: 'Terima kasih telah bertransaksi. Simpan struk sebagai bukti sah.',
        requireApprovalForVoid: true,
        requireApprovalForAdjustment: true,
        expenseApprovalLimit: 250000,
        initialized: true,
        demoSeeded: false,
        ownerUid: owner.uid,
        updatedAt: serverTimestamp(),
      });
      hasWrites = true;
    }

    const coaSnap = await getDocs(query(collection(db, 'chart_of_accounts'), limit(5)));
    if (coaSnap.empty) {
      for (const acc of DEFAULT_COA) {
        batch.set(doc(db, 'chart_of_accounts', acc.code), {
          ...acc,
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }

    const accSnap = await getDocs(query(collection(db, 'cash_accounts'), limit(5)));
    if (accSnap.empty) {
      for (const ca of DEFAULT_CASH_ACCOUNTS) {
        const { id, ...rest } = ca;
        batch.set(doc(db, 'cash_accounts', id), {
          ...rest,
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }

    const locSnap = await getDocs(query(collection(db, 'stock_locations'), limit(5)));
    if (locSnap.empty) {
      for (const loc of DEFAULT_STOCK_LOCATIONS) {
        const { id, ...rest } = loc;
        batch.set(doc(db, 'stock_locations', id), {
          ...rest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      hasWrites = true;
    }

    if (hasWrites) {
      enqueueAuditLog(
        batch,
        owner,
        'STORE_INITIALIZED',
        'store_settings',
        DEFAULT_STORE_ID,
        'Inisialisasi bagan akun standar (COA), akun kas, dan pengaturan toko.',
      );
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'store_settings/default-store');
  }
}

export async function seedDemoData(
  owner: UserProfile,
  coaList: ChartOfAccount[],
  cashAccounts: CashAccount[],
): Promise<void> {
  if (owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat memuat data DEMO.');
  }
  try {
    const batch = writeBatch(db);
    const activeCoa = coaList.length > 0 ? coaList : DEFAULT_COA;
    const activeAccounts = cashAccounts.length > 0 ? cashAccounts : DEFAULT_CASH_ACCOUNTS;

    // 1. Categories (8 complete retail/counter categories)
    for (const c of SAMPLE_CATEGORIES) {
      batch.set(doc(db, 'categories', c.id), {
        code: c.code,
        name: c.name,
        description: c.description,
        active: true,
        createdAt: serverTimestamp(),
      });
    }

    // 2. Suppliers
    for (const s of SAMPLE_SUPPLIERS) {
      batch.set(doc(db, 'suppliers', s.id), {
        name: s.name,
        contact: s.contact,
        phone: s.phone,
        address: s.address,
        active: true,
        createdAt: serverTimestamp(),
      });
    }

    // 3. 50 Sample Products (real initial stock valued into COA 1106)
    let totalInventoryValue = 0;
    for (const p of SAMPLE_PRODUCTS_50) {
      totalInventoryValue += toIntIDR(p.avgCost) * toIntIDR(p.stockQty);
      batch.set(doc(db, 'products', p.id), {
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        description: p.description,
        categoryId: p.categoryId,
        categoryName: p.categoryName,
        brand: p.brand,
        unit: p.unit,
        avgCost: toIntIDR(p.avgCost),
        purchasePrice: toIntIDR(p.avgCost),
        sellPrice: toIntIDR(p.sellPrice),
        stockQty: toIntIDR(p.stockQty),
        minStock: toIntIDR(p.minStock),
        isPhysical: true,
        supplierId: p.supplierId,
        supplierName: p.supplierName,
        locationId: p.locationId,
        locationName: p.locationName,
        locationStocks: { [p.locationId]: toIntIDR(p.stockQty) },
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // 4. Balanced initial capital deposit into accounts + inventory!
    const cashAlloc: Record<string, number> = {
      'cash-drawer': 5000000,
      'bank-bca': 15000000,
      'qris-clearing': 1250000,
      'srv-deposit': 8000000,
      'ewallet-op': 3000000,
    };

    const lines: JournalLine[] = [];
    let totalCapital = totalInventoryValue;

    for (const ca of activeAccounts) {
      const add = cashAlloc[ca.id] ?? 0;
      if (add > 0) {
        totalCapital += add;
        batch.update(doc(db, 'cash_accounts', ca.id), {
          balance: toIntIDR(ca.balance) + add,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: ca.id,
          accountName: ca.name,
          type: 'CAPITAL',
          amount: add,
          balanceAfter: toIntIDR(ca.balance) + add,
          referenceType: 'capital',
          referenceId: 'DEMO-INIT-CAP',
          description: `[DEMO] Setoran modal awal ke ${ca.name}`,
          createdBy: owner.uid,
          createdAt: serverTimestamp(),
        });
        lines.push({
          coaCode: ca.coaCode,
          coaName: coaNameLookup(activeCoa, ca.coaCode),
          debit: add,
          credit: 0,
          memo: `[DEMO] Modal awal ${ca.name}`,
        });
      }
    }

    lines.push({
      coaCode: '1106',
      coaName: coaNameLookup(activeCoa, '1106'),
      debit: totalInventoryValue,
      credit: 0,
      memo: '[DEMO] Nilai persediaan barang dagang awal (50 produk sample)',
    });
    lines.push({
      coaCode: '3101',
      coaName: coaNameLookup(activeCoa, '3101'),
      debit: 0,
      credit: totalCapital,
      memo: '[DEMO] Modal disetor pemilik toko',
    });

    enqueueJournalAndCoaUpdates(batch, {
      coaList: activeCoa,
      description: '[DEMO] Saldo awal modal pemilik dan 50 produk persediaan toko',
      referenceType: 'capital',
      referenceId: 'DEMO-INIT-CAP',
      lines,
      createdBy: owner.uid,
      idempotencyKey: generateIdempotencyKey('demo_cap'),
    });

    batch.update(doc(db, 'store_settings', DEFAULT_STORE_ID), {
      demoSeeded: true,
      updatedAt: serverTimestamp(),
    });

    enqueueStoreEvent(
      batch,
      'STOCK_IN',
      '[DEMO] Modal awal & 50 produk sample dimuat',
      totalCapital,
      'warehouse',
      'DEMO-INIT-CAP',
      owner.name,
    );
    enqueueNotification(
      batch,
      'Data Demo Dimuat',
      '50 produk sample, 8 kategori, pemasok, dan saldo modal awal telah tercatat dengan jurnal seimbang.',
      'info',
      'owner',
    );
    enqueueAuditLog(
      batch,
      owner,
      'DEMO_DATA_SEEDED',
      'store_settings',
      DEFAULT_STORE_ID,
      `Memuat 50 produk sample DEMO dengan total modal awal Rp ${totalCapital.toLocaleString('id-ID')}.`,
    );

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'demo_seed');
  }
}

export async function seedSampleCatalog50(
  owner: UserProfile,
  existingProducts: Product[],
  existingCategories: Category[],
  coaList: ChartOfAccount[],
): Promise<{ addedCount: number; skippedCount: number }> {
  if (owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat memuat 50 produk sample.');
  }
  try {
    const batch = writeBatch(db);
    const activeCoa = coaList.length > 0 ? coaList : DEFAULT_COA;

    const [existingCatSnap, existingSupSnap, existingProdSnap] = await Promise.all([
      getDocs(collection(db, 'categories')),
      getDocs(collection(db, 'suppliers')),
      getDocs(collection(db, 'products')),
    ]);

    const existingCatIds = new Set([
      ...existingCategories.map((c) => c.id),
      ...existingCatSnap.docs.map((d) => d.id),
    ]);
    for (const c of SAMPLE_CATEGORIES) {
      if (!existingCatIds.has(c.id)) {
        batch.set(doc(db, 'categories', c.id), {
          code: c.code,
          name: c.name,
          description: c.description,
          active: true,
          createdAt: serverTimestamp(),
        });
      }
    }

    const existingSupIds = new Set(existingSupSnap.docs.map((d) => d.id));
    for (const s of SAMPLE_SUPPLIERS) {
      if (!existingSupIds.has(s.id)) {
        batch.set(doc(db, 'suppliers', s.id), {
          name: s.name,
          contact: s.contact,
          phone: s.phone,
          address: s.address,
          active: true,
          createdAt: serverTimestamp(),
        });
      }
    }

    const existingIds = new Set([
      ...existingProducts.map((p) => p.id),
      ...existingProdSnap.docs.map((d) => d.id),
    ]);
    const existingSkus = new Set([
      ...existingProducts.map((p) => p.sku.trim().toUpperCase()),
      ...existingProdSnap.docs.map((d) => String(d.data().sku || '').trim().toUpperCase()),
    ]);
    const existingBarcodes = new Set([
      ...existingProducts.map((p) => (p.barcode || '').trim()).filter(Boolean),
      ...existingProdSnap.docs.map((d) => String(d.data().barcode || '').trim()).filter(Boolean),
    ]);

    let addedCount = 0;
    let skippedCount = 0;
    let totalAddedValue = 0;

    for (const p of SAMPLE_PRODUCTS_50) {
      if (
        existingIds.has(p.id) ||
        existingSkus.has(p.sku.trim().toUpperCase()) ||
        (p.barcode && existingBarcodes.has(p.barcode.trim()))
      ) {
        skippedCount += 1;
        continue;
      }
      totalAddedValue += toIntIDR(p.avgCost) * toIntIDR(p.stockQty);
      batch.set(doc(db, 'products', p.id), {
        sku: p.sku,
        barcode: p.barcode,
        name: p.name,
        description: p.description,
        categoryId: p.categoryId,
        categoryName: p.categoryName,
        brand: p.brand,
        unit: p.unit,
        avgCost: toIntIDR(p.avgCost),
        purchasePrice: toIntIDR(p.avgCost),
        sellPrice: toIntIDR(p.sellPrice),
        stockQty: toIntIDR(p.stockQty),
        minStock: toIntIDR(p.minStock),
        isPhysical: true,
        supplierId: p.supplierId,
        supplierName: p.supplierName,
        locationId: p.locationId,
        locationName: p.locationName,
        locationStocks: { [p.locationId]: toIntIDR(p.stockQty) },
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      addedCount += 1;
    }

    if (addedCount === 0) {
      return { addedCount: 0, skippedCount };
    }

    if (totalAddedValue > 0) {
      enqueueJournalAndCoaUpdates(batch, {
        coaList: activeCoa,
        description: `[DEMO] Penambahan stok awal ${addedCount} produk sample katalog`,
        referenceType: 'capital',
        referenceId: 'DEMO-CATALOG-50',
        lines: [
          {
            coaCode: '1106',
            coaName: coaNameLookup(activeCoa, '1106'),
            debit: totalAddedValue,
            credit: 0,
            memo: `[DEMO] Persediaan awal ${addedCount} produk sample`,
          },
          {
            coaCode: '3101',
            coaName: coaNameLookup(activeCoa, '3101'),
            debit: 0,
            credit: totalAddedValue,
            memo: '[DEMO] Penyesuaian modal awal persediaan sample',
          },
        ],
        createdBy: owner.uid,
        idempotencyKey: generateIdempotencyKey('demo_cat50'),
      });
    }

    enqueueStoreEvent(
      batch,
      'STOCK_IN',
      `${addedCount} produk sample katalog dimuat`,
      totalAddedValue,
      'warehouse',
      'DEMO-CATALOG-50',
      owner.name,
    );
    enqueueAuditLog(
      batch,
      owner,
      'SAMPLE_CATALOG_SEEDED',
      'products',
      'DEMO-CATALOG-50',
      `Menambahkan ${addedCount} produk sample (lewati ${skippedCount} sudah ada), nilai persediaan Rp ${totalAddedValue.toLocaleString('id-ID')}.`,
    );

    await batch.commit();
    return { addedCount, skippedCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'products/sample_catalog_50');
    return { addedCount: 0, skippedCount: 0 };
  }
}

export async function openCashierShift(
  actor: UserProfile,
  openingCashInput: number,
): Promise<string> {
  const openingCash = Math.max(0, toIntIDR(openingCashInput));
  try {
    const batch = writeBatch(db);
    const shiftRef = doc(collection(db, 'shifts'));
    const shiftNo = generateDocNo('SHF');
    batch.set(shiftRef, {
      shiftNo,
      cashierUid: actor.uid,
      cashierName: actor.name,
      openingCash,
      expectedCash: openingCash,
      status: 'open',
      cashSalesTotal: 0,
      cashWithdrawalsOut: 0,
      cashDepositsIn: 0,
      openedAt: serverTimestamp(),
    });
    enqueueAuditLog(batch, actor, 'SHIFT_OPENED', 'shifts', shiftRef.id, `Membuka shift ${shiftNo} dengan modal kas laci ${openingCash}.`);
    enqueueStoreEvent(batch, 'SHIFT_OPENED', `Shift ${shiftNo} dibuka`, openingCash, 'cashier', shiftRef.id, actor.name);
    await batch.commit();
    return shiftRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'shifts');
  }
}

export async function closeCashierShift(
  actor: UserProfile,
  shift: Shift,
  physicalCashInput: number,
  varianceNote: string,
): Promise<void> {
  const physicalCash = Math.max(0, toIntIDR(physicalCashInput));
  const variance = physicalCash - toIntIDR(shift.expectedCash);
  if (variance !== 0 && !varianceNote.trim()) {
    throw new Error('Catatan selisih kas wajib diisi apabila terdapat selisih.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'shifts', shift.id), {
      physicalCash,
      variance,
      varianceNote: varianceNote.trim().slice(0, 240),
      status: 'submitted',
      closedAt: serverTimestamp(),
    });
    if (variance !== 0) {
      batch.set(doc(collection(db, 'approvals')), {
        type: 'shift_variance',
        referenceType: 'shifts',
        referenceId: shift.id,
        title: `Selisih kas shift ${shift.shiftNo}`,
        reason: varianceNote.trim().slice(0, 260),
        amount: Math.abs(variance),
        requestedBy: actor.uid,
        requestedByName: actor.name,
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      enqueueNotification(
        batch,
        'Selisih Kas Shift',
        `Shift ${shift.shiftNo} ditutup dengan selisih Rp ${variance.toLocaleString('id-ID')}. Menunggu tinjauan owner.`,
        'warning',
        'owner',
        'shifts',
        shift.id,
      );
    }
    enqueueAuditLog(batch, actor, 'SHIFT_CLOSED', 'shifts', shift.id, `Tutup shift ${shift.shiftNo}: fisik=${physicalCash}, sistem=${shift.expectedCash}, selisih=${variance}.`);
    enqueueStoreEvent(batch, 'SHIFT_CLOSED', `Shift ${shift.shiftNo} ditutup`, physicalCash, 'lounge', shift.id, actor.name);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
  }
}

export async function approveShiftClose(
  owner: UserProfile,
  shift: Shift,
  coaList: ChartOfAccount[],
  cashAccounts: CashAccount[],
  decisionNote: string,
): Promise<void> {
  if (owner.role !== 'owner') throw new Error('Hanya Owner yang dapat menyetujui penutupan shift.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'shifts', shift.id), {
      status: 'approved',
      approvedBy: owner.uid,
      approvedAt: serverTimestamp(),
    });

    const variance = toIntIDR(shift.variance ?? 0);
    if (variance !== 0) {
      const cashDrawer = cashAccounts.find((c) => c.type === 'cash') ?? cashAccounts[0];
      if (cashDrawer) {
        const absVar = Math.abs(variance);
        const lines: JournalLine[] =
          variance < 0
            ? [
                { coaCode: '5205', coaName: coaNameLookup(coaList, '5205'), debit: absVar, credit: 0, memo: `Selisih kurang kas ${shift.shiftNo}` },
                { coaCode: cashDrawer.coaCode, coaName: coaNameLookup(coaList, cashDrawer.coaCode), debit: 0, credit: absVar, memo: `Penyesuaian kas ${shift.shiftNo}` },
              ]
            : [
                { coaCode: cashDrawer.coaCode, coaName: coaNameLookup(coaList, cashDrawer.coaCode), debit: absVar, credit: 0, memo: `Selisih lebih kas ${shift.shiftNo}` },
                { coaCode: '5205', coaName: coaNameLookup(coaList, '5205'), debit: 0, credit: absVar, memo: `Penyesuaian lebih kas ${shift.shiftNo}` },
              ];
        batch.update(doc(db, 'cash_accounts', cashDrawer.id), {
          balance: toIntIDR(cashDrawer.balance) + variance,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: cashDrawer.id,
          accountName: cashDrawer.name,
          type: 'ADJUST',
          amount: absVar,
          balanceAfter: toIntIDR(cashDrawer.balance) + variance,
          referenceType: 'shifts',
          referenceId: shift.id,
          description: `Penyesuaian selisih tutup shift ${shift.shiftNo}`,
          createdBy: owner.uid,
          createdAt: serverTimestamp(),
        });
        enqueueJournalAndCoaUpdates(batch, {
          coaList,
          description: `Penyesuaian selisih kas shift ${shift.shiftNo}: ${decisionNote || 'Disetujui owner'}`,
          referenceType: 'shift_variance',
          referenceId: shift.id,
          lines,
          createdBy: owner.uid,
          idempotencyKey: generateIdempotencyKey(`shf_adj_${shift.id}`),
        });
      }
    }
    enqueueAuditLog(batch, owner, 'SHIFT_APPROVED', 'shifts', shift.id, `Owner menyetujui penutupan shift ${shift.shiftNo}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `shifts/${shift.id}`);
  }
}

export async function postPosSale(params: {
  actor: UserProfile;
  shift: Shift;
  customerName: string;
  items: SaleItem[];
  orderDiscount: number;
  payments: SalePayment[];
  cashReceived: number;
  notes: string;
  idempotencyKey: string;
  products: Product[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
}): Promise<Sale> {
  const { actor, shift, items, payments, products, cashAccounts, coaList } = params;
  if (items.length === 0) throw new Error('Keranjang masih kosong.');
  if (payments.length === 0) throw new Error('Pilih minimal satu metode pembayaran.');

  const unique = await assertIdempotencyUnique('sales', params.idempotencyKey);
  if (!unique) throw new Error('Transaksi ini sudah pernah dikirim (cegah duplikasi).');

  let subtotal = 0;
  let itemDiscountTotal = 0;
  let totalCogs = 0;
  for (const item of items) {
    const qty = Math.max(1, Math.round(item.qty));
    const lineGross = qty * toIntIDR(item.unitPrice);
    const lineDisc = Math.max(0, Math.min(lineGross, toIntIDR(item.discount)));
    subtotal += lineGross;
    itemDiscountTotal += lineDisc;
    totalCogs += qty * toIntIDR(item.unitCost);

    const prod = products.find((p) => p.id === item.productId);
    if (!prod) {
      throw new Error(`Produk "${item.name}" tidak ditemukan.`);
    }
    if (prod.isPhysical !== false && prod.stockQty < qty) {
      throw new Error(`Stok "${item.name}" tidak mencukupi (sisa ${prod.stockQty}).`);
    }
  }

  const discount = Math.min(subtotal, Math.max(0, itemDiscountTotal + toIntIDR(params.orderDiscount)));
  const total = Math.max(0, subtotal - discount);
  const paidSum = payments.reduce((sum, p) => sum + toIntIDR(p.amount), 0);
  if (paidSum !== total) {
    throw new Error(`Total pembayaran (Rp ${paidSum.toLocaleString('id-ID')}) harus sama dengan tagihan (Rp ${total.toLocaleString('id-ID')}).`);
  }

  const cashPart = payments.filter((p) => p.method === 'cash').reduce((sum, p) => sum + toIntIDR(p.amount), 0);
  const cashReceived = Math.max(cashPart, toIntIDR(params.cashReceived));
  const changeAmount = Math.max(0, cashReceived - cashPart);

  try {
    const batch = writeBatch(db);
    const saleRef = doc(collection(db, 'sales'));
    const invoiceNo = generateDocNo('INV');

    // Stock deduction + immutable inventory movement (physical items only)
    for (const item of items) {
      const prod = products.find((p) => p.id === item.productId)!;
      if (prod.isPhysical === false) {
        continue;
      }
      const qtyAfter = prod.stockQty - item.qty;
      const locId = prod.locationId || 'loc-rak-aksesori';
      const nextLocStocks = buildLocationStocksAfterDelta(prod, locId, -item.qty);
      batch.update(doc(db, 'products', prod.id), {
        stockQty: qtyAfter,
        locationStocks: nextLocStocks,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'inventory_movements')), {
        docNo: invoiceNo,
        productId: prod.id,
        productName: prod.name,
        categoryName: prod.categoryName,
        locationId: locId,
        locationName: prod.locationName || 'Rak Aksesori',
        type: 'OUT',
        reason: 'Penjualan POS',
        qtyDelta: -item.qty,
        qtyIn: 0,
        qtyOut: item.qty,
        qtyBefore: prod.stockQty,
        qtyAfter,
        unitCost: toIntIDR(item.unitCost),
        totalValue: item.qty * toIntIDR(item.unitCost),
        referenceType: 'sales',
        referenceId: saleRef.id,
        notes: `Penjualan POS ${invoiceNo}`,
        createdBy: actor.uid,
        actorName: actor.name,
        createdAt: serverTimestamp(),
      });

      if (qtyAfter <= prod.minStock) {
        enqueueNotification(
          batch,
          'Stok Menipis',
          `${prod.name} tersisa ${qtyAfter} ${prod.unit} (batas min. ${prod.minStock}).`,
          'warning',
          'owner',
          'products',
          prod.id,
        );
      }
    }

    // Account updates + journal lines
    const journalLines: JournalLine[] = [];
    const accDeltaMap = new Map<string, number>();

    for (const pay of payments) {
      const acc = cashAccounts.find((a) => a.id === pay.accountId);
      if (!acc) throw new Error(`Akun pembayaran tidak ditemukan: ${pay.accountName}`);
      const amt = toIntIDR(pay.amount);
      if (amt <= 0) continue;
      accDeltaMap.set(acc.id, (accDeltaMap.get(acc.id) ?? 0) + amt);
      journalLines.push({
        coaCode: acc.coaCode,
        coaName: coaNameLookup(coaList, acc.coaCode),
        debit: amt,
        credit: 0,
        memo: `Pembayaran ${pay.method.toUpperCase()} ${invoiceNo}`,
      });
    }

    for (const [accId, amt] of accDeltaMap.entries()) {
      const acc = cashAccounts.find((a) => a.id === accId)!;
      batch.update(doc(db, 'cash_accounts', acc.id), {
        balance: toIntIDR(acc.balance) + amt,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'cash_movements')), {
        accountId: acc.id,
        accountName: acc.name,
        type: 'IN',
        amount: amt,
        balanceAfter: toIntIDR(acc.balance) + amt,
        referenceType: 'sales',
        referenceId: saleRef.id,
        description: `Penjualan POS ${invoiceNo} (${params.customerName || 'Umum'})`,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
      });
    }

    if (discount > 0) {
      journalLines.push({
        coaCode: '4102',
        coaName: coaNameLookup(coaList, '4102'),
        debit: discount,
        credit: 0,
        memo: `Diskon penjualan ${invoiceNo}`,
      });
    }

    journalLines.push({
      coaCode: '4101',
      coaName: coaNameLookup(coaList, '4101'),
      debit: 0,
      credit: subtotal,
      memo: `Penjualan retail ${invoiceNo}`,
    });

    if (totalCogs > 0) {
      journalLines.push({
        coaCode: '5101',
        coaName: coaNameLookup(coaList, '5101'),
        debit: totalCogs,
        credit: 0,
        memo: `HPP penjualan ${invoiceNo}`,
      });
      journalLines.push({
        coaCode: '1106',
        coaName: coaNameLookup(coaList, '1106'),
        debit: 0,
        credit: totalCogs,
        memo: `Pengurangan persediaan ${invoiceNo}`,
      });
    }

    const journalId = enqueueJournalAndCoaUpdates(batch, {
      coaList,
      description: `Penjualan POS ${invoiceNo} - ${params.customerName || 'Pelanggan Umum'}`,
      referenceType: 'sales',
      referenceId: saleRef.id,
      lines: journalLines,
      createdBy: actor.uid,
      idempotencyKey: `${params.idempotencyKey}_jrn`,
    });

    // Update shift expected cash if cash was received
    if (cashPart > 0) {
      batch.update(doc(db, 'shifts', shift.id), {
        cashSalesTotal: toIntIDR(shift.cashSalesTotal) + cashPart,
        expectedCash: toIntIDR(shift.expectedCash) + cashPart,
      });
    }

    const saleData: Omit<Sale, 'id'> = {
      invoiceNo,
      shiftId: shift.id,
      cashierUid: actor.uid,
      cashierName: actor.name,
      customerName: (params.customerName || 'Pelanggan Umum').slice(0, 100),
      items,
      subtotal,
      discount,
      total,
      totalCogs,
      payments,
      cashReceived,
      changeAmount,
      status: 'posted',
      notes: params.notes.slice(0, 240),
      idempotencyKey: params.idempotencyKey,
      journalId,
    };

    batch.set(saleRef, {
      ...saleData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    enqueueAuditLog(batch, actor, 'SALE_POSTED', 'sales', saleRef.id, `Penjualan ${invoiceNo} sebesar Rp ${total.toLocaleString('id-ID')} (HPP Rp ${totalCogs.toLocaleString('id-ID')}).`);
    enqueueStoreEvent(batch, 'SALE_CREATED', `Nota ${invoiceNo} · ${items.length} item`, total, 'cashier', saleRef.id, actor.name);
    await batch.commit();

    return { id: saleRef.id, ...saleData };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'sales');
  }
}

export async function postServiceTransaction(params: {
  actor: UserProfile;
  shift: Shift;
  serviceType: ServiceType;
  provider: string;
  destination: string;
  customerName: string;
  principalAmount: number;
  costAmount: number;
  serviceFee: number;
  sourceAccountId: string;
  settlementAccountId: string;
  handoverMethod: PaymentMethod;
  referenceNo: string;
  status: ServiceStatus;
  notes: string;
  idempotencyKey: string;
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
}): Promise<ServiceTransaction> {
  const { actor, shift, cashAccounts, coaList } = params;
  const principalAmount = Math.max(0, toIntIDR(params.principalAmount));
  const costAmount = Math.max(0, toIntIDR(params.costAmount));
  const serviceFee = Math.max(0, toIntIDR(params.serviceFee));

  if (principalAmount <= 0) throw new Error('Nominal transaksi harus lebih dari Rp 0.');
  if (!params.referenceNo.trim()) throw new Error('Nomor referensi wajib diisi.');

  const sourceAcc = cashAccounts.find((a) => a.id === params.sourceAccountId);
  const settleAcc = cashAccounts.find((a) => a.id === params.settlementAccountId);
  if (!sourceAcc) throw new Error('Akun sumber dana tidak valid.');
  if (!settleAcc) throw new Error('Akun penerimaan / pembayaran tidak valid.');

  const unique = await assertIdempotencyUnique('service_transactions', params.idempotencyKey);
  if (!unique) throw new Error('Transaksi layanan ini sudah tercatat.');

  const isWithdrawal = params.serviceType === 'tarik_tunai';
  const isRetailDigital = params.serviceType === 'pulsa' || params.serviceType === 'token_listrik';
  const totalCustomerPay = isRetailDigital
    ? principalAmount + serviceFee
    : principalAmount + serviceFee;

  try {
    const batch = writeBatch(db);
    const trxRef = doc(collection(db, 'service_transactions'));
    const trxNo = generateDocNo(isWithdrawal ? 'TTN' : 'SRV');
    let journalId: string | undefined;

    if (params.status === 'success' || params.status === 'pending') {
      const lines: JournalLine[] = [];

      if (isWithdrawal) {
        // ATURAN PRD §6.3: Nominal pokok tarik tunai BUKAN pendapatan!
        // Pelanggan transfer/QRIS (principal + fee) -> masuk akun settlement (atau clearing jika pending)
        // Kasir menyerahkan uang tunai (principal) -> keluar dari akun kas laci
        // Pendapatan (4201) HANYA serviceFee!
        const clearingOrBank = params.status === 'pending' ? '1103' : settleAcc.coaCode;
        const cashOutAcc = cashAccounts.find((a) => a.type === 'cash') ?? sourceAcc;

        lines.push({
          coaCode: clearingOrBank,
          coaName: coaNameLookup(coaList, clearingOrBank),
          debit: totalCustomerPay,
          credit: 0,
          memo: params.status === 'pending' ? `Clearing tarik tunai ${trxNo}` : `Dana tarik tunai masuk ${trxNo}`,
        });
        lines.push({
          coaCode: cashOutAcc.coaCode,
          coaName: coaNameLookup(coaList, cashOutAcc.coaCode),
          debit: 0,
          credit: principalAmount,
          memo: `Penyerahan pokok tarik tunai ${trxNo}`,
        });
        if (serviceFee > 0) {
          lines.push({
            coaCode: '4201',
            coaName: coaNameLookup(coaList, '4201'),
            debit: 0,
            credit: serviceFee,
            memo: `Biaya jasa tarik tunai ${trxNo}`,
          });
        }

        // Update physical cash drawer down by principal
        batch.update(doc(db, 'cash_accounts', cashOutAcc.id), {
          balance: toIntIDR(cashOutAcc.balance) - principalAmount,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: cashOutAcc.id,
          accountName: cashOutAcc.name,
          type: 'OUT',
          amount: principalAmount,
          balanceAfter: toIntIDR(cashOutAcc.balance) - principalAmount,
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `Tarik tunai ${trxNo} ref ${params.referenceNo}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });

        // Update settlement / clearing account up by principal + fee
        const receiveTarget =
          params.status === 'pending'
            ? cashAccounts.find((a) => a.type === 'clearing') ?? settleAcc
            : settleAcc;
        batch.update(doc(db, 'cash_accounts', receiveTarget.id), {
          balance: toIntIDR(receiveTarget.balance) + totalCustomerPay,
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: receiveTarget.id,
          accountName: receiveTarget.name,
          type: 'IN',
          amount: totalCustomerPay,
          balanceAfter: toIntIDR(receiveTarget.balance) + totalCustomerPay,
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `${params.status === 'pending' ? '[Clearing] ' : ''}Transfer tarik tunai ${trxNo}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });

        if (params.handoverMethod === 'cash') {
          batch.update(doc(db, 'shifts', shift.id), {
            cashWithdrawalsOut: toIntIDR(shift.cashWithdrawalsOut) + principalAmount,
            expectedCash: toIntIDR(shift.expectedCash) - principalAmount,
          });
        }
      } else if (isRetailDigital) {
        // Pulsa / Token listrik: penjualan jasa digital & beban pokok deposit
        const effectiveCost = costAmount > 0 ? costAmount : principalAmount;
        lines.push({
          coaCode: settleAcc.coaCode,
          coaName: coaNameLookup(coaList, settleAcc.coaCode),
          debit: totalCustomerPay,
          credit: 0,
          memo: `Pembayaran ${SERVICE_TYPE_LABELS[params.serviceType]} ${trxNo}`,
        });
        lines.push({
          coaCode: '4201',
          coaName: coaNameLookup(coaList, '4201'),
          debit: 0,
          credit: totalCustomerPay,
          memo: `Pendapatan layanan ${trxNo}`,
        });
        lines.push({
          coaCode: '5102',
          coaName: coaNameLookup(coaList, '5102'),
          debit: effectiveCost,
          credit: 0,
          memo: `Beban pokok ${trxNo}`,
        });
        lines.push({
          coaCode: sourceAcc.coaCode,
          coaName: coaNameLookup(coaList, sourceAcc.coaCode),
          debit: 0,
          credit: effectiveCost,
          memo: `Pemotongan deposit ${trxNo}`,
        });

        if (settleAcc.id !== sourceAcc.id) {
          batch.update(doc(db, 'cash_accounts', settleAcc.id), {
            balance: toIntIDR(settleAcc.balance) + totalCustomerPay,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'cash_accounts', sourceAcc.id), {
            balance: toIntIDR(sourceAcc.balance) - effectiveCost,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(doc(db, 'cash_accounts', settleAcc.id), {
            balance: toIntIDR(settleAcc.balance) + totalCustomerPay - effectiveCost,
            updatedAt: serverTimestamp(),
          });
        }
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: settleAcc.id,
          accountName: settleAcc.name,
          type: 'IN',
          amount: totalCustomerPay,
          balanceAfter: toIntIDR(settleAcc.balance) + (settleAcc.id === sourceAcc.id ? totalCustomerPay - effectiveCost : totalCustomerPay),
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `${SERVICE_TYPE_LABELS[params.serviceType]} ${params.destination} (${trxNo})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: sourceAcc.id,
          accountName: sourceAcc.name,
          type: 'OUT',
          amount: effectiveCost,
          balanceAfter: toIntIDR(sourceAcc.balance) + (settleAcc.id === sourceAcc.id ? totalCustomerPay - effectiveCost : -effectiveCost),
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `Modal ${SERVICE_TYPE_LABELS[params.serviceType]} ${trxNo}`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });

        if (params.handoverMethod === 'cash') {
          batch.update(doc(db, 'shifts', shift.id), {
            cashSalesTotal: toIntIDR(shift.cashSalesTotal) + totalCustomerPay,
            expectedCash: toIntIDR(shift.expectedCash) + totalCustomerPay,
          });
        }
      } else {
        // Tagihan / Transfer / E-Wallet: nominal pokok bukan pendapatan, hanya biaya jasa!
        lines.push({
          coaCode: settleAcc.coaCode,
          coaName: coaNameLookup(coaList, settleAcc.coaCode),
          debit: totalCustomerPay,
          credit: 0,
          memo: `Terima dana ${SERVICE_TYPE_LABELS[params.serviceType]} ${trxNo}`,
        });
        lines.push({
          coaCode: sourceAcc.coaCode,
          coaName: coaNameLookup(coaList, sourceAcc.coaCode),
          debit: 0,
          credit: principalAmount,
          memo: `Dana pokok diteruskan ${trxNo}`,
        });
        if (serviceFee > 0) {
          lines.push({
            coaCode: '4201',
            coaName: coaNameLookup(coaList, '4201'),
            debit: 0,
            credit: serviceFee,
            memo: `Biaya jasa ${trxNo}`,
          });
        }

        if (settleAcc.id !== sourceAcc.id) {
          batch.update(doc(db, 'cash_accounts', settleAcc.id), {
            balance: toIntIDR(settleAcc.balance) + totalCustomerPay,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'cash_accounts', sourceAcc.id), {
            balance: toIntIDR(sourceAcc.balance) - principalAmount,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(doc(db, 'cash_accounts', settleAcc.id), {
            balance: toIntIDR(settleAcc.balance) + serviceFee,
            updatedAt: serverTimestamp(),
          });
        }

        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: settleAcc.id,
          accountName: settleAcc.name,
          type: 'IN',
          amount: totalCustomerPay,
          balanceAfter: toIntIDR(settleAcc.balance) + (settleAcc.id === sourceAcc.id ? serviceFee : totalCustomerPay),
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `${SERVICE_TYPE_LABELS[params.serviceType]} ${params.provider} (${trxNo})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'cash_movements')), {
          accountId: sourceAcc.id,
          accountName: sourceAcc.name,
          type: 'OUT',
          amount: principalAmount,
          balanceAfter: toIntIDR(sourceAcc.balance) + (settleAcc.id === sourceAcc.id ? serviceFee : -principalAmount),
          referenceType: 'service_transactions',
          referenceId: trxRef.id,
          description: `Pokok diteruskan ${params.provider} (${trxNo})`,
          createdBy: actor.uid,
          createdAt: serverTimestamp(),
        });

        if (params.handoverMethod === 'cash') {
          batch.update(doc(db, 'shifts', shift.id), {
            cashSalesTotal: toIntIDR(shift.cashSalesTotal) + totalCustomerPay,
            expectedCash: toIntIDR(shift.expectedCash) + totalCustomerPay,
          });
        }
      }

      journalId = enqueueJournalAndCoaUpdates(batch, {
        coaList,
        description: `${SERVICE_TYPE_LABELS[params.serviceType]} ${trxNo} (${params.provider} - ${params.destination}) [MANUAL]`,
        referenceType: 'service_transactions',
        referenceId: trxRef.id,
        lines,
        createdBy: actor.uid,
        idempotencyKey: `${params.idempotencyKey}_jrn`,
      });
    }

    const trxPayload: Omit<ServiceTransaction, 'id'> = {
      trxNo,
      idempotencyKey: params.idempotencyKey,
      shiftId: shift.id,
      cashierUid: actor.uid,
      cashierName: actor.name,
      serviceType: params.serviceType,
      provider: params.provider.trim().slice(0, 80) || 'Manual',
      destination: params.destination.trim().slice(0, 80) || '-',
      customerName: (params.customerName || 'Pelanggan Umum').slice(0, 100),
      principalAmount,
      costAmount,
      serviceFee,
      totalCustomerPay,
      sourceAccountId: sourceAcc.id,
      sourceAccountName: sourceAcc.name,
      settlementAccountId: settleAcc.id,
      handoverMethod: params.handoverMethod,
      referenceNo: params.referenceNo.trim().slice(0, 80),
      status: params.status,
      notes: params.notes.slice(0, 240),
      ...(journalId ? { journalId } : {}),
    };

    batch.set(trxRef, {
      ...trxPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    enqueueAuditLog(
      batch,
      actor,
      isWithdrawal ? 'CASH_WITHDRAWAL_RECORDED' : 'DIGITAL_SERVICE_RECORDED',
      'service_transactions',
      trxRef.id,
      `${SERVICE_TYPE_LABELS[params.serviceType]} ${trxNo}: pokok Rp ${principalAmount.toLocaleString('id-ID')}, fee Rp ${serviceFee.toLocaleString('id-ID')}, status ${params.status}.`,
    );

    enqueueStoreEvent(
      batch,
      isWithdrawal ? 'CASH_WITHDRAWAL' : 'DIGITAL_SERVICE',
      `${SERVICE_TYPE_LABELS[params.serviceType]} · ${trxNo}`,
      isWithdrawal ? principalAmount : totalCustomerPay,
      'service',
      trxRef.id,
      actor.name,
    );

    await batch.commit();
    return { id: trxRef.id, ...trxPayload };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'service_transactions');
  }
}

export async function updateServiceTransactionStatus(params: {
  actor: UserProfile;
  trx: ServiceTransaction;
  nextStatus: ServiceStatus;
  notes: string;
  journals: JournalEntry[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
}): Promise<void> {
  const { actor, trx, nextStatus, journals, cashAccounts, coaList } = params;
  try {
    const batch = writeBatch(db);
    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      notes: params.notes.slice(0, 240),
      updatedAt: serverTimestamp(),
    };

    if ((nextStatus === 'failed' || nextStatus === 'cancelled') && trx.journalId) {
      const orig = journals.find((j) => j.id === trx.journalId);
      if (orig) {
        const revId = enqueueJournalAndCoaUpdates(batch, {
          coaList,
          description: `Pembalik ${trx.trxNo} (${nextStatus.toUpperCase()}): ${params.notes || 'Dibatalkan'}`,
          referenceType: 'reversal',
          referenceId: trx.id,
          lines: buildReversalLines(orig.lines),
          createdBy: actor.uid,
          idempotencyKey: generateIdempotencyKey(`rev_srv_${trx.id}`),
          isReversal: true,
          reversesJournalId: orig.id,
        });
        updatePayload.reversalJournalId = revId;
      }

      // Reverse cash account balances
      if (trx.serviceType === 'tarik_tunai') {
        const cashOut = cashAccounts.find((a) => a.type === 'cash');
        const settle = cashAccounts.find((a) => a.id === (trx.status === 'pending' ? 'qris-clearing' : trx.settlementAccountId));
        if (cashOut) {
          batch.update(doc(db, 'cash_accounts', cashOut.id), { balance: toIntIDR(cashOut.balance) + trx.principalAmount, updatedAt: serverTimestamp() });
        }
        if (settle) {
          batch.update(doc(db, 'cash_accounts', settle.id), { balance: toIntIDR(settle.balance) - trx.totalCustomerPay, updatedAt: serverTimestamp() });
        }
      }
      enqueueStoreEvent(batch, 'REVERSAL_POSTED', `Pembalik layanan ${trx.trxNo}`, trx.totalCustomerPay, 'service', trx.id, actor.name);
    }

    batch.update(doc(db, 'service_transactions', trx.id), updatePayload);
    enqueueAuditLog(batch, actor, 'SERVICE_STATUS_UPDATED', 'service_transactions', trx.id, `Status ${trx.trxNo} diubah menjadi ${nextStatus}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `service_transactions/${trx.id}`);
  }
}

export async function receiveStockPurchase(params: {
  owner: UserProfile;
  supplierId: string;
  supplierName: string;
  paymentMethod: PurchasePaymentMethod;
  cashAccountId?: string;
  items: PurchaseItem[];
  notes: string;
  products: Product[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
}): Promise<string> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat mencatat penerimaan pembelian.');
  if (params.items.length === 0) throw new Error('Daftar barang pembelian kosong.');

  const totalAmount = params.items.reduce((sum, i) => sum + toIntIDR(i.subtotal), 0);
  if (totalAmount <= 0) throw new Error('Total pembelian harus lebih dari Rp 0.');

  const payAccount =
    params.paymentMethod !== 'credit'
      ? params.cashAccounts.find((a) => a.id === params.cashAccountId)
      : undefined;
  if (params.paymentMethod !== 'credit' && !payAccount) {
    throw new Error('Pilih akun kas/bank untuk pembayaran pembelian.');
  }

  try {
    const batch = writeBatch(db);
    const purRef = doc(collection(db, 'purchases'));
    const purchaseNo = generateDocNo('PO');

    for (const item of params.items) {
      const prod = params.products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const newAvgCost = calcMovingAverageCost(prod.stockQty, prod.avgCost, item.qty, item.unitCost);
      const qtyAfter = prod.stockQty + item.qty;

      batch.update(doc(db, 'products', prod.id), {
        stockQty: qtyAfter,
        avgCost: newAvgCost,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'inventory_movements')), {
        productId: prod.id,
        productName: prod.name,
        type: 'IN',
        qtyDelta: item.qty,
        qtyBefore: prod.stockQty,
        qtyAfter,
        unitCost: toIntIDR(item.unitCost),
        referenceType: 'purchases',
        referenceId: purRef.id,
        notes: `Penerimaan ${purchaseNo} (HPP rata-rata baru: Rp ${newAvgCost.toLocaleString('id-ID')})`,
        createdBy: params.owner.uid,
        createdAt: serverTimestamp(),
      });
    }

    const creditCoa = params.paymentMethod === 'credit' ? '2101' : payAccount!.coaCode;
    if (payAccount) {
      batch.update(doc(db, 'cash_accounts', payAccount.id), {
        balance: toIntIDR(payAccount.balance) - totalAmount,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'cash_movements')), {
        accountId: payAccount.id,
        accountName: payAccount.name,
        type: 'OUT',
        amount: totalAmount,
        balanceAfter: toIntIDR(payAccount.balance) - totalAmount,
        referenceType: 'purchases',
        referenceId: purRef.id,
        description: `Pembelian stok ${purchaseNo} (${params.supplierName})`,
        createdBy: params.owner.uid,
        createdAt: serverTimestamp(),
      });
    }

    enqueueJournalAndCoaUpdates(batch, {
      coaList: params.coaList,
      description: `Pembelian stok ${purchaseNo} - ${params.supplierName}`,
      referenceType: 'purchases',
      referenceId: purRef.id,
      lines: [
        { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: totalAmount, credit: 0, memo: `Penerimaan persediaan ${purchaseNo}` },
        { coaCode: creditCoa, coaName: coaNameLookup(params.coaList, creditCoa), debit: 0, credit: totalAmount, memo: `Pembayaran ${params.paymentMethod} ${purchaseNo}` },
      ],
      createdBy: params.owner.uid,
      idempotencyKey: generateIdempotencyKey(`po_jrn_${purchaseNo}`),
    });

    batch.set(purRef, {
      purchaseNo,
      supplierId: params.supplierId,
      supplierName: params.supplierName.slice(0, 120),
      paymentMethod: params.paymentMethod,
      ...(payAccount ? { cashAccountId: payAccount.id } : {}),
      status: 'received',
      totalAmount,
      notes: params.notes.slice(0, 240),
      idempotencyKey: generateIdempotencyKey('po'),
      items: params.items,
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
    });

    enqueueAuditLog(batch, params.owner, 'PURCHASE_RECEIVED', 'purchases', purRef.id, `Pembelian ${purchaseNo} sebesar Rp ${totalAmount.toLocaleString('id-ID')} diterima.`);
    enqueueStoreEvent(batch, 'STOCK_IN', `Restock ${purchaseNo} · ${params.items.length} SKU`, totalAmount, 'warehouse', purRef.id, params.owner.name);
    await batch.commit();
    return purRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'purchases');
  }
}

export async function recordStockOpname(params: {
  owner: UserProfile;
  product: Product;
  countedQty: number;
  notes: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Stock opname memerlukan persetujuan Owner.');
  const counted = Math.max(0, Math.round(params.countedQty));
  const delta = counted - params.product.stockQty;
  if (delta === 0) throw new Error('Jumlah fisik sama dengan stok sistem.');

  const valueDelta = Math.abs(delta) * toIntIDR(params.product.avgCost);
  try {
    const batch = writeBatch(db);
    const opLocId = params.product.locationId || DEFAULT_STOCK_LOCATIONS[0].id;
    batch.update(doc(db, 'products', params.product.id), {
      stockQty: counted,
      locationStocks: buildLocationStocksAfterDelta(params.product, opLocId, delta),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'inventory_movements')), {
      productId: params.product.id,
      productName: params.product.name,
      type: 'OPNAME',
      qtyDelta: delta,
      qtyBefore: params.product.stockQty,
      qtyAfter: counted,
      unitCost: toIntIDR(params.product.avgCost),
      referenceType: 'opname',
      referenceId: params.product.id,
      notes: params.notes.slice(0, 200) || 'Penyesuaian stock opname',
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
    });

    if (valueDelta > 0) {
      const lines: JournalLine[] =
        delta < 0
          ? [
              { coaCode: '5101', coaName: coaNameLookup(params.coaList, '5101'), debit: valueDelta, credit: 0, memo: `Selisih kurang opname ${params.product.sku}` },
              { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: 0, credit: valueDelta, memo: `Penyesuaian stok ${params.product.sku}` },
            ]
          : [
              { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: valueDelta, credit: 0, memo: `Selisih lebih opname ${params.product.sku}` },
              { coaCode: '5101', coaName: coaNameLookup(params.coaList, '5101'), debit: 0, credit: valueDelta, memo: `Koreksi HPP opname ${params.product.sku}` },
            ];
      enqueueJournalAndCoaUpdates(batch, {
        coaList: params.coaList,
        description: `Stock opname ${params.product.name}: ${params.product.stockQty} -> ${counted}`,
        referenceType: 'opname',
        referenceId: params.product.id,
        lines,
        createdBy: params.owner.uid,
        idempotencyKey: generateIdempotencyKey(`opn_${params.product.id}`),
      });
    }

    enqueueAuditLog(batch, params.owner, 'STOCK_OPNAME', 'products', params.product.id, `Opname ${params.product.sku}: ${params.product.stockQty} -> ${counted} (${params.notes}).`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `products/${params.product.id}`);
  }
}

export async function recordExpenseOrRequest(params: {
  actor: UserProfile;
  settings: StoreSettings;
  category: string;
  description: string;
  amount: number;
  cashAccount: CashAccount;
  receiptRef: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  const amount = toIntIDR(params.amount);
  if (amount <= 0) throw new Error('Nominal pengeluaran harus lebih dari Rp 0.');

  const needsApproval =
    params.actor.role !== 'owner' ||
    (params.actor.role !== 'owner' && amount >= params.settings.expenseApprovalLimit);
  const coa = expenseCategoryToCoa(params.category);

  try {
    const batch = writeBatch(db);
    const expRef = doc(collection(db, 'expenses'));
    const expenseNo = generateDocNo('EXP');

    batch.set(expRef, {
      expenseNo,
      category: params.category.slice(0, 64),
      description: params.description.slice(0, 240),
      amount,
      cashAccountId: params.cashAccount.id,
      cashAccountName: params.cashAccount.name,
      status: needsApproval ? 'pending_approval' : 'posted',
      receiptRef: params.receiptRef.slice(0, 120),
      createdBy: params.actor.uid,
      ...(needsApproval ? {} : { approvedBy: params.actor.uid }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (needsApproval) {
      batch.set(doc(collection(db, 'approvals')), {
        type: 'expense',
        referenceType: 'expenses',
        referenceId: expRef.id,
        title: `Pengeluaran ${expenseNo} (${params.category})`,
        reason: params.description.slice(0, 260),
        amount,
        requestedBy: params.actor.uid,
        requestedByName: params.actor.name,
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      enqueueNotification(batch, 'Persetujuan Pengeluaran', `${params.actor.name} mengajukan ${expenseNo} sebesar Rp ${amount.toLocaleString('id-ID')}.`, 'info', 'owner', 'expenses', expRef.id);
    } else {
      batch.update(doc(db, 'cash_accounts', params.cashAccount.id), {
        balance: toIntIDR(params.cashAccount.balance) - amount,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'cash_movements')), {
        accountId: params.cashAccount.id,
        accountName: params.cashAccount.name,
        type: 'EXPENSE',
        amount,
        balanceAfter: toIntIDR(params.cashAccount.balance) - amount,
        referenceType: 'expenses',
        referenceId: expRef.id,
        description: `${expenseNo} - ${params.description}`,
        createdBy: params.actor.uid,
        createdAt: serverTimestamp(),
      });
      enqueueJournalAndCoaUpdates(batch, {
        coaList: params.coaList,
        description: `Pengeluaran ${expenseNo}: ${params.description}`,
        referenceType: 'expenses',
        referenceId: expRef.id,
        lines: [
          { coaCode: coa.code, coaName: coaNameLookup(params.coaList, coa.code), debit: amount, credit: 0, memo: params.category },
          { coaCode: params.cashAccount.coaCode, coaName: coaNameLookup(params.coaList, params.cashAccount.coaCode), debit: 0, credit: amount, memo: params.cashAccount.name },
        ],
        createdBy: params.actor.uid,
        idempotencyKey: generateIdempotencyKey(`exp_${expenseNo}`),
      });
    }

    enqueueAuditLog(batch, params.actor, 'EXPENSE_RECORDED', 'expenses', expRef.id, `Pengeluaran ${expenseNo} (${params.category}) Rp ${amount.toLocaleString('id-ID')}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'expenses');
  }
}

export async function recordCapitalDeposit(params: {
  owner: UserProfile;
  targetAccount: CashAccount;
  amount: number;
  description: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat mencatat setoran modal.');
  const amount = toIntIDR(params.amount);
  if (amount <= 0) throw new Error('Nominal modal harus lebih dari Rp 0.');
  try {
    const batch = writeBatch(db);
    const refId = generateDocNo('MDL');
    batch.update(doc(db, 'cash_accounts', params.targetAccount.id), {
      balance: toIntIDR(params.targetAccount.balance) + amount,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'cash_movements')), {
      accountId: params.targetAccount.id,
      accountName: params.targetAccount.name,
      type: 'CAPITAL',
      amount,
      balanceAfter: toIntIDR(params.targetAccount.balance) + amount,
      referenceType: 'capital',
      referenceId: refId,
      description: params.description.slice(0, 220) || 'Setoran modal pemilik',
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
    });
    enqueueJournalAndCoaUpdates(batch, {
      coaList: params.coaList,
      description: `Setoran modal ${refId}: ${params.description || 'Tambahan modal kerja'}`,
      referenceType: 'capital',
      referenceId: refId,
      lines: [
        { coaCode: params.targetAccount.coaCode, coaName: coaNameLookup(params.coaList, params.targetAccount.coaCode), debit: amount, credit: 0 },
        { coaCode: '3101', coaName: coaNameLookup(params.coaList, '3101'), debit: 0, credit: amount },
      ],
      createdBy: params.owner.uid,
      idempotencyKey: generateIdempotencyKey(`cap_${refId}`),
    });
    enqueueAuditLog(batch, params.owner, 'CAPITAL_DEPOSIT', 'cash_accounts', params.targetAccount.id, `Setoran modal Rp ${amount.toLocaleString('id-ID')} ke ${params.targetAccount.name}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'cash_accounts');
  }
}

export async function recordAccountTransfer(params: {
  owner: UserProfile;
  fromAccount: CashAccount;
  toAccount: CashAccount;
  amount: number;
  description: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat melakukan transfer antar akun.');
  if (params.fromAccount.id === params.toAccount.id) throw new Error('Akun asal dan tujuan tidak boleh sama.');
  const amount = toIntIDR(params.amount);
  if (amount <= 0) throw new Error('Nominal transfer harus lebih dari Rp 0.');

  try {
    const batch = writeBatch(db);
    const refId = generateDocNo('TRF');
    batch.update(doc(db, 'cash_accounts', params.fromAccount.id), {
      balance: toIntIDR(params.fromAccount.balance) - amount,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'cash_accounts', params.toAccount.id), {
      balance: toIntIDR(params.toAccount.balance) + amount,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'cash_movements')), {
      accountId: params.fromAccount.id,
      accountName: params.fromAccount.name,
      type: 'TRANSFER_OUT',
      amount,
      balanceAfter: toIntIDR(params.fromAccount.balance) - amount,
      referenceType: 'transfer',
      referenceId: refId,
      description: `Transfer ke ${params.toAccount.name} (${params.description || refId})`,
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'cash_movements')), {
      accountId: params.toAccount.id,
      accountName: params.toAccount.name,
      type: 'TRANSFER_IN',
      amount,
      balanceAfter: toIntIDR(params.toAccount.balance) + amount,
      referenceType: 'transfer',
      referenceId: refId,
      description: `Transfer dari ${params.fromAccount.name} (${params.description || refId})`,
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
    });
    enqueueJournalAndCoaUpdates(batch, {
      coaList: params.coaList,
      description: `Transfer antar akun ${refId}: ${params.fromAccount.name} → ${params.toAccount.name}`,
      referenceType: 'transfer',
      referenceId: refId,
      lines: [
        { coaCode: params.toAccount.coaCode, coaName: coaNameLookup(params.coaList, params.toAccount.coaCode), debit: amount, credit: 0 },
        { coaCode: params.fromAccount.coaCode, coaName: coaNameLookup(params.coaList, params.fromAccount.coaCode), debit: 0, credit: amount },
      ],
      createdBy: params.owner.uid,
      idempotencyKey: generateIdempotencyKey(`trf_${refId}`),
    });
    enqueueAuditLog(batch, params.owner, 'ACCOUNT_TRANSFER', 'cash_accounts', params.fromAccount.id, `Transfer Rp ${amount.toLocaleString('id-ID')} dari ${params.fromAccount.name} ke ${params.toAccount.name}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'cash_accounts');
  }
}

export async function postManualJournal(params: {
  owner: UserProfile;
  description: string;
  lines: JournalLine[];
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat memposting jurnal umum manual.');
  const check = validateBalancedJournal(params.lines);
  if (!check.valid) throw new Error(check.error || 'Jurnal tidak seimbang.');
  try {
    const batch = writeBatch(db);
    const refId = generateDocNo('MAN');
    enqueueJournalAndCoaUpdates(batch, {
      coaList: params.coaList,
      description: params.description,
      referenceType: 'manual',
      referenceId: refId,
      lines: params.lines,
      createdBy: params.owner.uid,
      idempotencyKey: generateIdempotencyKey('man_jrn'),
    });
    enqueueAuditLog(batch, params.owner, 'MANUAL_JOURNAL_POSTED', 'journal_entries', refId, `Jurnal umum manual Rp ${check.totalDebit.toLocaleString('id-ID')}: ${params.description}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'journal_entries');
  }
}

export async function requestVoidSale(actor: UserProfile, sale: Sale, reason: string): Promise<void> {
  if (!reason.trim()) throw new Error('Alasan void wajib diisi.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'sales', sale.id), {
      status: 'void_pending',
      voidReason: reason.trim().slice(0, 200),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(collection(db, 'approvals')), {
      type: 'void_sale' as ApprovalType,
      referenceType: 'sales',
      referenceId: sale.id,
      title: `Void nota ${sale.invoiceNo}`,
      reason: reason.trim().slice(0, 260),
      amount: sale.total,
      requestedBy: actor.uid,
      requestedByName: actor.name,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    enqueueNotification(batch, 'Permintaan Void Nota', `${actor.name} meminta void ${sale.invoiceNo}: ${reason}`, 'alert', 'owner', 'sales', sale.id);
    enqueueAuditLog(batch, actor, 'VOID_REQUESTED', 'sales', sale.id, `Permintaan void nota ${sale.invoiceNo}: ${reason}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function decideApproval(params: {
  owner: UserProfile;
  approval: Approval;
  approve: boolean;
  decisionNote: string;
  sales: Sale[];
  products: Product[];
  journals: JournalEntry[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  expenses: { id: string; cashAccountId: string; amount: number; category: string; description: string; expenseNo: string }[];
  shifts: Shift[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat memutuskan persetujuan.');
  const { owner, approval, approve, decisionNote } = params;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'approvals', approval.id), {
      status: approve ? 'approved' : 'rejected',
      decisionNote: decisionNote.trim().slice(0, 240),
      decidedBy: owner.uid,
      decidedAt: serverTimestamp(),
    });

    if (approval.type === 'void_sale') {
      const sale = params.sales.find((s) => s.id === approval.referenceId);
      if (sale) {
        if (approve) {
          let revId: string | undefined;
          const orig = sale.journalId ? params.journals.find((j) => j.id === sale.journalId) : undefined;
          if (orig) {
            revId = enqueueJournalAndCoaUpdates(batch, {
              coaList: params.coaList,
              description: `Jurnal pembalik void nota ${sale.invoiceNo}: ${decisionNote || sale.voidReason || ''}`,
              referenceType: 'reversal',
              referenceId: sale.id,
              lines: buildReversalLines(orig.lines),
              createdBy: owner.uid,
              idempotencyKey: generateIdempotencyKey(`rev_sale_${sale.id}`),
              isReversal: true,
              reversesJournalId: orig.id,
            });
          }
          // Restore stock
          for (const item of sale.items) {
            const prod = params.products.find((p) => p.id === item.productId);
            if (prod) {
              const qtyAfter = prod.stockQty + item.qty;
              const voidLocId = prod.locationId || DEFAULT_STOCK_LOCATIONS[0].id;
              batch.update(doc(db, 'products', prod.id), {
                stockQty: qtyAfter,
                locationStocks: buildLocationStocksAfterDelta(prod, voidLocId, item.qty),
                updatedAt: serverTimestamp(),
              });
              batch.set(doc(collection(db, 'inventory_movements')), {
                productId: prod.id,
                productName: prod.name,
                type: 'SALE_RETURN',
                qtyDelta: item.qty,
                qtyBefore: prod.stockQty,
                qtyAfter,
                unitCost: toIntIDR(item.unitCost),
                referenceType: 'void_sale',
                referenceId: sale.id,
                notes: `Pengembalian stok dari void ${sale.invoiceNo}`,
                createdBy: owner.uid,
                createdAt: serverTimestamp(),
              });
            }
          }
          // Reverse payment accounts
          for (const p of sale.payments) {
            const acc = params.cashAccounts.find((a) => a.id === p.accountId);
            if (acc) {
              batch.update(doc(db, 'cash_accounts', acc.id), {
                balance: toIntIDR(acc.balance) - toIntIDR(p.amount),
                updatedAt: serverTimestamp(),
              });
              batch.set(doc(collection(db, 'cash_movements')), {
                accountId: acc.id,
                accountName: acc.name,
                type: 'OUT',
                amount: toIntIDR(p.amount),
                balanceAfter: toIntIDR(acc.balance) - toIntIDR(p.amount),
                referenceType: 'void_sale',
                referenceId: sale.id,
                description: `Pengembalian dana void ${sale.invoiceNo}`,
                createdBy: owner.uid,
                createdAt: serverTimestamp(),
              });
            }
          }
          batch.update(doc(db, 'sales', sale.id), {
            status: 'voided',
            ...(revId ? { reversalJournalId: revId } : {}),
            updatedAt: serverTimestamp(),
          });
          enqueueStoreEvent(batch, 'REVERSAL_POSTED', `Void nota ${sale.invoiceNo}`, sale.total, 'cashier', sale.id, owner.name);
        } else {
          batch.update(doc(db, 'sales', sale.id), {
            status: 'posted',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } else if (approval.type === 'return_sale') {
      const sale = params.sales.find((s) => s.id === approval.referenceId);
      if (sale) {
        if (approve) {
          const restockable = !approval.reason.includes('[STOK:RUSAK');
          const accMatch = approval.reason.match(/AKUN:([^\]|\s]+)/);
          const requestedAccId = accMatch ? accMatch[1] : sale.payments[0]?.accountId;
          const refundAcc =
            params.cashAccounts.find((a) => a.id === requestedAccId) ??
            params.cashAccounts.find((a) => a.type === 'cash') ??
            params.cashAccounts[0];
          const saleTotal = toIntIDR(sale.total);
          const saleSubtotal = toIntIDR(sale.subtotal);
          const saleDiscount = toIntIDR(sale.discount);
          const retDocNo = generateDocNo('RTS');
          let restockCost = 0;

          if (restockable) {
            for (const item of sale.items) {
              const prod = params.products.find((p) => p.id === item.productId);
              if (!prod || prod.isPhysical === false) continue;
              const qty = Math.max(0, Math.round(item.qty));
              if (qty <= 0) continue;
              const unitCost = toIntIDR(item.unitCost);
              restockCost += qty * unitCost;
              const qtyAfter = prod.stockQty + qty;
              const locId = prod.locationId || 'loc-rak';
              const nextLocStocks = buildLocationStocksAfterDelta(prod, locId, qty);
              batch.update(doc(db, 'products', prod.id), {
                stockQty: qtyAfter,
                locationStocks: nextLocStocks,
                updatedAt: serverTimestamp(),
              });
              batch.set(doc(collection(db, 'inventory_movements')), {
                docNo: retDocNo,
                productId: prod.id,
                productName: prod.name,
                categoryName: prod.categoryName,
                locationId: locId,
                locationName: prod.locationName || 'Rak Aksesori',
                type: 'SALE_RETURN',
                source: 'Retur pelanggan',
                qtyDelta: qty,
                qtyIn: qty,
                qtyOut: 0,
                qtyBefore: prod.stockQty,
                qtyAfter,
                unitCost,
                totalValue: qty * unitCost,
                referenceType: 'sale_return',
                referenceId: sale.id,
                notes: `Retur disetujui ${sale.invoiceNo}: ${decisionNote || approval.reason}`.slice(0, 240),
                createdBy: owner.uid,
                actorName: owner.name,
                createdAt: serverTimestamp(),
              });
            }
          }

          if (refundAcc && saleTotal > 0) {
            const nextBal = toIntIDR(refundAcc.balance) - saleTotal;
            batch.update(doc(db, 'cash_accounts', refundAcc.id), {
              balance: nextBal,
              updatedAt: serverTimestamp(),
            });
            batch.set(doc(collection(db, 'cash_movements')), {
              accountId: refundAcc.id,
              accountName: refundAcc.name,
              type: 'OUT',
              amount: saleTotal,
              balanceAfter: nextBal,
              referenceType: 'sale_return',
              referenceId: sale.id,
              description: `Refund retur ${retDocNo} (${sale.invoiceNo})`.slice(0, 220),
              createdBy: owner.uid,
              createdAt: serverTimestamp(),
            });

            const lines: JournalLine[] = [];
            if (saleDiscount > 0 && saleSubtotal === saleTotal + saleDiscount) {
              lines.push(
                { coaCode: '4101', coaName: coaNameLookup(params.coaList, '4101'), debit: saleSubtotal, credit: 0, memo: `Retur ${sale.invoiceNo}` },
                { coaCode: '4102', coaName: coaNameLookup(params.coaList, '4102'), debit: 0, credit: saleDiscount, memo: `Koreksi diskon ${sale.invoiceNo}` },
                { coaCode: refundAcc.coaCode, coaName: coaNameLookup(params.coaList, refundAcc.coaCode), debit: 0, credit: saleTotal, memo: `Refund ${refundAcc.name}` },
              );
            } else {
              lines.push(
                { coaCode: '4101', coaName: coaNameLookup(params.coaList, '4101'), debit: saleTotal, credit: 0, memo: `Retur ${sale.invoiceNo}` },
                { coaCode: refundAcc.coaCode, coaName: coaNameLookup(params.coaList, refundAcc.coaCode), debit: 0, credit: saleTotal, memo: `Refund ${refundAcc.name}` },
              );
            }
            if (restockable && restockCost > 0) {
              lines.push(
                { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: restockCost, credit: 0, memo: `Barang retur layak jual ${retDocNo}` },
                { coaCode: '5101', coaName: coaNameLookup(params.coaList, '5101'), debit: 0, credit: restockCost, memo: `Pembalik HPP ${sale.invoiceNo}` },
              );
            }

            const revId = enqueueJournalAndCoaUpdates(batch, {
              coaList: params.coaList,
              description: `Retur disetujui ${retDocNo} (${sale.invoiceNo})`,
              referenceType: 'sale_return',
              referenceId: sale.id,
              lines,
              createdBy: owner.uid,
              idempotencyKey: generateIdempotencyKey(`ret_app_${sale.id}`),
              isReversal: true,
              reversesJournalId: sale.journalId,
            });
            batch.update(doc(db, 'sales', sale.id), {
              status: 'returned',
              voidReason: `[RETUR ${retDocNo}] ${decisionNote || sale.voidReason || 'Retur disetujui'}`.slice(0, 200),
              ...(revId ? { reversalJournalId: revId } : {}),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(doc(db, 'sales', sale.id), {
              status: 'returned',
              voidReason: `[RETUR ${retDocNo}] ${decisionNote || sale.voidReason || 'Retur disetujui'}`.slice(0, 200),
              updatedAt: serverTimestamp(),
            });
          }
          enqueueStoreEvent(batch, 'REVERSAL_POSTED', `Retur nota ${sale.invoiceNo}`, sale.total, 'cashier', sale.id, owner.name);
          if (restockable && restockCost > 0) {
            enqueueStoreEvent(batch, 'STOCK_IN', `Restock retur ${sale.invoiceNo}`, restockCost, 'rack', sale.id, owner.name);
          }
        } else {
          batch.update(doc(db, 'sales', sale.id), {
            status: 'posted',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } else if (approval.type === 'expense') {
      const exp = params.expenses.find((e) => e.id === approval.referenceId);
      if (exp) {
        if (approve) {
          const acc = params.cashAccounts.find((a) => a.id === exp.cashAccountId);
          const coa = expenseCategoryToCoa(exp.category);
          if (acc) {
            batch.update(doc(db, 'cash_accounts', acc.id), {
              balance: toIntIDR(acc.balance) - toIntIDR(exp.amount),
              updatedAt: serverTimestamp(),
            });
            batch.set(doc(collection(db, 'cash_movements')), {
              accountId: acc.id,
              accountName: acc.name,
              type: 'EXPENSE',
              amount: toIntIDR(exp.amount),
              balanceAfter: toIntIDR(acc.balance) - toIntIDR(exp.amount),
              referenceType: 'expenses',
              referenceId: exp.id,
              description: `${exp.expenseNo} - ${exp.description}`,
              createdBy: owner.uid,
              createdAt: serverTimestamp(),
            });
            enqueueJournalAndCoaUpdates(batch, {
              coaList: params.coaList,
              description: `Pengeluaran disetujui ${exp.expenseNo}: ${exp.description}`,
              referenceType: 'expenses',
              referenceId: exp.id,
              lines: [
                { coaCode: coa.code, coaName: coaNameLookup(params.coaList, coa.code), debit: toIntIDR(exp.amount), credit: 0 },
                { coaCode: acc.coaCode, coaName: coaNameLookup(params.coaList, acc.coaCode), debit: 0, credit: toIntIDR(exp.amount) },
              ],
              createdBy: owner.uid,
              idempotencyKey: generateIdempotencyKey(`exp_app_${exp.id}`),
            });
          }
        }
        batch.update(doc(db, 'expenses', exp.id), {
          status: approve ? 'posted' : 'rejected',
          approvedBy: owner.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } else if (approval.type === 'shift_variance' && approve) {
      const shift = params.shifts.find((s) => s.id === approval.referenceId);
      if (shift && shift.status !== 'approved') {
        await batch.commit();
        await approveShiftClose(owner, shift, params.coaList, params.cashAccounts, decisionNote);
        return;
      }
    }

    enqueueAuditLog(batch, owner, approve ? 'APPROVAL_APPROVED' : 'APPROVAL_REJECTED', 'approvals', approval.id, `${approve ? 'Menyetujui' : 'Menolak'} ${approval.title}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `approvals/${approval.id}`);
  }
}

export async function addAuditEvent(actor: UserProfile, action: string, entityType: string, entityId: string, summary: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    enqueueAuditLog(batch, actor, action, entityType, entityId, summary);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'audit_logs');
  }
}
