import { useMemo, useState } from 'react';
import { CheckCircle2, XCircle } from 'lucide-react';
import { formatDateOnly, formatIDR } from '../../lib/format';
import { calcOpnameDiff } from '../../lib/inventoryUtils';
import {
  approveStockOpname,
  createStockOpnameSession,
  rejectStockOpname,
} from '../../lib/inventoryService';
import type {
  Category,
  ChartOfAccount,
  Product,
  StockOpname,
  StockOpnameItem,
  UserProfile,
} from '../../types';

interface StockOpnameManagerProps {
  profile: UserProfile;
  products: Product[];
  categories: Category[];
  opnames: StockOpname[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function StockOpnameManager({
  profile,
  products,
  categories,
  opnames,
  coaList,
  onToast,
}: StockOpnameManagerProps) {
  const isOwner = profile.role === 'owner';
  const [scope, setScope] = useState<'all' | 'category'>('all');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || '');
  const [notes, setNotes] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [rowNotes, setRowNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const sessionProducts = useMemo(
    () =>
      products.filter((p) => {
        if (!p.active || p.isPhysical === false) return false;
        if (scope === 'category' && categoryId && p.categoryId !== categoryId) return false;
        return true;
      }),
    [products, scope, categoryId],
  );

  const draftItems: StockOpnameItem[] = useMemo(() => {
    return sessionProducts.map((p) => {
      const physical = typeof counts[p.id] === 'number' ? Math.max(0, Math.round(counts[p.id])) : p.stockQty;
      const { diffQty, diffValue } = calcOpnameDiff(p.stockQty, physical, p.avgCost);
      return {
        productId: p.id,
        sku: p.sku,
        productName: p.name,
        categoryName: p.categoryName,
        unit: p.unit,
        systemQty: p.stockQty,
        physicalQty: physical,
        diffQty,
        unitCost: p.avgCost,
        diffValue,
        ...(rowNotes[p.id] ? { notes: rowNotes[p.id] } : {}),
      };
    });
  }, [sessionProducts, counts, rowNotes]);

  const totalDiffValue = draftItems.reduce((s, i) => s + i.diffValue, 0);

  const handleSaveSession = async (submitForApproval: boolean) => {
    setBusy(true);
    try {
      const cat = categories.find((c) => c.id === categoryId);
      await createStockOpnameSession({
        actor: profile,
        scope,
        categoryId: scope === 'category' ? categoryId : undefined,
        categoryName: scope === 'category' ? cat?.name : undefined,
        items: draftItems,
        notes,
        submitForApproval,
      });
      setCounts({});
      setRowNotes({});
      setNotes('');
      onToast(
        submitForApproval
          ? 'Sesi opname diajukan untuk persetujuan Owner.'
          : 'Draft sesi opname berhasil disimpan.',
        'success',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan opname.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (opn: StockOpname) => {
    setBusy(true);
    try {
      await approveStockOpname({ owner: profile, opname: opn, products, coaList });
      onToast(`Opname ${opn.opnameNo} disetujui. Stok dan jurnal penyesuaian telah diposting.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memposting opname.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (opn: StockOpname) => {
    setBusy(true);
    try {
      await rejectStockOpname(profile, opn, 'Perlu hitung ulang');
      onToast(`Opname ${opn.opnameNo} ditolak.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menolak opname.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Buat Sesi Stock Opname</h3>
            <p className="text-[11px] text-slate-500">
              Rumus: Selisih = Stok Fisik − Stok Sistem. Posting penyesuaian hanya dilakukan setelah disetujui Owner.
            </p>
          </div>
          <div className="text-right">
            <span className="text-slate-500 block text-[11px]">Estimasi Selisih Nilai</span>
            <span className={`text-sm font-bold tabular-nums ${totalDiffValue < 0 ? 'text-red-700' : totalDiffValue > 0 ? 'text-emerald-700' : 'text-slate-900'}`}>
              {formatIDR(totalDiffValue)}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'category')} className="px-3 py-2 rounded-lg border border-slate-200 bg-white">
            <option value="all">Seluruh Produk Fisik</option>
            <option value="category">Per Kategori</option>
          </select>
          {scope === 'category' && (
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 bg-white">
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Catatan sesi opname..." className="w-full sm:w-auto sm:flex-1 sm:min-w-[200px] px-3 py-2 rounded-lg border border-slate-200" />
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-96 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Produk</th>
                <th className="px-3 py-2 text-right font-semibold">Sistem</th>
                <th className="px-3 py-2 text-right font-semibold">Fisik</th>
                <th className="px-3 py-2 text-right font-semibold">Selisih</th>
                <th className="px-3 py-2 text-right font-semibold">Nilai Selisih</th>
                <th className="px-3 py-2 text-left font-semibold">Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {draftItems.map((item) => (
                <tr key={item.productId}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-900">{item.productName}</div>
                    <div className="text-[10px] text-slate-400 font-mono">{item.sku}</div>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-600">{item.systemQty}</td>
                  <td className="px-3 py-2 text-right">
                    <input
                      type="number"
                      min={0}
                      value={item.physicalQty}
                      onChange={(e) => setCounts((p) => ({ ...p, [item.productId]: Number(e.target.value) }))}
                      className="w-20 px-2 py-1 rounded border border-slate-200 text-right tabular-nums"
                    />
                  </td>
                  <td className={`px-3 py-2 text-right font-bold tabular-nums ${item.diffQty < 0 ? 'text-red-700' : item.diffQty > 0 ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {item.diffQty > 0 ? `+${item.diffQty}` : item.diffQty}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatIDR(item.diffValue)}</td>
                  <td className="px-3 py-2">
                    <input
                      value={rowNotes[item.productId] || ''}
                      onChange={(e) => setRowNotes((p) => ({ ...p, [item.productId]: e.target.value }))}
                      placeholder="Alasan selisih"
                      className="w-full px-2 py-1 rounded border border-slate-200"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end gap-2">
          <button
            disabled={busy || draftItems.length === 0}
            onClick={() => handleSaveSession(false)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 font-medium disabled:opacity-50 cursor-pointer"
          >
            Simpan Draft
          </button>
          <button
            disabled={busy || draftItems.length === 0}
            onClick={() => handleSaveSession(true)}
            className="px-4 py-2 rounded-lg bg-teal-700 text-white font-semibold disabled:opacity-50 cursor-pointer"
          >
            Ajukan untuk Persetujuan Owner
          </button>
        </div>
      </div>

      {/* History */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h4 className="text-sm font-bold text-slate-900">Daftar Sesi Stock Opname</h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">No. Opname</th>
                <th className="px-4 py-2.5 text-left font-semibold">Tanggal</th>
                <th className="px-4 py-2.5 text-left font-semibold">Cakupan</th>
                <th className="px-4 py-2.5 text-left font-semibold">Petugas</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total Selisih</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                {isOwner && <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {opnames.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada sesi stock opname.
                  </td>
                </tr>
              ) : (
                opnames.map((opn) => (
                  <tr key={opn.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono font-semibold">{opn.opnameNo}</td>
                    <td className="px-4 py-2.5 text-slate-600">{opn.opnameDate || formatDateOnly(opn.createdAt)}</td>
                    <td className="px-4 py-2.5 text-slate-600">{opn.scope === 'all' ? 'Semua Produk' : opn.categoryName || 'Kategori'} · {opn.items.length} SKU</td>
                    <td className="px-4 py-2.5 text-slate-600">{opn.createdByName}</td>
                    <td className={`px-4 py-2.5 text-right font-bold tabular-nums ${opn.totalDiffValue < 0 ? 'text-red-700' : opn.totalDiffValue > 0 ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {formatIDR(opn.totalDiffValue)}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-[11px] uppercase text-slate-700">{opn.status}</td>
                    {isOwner && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-1">
                        {opn.status === 'submitted' && (
                          <>
                            <button
                              disabled={busy}
                              onClick={() => handleApprove(opn)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Setujui & Posting
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => handleReject(opn)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-red-700 text-[11px] cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" /> Tolak
                            </button>
                          </>
                        )}
                      </td>
                    )}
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
