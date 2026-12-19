import { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { calcRestockQty, getStockStatus, getStockStatusLabel } from '../../lib/inventoryUtils';
import type { Product, UserProfile } from '../../types';

interface MinStockManagerProps {
  profile: UserProfile;
  products: Product[];
  onStartRestockDraft: (product: Product) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function MinStockManager({
  profile,
  products,
  onStartRestockDraft,
  onToast,
}: MinStockManagerProps) {
  const isOwner = profile.role === 'owner';
  const [filter, setFilter] = useState<'all' | 'need_restock' | 'out' | 'low' | 'safe'>('need_restock');
  const [draftMin, setDraftMin] = useState<Record<string, number>>({});

  const physical = products.filter((p) => p.active && p.isPhysical !== false);
  const filtered = physical.filter((p) => {
    const st = getStockStatus(p);
    if (filter === 'need_restock') return st === 'low' || st === 'out';
    if (filter !== 'all') return st === filter;
    return true;
  });

  const saveMinStock = async (p: Product) => {
    if (!isOwner) return;
    const val = Math.max(0, Math.round(draftMin[p.id] ?? p.minStock));
    try {
      await updateDoc(doc(db, 'products', p.id), {
        minStock: val,
        updatedAt: serverTimestamp(),
      });
      onToast(`Batas minimum "${p.name}" diperbarui ke ${val}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${p.id}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Stok Minimum & Rekomendasi Restock</h3>
          <p className="text-[11px] text-slate-500">
            Sistem tidak membeli otomatis tanpa konfirmasi Anda. Klik Draft PO untuk menyiapkan pesanan.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ['need_restock', 'Perlu Restock'],
              ['out', 'Habis'],
              ['low', 'Menipis'],
              ['safe', 'Aman'],
              ['all', 'Semua'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                filter === id ? 'bg-teal-700 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Produk</th>
                <th className="px-4 py-2.5 text-left font-semibold">Kategori</th>
                <th className="px-4 py-2.5 text-right font-semibold">Stok Saat Ini</th>
                <th className="px-4 py-2.5 text-right font-semibold">Batas Minimum</th>
                <th className="px-4 py-2.5 text-left font-semibold">Indikator</th>
                <th className="px-4 py-2.5 text-right font-semibold">Rekomendasi Beli</th>
                <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada produk pada filter ini.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const st = getStockStatus(p);
                  const rec = calcRestockQty(p.stockQty, p.minStock);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{p.name}</div>
                        <div className="text-[11px] font-mono text-slate-400">{p.sku}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{p.categoryName}</td>
                      <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                        {p.stockQty} {p.unit}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isOwner ? (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              value={draftMin[p.id] ?? p.minStock}
                              onChange={(e) => setDraftMin((prev) => ({ ...prev, [p.id]: Number(e.target.value) }))}
                              className="w-16 px-2 py-1 rounded border border-slate-200 text-right tabular-nums"
                            />
                            <button
                              onClick={() => saveMinStock(p)}
                              className="px-2 py-1 rounded border border-slate-200 text-[11px] font-medium hover:bg-slate-50 cursor-pointer"
                            >
                              Simpan
                            </button>
                          </div>
                        ) : (
                          <span className="tabular-nums">{p.minStock}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`text-[11px] font-semibold ${
                            st === 'out' ? 'text-red-700' : st === 'low' ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {getStockStatusLabel(st)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-teal-800 tabular-nums">
                        {st === 'safe' ? '-' : `+${rec} ${p.unit}`}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {isOwner && st !== 'safe' && (
                          <button
                            onClick={() => onStartRestockDraft(p)}
                            className="px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 cursor-pointer"
                          >
                            Buat Draft PO
                          </button>
                        )}
                      </td>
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
