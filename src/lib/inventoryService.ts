import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  calcMovingAverageCost,
  computeCoaDelta,
  DEFAULT_COA,
  validateBalancedJournal,
} from './accounting';
import {
  buildLocationStocksAfterDelta,
  calcOpnameDiff,
  calcPurchaseTotals,
  DEFAULT_STOCK_LOCATIONS,
  getLocationQty,
} from './inventoryUtils';
import {
  formatDateOnly,
  generateDocNo,
  generateIdempotencyKey,
  toIntIDR,
} from './format';
import type {
  ApprovalType,
  CashAccount,
  ChartOfAccount,
  JournalLine,
  Product,
  Purchase,
  PurchaseItem,
  PurchasePaymentMethod,
  Sale,
  StockLocation,
  StockOpname,
  StockOpnameItem,
  StockTransfer,
  StockTransferItem,
  StoreEventType,
  StoreZone,
  UserProfile,
} from '../types';

function coaNameLookup(coaList: ChartOfAccount[], code: string): string {
  return (
    coaList.find((c) => c.code === code)?.name ??
    DEFAULT_COA.find((c) => c.code === code)?.name ??
    `Akun ${code}`
  );
}

function coaNormalLookup(coaList: ChartOfAccount[], code: string): 'debit' | 'credit' {
  return (
    coaList.find((c) => c.code === code)?.normalBalance ??
    DEFAULT_COA.find((c) => c.code === code)?.normalBalance ??
    (code.startsWith('1') || code.startsWith('5') ? 'debit' : 'credit')
  );
}

function enqueueJournal(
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
): string | null {
  const cleanLines = params.lines.filter((l) => toIntIDR(l.debit) > 0 || toIntIDR(l.credit) > 0);
  if (cleanLines.length < 2) return null;
  const check = validateBalancedJournal(cleanLines);
  if (!check.valid) throw new Error(check.error || 'Jurnal tidak seimbang.');

  const ref = doc(collection(db, 'journal_entries'));
  batch.set(ref, {
    journalNo: generateDocNo('JRN'),
    date: formatDateOnly(),
    description: params.description.slice(0, 260),
    referenceType: params.referenceType.slice(0, 40),
    referenceId: params.referenceId.slice(0, 64),
    totalDebit: check.totalDebit,
    totalCredit: check.totalCredit,
    isReversal: Boolean(params.isReversal),
    ...(params.reversesJournalId ? { reversesJournalId: params.reversesJournalId.slice(0, 64) } : {}),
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
  });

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
  return ref.id;
}

function enqueueAudit(
  batch: WriteBatch,
  actor: UserProfile,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
) {
  batch.set(doc(collection(db, 'audit_logs')), {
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

function enqueueEvent(
  batch: WriteBatch,
  eventType: StoreEventType,
  label: string,
  amount: number,
  zone: StoreZone,
  referenceId: string,
  actorName: string,
) {
  batch.set(doc(collection(db, 'store_events')), {
    eventType,
    label: label.slice(0, 160),
    amount: Math.max(0, toIntIDR(amount)),
    zone,
    referenceId: referenceId.slice(0, 64),
    actorName: actorName.slice(0, 100),
    createdAt: serverTimestamp(),
  });
}

export async function ensureDefaultStockLocations(owner: UserProfile): Promise<void> {
  if (owner.role !== 'owner') return;
  try {
    const snap = await getDocs(query(collection(db, 'stock_locations'), limit(5)));
    if (!snap.empty) return;
    const batch = writeBatch(db);
    for (const loc of DEFAULT_STOCK_LOCATIONS) {
      const { id, ...rest } = loc;
      batch.set(doc(db, 'stock_locations', id), {
        ...rest,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stock_locations');
  }
}

export async function createPurchaseDraft(params: {
  owner: UserProfile;
  supplierId: string;
  supplierName: string;
  purchaseDate: string;
  paymentMethod: PurchasePaymentMethod;
  cashAccountId?: string;
  location?: StockLocation;
  items: PurchaseItem[];
  discount: number;
  taxAmount: number;
  additionalCost: number;
  notes: string;
  receiptRef: string;
  status: 'draft' | 'waiting';
}): Promise<string> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat membuat pembelian.');
  if (params.items.length === 0) throw new Error('Tambahkan minimal satu produk ke pembelian.');

  const totals = calcPurchaseTotals({
    items: params.items,
    discount: params.discount,
    taxAmount: params.taxAmount,
    additionalCost: params.additionalCost,
  });
  if (totals.total <= 0) throw new Error('Total pembelian harus lebih dari Rp 0.');

  try {
    const batch = writeBatch(db);
    const purRef = doc(collection(db, 'purchases'));
    const purchaseNo = generateDocNo('PO');

    batch.set(purRef, {
      purchaseNo,
      purchaseDate: params.purchaseDate || formatDateOnly(),
      supplierId: params.supplierId,
      supplierName: params.supplierName.slice(0, 120),
      paymentMethod: params.paymentMethod,
      paymentStatus: 'unpaid',
      ...(params.cashAccountId ? { cashAccountId: params.cashAccountId } : {}),
      status: params.status,
      subtotal: totals.subtotal,
      discount: totals.discount,
      taxAmount: totals.taxAmount,
      additionalCost: totals.additionalCost,
      totalAmount: totals.total,
      notes: params.notes.slice(0, 240),
      ...(params.receiptRef.trim() ? { receiptRef: params.receiptRef.trim().slice(0, 120) } : {}),
      ...(params.location ? { locationId: params.location.id, locationName: params.location.name } : {}),
      idempotencyKey: generateIdempotencyKey('po_draft'),
      items: params.items.map((i) => ({ ...i, receivedQty: 0 })),
      createdBy: params.owner.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    enqueueAudit(
      batch,
      params.owner,
      'PURCHASE_CREATED',
      'purchases',
      purRef.id,
      `Draft pembelian ${purchaseNo} (${params.status}) dibuat — stok belum bertambah hingga barang diterima.`,
    );
    await batch.commit();
    return purRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'purchases');
  }
}

export async function confirmPurchaseReceipt(params: {
  owner: UserProfile;
  purchase: Purchase;
  receiveQuantities: Record<string, number>;
  location: StockLocation;
  products: Product[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  notes?: string;
}): Promise<void> {
  if (params.owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat mengonfirmasi penerimaan barang.');
  }
  if (params.purchase.status === 'received' || params.purchase.status === 'cancelled') {
    throw new Error('Pembelian ini sudah selesai diterima atau dibatalkan.');
  }

  const payAccount =
    params.purchase.paymentMethod !== 'credit'
      ? params.cashAccounts.find((a) => a.id === params.purchase.cashAccountId)
      : undefined;
  if (params.purchase.paymentMethod !== 'credit' && !payAccount) {
    throw new Error('Akun kas/bank pembayaran untuk PO ini tidak ditemukan.');
  }

  const updatedItems: PurchaseItem[] = [];
  let totalReceivedValue = 0;
  let allDone = true;
  let anyReceivedNow = false;

  for (const item of params.purchase.items) {
    const prevRecv = Math.max(0, Math.round(item.receivedQty ?? 0));
    const remaining = Math.max(0, item.qty - prevRecv);
    const recvNow = Math.min(remaining, Math.max(0, Math.round(params.receiveQuantities[item.productId] ?? remaining)));
    if (recvNow > 0) {
      anyReceivedNow = true;
      totalReceivedValue += recvNow * toIntIDR(item.unitCost);
    }
    const nextRecv = prevRecv + recvNow;
    if (nextRecv < item.qty) allDone = false;
    updatedItems.push({ ...item, receivedQty: nextRecv });
  }

  if (!anyReceivedNow || totalReceivedValue <= 0) {
    throw new Error('Masukkan minimal 1 unit barang yang diterima.');
  }

  try {
    const batch = writeBatch(db);
    for (const item of params.purchase.items) {
      const prevRecv = Math.max(0, Math.round(item.receivedQty ?? 0));
      const remaining = Math.max(0, item.qty - prevRecv);
      const recvNow = Math.min(remaining, Math.max(0, Math.round(params.receiveQuantities[item.productId] ?? remaining)));
      if (recvNow <= 0) continue;

      const prod = params.products.find((p) => p.id === item.productId);
      if (!prod) continue;
      const newAvgCost = calcMovingAverageCost(prod.stockQty, prod.avgCost, recvNow, item.unitCost);
      const qtyAfter = prod.stockQty + recvNow;
      const nextLocStocks = buildLocationStocksAfterDelta(prod, params.location.id, recvNow);

      batch.update(doc(db, 'products', prod.id), {
        stockQty: qtyAfter,
        avgCost: newAvgCost,
        purchasePrice: toIntIDR(item.unitCost),
        locationStocks: nextLocStocks,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(collection(db, 'inventory_movements')), {
        docNo: params.purchase.purchaseNo,
        productId: prod.id,
        productName: prod.name,
        categoryName: prod.categoryName,
        locationId: params.location.id,
        locationName: params.location.name,
        type: 'IN',
        source: 'Pembelian',
        qtyDelta: recvNow,
        qtyIn: recvNow,
        qtyOut: 0,
        qtyBefore: prod.stockQty,
        qtyAfter,
        unitCost: toIntIDR(item.unitCost),
        totalValue: recvNow * toIntIDR(item.unitCost),
        referenceType: 'purchases',
        referenceId: params.purchase.id,
        notes: (params.notes || `Penerimaan ${params.purchase.purchaseNo} (HPP baru Rp ${newAvgCost.toLocaleString('id-ID')})`).slice(0, 240),
        createdBy: params.owner.uid,
        actorName: params.owner.name,
        createdAt: serverTimestamp(),
      });
    }

    const creditCoa = params.purchase.paymentMethod === 'credit' ? '2101' : payAccount!.coaCode;
    if (payAccount) {
      const nextBal = toIntIDR(payAccount.balance) - totalReceivedValue;
      batch.update(doc(db, 'cash_accounts', payAccount.id), {
        balance: nextBal,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'cash_movements')), {
        accountId: payAccount.id,
        accountName: payAccount.name,
        type: 'OUT',
        amount: totalReceivedValue,
        balanceAfter: nextBal,
        referenceType: 'purchases',
        referenceId: params.purchase.id,
        description: `Penerimaan ${params.purchase.purchaseNo} (${params.purchase.supplierName})`,
        createdBy: params.owner.uid,
        createdAt: serverTimestamp(),
      });
    }

    enqueueJournal(batch, {
      coaList: params.coaList,
      description: `Penerimaan PO ${params.purchase.purchaseNo} - ${params.purchase.supplierName}`,
      referenceType: 'purchases',
      referenceId: params.purchase.id,
      lines: [
        { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: totalReceivedValue, credit: 0, memo: `Stok masuk ${params.purchase.purchaseNo}` },
        { coaCode: creditCoa, coaName: coaNameLookup(params.coaList, creditCoa), debit: 0, credit: totalReceivedValue, memo: `Pembayaran ${params.purchase.paymentMethod}` },
      ],
      createdBy: params.owner.uid,
      idempotencyKey: generateIdempotencyKey(`po_recv_${params.purchase.id}`),
    });

    const nextStatus = allDone ? 'received' : 'partial';
    const nextPayStatus =
      params.purchase.paymentMethod === 'credit'
        ? 'unpaid'
        : allDone
          ? 'paid'
          : 'partial';

    batch.update(doc(db, 'purchases', params.purchase.id), {
      status: nextStatus,
      paymentStatus: nextPayStatus,
      items: updatedItems,
      updatedAt: serverTimestamp(),
    });

    enqueueAudit(
      batch,
      params.owner,
      allDone ? 'PURCHASE_RECEIVED' : 'PURCHASE_PARTIAL_RECEIVED',
      'purchases',
      params.purchase.id,
      `Konfirmasi penerimaan ${params.purchase.purchaseNo} senilai Rp ${totalReceivedValue.toLocaleString('id-ID')} (${nextStatus}).`,
    );
    enqueueEvent(
      batch,
      'STOCK_IN',
      `Terima PO ${params.purchase.purchaseNo}`,
      totalReceivedValue,
      params.location.zone,
      params.purchase.id,
      params.owner.name,
    );

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `purchases/${params.purchase.id}`);
  }
}

export async function cancelPurchase(owner: UserProfile, purchase: Purchase, reason: string): Promise<void> {
  if (owner.role !== 'owner') throw new Error('Hanya Owner yang dapat membatalkan pembelian.');
  if (purchase.status === 'received' || purchase.status === 'partial') {
    throw new Error('Pembelian yang sudah diterima tidak dapat dibatalkan.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'purchases', purchase.id), {
      status: 'cancelled',
      notes: `${purchase.notes || ''} [Dibatalkan: ${reason}]`.trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    enqueueAudit(batch, owner, 'PURCHASE_CANCELLED', 'purchases', purchase.id, `PO ${purchase.purchaseNo} dibatalkan: ${reason}`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `purchases/${purchase.id}`);
  }
}

export async function recordStockIn(params: {
  owner: UserProfile;
  product: Product;
  location: StockLocation;
  qty: number;
  unitCost: number;
  source: string;
  referencePurchaseNo?: string;
  receiptRef?: string;
  notes: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat mencatat stok masuk.');
  const qty = Math.max(0, Math.round(params.qty));
  if (qty <= 0) throw new Error('Jumlah stok masuk harus lebih dari 0.');
  const unitCost = Math.max(0, toIntIDR(params.unitCost));
  const value = qty * unitCost;
  const docNo = generateDocNo('IN');

  try {
    const batch = writeBatch(db);
    const newAvgCost =
      unitCost > 0
        ? calcMovingAverageCost(params.product.stockQty, params.product.avgCost, qty, unitCost)
        : params.product.avgCost;
    const qtyAfter = params.product.stockQty + qty;
    const nextLocStocks = buildLocationStocksAfterDelta(params.product, params.location.id, qty);

    batch.update(doc(db, 'products', params.product.id), {
      stockQty: qtyAfter,
      avgCost: newAvgCost,
      locationStocks: nextLocStocks,
      updatedAt: serverTimestamp(),
    });

    const movRef = doc(collection(db, 'inventory_movements'));
    batch.set(movRef, {
      docNo,
      productId: params.product.id,
      productName: params.product.name,
      categoryName: params.product.categoryName,
      locationId: params.location.id,
      locationName: params.location.name,
      type: params.source === 'Retur pelanggan' ? 'SALE_RETURN' : 'IN',
      source: params.source,
      qtyDelta: qty,
      qtyIn: qty,
      qtyOut: 0,
      qtyBefore: params.product.stockQty,
      qtyAfter,
      unitCost,
      totalValue: value,
      referenceType: 'stock_in',
      referenceId: params.referencePurchaseNo?.trim() || docNo,
      ...(params.receiptRef?.trim() ? { receiptRef: params.receiptRef.trim().slice(0, 120) } : {}),
      notes: (params.notes || `${params.source} (${docNo})`).slice(0, 240),
      createdBy: params.owner.uid,
      actorName: params.owner.name,
      createdAt: serverTimestamp(),
    });

    if (value > 0) {
      const creditCoa =
        params.source === 'Stok awal'
          ? '3101'
          : params.source === 'Pembelian'
            ? '2101'
            : '5101';
      enqueueJournal(batch, {
        coaList: params.coaList,
        description: `Stok masuk ${docNo} (${params.source}) - ${params.product.name}`,
        referenceType: 'stock_in',
        referenceId: movRef.id,
        lines: [
          { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: value, credit: 0, memo: `${params.product.sku} +${qty}` },
          { coaCode: creditCoa, coaName: coaNameLookup(params.coaList, creditCoa), debit: 0, credit: value, memo: params.source },
        ],
        createdBy: params.owner.uid,
        idempotencyKey: generateIdempotencyKey(`sin_${docNo}`),
      });
    }

    enqueueAudit(batch, params.owner, 'STOCK_IN', 'products', params.product.id, `Stok masuk ${docNo}: ${params.product.sku} +${qty} (${params.source}).`);
    enqueueEvent(batch, 'STOCK_IN', `Stok masuk ${params.product.name} (+${qty})`, value, params.location.zone, movRef.id, params.owner.name);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'inventory_movements');
  }
}

export async function recordStockOut(params: {
  owner: UserProfile;
  product: Product;
  location: StockLocation;
  qty: number;
  reason: string;
  receiptRef?: string;
  notes: string;
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat mencatat stok keluar.');
  const qty = Math.max(0, Math.round(params.qty));
  if (qty <= 0) throw new Error('Jumlah stok keluar harus lebih dari 0.');
  if (qty > params.product.stockQty) {
    throw new Error(`Stok tidak cukup. Tersedia ${params.product.stockQty} ${params.product.unit}.`);
  }

  const unitCost = toIntIDR(params.product.avgCost);
  const value = qty * unitCost;
  const docNo = generateDocNo('OUT');

  try {
    const batch = writeBatch(db);
    const qtyAfter = params.product.stockQty - qty;
    const nextLocStocks = buildLocationStocksAfterDelta(params.product, params.location.id, -qty);

    batch.update(doc(db, 'products', params.product.id), {
      stockQty: qtyAfter,
      locationStocks: nextLocStocks,
      updatedAt: serverTimestamp(),
    });

    const movRef = doc(collection(db, 'inventory_movements'));
    batch.set(movRef, {
      docNo,
      productId: params.product.id,
      productName: params.product.name,
      categoryName: params.product.categoryName,
      locationId: params.location.id,
      locationName: params.location.name,
      type: params.reason === 'Retur supplier' ? 'PURCHASE_RETURN' : 'OUT',
      reason: params.reason,
      qtyDelta: -qty,
      qtyIn: 0,
      qtyOut: qty,
      qtyBefore: params.product.stockQty,
      qtyAfter,
      unitCost,
      totalValue: value,
      referenceType: 'stock_out',
      referenceId: docNo,
      ...(params.receiptRef?.trim() ? { receiptRef: params.receiptRef.trim().slice(0, 120) } : {}),
      notes: (params.notes || `${params.reason} (${docNo})`).slice(0, 240),
      createdBy: params.owner.uid,
      actorName: params.owner.name,
      createdAt: serverTimestamp(),
    });

    if (value > 0) {
      const debitCoa =
        params.reason === 'Retur supplier'
          ? '2101'
          : params.reason === 'Pemakaian internal' || params.reason === 'Sampel'
            ? '5204'
            : '5101';
      enqueueJournal(batch, {
        coaList: params.coaList,
        description: `Stok keluar ${docNo} (${params.reason}) - ${params.product.name}`,
        referenceType: 'stock_out',
        referenceId: movRef.id,
        lines: [
          { coaCode: debitCoa, coaName: coaNameLookup(params.coaList, debitCoa), debit: value, credit: 0, memo: params.reason },
          { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: 0, credit: value, memo: `${params.product.sku} -${qty}` },
        ],
        createdBy: params.owner.uid,
        idempotencyKey: generateIdempotencyKey(`sout_${docNo}`),
      });
    }

    enqueueAudit(batch, params.owner, 'STOCK_OUT', 'products', params.product.id, `Stok keluar ${docNo}: ${params.product.sku} -${qty} (${params.reason}).`);
    enqueueEvent(batch, 'STOCK_OUT', `Stok keluar ${params.product.name} (-${qty})`, value, params.location.zone, movRef.id, params.owner.name);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'inventory_movements');
  }
}

export async function createStockTransfer(params: {
  actor: UserProfile;
  sourceLocation: StockLocation;
  destLocation: StockLocation;
  transferDate: string;
  items: StockTransferItem[];
  notes: string;
  status: 'draft' | 'in_progress' | 'completed';
  products: Product[];
}): Promise<string> {
  if (params.sourceLocation.id === params.destLocation.id) {
    throw new Error('Lokasi asal dan tujuan tidak boleh sama.');
  }
  if (params.items.length === 0) throw new Error('Tambahkan minimal satu produk untuk dimutasi.');
  if (params.status === 'completed' && params.actor.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat langsung menyelesaikan mutasi stok.');
  }

  for (const item of params.items) {
    const prod = params.products.find((p) => p.id === item.productId);
    if (!prod) throw new Error(`Produk ${item.productName} tidak ditemukan.`);
    const availableAtSource = getLocationQty(prod, params.sourceLocation.id);
    if (item.qty > availableAtSource && params.status === 'completed') {
      throw new Error(`Stok "${prod.name}" di ${params.sourceLocation.name} hanya ${availableAtSource} ${prod.unit}.`);
    }
  }

  try {
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'stock_transfers'));
    const transferNo = generateDocNo('MUT');

    batch.set(ref, {
      transferNo,
      transferDate: params.transferDate || formatDateOnly(),
      sourceLocationId: params.sourceLocation.id,
      sourceLocationName: params.sourceLocation.name,
      destinationLocationId: params.destLocation.id,
      destinationLocationName: params.destLocation.name,
      status: params.status,
      items: params.items,
      notes: params.notes.slice(0, 240),
      createdBy: params.actor.uid,
      createdByName: params.actor.name,
      ...(params.status === 'completed' ? { approvedBy: params.actor.uid } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.status === 'completed') {
      for (const item of params.items) {
        const prod = params.products.find((p) => p.id === item.productId);
        if (!prod) continue;
        const afterOut = buildLocationStocksAfterDelta(prod, params.sourceLocation.id, -item.qty);
        const currentDest = afterOut[params.destLocation.id] ?? 0;
        afterOut[params.destLocation.id] = currentDest + item.qty;

        // Total stockQty stays identical! Only locationStocks moves.
        batch.update(doc(db, 'products', prod.id), {
          locationStocks: afterOut,
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, 'inventory_movements')), {
          docNo: transferNo,
          productId: prod.id,
          productName: prod.name,
          categoryName: prod.categoryName,
          locationId: params.sourceLocation.id,
          locationName: params.sourceLocation.name,
          type: 'TRANSFER_OUT',
          qtyDelta: -item.qty,
          qtyIn: 0,
          qtyOut: item.qty,
          qtyBefore: prod.stockQty,
          qtyAfter: prod.stockQty,
          unitCost: toIntIDR(prod.avgCost),
          totalValue: item.qty * toIntIDR(prod.avgCost),
          referenceType: 'stock_transfers',
          referenceId: ref.id,
          notes: `Mutasi keluar ke ${params.destLocation.name}`,
          createdBy: params.actor.uid,
          actorName: params.actor.name,
          createdAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, 'inventory_movements')), {
          docNo: transferNo,
          productId: prod.id,
          productName: prod.name,
          categoryName: prod.categoryName,
          locationId: params.destLocation.id,
          locationName: params.destLocation.name,
          type: 'TRANSFER_IN',
          qtyDelta: item.qty,
          qtyIn: item.qty,
          qtyOut: 0,
          qtyBefore: prod.stockQty,
          qtyAfter: prod.stockQty,
          unitCost: toIntIDR(prod.avgCost),
          totalValue: item.qty * toIntIDR(prod.avgCost),
          referenceType: 'stock_transfers',
          referenceId: ref.id,
          notes: `Mutasi masuk dari ${params.sourceLocation.name}`,
          createdBy: params.actor.uid,
          actorName: params.actor.name,
          createdAt: serverTimestamp(),
        });
      }

      enqueueEvent(
        batch,
        'STOCK_TRANSFER',
        `Mutasi ${transferNo}: ${params.sourceLocation.name} → ${params.destLocation.name}`,
        0,
        params.destLocation.zone,
        ref.id,
        params.actor.name,
      );
    }

    enqueueAudit(
      batch,
      params.actor,
      'STOCK_TRANSFER',
      'stock_transfers',
      ref.id,
      `Mutasi ${transferNo} (${params.status}): ${params.sourceLocation.name} -> ${params.destLocation.name}.`,
    );
    await batch.commit();
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'stock_transfers');
  }
}

export async function updateStockTransferStatus(params: {
  owner: UserProfile;
  transfer: StockTransfer;
  nextStatus: 'in_progress' | 'completed' | 'cancelled';
  products: Product[];
  locations: StockLocation[];
}): Promise<void> {
  if (params.owner.role !== 'owner') throw new Error('Hanya Owner yang dapat memperbarui status mutasi.');
  if (params.transfer.status === 'completed' || params.transfer.status === 'cancelled') {
    throw new Error('Mutasi ini sudah final.');
  }

  try {
    const batch = writeBatch(db);
    if (params.nextStatus === 'completed') {
      const destLoc = params.locations.find((l) => l.id === params.transfer.destinationLocationId);
      for (const item of params.transfer.items) {
        const prod = params.products.find((p) => p.id === item.productId);
        if (!prod) continue;
        const avail = getLocationQty(prod, params.transfer.sourceLocationId);
        if (item.qty > avail) {
          throw new Error(`Stok "${prod.name}" di ${params.transfer.sourceLocationName} tidak cukup (${avail}).`);
        }
        const afterOut = buildLocationStocksAfterDelta(prod, params.transfer.sourceLocationId, -item.qty);
        afterOut[params.transfer.destinationLocationId] =
          (afterOut[params.transfer.destinationLocationId] ?? 0) + item.qty;

        batch.update(doc(db, 'products', prod.id), {
          locationStocks: afterOut,
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, 'inventory_movements')), {
          docNo: params.transfer.transferNo,
          productId: prod.id,
          productName: prod.name,
          categoryName: prod.categoryName,
          locationId: params.transfer.sourceLocationId,
          locationName: params.transfer.sourceLocationName,
          type: 'TRANSFER_OUT',
          qtyDelta: -item.qty,
          qtyIn: 0,
          qtyOut: item.qty,
          qtyBefore: prod.stockQty,
          qtyAfter: prod.stockQty,
          unitCost: toIntIDR(prod.avgCost),
          totalValue: item.qty * toIntIDR(prod.avgCost),
          referenceType: 'stock_transfers',
          referenceId: params.transfer.id,
          notes: `Mutasi ke ${params.transfer.destinationLocationName}`,
          createdBy: params.owner.uid,
          actorName: params.owner.name,
          createdAt: serverTimestamp(),
        });

        batch.set(doc(collection(db, 'inventory_movements')), {
          docNo: params.transfer.transferNo,
          productId: prod.id,
          productName: prod.name,
          categoryName: prod.categoryName,
          locationId: params.transfer.destinationLocationId,
          locationName: params.transfer.destinationLocationName,
          type: 'TRANSFER_IN',
          qtyDelta: item.qty,
          qtyIn: item.qty,
          qtyOut: 0,
          qtyBefore: prod.stockQty,
          qtyAfter: prod.stockQty,
          unitCost: toIntIDR(prod.avgCost),
          totalValue: item.qty * toIntIDR(prod.avgCost),
          referenceType: 'stock_transfers',
          referenceId: params.transfer.id,
          notes: `Mutasi dari ${params.transfer.sourceLocationName}`,
          createdBy: params.owner.uid,
          actorName: params.owner.name,
          createdAt: serverTimestamp(),
        });
      }

      enqueueEvent(
        batch,
        'STOCK_TRANSFER',
        `Mutasi ${params.transfer.transferNo} selesai`,
        0,
        destLoc?.zone ?? 'rack',
        params.transfer.id,
        params.owner.name,
      );
    }

    batch.update(doc(db, 'stock_transfers', params.transfer.id), {
      status: params.nextStatus,
      approvedBy: params.owner.uid,
      updatedAt: serverTimestamp(),
    });
    enqueueAudit(batch, params.owner, 'STOCK_TRANSFER_STATUS', 'stock_transfers', params.transfer.id, `Mutasi ${params.transfer.transferNo} -> ${params.nextStatus}.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stock_transfers/${params.transfer.id}`);
  }
}

export async function createStockOpnameSession(params: {
  actor: UserProfile;
  scope: 'all' | 'category';
  categoryId?: string;
  categoryName?: string;
  items: StockOpnameItem[];
  notes: string;
  submitForApproval: boolean;
}): Promise<string> {
  if (params.items.length === 0) throw new Error('Tidak ada produk pada sesi stock opname.');
  const totalDiffValue = params.items.reduce((sum, i) => sum + i.diffValue, 0);

  try {
    const batch = writeBatch(db);
    const ref = doc(collection(db, 'stock_opnames'));
    const opnameNo = generateDocNo('OPN');
    const status = params.submitForApproval ? 'submitted' : 'draft';

    batch.set(ref, {
      opnameNo,
      opnameDate: formatDateOnly(),
      scope: params.scope,
      ...(params.categoryId ? { categoryId: params.categoryId, categoryName: params.categoryName || '' } : {}),
      status,
      items: params.items,
      totalDiffValue,
      notes: params.notes.slice(0, 240),
      createdBy: params.actor.uid,
      createdByName: params.actor.name,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.submitForApproval) {
      batch.set(doc(collection(db, 'notifications')), {
        title: `Stock Opname Menunggu Persetujuan`,
        message: `${opnameNo} diajukan oleh ${params.actor.name} dengan selisih nilai Rp ${totalDiffValue.toLocaleString('id-ID')}.`,
        level: 'warning',
        targetRole: 'owner',
        read: false,
        referenceType: 'stock_opnames',
        referenceId: ref.id,
        createdAt: serverTimestamp(),
      });
    }

    enqueueAudit(batch, params.actor, 'STOCK_OPNAME_CREATED', 'stock_opnames', ref.id, `Sesi opname ${opnameNo} (${status}) dibuat.`);
    await batch.commit();
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'stock_opnames');
  }
}

export async function approveStockOpname(params: {
  owner: UserProfile;
  opname: StockOpname;
  products: Product[];
  coaList: ChartOfAccount[];
}): Promise<void> {
  if (params.owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat menyetujui dan memposting stock opname.');
  }
  if (params.opname.status === 'approved' || params.opname.status === 'rejected') {
    throw new Error('Sesi opname ini sudah diputuskan.');
  }

  try {
    const batch = writeBatch(db);
    let totalPlusValue = 0;
    let totalMinusValue = 0;

    for (const item of params.opname.items) {
      const { diffQty, diffValue } = calcOpnameDiff(item.systemQty, item.physicalQty, item.unitCost);
      if (diffQty === 0) continue;
      const prod = params.products.find((p) => p.id === item.productId);
      if (!prod) continue;

      const qtyAfter = Math.max(0, Math.round(item.physicalQty));
      const locId = prod.locationId || 'loc-gudang';
      const nextLocStocks = buildLocationStocksAfterDelta(prod, locId, diffQty);

      batch.update(doc(db, 'products', prod.id), {
        stockQty: qtyAfter,
        locationStocks: nextLocStocks,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(collection(db, 'inventory_movements')), {
        docNo: params.opname.opnameNo,
        productId: prod.id,
        productName: prod.name,
        categoryName: prod.categoryName,
        locationId: locId,
        locationName: prod.locationName || 'Gudang Kecil',
        type: 'OPNAME',
        qtyDelta: diffQty,
        qtyIn: diffQty > 0 ? diffQty : 0,
        qtyOut: diffQty < 0 ? Math.abs(diffQty) : 0,
        qtyBefore: item.systemQty,
        qtyAfter,
        unitCost: toIntIDR(item.unitCost),
        totalValue: Math.abs(diffValue),
        referenceType: 'stock_opnames',
        referenceId: params.opname.id,
        notes: item.notes || `Penyesuaian ${params.opname.opnameNo}`,
        createdBy: params.owner.uid,
        actorName: params.owner.name,
        createdAt: serverTimestamp(),
      });

      if (diffValue > 0) totalPlusValue += diffValue;
      else if (diffValue < 0) totalMinusValue += Math.abs(diffValue);
    }

    if (totalPlusValue > 0) {
      enqueueJournal(batch, {
        coaList: params.coaList,
        description: `Selisih lebih Stock Opname ${params.opname.opnameNo}`,
        referenceType: 'stock_opnames',
        referenceId: params.opname.id,
        lines: [
          { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: totalPlusValue, credit: 0, memo: 'Penambahan stok opname' },
          { coaCode: '5101', coaName: coaNameLookup(params.coaList, '5101'), debit: 0, credit: totalPlusValue, memo: 'Koreksi HPP opname' },
        ],
        createdBy: params.owner.uid,
        idempotencyKey: generateIdempotencyKey(`opn_plus_${params.opname.id}`),
      });
    }

    if (totalMinusValue > 0) {
      enqueueJournal(batch, {
        coaList: params.coaList,
        description: `Selisih kurang Stock Opname ${params.opname.opnameNo}`,
        referenceType: 'stock_opnames',
        referenceId: params.opname.id,
        lines: [
          { coaCode: '5101', coaName: coaNameLookup(params.coaList, '5101'), debit: totalMinusValue, credit: 0, memo: 'Beban selisih kurang opname' },
          { coaCode: '1106', coaName: coaNameLookup(params.coaList, '1106'), debit: 0, credit: totalMinusValue, memo: 'Pengurangan stok opname' },
        ],
        createdBy: params.owner.uid,
        idempotencyKey: generateIdempotencyKey(`opn_min_${params.opname.id}`),
      });
    }

    batch.update(doc(db, 'stock_opnames', params.opname.id), {
      status: 'approved',
      approvedBy: params.owner.uid,
      approvedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    enqueueAudit(batch, params.owner, 'STOCK_OPNAME_APPROVED', 'stock_opnames', params.opname.id, `Opname ${params.opname.opnameNo} disetujui & diposting.`);
    enqueueEvent(batch, 'STOCK_OPNAME', `Opname ${params.opname.opnameNo} diposting`, totalPlusValue + totalMinusValue, 'warehouse', params.opname.id, params.owner.name);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stock_opnames/${params.opname.id}`);
  }
}

export async function rejectStockOpname(owner: UserProfile, opname: StockOpname, note: string): Promise<void> {
  if (owner.role !== 'owner') throw new Error('Hanya Owner yang dapat menolak stock opname.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'stock_opnames', opname.id), {
      status: 'rejected',
      approvedBy: owner.uid,
      approvedAt: serverTimestamp(),
      notes: `${opname.notes || ''} [Ditolak: ${note}]`.trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    enqueueAudit(batch, owner, 'STOCK_OPNAME_REJECTED', 'stock_opnames', opname.id, `Opname ${opname.opnameNo} ditolak.`);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stock_opnames/${opname.id}`);
  }
}

export async function deleteUnusedProduct(owner: UserProfile, productId: string): Promise<void> {
  if (owner.role !== 'owner') throw new Error('Hanya Owner yang dapat menghapus produk.');
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `products/${productId}`);
  }
}

export async function requestSaleReturn(params: {
  actor: UserProfile;
  sale: Sale;
  reason: string;
  restockable: boolean;
  refundAccount: CashAccount;
}): Promise<void> {
  const { actor, sale, reason, restockable, refundAccount } = params;
  if (sale.status !== 'posted') {
    throw new Error('Hanya transaksi berstatus Posted yang dapat diajukan retur.');
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('Alasan retur wajib diisi.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'sales', sale.id), {
      status: 'void_pending',
      voidReason: `[RETUR] ${cleanReason}`.slice(0, 200),
      updatedAt: serverTimestamp(),
    });

    const taggedReason = `[STOK:${restockable ? 'KEMBALI' : 'RUSAK'}|AKUN:${refundAccount.id}] ${cleanReason}`.slice(0, 260);
    batch.set(doc(collection(db, 'approvals')), {
      type: 'return_sale' as ApprovalType,
      referenceType: 'sales',
      referenceId: sale.id,
      title: `Retur nota ${sale.invoiceNo}`,
      reason: taggedReason,
      amount: toIntIDR(sale.total),
      requestedBy: actor.uid,
      requestedByName: actor.name.slice(0, 100),
      status: 'pending',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(collection(db, 'notifications')), {
      title: 'Permintaan Retur Penjualan',
      message: `${actor.name} mengajukan retur ${sale.invoiceNo} (${restockable ? 'stok dikembalikan' : 'barang rusak / tidak restock'}).`.slice(0, 240),
      level: 'alert',
      targetRole: 'owner',
      read: false,
      referenceType: 'sales',
      referenceId: sale.id,
      createdAt: serverTimestamp(),
    });

    enqueueAudit(
      batch,
      actor,
      'SALE_RETURN_REQUESTED',
      'sales',
      sale.id,
      `Pengajuan retur ${sale.invoiceNo} (${restockable ? 'restock' : 'non-restock'}, refund ${refundAccount.name}): ${cleanReason}`,
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function processSaleReturn(params: {
  owner: UserProfile;
  sale: Sale;
  reason: string;
  restockable: boolean;
  refundAccount: CashAccount;
  products: Product[];
  coaList: ChartOfAccount[];
}): Promise<string> {
  const { owner, sale, reason, restockable, refundAccount, products, coaList } = params;
  if (owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat memproses retur penjualan secara langsung.');
  }
  if (sale.status !== 'posted' && sale.status !== 'void_pending') {
    throw new Error('Nota ini sudah dibatalkan atau diretur.');
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('Alasan retur wajib diisi.');
  }
  const saleTotal = toIntIDR(sale.total);
  const saleSubtotal = toIntIDR(sale.subtotal);
  const saleDiscount = toIntIDR(sale.discount);
  if (saleTotal <= 0) {
    throw new Error('Nominal nota tidak valid untuk retur.');
  }

  const retDocNo = generateDocNo('RTS');
  try {
    const batch = writeBatch(db);
    let restockCost = 0;

    if (restockable) {
      for (const item of sale.items) {
        const prod = products.find((p) => p.id === item.productId);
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
          notes: `Retur penjualan ${sale.invoiceNo}: ${cleanReason}`.slice(0, 240),
          createdBy: owner.uid,
          actorName: owner.name,
          createdAt: serverTimestamp(),
        });
      }
    }

    const nextBalance = toIntIDR(refundAccount.balance) - saleTotal;
    batch.update(doc(db, 'cash_accounts', refundAccount.id), {
      balance: nextBalance,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(collection(db, 'cash_movements')), {
      accountId: refundAccount.id,
      accountName: refundAccount.name,
      type: 'OUT',
      amount: saleTotal,
      balanceAfter: nextBalance,
      referenceType: 'sale_return',
      referenceId: sale.id,
      description: `Refund retur ${retDocNo} (${sale.invoiceNo})`.slice(0, 220),
      createdBy: owner.uid,
      createdAt: serverTimestamp(),
    });

    const journalLines: JournalLine[] = [];
    if (saleDiscount > 0 && saleSubtotal === saleTotal + saleDiscount) {
      journalLines.push(
        { coaCode: '4101', coaName: coaNameLookup(coaList, '4101'), debit: saleSubtotal, credit: 0, memo: `Retur penjualan ${sale.invoiceNo}` },
        { coaCode: '4102', coaName: coaNameLookup(coaList, '4102'), debit: 0, credit: saleDiscount, memo: `Koreksi diskon ${sale.invoiceNo}` },
        { coaCode: refundAccount.coaCode, coaName: coaNameLookup(coaList, refundAccount.coaCode), debit: 0, credit: saleTotal, memo: `Refund ${refundAccount.name}` },
      );
    } else {
      journalLines.push(
        { coaCode: '4101', coaName: coaNameLookup(coaList, '4101'), debit: saleTotal, credit: 0, memo: `Retur penjualan ${sale.invoiceNo}` },
        { coaCode: refundAccount.coaCode, coaName: coaNameLookup(coaList, refundAccount.coaCode), debit: 0, credit: saleTotal, memo: `Refund ${refundAccount.name}` },
      );
    }

    if (restockable && restockCost > 0) {
      journalLines.push(
        { coaCode: '1106', coaName: coaNameLookup(coaList, '1106'), debit: restockCost, credit: 0, memo: `Barang retur layak jual ${retDocNo}` },
        { coaCode: '5101', coaName: coaNameLookup(coaList, '5101'), debit: 0, credit: restockCost, memo: `Pembalik HPP ${sale.invoiceNo}` },
      );
    }

    const revJournalId = enqueueJournal(batch, {
      coaList,
      description: `Retur penjualan ${retDocNo} (${sale.invoiceNo}): ${cleanReason}`,
      referenceType: 'sale_return',
      referenceId: sale.id,
      lines: journalLines,
      createdBy: owner.uid,
      idempotencyKey: generateIdempotencyKey(`ret_sale_${sale.id}`),
      isReversal: true,
      ...(sale.journalId ? { reversesJournalId: sale.journalId } : {}),
    });

    batch.update(doc(db, 'sales', sale.id), {
      status: 'returned',
      voidReason: `[RETUR ${retDocNo}] ${cleanReason}`.slice(0, 200),
      ...(revJournalId ? { reversalJournalId: revJournalId } : {}),
      updatedAt: serverTimestamp(),
    });

    enqueueAudit(
      batch,
      owner,
      'SALE_RETURNED',
      'sales',
      sale.id,
      `Retur ${retDocNo} untuk ${sale.invoiceNo} senilai Rp ${saleTotal.toLocaleString('id-ID')} (${restockable ? 'restock' : 'non-restock'}).`,
    );
    enqueueEvent(
      batch,
      'REVERSAL_POSTED',
      `Retur nota ${sale.invoiceNo}`,
      saleTotal,
      'cashier',
      sale.id,
      owner.name,
    );
    if (restockable && restockCost > 0) {
      enqueueEvent(
        batch,
        'STOCK_IN',
        `Restock retur ${sale.invoiceNo}`,
        restockCost,
        'rack',
        sale.id,
        owner.name,
      );
    }

    await batch.commit();
    return retDocNo;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function processPurchaseReturn(params: {
  owner: UserProfile;
  purchase: Purchase;
  returnQuantities: Record<string, number>;
  refundMethod: 'debt_reduction' | 'cash_refund';
  refundAccount?: CashAccount;
  location?: StockLocation;
  reason: string;
  products: Product[];
  coaList: ChartOfAccount[];
}): Promise<string> {
  const { owner, purchase, returnQuantities, refundMethod, refundAccount, location, reason, products, coaList } = params;
  if (owner.role !== 'owner') {
    throw new Error('Hanya Owner yang dapat memproses retur pembelian ke supplier.');
  }
  if (purchase.status !== 'received' && purchase.status !== 'partial') {
    throw new Error('Retur supplier hanya dapat dilakukan untuk PO yang sudah diterima (sebagian atau penuh).');
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('Alasan retur supplier wajib diisi.');
  }
  if (refundMethod === 'cash_refund' && !refundAccount) {
    throw new Error('Pilih akun kas/bank penerima dana refund dari supplier.');
  }

  let totalReturnValue = 0;
  let anyReturnedNow = false;
  let allReceivedReturned = true;
  let anyReceivedItem = false;
  const updatedItems: PurchaseItem[] = [];
  const returnOps: { prod: Product; qty: number; unitCost: number }[] = [];

  for (const item of purchase.items) {
    const received = Math.max(0, Math.round(item.receivedQty ?? 0));
    const prevRet = Math.max(0, Math.round(item.returnedQty ?? 0));
    const maxByPO = Math.max(0, received - prevRet);
    const reqQty = Math.max(0, Math.round(returnQuantities[item.productId] ?? 0));

    if (received > 0) anyReceivedItem = true;
    if (reqQty > maxByPO) {
      throw new Error(`Jumlah retur "${item.productName}" melebihi sisa yang dapat diretur (${maxByPO}).`);
    }

    if (reqQty > 0) {
      const prod = products.find((p) => p.id === item.productId);
      if (!prod) {
        throw new Error(`Produk "${item.productName}" tidak ditemukan di database.`);
      }
      if (reqQty > prod.stockQty) {
        throw new Error(`Stok "${prod.name}" tidak cukup untuk retur (tersedia ${prod.stockQty} ${prod.unit}).`);
      }
      anyReturnedNow = true;
      const unitCost = toIntIDR(item.unitCost);
      totalReturnValue += reqQty * unitCost;
      returnOps.push({ prod, qty: reqQty, unitCost });
    }

    const nextRet = prevRet + reqQty;
    if (received > 0 && nextRet < received) {
      allReceivedReturned = false;
    }
    updatedItems.push({ ...item, returnedQty: nextRet });
  }

  if (!anyReturnedNow || totalReturnValue <= 0) {
    throw new Error('Masukkan minimal 1 unit barang yang akan diretur ke supplier.');
  }

  const retDocNo = generateDocNo('RTP');
  try {
    const batch = writeBatch(db);

    for (const op of returnOps) {
      const qtyAfter = op.prod.stockQty - op.qty;
      const locId = location?.id || purchase.locationId || op.prod.locationId || 'loc-gudang';
      const locName = location?.name || purchase.locationName || op.prod.locationName || 'Gudang Kecil';
      const nextLocStocks = buildLocationStocksAfterDelta(op.prod, locId, -op.qty);

      batch.update(doc(db, 'products', op.prod.id), {
        stockQty: qtyAfter,
        locationStocks: nextLocStocks,
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(collection(db, 'inventory_movements')), {
        docNo: retDocNo,
        productId: op.prod.id,
        productName: op.prod.name,
        categoryName: op.prod.categoryName,
        locationId: locId,
        locationName: locName,
        type: 'PURCHASE_RETURN',
        reason: 'Retur supplier',
        qtyDelta: -op.qty,
        qtyIn: 0,
        qtyOut: op.qty,
        qtyBefore: op.prod.stockQty,
        qtyAfter,
        unitCost: op.unitCost,
        totalValue: op.qty * op.unitCost,
        referenceType: 'purchase_return',
        referenceId: purchase.id,
        notes: `Retur PO ${purchase.purchaseNo} (${purchase.supplierName}): ${cleanReason}`.slice(0, 240),
        createdBy: owner.uid,
        actorName: owner.name,
        createdAt: serverTimestamp(),
      });
    }

    const debitCoa = refundMethod === 'debt_reduction' ? '2101' : refundAccount!.coaCode;
    if (refundMethod === 'cash_refund' && refundAccount) {
      const nextBal = toIntIDR(refundAccount.balance) + totalReturnValue;
      batch.update(doc(db, 'cash_accounts', refundAccount.id), {
        balance: nextBal,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(collection(db, 'cash_movements')), {
        accountId: refundAccount.id,
        accountName: refundAccount.name,
        type: 'IN',
        amount: totalReturnValue,
        balanceAfter: nextBal,
        referenceType: 'purchase_return',
        referenceId: purchase.id,
        description: `Refund retur PO ${purchase.purchaseNo} (${retDocNo})`.slice(0, 220),
        createdBy: owner.uid,
        createdAt: serverTimestamp(),
      });
    }

    enqueueJournal(batch, {
      coaList,
      description: `Retur pembelian ${retDocNo} (${purchase.purchaseNo}) - ${purchase.supplierName}`,
      referenceType: 'purchase_return',
      referenceId: purchase.id,
      lines: [
        {
          coaCode: debitCoa,
          coaName: coaNameLookup(coaList, debitCoa),
          debit: totalReturnValue,
          credit: 0,
          memo: refundMethod === 'debt_reduction' ? `Potong utang ${purchase.purchaseNo}` : `Refund ${refundAccount!.name}`,
        },
        {
          coaCode: '1106',
          coaName: coaNameLookup(coaList, '1106'),
          debit: 0,
          credit: totalReturnValue,
          memo: `Stok keluar retur ${retDocNo}`,
        },
      ],
      createdBy: owner.uid,
      idempotencyKey: generateIdempotencyKey(`ret_po_${purchase.id}`),
      isReversal: true,
    });

    const nextStatus = anyReceivedItem && allReceivedReturned ? 'returned' : purchase.status;
    batch.update(doc(db, 'purchases', purchase.id), {
      status: nextStatus,
      items: updatedItems,
      notes: `${purchase.notes || ''} [Retur ${retDocNo}: ${cleanReason}]`.trim().slice(0, 240),
      updatedAt: serverTimestamp(),
    });

    enqueueAudit(
      batch,
      owner,
      'PURCHASE_RETURNED',
      'purchases',
      purchase.id,
      `Retur supplier ${retDocNo} untuk PO ${purchase.purchaseNo} senilai Rp ${totalReturnValue.toLocaleString('id-ID')} (${refundMethod === 'debt_reduction' ? 'potong utang' : 'refund kas/bank'}).`,
    );
    enqueueEvent(
      batch,
      'STOCK_OUT',
      `Retur PO ${purchase.purchaseNo}`,
      totalReturnValue,
      location?.zone ?? 'warehouse',
      purchase.id,
      owner.name,
    );

    await batch.commit();
    return retDocNo;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `purchases/${purchase.id}`);
  }
}
