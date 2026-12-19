import { useMemo, useState } from 'react';
import { formatDateTime, formatIDR, toIntIDR } from '../../lib/format';
import { recordStockIn, recordStockOut } from '../../lib/inventoryService';
import type {
  ChartOfAccount,
  InventoryMovement,
  Product,
  StockLocation,
  UserProfile,
} from '../../types';

interface StockInOutManagerProps {
  mode: 'in' | 'out';
  profile: UserProfile;
  products: Product[];
  locations: StockLocation[];
  movements: InventoryMovement[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const IN_SOURCES = ['Pembelian', 'Retur pelanggan', 'Penyesuaian', 'Stok awal', 'Sumber lainnya'];
const OUT_REASONS = [
  'Barang rusak',
  'Barang hilang',
  'Pemakaian internal',
  'Sampel',
  'Retur supplier',
  'Penyesuaian',
  'Keperluan lainnya',
];

export default function StockInOutManager({
  mode,
  profile,
  products,
  locations,
  movements,
  coaList,
  onToast,
}: StockInOutManagerProps) {
  const isOwner = profile.role === 'owner';
  const physicalProducts = useMemo(
    () => products.filter((p) => p.active && p.isPhysical !== false),
    [products],
  );

  const [productId, setProductId] = useState(physicalProducts[0]?.id || '');
  const [locationId, setLocationId] = useState(locations[0]?.id || 'loc-gudang');
  const [qty, setQty] = useState(1);
  const [unitCost, setUnitCost] = useState(0);
  const [sourceOrReason, setSourceOrReason] = useState(mode === 'in' ? IN_SOURCES[0] : OUT_REASONS[0]);
  const [refNo, setRefNo] = useState('');
  const [receiptRef, setReceiptRef] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedProduct = physicalProducts.find((p) => p.id === productId);

  const recentMovements = useMemo(
    () =>
      movements
        .filter((m) =>
          mode === 'in'
            ? m.referenceType === 'stock_in' || m.type === 'IN' || m.type === 'SALE_RETURN'
            : m.referenceType === 'stock_out' || m.type === 'PURCHASE_RETURN',
        )
        .slice(0, 30),
    [movements, mode],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    const prod = physicalProducts.find((p) => p.id === productId);
    const loc = locations.find((l) => l.id === locationId);
    if (!prod || !loc) {
      onToast('Pilih produk dan lokasi yang valid.', 'error');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'in') {
        await recordStockIn({
          owner: profile,
          product: prod,
          location: loc,
          qty,
          unitCost: unitCost > 0 ? unitCost : prod.avgCost,
          source: sourceOrReason,
          referencePurchaseNo: refNo,
          receiptRef,
          notes,
          coaList,
        });
        onToast(`Stok masuk ${prod.name} (+${qty}) berhasil diposting.`, 'success');
      } else {
        await recordStockOut({
          owner: profile,
          product: prod,
          location: loc,
          qty,
          reason: sourceOrReason,
          receiptRef,
          notes,
          coaList,
        });
        onToast(`Stok keluar ${prod.name} (-${qty}) berhasil diposting.`, 'success');
      }
      setQty(1);
      setUnitCost(0);
      setRefNo('');
      setReceiptRef('');
      setNotes('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan transaksi stok.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4">
          <h3 className="text-sm font-bold text-slate-900">
            {mode === 'in' ? 'Form Stok Masuk' : 'Form Stok Keluar'}
          </h3>
          <p className="text-[11px] text-slate-500">
            {mode === 'in'
              ? 'Mencatat penambahan stok fisik, memperbarui HPP rata-rata, dan membuat inventory movement serta jurnal.'
              : 'Mengurangi stok fisik aktual (anti stok negatif) dan mencatat beban HPP / penyesuaian yang sesuai.'}
          </p>
        </div>

        {!isOwner ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Hanya Owner yang dapat memposting transaksi stok masuk/keluar manual.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Produk *</label>
              <select
                value={productId}
                onChange={(e) => {
                  setProductId(e.target.value);
                  const found = physicalProducts.find((p) => p.id === e.target.value);
                  if (found) setUnitCost(found.avgCost);
                }}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
              >
                <option value="">Pilih produk</option>
                {physicalProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (Stok: {p.stockQty} {p.unit})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Lokasi *</label>
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {mode === 'in' ? 'Sumber Stok *' : 'Alasan Stok Keluar *'}
              </label>
              <select value={sourceOrReason} onChange={(e) => setSourceOrReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                {(mode === 'in' ? IN_SOURCES : OUT_REASONS).map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Jumlah *</label>
              <input
                type="number"
                min={1}
                max={mode === 'out' && selectedProduct ? selectedProduct.stockQty : undefined}
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-200 tabular-nums"
              />
            </div>
            {mode === 'in' ? (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Harga Pokok / Unit (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={unitCost}
                  onChange={(e) => setUnitCost(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 tabular-nums"
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Estimasi Nilai HPP Keluar</label>
                <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 font-bold text-slate-900 tabular-nums">
                  {formatIDR((selectedProduct?.avgCost ?? 0) * Math.max(0, Math.round(qty)))}
                </div>
              </div>
            )}
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {mode === 'in' ? 'Referensi PO (opsional)' : 'Bukti Dokumen (opsional)'}
              </label>
              <input
                value={mode === 'in' ? refNo : receiptRef}
                onChange={(e) => (mode === 'in' ? setRefNo(e.target.value) : setReceiptRef(e.target.value))}
                placeholder={mode === 'in' ? 'PO-2612-XXXX' : 'BA-001'}
                className="w-full px-3 py-2 rounded-lg border border-slate-200"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-medium text-slate-700 mb-1">Keterangan</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" placeholder="Catatan tambahan..." />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between pt-2">
              <span className="text-slate-500">
                Petugas: <span className="font-semibold text-slate-900">{profile.name}</span>
                {mode === 'in' && ` · Estimasi nilai: ${formatIDR(Math.max(0, qty) * toIntIDR(unitCost || selectedProduct?.avgCost || 0))}`}
              </span>
              <button
                type="submit"
                disabled={busy}
                className={`px-4 py-2 rounded-lg text-white font-semibold disabled:opacity-60 cursor-pointer ${
                  mode === 'in' ? 'bg-teal-700 hover:bg-teal-800' : 'bg-amber-700 hover:bg-amber-800'
                }`}
              >
                {busy ? 'Memposting...' : mode === 'in' ? 'Posting Stok Masuk' : 'Posting Stok Keluar'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Recent Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h4 className="text-sm font-bold text-slate-900">
            Riwayat {mode === 'in' ? 'Stok Masuk' : 'Stok Keluar'} Terbaru
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Waktu</th>
                <th className="px-4 py-2.5 text-left font-semibold">Dokumen</th>
                <th className="px-4 py-2.5 text-left font-semibold">Produk</th>
                <th className="px-4 py-2.5 text-left font-semibold">{mode === 'in' ? 'Sumber' : 'Alasan'}</th>
                <th className="px-4 py-2.5 text-right font-semibold">Qty</th>
                <th className="px-4 py-2.5 text-right font-semibold">Saldo Akhir</th>
                <th className="px-4 py-2.5 text-right font-semibold">Nilai</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentMovements.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada catatan {mode === 'in' ? 'stok masuk' : 'stok keluar'}.
                  </td>
                </tr>
              ) : (
                recentMovements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{m.docNo || m.referenceId}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{m.productName}</td>
                    <td className="px-4 py-2.5 text-slate-600">{m.source || m.reason || m.type}</td>
                    <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${m.qtyDelta >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                      {m.qtyDelta >= 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{m.qtyAfter}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(m.totalValue ?? Math.abs(m.qtyDelta) * m.unitCost)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
