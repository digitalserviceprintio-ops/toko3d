import { useEffect, useState } from 'react';
import { CheckCircle2, Plus, RotateCcw, Trash2, X, XCircle } from 'lucide-react';
import { formatDateOnly, formatIDR, toIntIDR } from '../../lib/format';
import { calcPurchaseTotals, calcRestockQty } from '../../lib/inventoryUtils';
import {
  cancelPurchase,
  confirmPurchaseReceipt,
  createPurchaseDraft,
  processPurchaseReturn,
} from '../../lib/inventoryService';
import type {
  CashAccount,
  ChartOfAccount,
  Product,
  Purchase,
  PurchaseItem,
  PurchasePaymentMethod,
  StockLocation,
  Supplier,
  UserProfile,
} from '../../types';

interface PurchasesManagerProps {
  profile: UserProfile;
  purchases: Purchase[];
  products: Product[];
  suppliers: Supplier[];
  locations: StockLocation[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  prefillProduct?: Product | null;
  onClearPrefill?: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_LABELS: Record<Purchase['status'], { label: string; color: string }> = {
  draft: { label: 'Draft', color: 'text-slate-600' },
  waiting: { label: 'Menunggu Penerimaan', color: 'text-amber-700' },
  partial: { label: 'Diterima Sebagian', color: 'text-sky-700' },
  received: { label: 'Diterima Seluruhnya', color: 'text-emerald-700' },
  cancelled: { label: 'Dibatalkan', color: 'text-red-700' },
  returned: { label: 'Retur', color: 'text-red-700' },
};

export default function PurchasesManager({
  profile,
  purchases,
  products,
  suppliers,
  locations,
  cashAccounts,
  coaList,
  prefillProduct,
  onClearPrefill,
  onToast,
}: PurchasesManagerProps) {
  const isOwner = profile.role === 'owner';
  const [showCreate, setShowCreate] = useState(false);
  const [receivingPO, setReceivingPO] = useState<Purchase | null>(null);
  const [recvQtys, setRecvQtys] = useState<Record<string, number>>({});
  const [recvLocationId, setRecvLocationId] = useState(locations[0]?.id || 'loc-gudang');
  const [returningPO, setReturningPO] = useState<Purchase | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnRefundMethod, setReturnRefundMethod] = useState<'debt_reduction' | 'cash_refund'>('debt_reduction');
  const [returnAccountId, setReturnAccountId] = useState(cashAccounts.find((a) => a.type === 'bank')?.id || cashAccounts[0]?.id || '');
  const [returnLocationId, setReturnLocationId] = useState(locations.find((l) => l.locationType === 'warehouse')?.id || locations[0]?.id || 'loc-gudang');
  const [returnReason, setReturnReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Create form
  const [purchaseDate, setPurchaseDate] = useState(formatDateOnly());
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [paymentMethod, setPaymentMethod] = useState<PurchasePaymentMethod>('transfer');
  const [cashAccountId, setCashAccountId] = useState(cashAccounts.find((a) => a.type === 'bank')?.id || cashAccounts[0]?.id || '');
  const [locationId, setLocationId] = useState(locations.find((l) => l.locationType === 'warehouse')?.id || locations[0]?.id || '');
  const [discount, setDiscount] = useState(0);
  const [taxAmount, setTaxAmount] = useState(0);
  const [additionalCost, setAdditionalCost] = useState(0);
  const [notes, setNotes] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [saveAsStatus, setSaveAsStatus] = useState<'draft' | 'waiting'>('waiting');
  const [items, setItems] = useState<PurchaseItem[]>([]);

  useEffect(() => {
    if (prefillProduct) {
      setShowCreate(true);
      setSupplierId(prefillProduct.supplierId || suppliers[0]?.id || '');
      const rec = Math.max(1, calcRestockQty(prefillProduct.stockQty, prefillProduct.minStock));
      setItems([
        {
          productId: prefillProduct.id,
          productName: prefillProduct.name,
          sku: prefillProduct.sku,
          qty: rec,
          unitCost: prefillProduct.avgCost || 1000,
          subtotal: rec * (prefillProduct.avgCost || 1000),
        },
      ]);
      onClearPrefill?.();
    }
  }, [prefillProduct, suppliers, onClearPrefill]);

  const addLine = () => {
    const first = products.find((p) => p.active && p.isPhysical !== false);
    if (!first) return;
    setItems((prev) => [
      ...prev,
      {
        productId: first.id,
        productName: first.name,
        sku: first.sku,
        qty: 1,
        unitCost: first.avgCost,
        subtotal: first.avgCost,
      },
    ]);
  };

  const updateLine = (idx: number, patch: Partial<PurchaseItem>) => {
    setItems((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const merged = { ...row, ...patch };
        if (patch.productId) {
          const prod = products.find((p) => p.id === patch.productId);
          if (prod) {
            merged.productName = prod.name;
            merged.sku = prod.sku;
            merged.unitCost = prod.avgCost;
          }
        }
        merged.subtotal = Math.max(0, Math.round(merged.qty)) * Math.max(0, toIntIDR(merged.unitCost));
        return merged;
      }),
    );
  };

  const totals = calcPurchaseTotals({ items, discount, taxAmount, additionalCost });

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const sup = suppliers.find((s) => s.id === supplierId);
    if (!sup) {
      onToast('Pilih supplier terlebih dahulu.', 'error');
      return;
    }
    if (items.length === 0) {
      onToast('Tambahkan minimal satu barang.', 'error');
      return;
    }
    setBusy(true);
    try {
      await createPurchaseDraft({
        owner: profile,
        supplierId: sup.id,
        supplierName: sup.name,
        purchaseDate,
        paymentMethod,
        cashAccountId: paymentMethod !== 'credit' ? cashAccountId : undefined,
        location: locations.find((l) => l.id === locationId),
        items,
        discount,
        taxAmount,
        additionalCost,
        notes,
        receiptRef,
        status: saveAsStatus,
      });
      setItems([]);
      setDiscount(0);
      setTaxAmount(0);
      setAdditionalCost(0);
      setNotes('');
      setReceiptRef('');
      setShowCreate(false);
      onToast('Pembelian tersimpan. Stok belum bertambah hingga penerimaan barang dikonfirmasi.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat pembelian.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const openReceive = (po: Purchase) => {
    const initial: Record<string, number> = {};
    for (const item of po.items) {
      initial[item.productId] = Math.max(0, item.qty - (item.receivedQty ?? 0));
    }
    setRecvQtys(initial);
    setRecvLocationId(po.locationId || locations.find((l) => l.locationType === 'warehouse')?.id || locations[0]?.id || 'loc-gudang');
    setReceivingPO(po);
  };

  const handleConfirmReceive = async () => {
    if (!receivingPO) return;
    const loc = locations.find((l) => l.id === recvLocationId);
    if (!loc) {
      onToast('Pilih lokasi penerimaan stok.', 'error');
      return;
    }
    setBusy(true);
    try {
      await confirmPurchaseReceipt({
        owner: profile,
        purchase: receivingPO,
        receiveQuantities: recvQtys,
        location: loc,
        products,
        cashAccounts,
        coaList,
      });
      setReceivingPO(null);
      onToast('Penerimaan barang dikonfirmasi. Stok, HPP rata-rata, dan jurnal diperbarui.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengonfirmasi penerimaan.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (po: Purchase) => {
    try {
      await cancelPurchase(profile, po, 'Dibatalkan oleh Owner');
      onToast(`PO ${po.purchaseNo} dibatalkan.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membatalkan PO.', 'error');
    }
  };

  const openReturn = (po: Purchase) => {
    const initial: Record<string, number> = {};
    for (const item of po.items) {
      initial[item.productId] = 0;
    }
    setReturnQtys(initial);
    setReturnRefundMethod(po.paymentMethod === 'credit' ? 'debt_reduction' : 'cash_refund');
    setReturnAccountId(po.cashAccountId || cashAccounts.find((a) => a.type === 'bank')?.id || cashAccounts[0]?.id || '');
    setReturnLocationId(po.locationId || locations.find((l) => l.locationType === 'warehouse')?.id || locations[0]?.id || 'loc-gudang');
    setReturnReason('');
    setReturningPO(po);
  };

  const totalReturnValue = returningPO
    ? returningPO.items.reduce(
        (sum, item) => sum + Math.max(0, Math.round(returnQtys[item.productId] ?? 0)) * toIntIDR(item.unitCost),
        0,
      )
    : 0;

  const handleConfirmReturn = async () => {
    if (!returningPO) return;
    const refundAccount =
      returnRefundMethod === 'cash_refund'
        ? cashAccounts.find((a) => a.id === returnAccountId)
        : undefined;
    const loc = locations.find((l) => l.id === returnLocationId);
    setBusy(true);
    try {
      const retDocNo = await processPurchaseReturn({
        owner: profile,
        purchase: returningPO,
        returnQuantities: returnQtys,
        refundMethod: returnRefundMethod,
        refundAccount,
        location: loc,
        reason: returnReason,
        products,
        coaList,
      });
      setReturningPO(null);
      onToast(`Retur supplier ${retDocNo} diproses. Stok dan jurnal telah diperbarui.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses retur supplier.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Pembelian Barang (PO)</h3>
          <p className="text-[11px] text-slate-500">
            Stok baru bertambah dan HPP diperbarui saat penerimaan barang dikonfirmasi.
          </p>
        </div>
        {isOwner && (
          <button
            onClick={() => {
              setShowCreate((v) => !v);
              if (items.length === 0) addLine();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Buat Pembelian Baru
          </button>
        )}
      </div>

      {showCreate && isOwner && (
        <form onSubmit={handleCreatePO} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Tanggal PO</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier *</label>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                <option value="">Pilih supplier</option>
                {suppliers.filter((s) => s.active !== false).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Metode Pembayaran</label>
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as PurchasePaymentMethod)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                <option value="transfer">Transfer Bank</option>
                <option value="cash">Tunai</option>
                <option value="credit">Utang Usaha (Tempo)</option>
              </select>
            </div>
            {paymentMethod !== 'credit' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Akun Sumber Dana</label>
                <select value={cashAccountId} onChange={(e) => setCashAccountId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                  {cashAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({formatIDR(a.balance)})</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lokasi Tujuan</label>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">No. Bukti / Invoice Supplier</label>
              <input value={receiptRef} onChange={(e) => setReceiptRef(e.target.value)} placeholder="INV-SUP-001" className="w-full px-3 py-2 rounded-lg border border-slate-200" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status Simpan</label>
              <select value={saveAsStatus} onChange={(e) => setSaveAsStatus(e.target.value as 'draft' | 'waiting')} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                <option value="waiting">Menunggu Penerimaan</option>
                <option value="draft">Draft</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Daftar Produk</span>
              <button type="button" onClick={addLine} className="text-teal-700 font-semibold hover:underline cursor-pointer">
                + Tambah Baris
              </button>
            </div>
            {items.map((item, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 sm:p-0 rounded-lg border border-slate-100 sm:border-0 bg-slate-50/60 sm:bg-transparent">
                <select
                  value={item.productId}
                  onChange={(e) => updateLine(idx, { productId: e.target.value })}
                  className="sm:col-span-5 w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {products.filter((p) => p.active && p.isPhysical !== false).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <input
                    type="number"
                    min={1}
                    value={item.qty}
                    onChange={(e) => updateLine(idx, { qty: Number(e.target.value) })}
                    className="sm:col-span-2 w-full px-2.5 py-2 rounded-lg border border-slate-200 tabular-nums bg-white"
                    placeholder="Qty"
                  />
                  <input
                    type="number"
                    min={0}
                    value={item.unitCost}
                    onChange={(e) => updateLine(idx, { unitCost: Number(e.target.value) })}
                    className="sm:col-span-2 w-full px-2.5 py-2 rounded-lg border border-slate-200 tabular-nums bg-white"
                    placeholder="Harga Beli"
                  />
                </div>
                <div className="flex items-center justify-between sm:contents">
                  <div className="sm:col-span-2 sm:text-right font-semibold tabular-nums">
                    {formatIDR(item.subtotal)}
                  </div>
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="sm:col-span-1 flex justify-center text-red-600 cursor-pointer p-1"
                    aria-label="Hapus baris"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-slate-600 mb-1">Diskon (Rp)</label>
              <input type="number" min={0} value={discount} onChange={(e) => setDiscount(Number(e.target.value))} className="w-full px-3 py-1.5 rounded-lg border border-slate-200 tabular-nums" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Pajak (Rp)</label>
              <input type="number" min={0} value={taxAmount} onChange={(e) => setTaxAmount(Number(e.target.value))} className="w-full px-3 py-1.5 rounded-lg border border-slate-200 tabular-nums" />
            </div>
            <div>
              <label className="block text-slate-600 mb-1">Biaya Tambahan / Ongkir</label>
              <input type="number" min={0} value={additionalCost} onChange={(e) => setAdditionalCost(Number(e.target.value))} className="w-full px-3 py-1.5 rounded-lg border border-slate-200 tabular-nums" />
            </div>
            <div className="flex flex-col justify-end text-right">
              <span className="text-slate-500">Total Pembelian</span>
              <span className="text-base font-bold text-slate-900 tabular-nums">{formatIDR(totals.total)}</span>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Catatan</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="px-3.5 py-2 rounded-lg border border-slate-200 font-medium cursor-pointer">
              Batal
            </button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold disabled:opacity-60 cursor-pointer">
              {busy ? 'Menyimpan...' : 'Simpan PO (Belum Tambah Stok)'}
            </button>
          </div>
        </form>
      )}

      {/* PO List */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">No. PO</th>
                <th className="px-4 py-2.5 text-left font-semibold">Tanggal</th>
                <th className="px-4 py-2.5 text-left font-semibold">Supplier</th>
                <th className="px-4 py-2.5 text-left font-semibold">Pembayaran</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                {isOwner && <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada transaksi pembelian.
                  </td>
                </tr>
              ) : (
                purchases.map((po) => {
                  const st = STATUS_LABELS[po.status] ?? { label: po.status, color: 'text-slate-600' };
                  const canReceive = po.status === 'draft' || po.status === 'waiting' || po.status === 'partial';
                  const canCancel = po.status === 'draft' || po.status === 'waiting';
                  const totalReturnedUnits = po.items.reduce((s, it) => s + (it.returnedQty ?? 0), 0);
                  const canReturn =
                    (po.status === 'received' || po.status === 'partial') &&
                    po.items.some((it) => Math.max(0, (it.receivedQty ?? 0) - (it.returnedQty ?? 0)) > 0);
                  return (
                    <tr key={po.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{po.purchaseNo}</td>
                      <td className="px-4 py-2.5 text-slate-600">{po.purchaseDate || formatDateOnly(po.createdAt)}</td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{po.supplierName}</div>
                        <div className="text-[11px] text-slate-500">
                          {po.items.length} item{totalReturnedUnits > 0 ? ` · ${totalReturnedUnits} diretur` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600 uppercase text-[11px]">
                        {po.paymentMethod} · {po.paymentStatus || (po.status === 'received' ? 'paid' : 'unpaid')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">{formatIDR(po.totalAmount)}</td>
                      <td className="px-4 py-2.5">
                        <span className={`text-[11px] font-semibold ${st.color}`}>{st.label}</span>
                      </td>
                      {isOwner && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                          {canReceive && (
                            <button
                              onClick={() => openReceive(po)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              Terima Barang
                            </button>
                          )}
                          {canReturn && (
                            <button
                              onClick={() => openReturn(po)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-amber-200 text-amber-800 bg-amber-50 text-[11px] font-semibold hover:bg-amber-100 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retur
                            </button>
                          )}
                          {canCancel && (
                            <button
                              onClick={() => handleCancel(po)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-red-700 text-[11px] hover:bg-red-50 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              Batal
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Receive Confirmation Modal */}
      {receivingPO && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Konfirmasi Penerimaan · {receivingPO.purchaseNo}
              </h3>
              <button onClick={() => setReceivingPO(null)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Lokasi Penyimpanan</label>
                <select value={recvLocationId} onChange={(e) => setRecvLocationId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {receivingPO.items.map((item) => {
                  const prev = item.receivedQty ?? 0;
                  const rem = Math.max(0, item.qty - prev);
                  return (
                    <div key={item.productId} className="p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-slate-900">{item.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          Pesan: {item.qty} · Sudah diterima: {prev} · Sisa: {rem}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={rem}
                        value={recvQtys[item.productId] ?? rem}
                        onChange={(e) => setRecvQtys((p) => ({ ...p, [item.productId]: Number(e.target.value) }))}
                        className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 text-right tabular-nums"
                      />
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                Begitu dikonfirmasi, stok langsung bertambah, harga modal rata-rata diperbarui, dan pembukuan ikut tercatat.
              </p>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button onClick={() => setReceivingPO(null)} className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium cursor-pointer">
                Tutup
              </button>
              <button onClick={handleConfirmReceive} disabled={busy} className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer">
                {busy ? 'Memposting...' : 'Konfirmasi & Tambah Stok'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Supplier Return Modal */}
      {returningPO && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Retur Barang ke Supplier · {returningPO.purchaseNo}
              </h3>
              <button onClick={() => setReturningPO(null)} className="p-1 rounded hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Metode Pengembalian</label>
                  <select
                    value={returnRefundMethod}
                    onChange={(e) => setReturnRefundMethod(e.target.value as 'debt_reduction' | 'cash_refund')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="debt_reduction">Potong Utang Usaha (2101)</option>
                    <option value="cash_refund">Refund ke Kas / Bank</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Lokasi Asal Stok</label>
                  <select
                    value={returnLocationId}
                    onChange={(e) => setReturnLocationId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>
                {returnRefundMethod === 'cash_refund' && (
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">Akun Penerima Refund</label>
                    <select
                      value={returnAccountId}
                      onChange={(e) => setReturnAccountId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                    >
                      {cashAccounts.map((a) => (
                        <option key={a.id} value={a.id}>{a.name} ({formatIDR(a.balance)})</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                {returningPO.items.map((item) => {
                  const received = Math.max(0, item.receivedQty ?? 0);
                  const prevRet = Math.max(0, item.returnedQty ?? 0);
                  const maxByPO = Math.max(0, received - prevRet);
                  const prod = products.find((p) => p.id === item.productId);
                  const availStock = prod?.stockQty ?? 0;
                  const maxAllowed = Math.min(maxByPO, availStock);
                  return (
                    <div key={item.productId} className="p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{item.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          Diterima: {received} · Diretur: {prevRet} · Stok saat ini: {availStock} · Maks: {maxAllowed}
                        </div>
                        <div className="text-[11px] font-mono text-slate-600">{formatIDR(item.unitCost)} / unit</div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={maxAllowed}
                        disabled={maxAllowed <= 0}
                        value={returnQtys[item.productId] ?? 0}
                        onChange={(e) =>
                          setReturnQtys((p) => ({
                            ...p,
                            [item.productId]: Math.min(maxAllowed, Math.max(0, Math.round(Number(e.target.value)))),
                          }))
                        }
                        className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-200 text-right tabular-nums disabled:bg-slate-100"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5">
                <span className="font-medium text-slate-600">Total Nilai Retur (HPP Beli)</span>
                <span className="text-sm font-mono font-bold text-slate-900 tabular-nums">{formatIDR(totalReturnValue)}</span>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Alasan Retur Supplier *</label>
                <textarea
                  rows={2}
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Contoh: barang rusak saat pengiriman, jumlah tidak sesuai, atau kadaluarsa..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button
                onClick={() => setReturningPO(null)}
                disabled={busy}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium cursor-pointer"
              >
                Tutup
              </button>
              <button
                onClick={handleConfirmReturn}
                disabled={busy || totalReturnValue <= 0 || !returnReason.trim()}
                className="px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Memposting...' : 'Konfirmasi Retur Supplier'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
