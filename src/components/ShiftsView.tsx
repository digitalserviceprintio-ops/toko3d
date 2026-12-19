import { useState } from 'react';
import { formatDateTime, formatIDR, toIntIDR } from '../lib/format';
import { approveShiftClose, closeCashierShift, openCashierShift } from '../lib/storeService';
import type { CashAccount, ChartOfAccount, Shift, UserProfile } from '../types';

interface ShiftsViewProps {
  profile: UserProfile;
  shifts: Shift[];
  activeShift: Shift | null;
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function ShiftsView({
  profile,
  shifts,
  activeShift,
  cashAccounts,
  coaList,
  onToast,
}: ShiftsViewProps) {
  const isOwner = profile.role === 'owner';
  const [openingCash, setOpeningCash] = useState(500000);
  const [physicalCash, setPhysicalCash] = useState(0);
  const [varianceNote, setVarianceNote] = useState('');
  const [busy, setBusy] = useState(false);

  const expected = activeShift?.expectedCash ?? 0;
  const variancePreview = toIntIDR(physicalCash) - expected;

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await openCashierShift(profile, openingCash);
      onToast('Shift kasir berhasil dibuka.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal membuka shift.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setBusy(true);
    try {
      await closeCashierShift(profile, activeShift, physicalCash, varianceNote);
      setPhysicalCash(0);
      setVarianceNote('');
      onToast('Shift ditutup dan diajukan untuk tinjauan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menutup shift.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (shift: Shift) => {
    try {
      await approveShiftClose(profile, shift, coaList, cashAccounts, 'Disetujui owner dari halaman Shift.');
      onToast(`Shift ${shift.shiftNo} disetujui.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyetujui shift.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Shift Kasir & Tutup Kas</h1>
        <p className="text-xs text-slate-500 mt-0.5">Setiap transaksi penjualan dan layanan dikaitkan ke shift aktif untuk rekonsiliasi fisik kas.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          {!activeShift ? (
            <form onSubmit={handleOpen} className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">Buka Shift Baru</h2>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Saldo Kas Awal Laci (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={openingCash}
                  onChange={(e) => setOpeningCash(toIntIDR(e.target.value))}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {busy ? 'Membuka...' : 'Buka Shift Kasir'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleClose} className="space-y-3">
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">Shift Aktif · {activeShift.shiftNo}</h2>
                <p className="text-[11px] text-slate-500 mt-0.5">Dibuka: {formatDateTime(activeShift.openedAt)}</p>
              </div>
              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between"><span className="text-slate-600">Kas Awal</span><span className="font-mono">{formatIDR(activeShift.openingCash)}</span></div>
                <div className="flex justify-between"><span className="text-slate-600">Penjualan & Layanan Tunai (+)</span><span className="font-mono text-teal-700">{formatIDR(activeShift.cashSalesTotal)}</span></div>
                <div className="flex justify-between"><span className="text-slate-600">Tarik Tunai Keluar (-)</span><span className="font-mono text-rose-600">-{formatIDR(activeShift.cashWithdrawalsOut)}</span></div>
                <div className="flex justify-between font-bold text-sm border-t border-slate-200 pt-2">
                  <span>Estimasi Kas Sistem</span>
                  <span className="font-mono">{formatIDR(activeShift.expectedCash)}</span>
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Hitung Kas Fisik Aktual (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={physicalCash || ''}
                  onChange={(e) => setPhysicalCash(toIntIDR(e.target.value))}
                  required
                  placeholder={String(activeShift.expectedCash)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div className="text-xs flex justify-between font-medium tabular-nums">
                <span>Selisih Kas (Fisik - Sistem)</span>
                <span className={`font-mono ${variancePreview === 0 ? 'text-teal-700' : 'text-rose-600'}`}>
                  {formatIDR(variancePreview)}
                </span>
              </div>
              <textarea
                rows={2}
                value={varianceNote}
                onChange={(e) => setVarianceNote(e.target.value)}
                placeholder={variancePreview !== 0 ? 'Wajib isi catatan selisih kas...' : 'Catatan tutup shift (opsional)'}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 text-sm font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? 'Memproses...' : 'Tutup & Ajukan Shift'}
              </button>
            </form>
          )}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Riwayat Shift ({shifts.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Shift / Kasir</th>
                  <th className="py-2.5 px-3 text-right">Estimasi</th>
                  <th className="py-2.5 px-3 text-right">Fisik</th>
                  <th className="py-2.5 px-3 text-right">Selisih</th>
                  <th className="py-2.5 px-3">Status</th>
                  {isOwner && <th className="py-2.5 px-3 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                {shifts.length === 0 ? (
                  <tr><td colSpan={6} className="py-10 text-center text-slate-500">Belum ada riwayat shift.</td></tr>
                ) : (
                  shifts.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-medium text-slate-900">{s.shiftNo}</div>
                        <div className="text-[10px] text-slate-500">{s.cashierName} · {formatDateTime(s.openedAt)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{formatIDR(s.expectedCash)}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{s.physicalCash !== undefined ? formatIDR(s.physicalCash) : '-'}</td>
                      <td className={`py-2.5 px-3 text-right font-mono font-semibold ${(s.variance ?? 0) !== 0 ? 'text-rose-600' : 'text-teal-700'}`}>
                        {s.variance !== undefined ? formatIDR(s.variance) : '-'}
                      </td>
                      <td className="py-2.5 px-3 uppercase text-[11px] font-medium text-slate-700">{s.status}</td>
                      {isOwner && (
                        <td className="py-2.5 px-3 text-right">
                          {s.status === 'submitted' && (
                            <button onClick={() => handleApprove(s)} className="text-teal-700 font-medium hover:underline">Setujui</button>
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
    </div>
  );
}
