import { useMemo, useState } from 'react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Download, Printer } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  computeFinancialStatements,
  type FinancialStatements,
} from '../lib/accounting';
import { exportRowsToCsv, formatDateTime, formatIDR, toIntIDR } from '../lib/format';
import { postManualJournal } from '../lib/storeService';
import type { ChartOfAccount, JournalEntry, JournalLine, UserProfile } from '../types';

interface AccountingViewProps {
  profile: UserProfile;
  coaList: ChartOfAccount[];
  journals: JournalEntry[];
  statements: FinancialStatements;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function AccountingView({
  profile,
  coaList,
  journals,
  onToast,
}: AccountingViewProps) {
  const isOwner = profile.role === 'owner';
  const [tab, setTab] = useState<'pnl' | 'balance_sheet' | 'trial_balance' | 'journals' | 'ledger' | 'coa' | 'cashflow'>('pnl');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedLedgerCode, setSelectedLedgerCode] = useState('1101');
  const [drillJournal, setDrillJournal] = useState<JournalEntry | null>(null);

  // Manual journal form
  const [jDesc, setJDesc] = useState('');
  const [jDebitCode, setJDebitCode] = useState('5204');
  const [jCreditCode, setJCreditCode] = useState('1101');
  const [jAmount, setJAmount] = useState(0);

  // New COA form
  const [coaCode, setCoaCode] = useState('');
  const [coaName, setCoaName] = useState('');
  const [coaCat, setCoaCat] = useState<ChartOfAccount['category']>('expense');

  const filteredJournals = useMemo(() => {
    return journals.filter((j) => {
      if (dateFrom && j.date < dateFrom) return false;
      if (dateTo && j.date > dateTo) return false;
      return true;
    });
  }, [journals, dateFrom, dateTo]);

  const liveStatements = useMemo(
    () => computeFinancialStatements(coaList, filteredJournals),
    [coaList, filteredJournals],
  );

  const ledgerRows = useMemo(() => {
    const acc = coaList.find((c) => c.code === selectedLedgerCode);
    const nb = acc?.normalBalance ?? 'debit';
    let running = 0;
    const rows: { entry: JournalEntry; debit: number; credit: number; balance: number; memo?: string }[] = [];
    for (const entry of [...filteredJournals].reverse()) {
      for (const line of entry.lines) {
        if (line.coaCode !== selectedLedgerCode) continue;
        running += nb === 'debit' ? line.debit - line.credit : line.credit - line.debit;
        rows.push({ entry, debit: line.debit, credit: line.credit, balance: running, memo: line.memo });
      }
    }
    return rows;
  }, [filteredJournals, selectedLedgerCode, coaList]);

  const handleManualJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    const debitAcc = coaList.find((c) => c.code === jDebitCode);
    const creditAcc = coaList.find((c) => c.code === jCreditCode);
    if (!debitAcc || !creditAcc || jAmount <= 0) return;
    const lines: JournalLine[] = [
      { coaCode: debitAcc.code, coaName: debitAcc.name, debit: toIntIDR(jAmount), credit: 0 },
      { coaCode: creditAcc.code, coaName: creditAcc.name, debit: 0, credit: toIntIDR(jAmount) },
    ];
    try {
      await postManualJournal({ owner: profile, description: jDesc, lines, coaList });
      setJDesc('');
      setJAmount(0);
      onToast('Jurnal umum manual seimbang berhasil diposting.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memposting jurnal.', 'error');
    }
  };

  const handleAddCoa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[0-9]{4}$/.test(coaCode.trim())) {
      onToast('Kode akun harus 4 digit angka.', 'error');
      return;
    }
    const normalBalance = coaCat === 'asset' || coaCat === 'expense' ? 'debit' : 'credit';
    try {
      await setDoc(doc(db, 'chart_of_accounts', coaCode.trim()), {
        code: coaCode.trim(),
        name: coaName.trim().slice(0, 100),
        category: coaCat,
        normalBalance,
        isSystem: false,
        balance: 0,
        updatedAt: serverTimestamp(),
      });
      setCoaCode('');
      setCoaName('');
      onToast('Akun baru ditambahkan ke bagan akun.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `chart_of_accounts/${coaCode}`);
    }
  };

  const handleExportCsv = () => {
    const rows = liveStatements.accounts.map((a) => [
      a.code,
      a.name,
      a.category,
      a.totalDebit,
      a.totalCredit,
      a.balance,
    ]);
    exportRowsToCsv('laporan-keuangan-neraca-saldo.csv', ['Kode', 'Nama Akun', 'Kategori', 'Debit', 'Kredit', 'Saldo'], rows);
  };

  if (!isOwner) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <h2 className="text-base font-semibold text-slate-900">Khusus Admin (Owner)</h2>
        <p className="text-xs text-slate-500 mt-1">Menu jurnal umum, laba rugi, dan neraca hanya bisa dibuka oleh Admin.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Pembukuan & Laporan Keuangan</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Status neraca saldo: {liveStatements.trialBalance.balanced ? 'Seimbang (Debit = Kredit)' : 'Perlu dicek'} · Dari {filteredJournals.length} jurnal
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
          <span className="text-xs text-slate-400">s/d</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs" />
          <button onClick={handleExportCsv} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50">
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button onClick={() => window.print()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800">
            <Printer className="w-3.5 h-3.5" /> Cetak PDF
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 w-fit max-w-full overflow-x-auto no-print">
        {([
          ['pnl', 'Laba Rugi'],
          ['balance_sheet', 'Neraca'],
          ['cashflow', 'Arus Kas & Ekuitas'],
          ['trial_balance', 'Neraca Saldo'],
          ['ledger', 'Buku Besar'],
          ['journals', 'Jurnal Umum'],
          ['coa', 'Bagan Akun'],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
              tab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div id="printable-area" className="space-y-5">
        {tab === 'pnl' && (
          <div className="rounded-xl border border-slate-200 bg-white p-6 max-w-3xl space-y-4">
            <h2 className="text-base font-bold text-slate-900 border-b border-slate-200 pb-3">Laporan Laba Rugi</h2>
            <div className="space-y-2 text-sm tabular-nums">
              <div className="font-semibold text-slate-700 text-xs uppercase tracking-wide">Pendapatan</div>
              <div className="flex justify-between"><span>Penjualan Barang Retail (4101)</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.retailSales)}</span></div>
              <div className="flex justify-between text-slate-600"><span>Diskon Penjualan (4102)</span><span className="font-mono">-{formatIDR(liveStatements.incomeStatement.salesDiscount)}</span></div>
              <div className="flex justify-between"><span>Pendapatan Biaya Jasa / Layanan (4201)</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.serviceFeeRevenue)}</span></div>
              <div className="flex justify-between font-bold border-t border-slate-100 pt-2"><span>Total Pendapatan Bersih</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.totalRevenue)}</span></div>

              <div className="font-semibold text-slate-700 text-xs uppercase tracking-wide pt-3">Harga Pokok (HPP)</div>
              <div className="flex justify-between"><span>HPP Barang Retail (5101)</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.cogsRetail)}</span></div>
              <div className="flex justify-between"><span>Beban Pokok Layanan Digital (5102)</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.cogsService)}</span></div>
              <div className="flex justify-between font-bold border-t border-slate-100 pt-2"><span>Laba Kotor</span><span className="font-mono text-teal-700">{formatIDR(liveStatements.incomeStatement.grossProfit)}</span></div>

              <div className="font-semibold text-slate-700 text-xs uppercase tracking-wide pt-3">Beban Operasional</div>
              {liveStatements.incomeStatement.expenses.map((ex) => (
                <div key={ex.code} className="flex justify-between text-slate-700">
                  <span>{ex.name} ({ex.code})</span>
                  <span className="font-mono">{formatIDR(ex.balance)}</span>
                </div>
              ))}
              <div className="flex justify-between font-semibold border-t border-slate-100 pt-2"><span>Total Beban Operasional</span><span className="font-mono">{formatIDR(liveStatements.incomeStatement.totalExpenses)}</span></div>

              <div className="flex justify-between text-base font-bold border-t-2 border-slate-900 pt-3">
                <span>Laba / (Rugi) Bersih</span>
                <span className={`font-mono ${liveStatements.incomeStatement.netProfit < 0 ? 'text-rose-600' : 'text-teal-700'}`}>
                  {formatIDR(liveStatements.incomeStatement.netProfit)}
                </span>
              </div>
            </div>
          </div>
        )}

        {tab === 'balance_sheet' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2 text-sm tabular-nums">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2 mb-3">Aset</h2>
              {liveStatements.balanceSheet.assets.map((a) => (
                <div key={a.code} className="flex justify-between">
                  <span className="text-slate-700">{a.code} · {a.name}</span>
                  <span className="font-mono">{formatIDR(a.balance)}</span>
                </div>
              ))}
              <div className="flex justify-between font-bold border-t-2 border-slate-900 pt-3 mt-3">
                <span>Total Aset</span>
                <span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalAssets)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-sm tabular-nums">
              <div className="space-y-2">
                <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Liabilitas (Utang)</h2>
                {liveStatements.balanceSheet.liabilities.map((l) => (
                  <div key={l.code} className="flex justify-between">
                    <span className="text-slate-700">{l.code} · {l.name}</span>
                    <span className="font-mono">{formatIDR(l.balance)}</span>
                  </div>
                ))}
                <div className="flex justify-between font-semibold pt-1 border-t border-slate-100">
                  <span>Total Liabilitas</span>
                  <span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalLiabilities)}</span>
                </div>
              </div>

              <div className="space-y-2">
                <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Ekuitas</h2>
                {liveStatements.balanceSheet.equities.map((eq) => (
                  <div key={eq.code} className="flex justify-between">
                    <span className="text-slate-700">{eq.code} · {eq.name}</span>
                    <span className="font-mono">{formatIDR(eq.balance)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-teal-700">
                  <span>Laba Berjalan</span>
                  <span className="font-mono">{formatIDR(liveStatements.balanceSheet.currentNetProfit)}</span>
                </div>
                <div className="flex justify-between font-semibold pt-1 border-t border-slate-100">
                  <span>Total Ekuitas</span>
                  <span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalEquity)}</span>
                </div>
              </div>

              <div className="flex justify-between font-bold border-t-2 border-slate-900 pt-3">
                <span>Total Liabilitas + Ekuitas</span>
                <span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalLiabilitiesAndEquity)}</span>
              </div>
              <div className={`text-xs font-medium ${liveStatements.balanceSheet.balanced ? 'text-teal-700' : 'text-rose-600'}`}>
                Status persamaan akuntansi: {liveStatements.balanceSheet.balanced ? 'Seimbang (Aset = Liabilitas + Ekuitas)' : 'Tidak seimbang'}
              </div>
            </div>
          </div>
        )}

        {tab === 'cashflow' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 tabular-nums">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5 text-sm">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Laporan Arus Kas Ringkas</h2>
              <div className="flex justify-between"><span>Arus Kas Masuk Operasional</span><span className="font-mono text-teal-700">{formatIDR(liveStatements.cashFlow.operatingCashIn)}</span></div>
              <div className="flex justify-between"><span>Arus Kas Keluar Operasional</span><span className="font-mono text-rose-600">-{formatIDR(liveStatements.cashFlow.operatingCashOut)}</span></div>
              <div className="flex justify-between font-semibold border-t border-slate-100 pt-2"><span>Arus Kas Bersih Operasional</span><span className="font-mono">{formatIDR(liveStatements.cashFlow.netOperating)}</span></div>
              <div className="flex justify-between"><span>Pendanaan / Setoran Modal</span><span className="font-mono text-teal-700">{formatIDR(liveStatements.cashFlow.financingCapitalIn)}</span></div>
              <div className="flex justify-between font-bold border-t-2 border-slate-900 pt-3"><span>Saldo Kas & Setara Kas Akhir</span><span className="font-mono">{formatIDR(liveStatements.cashFlow.endingLiquidCash)}</span></div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5 text-sm">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-2">Laporan Perubahan Ekuitas</h2>
              <div className="flex justify-between"><span>Modal Pemilik Disetor</span><span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalEquityBeforeNetIncome)}</span></div>
              <div className="flex justify-between"><span>Laba / (Rugi) Bersih Periode</span><span className="font-mono">{formatIDR(liveStatements.balanceSheet.currentNetProfit)}</span></div>
              <div className="flex justify-between font-bold border-t-2 border-slate-900 pt-3"><span>Ekuitas Akhir</span><span className="font-mono">{formatIDR(liveStatements.balanceSheet.totalEquity)}</span></div>
            </div>
          </div>
        )}

        {tab === 'trial_balance' && (
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full min-w-[540px] text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4">Kode</th>
                  <th className="py-3 px-4">Nama Akun</th>
                  <th className="py-3 px-4 text-right">Total Debit</th>
                  <th className="py-3 px-4 text-right">Total Kredit</th>
                  <th className="py-3 px-4 text-right">Saldo Normal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                {liveStatements.accounts.map((a) => (
                  <tr key={a.code} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono">{a.code}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{a.name}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{formatIDR(a.totalDebit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono">{formatIDR(a.totalCredit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatIDR(a.balance)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={2} className="py-3 px-4">TOTAL NERACA SALDO</td>
                  <td className="py-3 px-4 text-right font-mono">{formatIDR(liveStatements.trialBalance.totalDebit)}</td>
                  <td className="py-3 px-4 text-right font-mono">{formatIDR(liveStatements.trialBalance.totalCredit)}</td>
                  <td className={`py-3 px-4 text-right ${liveStatements.trialBalance.balanced ? 'text-teal-700' : 'text-rose-600'}`}>
                    {liveStatements.trialBalance.balanced ? 'SEIMBANG' : 'SELISIH'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {tab === 'ledger' && (
          <div className="space-y-4">
            <select value={selectedLedgerCode} onChange={(e) => setSelectedLedgerCode(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium">
              {coaList.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </select>
            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full min-w-[560px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-3 px-4">Tanggal / Jurnal</th>
                    <th className="py-3 px-4">Keterangan</th>
                    <th className="py-3 px-4 text-right">Debit</th>
                    <th className="py-3 px-4 text-right">Kredit</th>
                    <th className="py-3 px-4 text-right">Saldo Berjalan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {ledgerRows.length === 0 ? (
                    <tr><td colSpan={5} className="py-8 text-center text-slate-500">Belum ada mutasi pada akun ini.</td></tr>
                  ) : (
                    ledgerRows.map((r, i) => (
                      <tr key={i} className="hover:bg-slate-50 cursor-pointer" onClick={() => setDrillJournal(r.entry)}>
                        <td className="py-2.5 px-4 font-mono">{r.entry.date} · {r.entry.journalNo}</td>
                        <td className="py-2.5 px-4 text-slate-700">{r.memo || r.entry.description}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{r.debit > 0 ? formatIDR(r.debit) : '-'}</td>
                        <td className="py-2.5 px-4 text-right font-mono">{r.credit > 0 ? formatIDR(r.credit) : '-'}</td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatIDR(r.balance)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'journals' && (
          <div className="space-y-5">
            <form onSubmit={handleManualJournal} className="rounded-xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-5 gap-2.5 no-print">
              <input value={jDesc} onChange={(e) => setJDesc(e.target.value)} required placeholder="Deskripsi jurnal penyesuaian" className="sm:col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <select value={jDebitCode} onChange={(e) => setJDebitCode(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                {coaList.map((c) => <option key={c.code} value={c.code}>Dr {c.code} {c.name}</option>)}
              </select>
              <select value={jCreditCode} onChange={(e) => setJCreditCode(e.target.value)} className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                {coaList.map((c) => <option key={c.code} value={c.code}>Cr {c.code} {c.name}</option>)}
              </select>
              <div className="flex gap-2">
                <input type="number" min={1} value={jAmount || ''} onChange={(e) => setJAmount(toIntIDR(e.target.value))} required placeholder="Rp" className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs font-mono" />
                <button type="submit" className="px-3 py-2 text-xs font-semibold rounded-lg bg-teal-700 text-white shrink-0">Posting</button>
              </div>
            </form>

            <div className="space-y-3">
              {filteredJournals.map((j) => (
                <div key={j.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100">
                    <div>
                      <span className="font-mono text-xs font-bold text-slate-900">{j.journalNo}</span>
                      <span className="text-xs text-slate-500 ml-2">{j.date} · {j.referenceType}{j.isReversal ? ' · PEMBALIK' : ''}</span>
                      <div className="text-xs text-slate-700 mt-0.5">{j.description}</div>
                    </div>
                    <div className="text-right font-mono text-xs font-semibold tabular-nums text-teal-700">
                      {formatIDR(j.totalDebit)}
                    </div>
                  </div>
                  <div className="space-y-1 text-xs tabular-nums">
                    {j.lines.map((l, idx) => (
                      <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-2">
                        <span className="sm:col-span-6 text-slate-700">{l.coaCode} · {l.coaName}</span>
                        <div className="flex items-center justify-between sm:contents text-[11px] sm:text-xs">
                          <span className="sm:col-span-3 sm:text-right font-mono">{l.debit > 0 ? `Dr ${formatIDR(l.debit)}` : ''}</span>
                          <span className="sm:col-span-3 sm:text-right font-mono">{l.credit > 0 ? `Cr ${formatIDR(l.credit)}` : ''}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'coa' && (
          <div className="space-y-4">
            <form onSubmit={handleAddCoa} className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap gap-2 no-print">
              <input value={coaCode} onChange={(e) => setCoaCode(e.target.value)} required placeholder="Kode (4 digit)" maxLength={4} className="w-32 rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
              <input value={coaName} onChange={(e) => setCoaName(e.target.value)} required placeholder="Nama akun baru" className="w-full sm:w-auto sm:flex-1 sm:min-w-[180px] rounded-lg border border-slate-200 px-3 py-2 text-xs" />
              <select value={coaCat} onChange={(e) => setCoaCat(e.target.value as ChartOfAccount['category'])} className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
                <option value="asset">Aset</option>
                <option value="liability">Liabilitas</option>
                <option value="equity">Ekuitas</option>
                <option value="revenue">Pendapatan</option>
                <option value="expense">Beban</option>
              </select>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-700 text-white">Tambah Akun</button>
            </form>

            <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full min-w-[520px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-4">Kode</th>
                    <th className="py-2.5 px-4">Nama Akun</th>
                    <th className="py-2.5 px-4">Kategori</th>
                    <th className="py-2.5 px-4">Normal</th>
                    <th className="py-2.5 px-4 text-right">Saldo Live</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs tabular-nums">
                  {liveStatements.accounts.map((a) => (
                    <tr key={a.code} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono">{a.code}</td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{a.name}</td>
                      <td className="py-2.5 px-4 uppercase text-[11px] text-slate-500">{a.category}</td>
                      <td className="py-2.5 px-4 uppercase text-[11px] text-slate-500">{a.normalBalance}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-semibold">{formatIDR(a.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Drill-down modal */}
      {drillJournal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">{drillJournal.journalNo} · {drillJournal.referenceType}</h3>
            <p className="text-xs text-slate-600">{drillJournal.description} · {formatDateTime(drillJournal.createdAt)}</p>
            <div className="divide-y divide-slate-100 border-t border-b border-slate-100 py-2 text-xs tabular-nums">
              {drillJournal.lines.map((l, i) => (
                <div key={i} className="py-1.5 flex justify-between gap-2">
                  <span>{l.coaCode} {l.coaName}</span>
                  <span className="font-mono">
                    {l.debit > 0 ? `Dr ${formatIDR(l.debit)}` : `Cr ${formatIDR(l.credit)}`}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button onClick={() => setDrillJournal(null)} className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200">Tutup</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
