import { useState } from 'react';
import { Receipt } from 'lucide-react';
import type {
  CashAccount,
  ChartOfAccount,
  JournalEntry,
  PaymentMethod,
  ServiceStatus,
  ServiceTransaction,
  ServiceType,
  Shift,
  UserProfile,
} from '../types';
import {
  formatDateTime,
  formatIDR,
  generateIdempotencyKey,
  SERVICE_TYPE_LABELS,
  toIntIDR,
} from '../lib/format';
import { postServiceTransaction, updateServiceTransactionStatus } from '../lib/storeService';
import { defaultServiceAdapter } from '../lib/serviceAdapter';

interface ServicesViewProps {
  profile: UserProfile;
  activeShift: Shift | null;
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  journals: JournalEntry[];
  services: ServiceTransaction[];
  onGoToShift: () => void;
  onShowServiceReceipt: (trx: ServiceTransaction) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const SERVICE_TYPES: ServiceType[] = [
  'pulsa',
  'token_listrik',
  'tagihan',
  'transfer',
  'ewallet',
  'tarik_tunai',
];

export default function ServicesView({
  profile,
  activeShift,
  cashAccounts,
  coaList,
  journals,
  services,
  onGoToShift,
  onShowServiceReceipt,
  onToast,
}: ServicesViewProps) {
  const [serviceType, setServiceType] = useState<ServiceType>('tarik_tunai');
  const [provider, setProvider] = useState('BCA / Mandiri');
  const [destination, setDestination] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [principalAmount, setPrincipalAmount] = useState(500000);
  const [costAmount, setCostAmount] = useState(0);
  const [serviceFee, setServiceFee] = useState(10000);
  const [sourceAccountId, setSourceAccountId] = useState(cashAccounts.find((a) => a.type === 'service')?.id || cashAccounts[0]?.id || '');
  const [settlementAccountId, setSettlementAccountId] = useState(cashAccounts.find((a) => a.type === 'bank')?.id || cashAccounts[0]?.id || '');
  const [handoverMethod, setHandoverMethod] = useState<PaymentMethod>('cash');
  const [referenceNo, setReferenceNo] = useState('');
  const [status, setStatus] = useState<ServiceStatus>('success');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isWithdrawal = serviceType === 'tarik_tunai';
  const totalCustomerPay = toIntIDR(principalAmount) + toIntIDR(serviceFee);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) {
      onToast('Buka shift kasir terlebih dahulu sebelum mencatat layanan.', 'error');
      return;
    }
    if (!referenceNo.trim()) {
      onToast('Nomor referensi transaksi wajib diisi.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const idempotencyKey = generateIdempotencyKey('srv');
      await defaultServiceAdapter.submit({
        serviceType,
        provider,
        destination,
        principalAmount: toIntIDR(principalAmount),
        referenceNo,
        idempotencyKey,
      });

      const saved = await postServiceTransaction({
        actor: profile,
        shift: activeShift,
        serviceType,
        provider: provider || 'Manual',
        destination: destination || '-',
        customerName: customerName || 'Pelanggan Umum',
        principalAmount: toIntIDR(principalAmount),
        costAmount: toIntIDR(costAmount),
        serviceFee: toIntIDR(serviceFee),
        sourceAccountId: sourceAccountId || cashAccounts[0]?.id,
        settlementAccountId: settlementAccountId || cashAccounts[0]?.id,
        handoverMethod,
        referenceNo,
        status,
        notes,
        idempotencyKey,
        cashAccounts,
        coaList,
      });

      setDestination('');
      setReferenceNo('');
      setNotes('');
      onToast(`Transaksi ${saved.trxNo} berhasil dicatat (${defaultServiceAdapter.mode}).`, 'success');
      onShowServiceReceipt(saved);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan layanan.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (trx: ServiceTransaction, nextStatus: ServiceStatus) => {
    try {
      await updateServiceTransactionStatus({
        actor: profile,
        trx,
        nextStatus,
        notes: nextStatus === 'failed' || nextStatus === 'cancelled' ? `Diubah ke ${nextStatus} oleh ${profile.name}` : 'Selesai dikonfirmasi',
        journals,
        cashAccounts,
        coaList,
      });
      onToast(`Status ${trx.trxNo} diperbarui ke ${nextStatus}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memperbarui status.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Layanan Konter & Tarik Tunai</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Mode pencatatan: MANUAL · Nominal pokok tarik tunai dan transfer tidak diakui sebagai pendapatan, hanya biaya layanan.
          </p>
        </div>
        {!activeShift && (
          <button onClick={onGoToShift} className="px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap">
            Buka Shift Kasir
          </button>
        )}
      </div>

      {/* Service Type Selector */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-slate-100 w-fit max-w-full">
        {SERVICE_TYPES.map((st) => (
          <button
            key={st}
            onClick={() => {
              setServiceType(st);
              if (st === 'tarik_tunai') {
                setProvider('Transfer Bank / QRIS');
                setPrincipalAmount(500000);
                setServiceFee(10000);
                setCostAmount(0);
              } else if (st === 'pulsa') {
                setProvider('Telkomsel');
                setPrincipalAmount(50000);
                setCostAmount(49500);
                setServiceFee(2000);
              } else if (st === 'token_listrik') {
                setProvider('PLN Prabayar');
                setPrincipalAmount(100000);
                setCostAmount(100500);
                setServiceFee(3000);
              } else {
                setCostAmount(0);
              }
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              serviceType === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {SERVICE_TYPE_LABELS[st]}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Input Form */}
        <form onSubmit={handleSubmit} className="xl:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">{SERVICE_TYPE_LABELS[serviceType]}</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isWithdrawal
                ? 'Uang tunai keluar dari Kas Laci sebesar Nominal Pokok. Dana pelanggan masuk ke rekening/QRIS sebesar Pokok + Biaya Jasa.'
                : 'Layanan digital nonfisik tidak mengurangi stok barang fisik.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Provider / Bank</label>
              <input value={provider} onChange={(e) => setProvider(e.target.value)} required className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {serviceType === 'token_listrik' ? 'ID Pelanggan / Meter' : 'Nomor Tujuan / Rek'}
              </label>
              <input value={destination} onChange={(e) => setDestination(e.target.value)} required placeholder="08xx / No. Rek / Meter" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isWithdrawal ? 'Nominal Pokok Tarik Tunai' : 'Nominal Transaksi'}
              </label>
              <input type="number" min={0} value={principalAmount || ''} onChange={(e) => setPrincipalAmount(toIntIDR(e.target.value))} required className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono tabular-nums" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Biaya Layanan / Fee (Pendapatan)</label>
              <input type="number" min={0} value={serviceFee || ''} onChange={(e) => setServiceFee(toIntIDR(e.target.value))} required className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono tabular-nums" />
            </div>
          </div>

          {(serviceType === 'pulsa' || serviceType === 'token_listrik') && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Harga Modal Deposit (Rp)</label>
              <input type="number" min={0} value={costAmount || ''} onChange={(e) => setCostAmount(toIntIDR(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono tabular-nums" />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isWithdrawal ? 'Sumber Uang Keluar' : 'Sumber Dana Deposit'}
              </label>
              <select value={sourceAccountId} onChange={(e) => setSourceAccountId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({formatIDR(a.balance)})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isWithdrawal ? 'Rekening Penerima Transfer' : 'Akun Terima Bayar'}
              </label>
              <select value={settlementAccountId} onChange={(e) => setSettlementAccountId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Metode Penyerahan</label>
              <select value={handoverMethod} onChange={(e) => setHandoverMethod(e.target.value as PaymentMethod)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                <option value="cash">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Status Transaksi</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as ServiceStatus)} className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs">
                <option value="success">Berhasil (Langsung Posted)</option>
                <option value="pending">Pending (Akun Clearing)</option>
                <option value="draft">Draft (Belum Dijurnal)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Nomor Referensi *</label>
              <input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} required placeholder="REF-XXXX" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Nama Pelanggan</label>
              <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Opsional" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />
            </div>
          </div>

          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Catatan tambahan (opsional)" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs" />

          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-600">{isWithdrawal ? 'Pokok (bukan pendapatan)' : 'Nominal pokok'}</span>
              <span className="font-mono">{formatIDR(principalAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Pendapatan biaya layanan</span>
              <span className="font-mono text-teal-700 font-semibold">{formatIDR(serviceFee)}</span>
            </div>
            <div className="flex justify-between pt-1 border-t border-slate-200 font-bold text-slate-900">
              <span>Total Dibayar Pelanggan</span>
              <span className="font-mono">{formatIDR(totalCustomerPay)}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !activeShift}
            className="w-full py-2.5 text-sm font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {submitting ? 'Menyimpan...' : 'Simpan Transaksi Layanan'}
          </button>
        </form>

        {/* Service History */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Riwayat Layanan ({services.length})</h2>
            <span className="text-[11px] text-slate-500">Manual Counter Log</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3">No. Trx</th>
                  <th className="py-2.5 px-3">Jenis / Ref</th>
                  <th className="py-2.5 px-3 text-right">Pokok</th>
                  <th className="py-2.5 px-3 text-right">Fee Jasa</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {services.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">Belum ada transaksi layanan tercatat.</td>
                  </tr>
                ) : (
                  services.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3">
                        <div className="font-mono font-medium text-slate-900">{s.trxNo}</div>
                        <div className="text-[10px] text-slate-500">{formatDateTime(s.createdAt)}</div>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800">{SERVICE_TYPE_LABELS[s.serviceType]}</div>
                        <div className="text-[10px] font-mono text-slate-500">{s.provider} · {s.referenceNo}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">{formatIDR(s.principalAmount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-700">{formatIDR(s.serviceFee)}</td>
                      <td className="py-2.5 px-3">
                        <span className={`text-[11px] font-semibold uppercase ${
                          s.status === 'success' ? 'text-teal-700' :
                          s.status === 'pending' ? 'text-amber-700' :
                          s.status === 'failed' || s.status === 'cancelled' ? 'text-rose-600' : 'text-slate-600'
                        }`}>
                          {s.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-2">
                        <button onClick={() => onShowServiceReceipt(s)} className="inline-flex items-center gap-0.5 text-teal-700 hover:underline">
                          <Receipt className="w-3 h-3" /> Bukti
                        </button>
                        {(s.status === 'pending' || s.status === 'draft') && (
                          <>
                            <button onClick={() => handleStatusChange(s, 'success')} className="text-sky-700 hover:underline">Selesai</button>
                            <button onClick={() => handleStatusChange(s, 'cancelled')} className="text-rose-600 hover:underline">Batal</button>
                          </>
                        )}
                      </td>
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
