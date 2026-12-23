import { useState } from 'react';
import { CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';
import { formatDateOnly } from '../../lib/format';
import { getLocationQty } from '../../lib/inventoryUtils';
import { createStockTransfer, updateStockTransferStatus } from '../../lib/inventoryService';
import type {
  Product,
  StockLocation,
  StockTransfer,
  StockTransferItem,
  UserProfile,
} from '../../types';

interface StockTransfersManagerProps {
  profile: UserProfile;
  transfers: StockTransfer[];
  products: Product[];
  locations: StockLocation[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const STATUS_MAP: Record<StockTransfer['status'], { label: string; color: string }> = {
  draft: { label: 'Draft', color: 'text-slate-600' },
  in_progress: { label: 'Dalam Proses', color: 'text-amber-700' },
  completed: { label: 'Selesai', color: 'text-emerald-700' },
  cancelled: { label: 'Dibatalkan', color: 'text-red-700' },
};

export default function StockTransfersManager({
  profile,
  transfers,
  products,
  locations,
  onToast,
}: StockTransfersManagerProps) {
  const isOwner = profile.role === 'owner';
  const physicalProducts = products.filter((p) => p.active && p.isPhysical !== false);

  const [sourceId, setSourceId] = useState(locations[3]?.id || locations[0]?.id || 'loc-gudang');
  const [destId, setDestId] = useState(locations[0]?.id || 'loc-rak-aksesori');
  const [transferDate, setTransferDate] = useState(formatDateOnly());
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<StockTransferItem[]>([]);
  const [busy, setBusy] = useState(false);

  const addItem = () => {
    const p = physicalProducts[0];
    if (!p) return;
    setItems((prev) => [...prev, { productId: p.id, productName: p.name, sku: p.sku, qty: 1 }]);
  };

  const handleSubmit = async (status: 'draft' | 'in_progress' | 'completed') => {
    const src = locations.find((l) => l.id === sourceId);
    const dst = locations.find((l) => l.id === destId);
    if (!src || !dst) return;
    setBusy(true);
    try {
      await createStockTransfer({
        actor: profile,
        sourceLocation: src,
        destLocation: dst,
        transferDate,
        items,
        notes,
        status,
        products,
      });
      setItems([]);
      setNotes('');
      onToast(
        status === 'completed'
          ? 'Mutasi stok selesai. Total stok seluruh toko tidak berubah.'
          : 'Dokumen mutasi stok berhasil dibuat.',
        'success',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuat mutasi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleStatus = async (t: StockTransfer, nextStatus: 'completed' | 'cancelled') => {
    setBusy(true);
    try {
      await updateStockTransferStatus({
        owner: profile,
        transfer: t,
        nextStatus,
        products,
        locations,
      });
      onToast(`Mutasi ${t.transferNo} diperbarui ke ${nextStatus}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui status mutasi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Mutasi Stok Antar Lokasi</h3>
          <p className="text-[11px] text-slate-500">
            Hanya memindahkan kuantitas antar lokasi (misal Gudang → Rak Aksesori). Total stok seluruh toko tidak berubah.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Lokasi Asal</label>
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Lokasi Tujuan</label>
            <select value={destId} onChange={(e) => setDestId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
              {locations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Tanggal</label>
            <input type="date" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">Daftar Barang</span>
            <button type="button" onClick={addItem} className="inline-flex items-center gap-1 text-teal-700 font-semibold hover:underline cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Tambah Barang
            </button>
          </div>
          {items.map((item, idx) => {
            const prod = physicalProducts.find((p) => p.id === item.productId);
            const srcQty = prod ? getLocationQty(prod, sourceId) : 0;
            return (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 sm:p-0 rounded-lg border border-slate-100 sm:border-0 bg-slate-50/50 sm:bg-transparent">
                <select
                  value={item.productId}
                  onChange={(e) => {
                    const np = physicalProducts.find((p) => p.id === e.target.value);
                    if (!np) return;
                    setItems((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, productId: np.id, productName: np.name, sku: np.sku } : row)),
                    );
                  }}
                  className="sm:col-span-7 w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  {physicalProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} (di lokasi asal: {getLocationQty(p, sourceId)})
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2 sm:contents">
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, srcQty)}
                    value={item.qty}
                    onChange={(e) =>
                      setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, qty: Number(e.target.value) } : row)))
                    }
                    className="flex-1 sm:flex-none sm:col-span-3 px-2.5 py-2 rounded-lg border border-slate-200 tabular-nums bg-white"
                  />
                  <span className="sm:col-span-1 text-[10px] text-slate-400 whitespace-nowrap">maks {srcQty}</span>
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
            );
          })}
        </div>

        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Catatan mutasi..." className="w-full px-3 py-2 rounded-lg border border-slate-200" />

        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy || items.length === 0}
            onClick={() => handleSubmit('in_progress')}
            className="px-3.5 py-2 rounded-lg border border-slate-200 font-medium disabled:opacity-50 cursor-pointer"
          >
            Simpan Dalam Proses
          </button>
          {isOwner && (
            <button
              type="button"
              disabled={busy || items.length === 0}
              onClick={() => handleSubmit('completed')}
              className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
            >
              Posting Mutasi Selesai
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">No. Mutasi</th>
                <th className="px-4 py-2.5 text-left font-semibold">Tanggal</th>
                <th className="px-4 py-2.5 text-left font-semibold">Rute Lokasi</th>
                <th className="px-4 py-2.5 text-left font-semibold">Item</th>
                <th className="px-4 py-2.5 text-left font-semibold">Petugas</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                {isOwner && <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {transfers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada mutasi stok antar lokasi.
                  </td>
                </tr>
              ) : (
                transfers.map((t) => {
                  const st = STATUS_MAP[t.status];
                  const active = t.status === 'draft' || t.status === 'in_progress';
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-mono font-semibold">{t.transferNo}</td>
                      <td className="px-4 py-2.5 text-slate-600">{t.transferDate || formatDateOnly(t.createdAt)}</td>
                      <td className="px-4 py-2.5 text-slate-800">
                        {t.sourceLocationName} → {t.destinationLocationName}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {t.items.map((i) => `${i.productName} (${i.qty})`).join(', ')}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{t.createdByName}</td>
                      <td className="px-4 py-2.5">
                        <span className={`font-semibold text-[11px] ${st.color}`}>{st.label}</span>
                      </td>
                      {isOwner && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                          {active && (
                            <>
                              <button
                                onClick={() => handleStatus(t, 'completed')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Selesaikan
                              </button>
                              <button
                                onClick={() => handleStatus(t, 'cancelled')}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-red-700 text-[11px] cursor-pointer"
                              >
                                <XCircle className="w-3 h-3" /> Batal
                              </button>
                            </>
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
    </div>
  );
}
