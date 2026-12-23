import { useState } from 'react';
import { formatDateTime, formatIDR, toIntIDR } from '../lib/format';
import {
  recordAccountTransfer,
  recordCapitalDeposit,
  recordExpenseOrRequest,
} from '../lib/storeService';
import type {
  CashAccount,
  CashMovement,
  ChartOfAccount,
  Expense,
  StoreSettings,
  UserProfile,
} from '../types';

interface FinanceViewProps {
  profile: UserProfile;
  settings: StoreSettings;
  cashAccounts: CashAccount[];
  cashMovements: CashMovement[];
  expenses: Expense[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function FinanceView({
  profile,
  settings,
  cashAccounts,
  cashMovements,
  expenses,
  coaList,
  onToast,
}: FinanceViewProps) {
  const isOwner = profile.role === 'owner';
  const [actionTab, setActionTab] = useState<'expense' | 'transfer' | 'capital'>('expense');

  // Expense form
  const [expCat, setExpCat] = useState('Listrik & Internet');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState(0);
  const [expAccId, setExpAccId] = useState('');
  const [expReceipt, setExpReceipt] = useState('');

  // Transfer form
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [trfAmount, setTrfAmount] = useState(0);
  const [trfDesc, setTrfDesc] = useState('');

  // Capital form
  const [capAccId, setCapAccId] = useState('');
  const [capAmount, setCapAmount] = useState(0);
  const [capDesc, setCapDesc] = useState('');

  // Reconciliation quick input
  const [actualBalances, setActualBalances] = useState<Record<string, number>>({});

  const totalLiquid = cashAccounts.reduce((sum, a) => sum + a.balance, 0);

  const handleExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const acc = cashAccounts.find((a) => a.id === expAccId) ?? cashAccounts[0];
    if (!acc) return;
    try {
      await recordExpenseOrRequest({
        actor: profile,
        settings,
        category: expCat,
        description: expDesc,
        amount: expAmount,
        cashAccount: acc,
        receiptRef: expReceipt,
        coaList,
      });
      setExpDesc('');
      setExpAmount(0);
      setExpReceipt('');
      onToast(isOwner ? 'Pengeluaran dicatat & dijurnal.' : 'Pengeluaran diajukan untuk persetujuan Owner.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan pengeluaran.', 'error');
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const fromAcc = cashAccounts.find((a) => a.id === fromId) ?? cashAccounts[0];
    const toAcc = cashAccounts.find((a) => a.id === toId) ?? cashAccounts[1];
    if (!fromAcc || !toAcc) return;
    try {
      await recordAccountTransfer({
        owner: profile,
        fromAccount: fromAcc,
        toAccount: toAcc,
        amount: trfAmount,
        description: trfDesc,
        coaList,
      });
      setTrfAmount(0);
      setTrfDesc('');
      onToast('Transfer antar akun berhasil & dijurnal.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal transfer.', 'error');
    }
  };

  const handleCapital = async (e: React.FormEvent) => {
    e.preventDefault();
    const acc = cashAccounts.find((a) => a.id === capAccId) ?? cashAccounts[0];
    if (!acc) return;
    try {
      await recordCapitalDeposit({
        owner: profile,
        targetAccount: acc,
        amount: capAmount,
        description: capDesc,
        coaList,
      });
      setCapAmount(0);
      setCapDesc('');
      onToast('Setoran modal berhasil dicatat & dijurnal.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan setoran modal.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900">Kas, Rekening & Pengeluaran</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Total saldo likuid gabungan: <span className="font-mono font-semibold text-slate-900 tabular-nums">{formatIDR(totalLiquid)}</span>
        </p>
      </div>

      {/* Account cards + reconciliation */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {cashAccounts.map((acc) => {
          const actual = actualBalances[acc.id];
          const diff = actual !== undefined ? actual - acc.balance : null;
          return (
            <div key={acc.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{acc.name}</div>
                  <div className="text-[11px] text-slate-500">{acc.code} · COA {acc.coaCode} · {acc.accountNumber}</div>
                </div>
                <span className="text-[11px] uppercase text-slate-500 font-medium">{acc.type}</span>
              </div>
              <div className={`text-xl font-mono font-bold tabular-nums ${acc.balance < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                {formatIDR(acc.balance)}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                <input
                  type="number"
                  placeholder="Saldo aktual cek"
                  value={actual ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setActualBalances((prev) => {
                      const next = { ...prev };
                      if (val === '') delete next[acc.id];
                      else next[acc.id] = toIntIDR(val);
                      return next;
                    });
                  }}
                  className="flex-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-mono"
                />
                {diff !== null && (
                  <span className={`text-[11px] font-mono font-semibold whitespace-nowrap ${diff === 0 ? 'text-teal-700' : 'text-rose-600'}`}>
                    {diff === 0 ? 'Cocok' : `Selisih ${formatIDR(diff)}`}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Action Form + Expenses List */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 w-fit max-w-full overflow-x-auto">
            <button onClick={() => setActionTab('expense')} className={`px-3 py-1.5 text-xs font-medium rounded-md ${actionTab === 'expense' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
              Pengeluaran
            </button>
            {isOwner && (
              <>
                <button onClick={() => setActionTab('transfer')} className={`px-3 py-1.5 text-xs font-medium rounded-md ${actionTab === 'transfer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                  Transfer Akun
                </button>
                <button onClick={() => setActionTab('capital')} className={`px-3 py-1.5 text-xs font-medium rounded-md ${actionTab === 'capital' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>
                  Setoran Modal
                </button>
              </>
            )}
          </div>

          {actionTab === 'expense' && (
            <form onSubmit={handleExpense} className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Kategori Beban</label>
                <select value={expCat} onChange={(e) => setExpCat(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <option>Listrik & Internet</option>
                  <option>Sewa & Pemeliharaan</option>
                  <option>Gaji & Operasional</option>
                  <option>Perlengkapan Toko</option>
                </select>
              </div>
              <input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} required placeholder="Deskripsi pengeluaran" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="number" min={1} value={expAmount || ''} onChange={(e) => setExpAmount(toIntIDR(e.target.value))} required placeholder="Nominal (Rp)" className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
                <select value={expAccId || cashAccounts[0]?.id || ''} onChange={(e) => setExpAccId(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <input value={expReceipt} onChange={(e) => setExpReceipt(e.target.value)} placeholder="Nomor / ref bukti nota (opsional)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
              <button type="submit" className="w-full py-2.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800">
                {isOwner ? 'Catat Pengeluaran & Jurnal' : 'Ajukan Persetujuan Pengeluaran'}
              </button>
            </form>
          )}

          {actionTab === 'transfer' && isOwner && (
            <form onSubmit={handleTransfer} className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Dari Akun</label>
                <select value={fromId || cashAccounts[0]?.id || ''} onChange={(e) => setFromId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatIDR(a.balance)})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Ke Akun</label>
                <select value={toId || cashAccounts[1]?.id || ''} onChange={(e) => setToId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({formatIDR(a.balance)})</option>)}
                </select>
              </div>
              <input type="number" min={1} value={trfAmount || ''} onChange={(e) => setTrfAmount(toIntIDR(e.target.value))} required placeholder="Nominal transfer (Rp)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
              <input value={trfDesc} onChange={(e) => setTrfDesc(e.target.value)} placeholder="Keterangan (cth: Setor kas ke bank / top up deposit)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <button type="submit" className="w-full py-2.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800">
                Eksekusi Transfer Antar Akun
              </button>
            </form>
          )}

          {actionTab === 'capital' && isOwner && (
            <form onSubmit={handleCapital} className="space-y-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Akun Tujuan</label>
                <select value={capAccId || cashAccounts[0]?.id || ''} onChange={(e) => setCapAccId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  {cashAccounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <input type="number" min={1} value={capAmount || ''} onChange={(e) => setCapAmount(toIntIDR(e.target.value))} required placeholder="Nominal setoran modal (Rp)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
              <input value={capDesc} onChange={(e) => setCapDesc(e.target.value)} placeholder="Keterangan setoran modal" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <button type="submit" className="w-full py-2.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800">
                Catat Setoran Modal
              </button>
            </form>
          )}
        </div>

        {/* Expenses & Cash Movements */}
        <div className="xl:col-span-7 space-y-5">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Riwayat Pengeluaran ({expenses.length})</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">No. / Kategori</th>
                    <th className="py-2.5 px-3">Deskripsi</th>
                    <th className="py-2.5 px-3 text-right">Nominal</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {expenses.length === 0 ? (
                    <tr><td colSpan={4} className="py-8 text-center text-slate-500">Belum ada pengeluaran tercatat.</td></tr>
                  ) : (
                    expenses.map((ex) => (
                      <tr key={ex.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-slate-900">{ex.expenseNo}</div>
                          <div className="text-[10px] text-slate-500">{ex.category}</div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{ex.description}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">{formatIDR(ex.amount)}</td>
                        <td className="py-2.5 px-3">
                          <span className={`text-[11px] font-medium ${ex.status === 'posted' ? 'text-teal-700' : ex.status === 'rejected' ? 'text-rose-600' : 'text-amber-700'}`}>
                            {ex.status === 'posted' ? 'Posted' : ex.status === 'rejected' ? 'Ditolak' : 'Menunggu'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Mutasi Saldo Kas Terbaru ({cashMovements.length})</h2>
            </div>
            <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Waktu</th>
                    <th className="py-2.5 px-3">Akun</th>
                    <th className="py-2.5 px-3">Keterangan</th>
                    <th className="py-2.5 px-3 text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {cashMovements.slice(0, 30).map((cm) => (
                    <tr key={cm.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(cm.createdAt)}</td>
                      <td className="py-2 px-3 font-medium text-slate-800">{cm.accountName}</td>
                      <td className="py-2 px-3 text-slate-600">{cm.description}</td>
                      <td className={`py-2 px-3 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${cm.type === 'OUT' || cm.type === 'EXPENSE' || cm.type === 'TRANSFER_OUT' ? 'text-rose-600' : 'text-teal-700'}`}>
                        {cm.type === 'OUT' || cm.type === 'EXPENSE' || cm.type === 'TRANSFER_OUT' ? '-' : '+'}
                        {formatIDR(cm.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
