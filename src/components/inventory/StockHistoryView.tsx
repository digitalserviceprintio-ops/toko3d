import { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { exportRowsToCsv, formatDateOnly, formatDateTime, formatIDR } from '../../lib/format';
import type { Category, InventoryMovement, Product } from '../../types';

interface StockHistoryViewProps {
  movements: InventoryMovement[];
  products: Product[];
  categories: Category[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const PAGE_SIZE = 20;

export default function StockHistoryView({
  movements,
  products,
  categories,
  onToast,
}: StockHistoryViewProps) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [productFilter, setProductFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [actorFilter, setActorFilter] = useState('');
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const actorQ = actorFilter.trim().toLowerCase();
    return movements.filter((m) => {
      const dateStr = formatDateOnly(m.createdAt);
      if (dateFrom && dateStr < dateFrom) return false;
      if (dateTo && dateStr > dateTo) return false;
      if (productFilter !== 'all' && m.productId !== productFilter) return false;
      if (catFilter !== 'all' && (m.categoryName || '') !== catFilter) return false;
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (actorQ && !(m.actorName || '').toLowerCase().includes(actorQ)) return false;
      return true;
    });
  }, [movements, dateFrom, dateTo, productFilter, catFilter, typeFilter, actorFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleExportCsv = () => {
    exportRowsToCsv(
      `riwayat-stok-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Waktu', 'Referensi', 'Produk', 'Lokasi', 'Jenis', 'Masuk', 'Keluar', 'Saldo Setelah', 'HPP/Unit', 'Nilai', 'Petugas', 'Catatan'],
      filtered.map((m) => [
        formatDateTime(m.createdAt),
        m.docNo || m.referenceId,
        m.productName,
        m.locationName || '-',
        m.type,
        m.qtyIn ?? (m.qtyDelta > 0 ? m.qtyDelta : 0),
        m.qtyOut ?? (m.qtyDelta < 0 ? Math.abs(m.qtyDelta) : 0),
        m.qtyAfter,
        m.unitCost,
        m.totalValue ?? Math.abs(m.qtyDelta) * m.unitCost,
        m.actorName || '-',
        m.notes || '',
      ]),
    );
    onToast('Riwayat stok diekspor ke CSV.', 'success');
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Riwayat Perubahan Stok (Ledger)</h3>
            <p className="text-[11px] text-slate-500">
              Catatan mutasi bersifat permanen dan tidak dapat dihapus.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleExportCsv} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer">
              <Printer className="w-3.5 h-3.5" /> Cetak / PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
          <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
          <select value={productFilter} onChange={(e) => { setProductFilter(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Produk</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select value={catFilter} onChange={(e) => { setCatFilter(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>
          <select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Jenis</option>
            <option value="IN">IN (Masuk)</option>
            <option value="OUT">OUT (Keluar)</option>
            <option value="OPNAME">OPNAME</option>
            <option value="SALE_RETURN">SALE_RETURN</option>
            <option value="PURCHASE_RETURN">PURCHASE_RETURN</option>
            <option value="TRANSFER_IN">TRANSFER_IN</option>
            <option value="TRANSFER_OUT">TRANSFER_OUT</option>
          </select>
          <input value={actorFilter} onChange={(e) => { setActorFilter(e.target.value); setPage(1); }} placeholder="Filter petugas..." className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
        </div>
      </div>

      <div id="printable-area" className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3.5 py-2.5 text-left font-semibold">Waktu</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Ref.</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Produk & Lokasi</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Jenis</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Masuk</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Keluar</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Saldo</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">HPP / Nilai</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Petugas & Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada catatan pergerakan stok yang cocok.
                  </td>
                </tr>
              ) : (
                pageItems.map((m) => {
                  const qIn = m.qtyIn ?? (m.qtyDelta > 0 ? m.qtyDelta : 0);
                  const qOut = m.qtyOut ?? (m.qtyDelta < 0 ? Math.abs(m.qtyDelta) : 0);
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2 text-slate-600 whitespace-nowrap">{formatDateTime(m.createdAt)}</td>
                      <td className="px-3.5 py-2 font-mono text-[11px]">{m.docNo || m.referenceId}</td>
                      <td className="px-3.5 py-2">
                        <div className="font-medium text-slate-900">{m.productName}</div>
                        <div className="text-[10px] text-slate-400">{m.locationName || '-'}</div>
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[11px] font-semibold text-slate-700">{m.type}</td>
                      <td className="px-3.5 py-2 text-right font-semibold text-emerald-700 tabular-nums">{qIn > 0 ? `+${qIn}` : '-'}</td>
                      <td className="px-3.5 py-2 text-right font-semibold text-red-700 tabular-nums">{qOut > 0 ? `-${qOut}` : '-'}</td>
                      <td className="px-3.5 py-2 text-right font-bold tabular-nums">{m.qtyAfter}</td>
                      <td className="px-3.5 py-2 text-right tabular-nums">
                        <div>{formatIDR(m.unitCost)}</div>
                        <div className="text-[10px] text-slate-400">{formatIDR(m.totalValue ?? Math.abs(m.qtyDelta) * m.unitCost)}</div>
                      </td>
                      <td className="px-3.5 py-2 text-slate-600 max-w-[200px]">
                        <div className="font-medium text-slate-800">{m.actorName || '-'}</div>
                        <div className="text-[10px] truncate">{m.notes || '-'}</div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600 no-print">
          <span className="tabular-nums">Halaman {safePage} dari {totalPages} ({filtered.length} baris)</span>
          <div className="flex gap-1.5">
            <button disabled={safePage <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer">Prev</button>
            <button disabled={safePage >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 cursor-pointer">Next</button>
          </div>
        </div>
      </div>
    </div>
  );
}
