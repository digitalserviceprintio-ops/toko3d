import { useRef, useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Download, Printer, RotateCcw, Upload, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_STORE_ID } from '../lib/storeService';
import { toIntIDR } from '../lib/format';
import {
  parseAndValidateBackup,
  restoreMasterDataFromBackup,
  type BackupPayloadPreview,
} from '../lib/backupRestore';
import type { StoreSettings, UserProfile } from '../types';
import PrinterSettingsPanel from './PrinterSettingsPanel';

interface SettingsViewProps {
  profile: UserProfile;
  settings: StoreSettings;
  users: UserProfile[];
  onExportBackup: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function SettingsView({
  profile,
  settings,
  users,
  onExportBackup,
  onToast,
}: SettingsViewProps) {
  const isOwner = profile.role === 'owner';
  const [storeName, setStoreName] = useState(settings.storeName);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [receiptFooter, setReceiptFooter] = useState(settings.receiptFooter);
  const [requireApprovalForVoid, setRequireApprovalForVoid] = useState(settings.requireApprovalForVoid);
  const [requireApprovalForAdjustment, setRequireApprovalForAdjustment] = useState(settings.requireApprovalForAdjustment);
  const [expenseApprovalLimit, setExpenseApprovalLimit] = useState(settings.expenseApprovalLimit);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [restorePreview, setRestorePreview] = useState<BackupPayloadPreview | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreProgress, setRestoreProgress] = useState<{ done: number; total: number } | null>(null);

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const preview = parseAndValidateBackup(text);
      setRestorePreview(preview);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'File backup tidak dapat dibaca.', 'error');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview || !isOwner) return;
    setRestoreBusy(true);
    setRestoreProgress({ done: 0, total: restorePreview.totalRestorable });
    try {
      const res = await restoreMasterDataFromBackup(
        restorePreview,
        profile.uid,
        (done, total) => setRestoreProgress({ done, total }),
      );
      if (res.failed > 0) {
        onToast(
          `Pemulihan selesai: ${res.restored} berhasil, ${res.failed} gagal, ${res.skipped} dilewati.`,
          'error',
        );
      } else {
        onToast(
          `Rollback data selesai (${res.restored} data master dipulihkan).`,
          'success',
        );
      }
      setRestorePreview(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memulihkan data backup.', 'error');
    } finally {
      setRestoreBusy(false);
      setRestoreProgress(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;
    try {
      await updateDoc(doc(db, 'store_settings', DEFAULT_STORE_ID), {
        storeName: storeName.trim().slice(0, 100),
        address: address.trim().slice(0, 240),
        phone: phone.trim().slice(0, 40),
        receiptFooter: receiptFooter.trim().slice(0, 200),
        requireApprovalForVoid,
        requireApprovalForAdjustment,
        expenseApprovalLimit: toIntIDR(expenseApprovalLimit),
        updatedAt: serverTimestamp(),
      });
      onToast('Pengaturan toko disimpan.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `store_settings/${DEFAULT_STORE_ID}`);
    }
  };

  const toggleUserRole = async (u: UserProfile) => {
    if (!isOwner || u.uid === profile.uid) return;
    try {
      await updateDoc(doc(db, 'users', u.uid), {
        role: u.role === 'owner' ? 'kasir' : 'owner',
        updatedAt: serverTimestamp(),
      });
      onToast(`Peran ${u.name} diperbarui.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${u.uid}`);
    }
  };

  if (!isOwner) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
        Hanya Owner yang dapat mengakses pengaturan toko dan hak akses pengguna.
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Pengaturan Toko</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Atur identitas nota, aturan persetujuan, hak akses akun, serta cadangan dan pemulihan data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleSelectRestoreFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Backup JSON
          </button>
          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Rollback / Pulihkan
          </button>
        </div>
      </div>

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Nama Toko / Konter</label>
            <input value={storeName} onChange={(e) => setStoreName(e.target.value)} required className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Telepon / WhatsApp</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Alamat Lengkap</label>
            <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Catatan Kaki Nota Thermal</label>
            <input value={receiptFooter} onChange={(e) => setReceiptFooter(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">Batas Pengeluaran Tanpa Persetujuan (Rp)</label>
            <input type="number" min={0} value={expenseApprovalLimit} onChange={(e) => setExpenseApprovalLimit(toIntIDR(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono" />
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={requireApprovalForVoid} onChange={(e) => setRequireApprovalForVoid(e.target.checked)} className="rounded border-slate-300" />
            <span>Wajibkan persetujuan Owner untuk void / retur transaksi</span>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={requireApprovalForAdjustment} onChange={(e) => setRequireApprovalForAdjustment(e.target.checked)} className="rounded border-slate-300" />
            <span>Wajibkan persetujuan Owner untuk koreksi stok & penyesuaian saldo</span>
          </label>
        </div>

        <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800">
          Simpan Pengaturan
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <Printer className="w-4 h-4 text-teal-700" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Printer Struk</h2>
            <p className="text-[11px] text-slate-500">
              Pilih printer thermal, ukuran kertas (58mm / 80mm / A4), jumlah rangkap, dan pengaturan cetak setelah bayar.
            </p>
          </div>
        </div>
        <PrinterSettingsPanel
          onTestPrint={() => onToast('Buka Riwayat Nota lalu klik Nota untuk tes cetak struk.', 'success')}
          onToast={onToast}
        />
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Pengguna & Hak Akses ({users.length})</h2>
        </div>
        <div className="divide-y divide-slate-100">
          {users.map((u) => (
            <div key={u.uid} className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 truncate">{u.name}</div>
                <div className="text-slate-500 truncate">{u.email}</div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="uppercase font-medium text-slate-700">
                  {u.role === 'owner' ? 'Admin (Owner)' : 'Kasir'}
                </span>
                {u.uid !== profile.uid && (
                  <button onClick={() => toggleUserRole(u)} className="text-teal-700 hover:underline cursor-pointer">
                    Ubah ke {u.role === 'owner' ? 'Kasir' : 'Admin'}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {restorePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-backup-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !restoreBusy) setRestorePreview(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-amber-50/70 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 id="restore-backup-title" className="text-sm font-bold text-slate-900 truncate">
                    Konfirmasi Rollback Data Backup
                  </h2>
                  <p className="text-[11px] text-slate-600 truncate">
                    Tanggal backup: {restorePreview.exportedAt.slice(0, 19).replace('T', ' ')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={restoreBusy}
                onClick={() => setRestorePreview(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 disabled:opacity-40 cursor-pointer shrink-0"
                aria-label="Tutup dialog rollback"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-700">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="font-semibold text-slate-900">
                  Data master yang akan dipulihkan ({restorePreview.totalRestorable} item):
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] tabular-nums">
                  <span>Pengaturan Toko: {restorePreview.storeSettings ? 1 : 0}</span>
                  <span>Kategori: {restorePreview.categories.length}</span>
                  <span>Produk: {restorePreview.products.length}</span>
                  <span>Supplier: {restorePreview.suppliers.length}</span>
                  <span>Lokasi Stok: {restorePreview.stockLocations.length}</span>
                  <span>Rekening Kas: {restorePreview.cashAccounts.length}</span>
                  <span>Akun COA: {restorePreview.chartOfAccounts.length}</span>
                </div>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed">
                Riwayat transaksi keuangan (penjualan, layanan, jurnal, mutasi stok, audit log) tetap
                terjaga utuh di database dan tidak ditimpa. Disarankan unduh backup kondisi saat ini
                sebelum melanjutkan.
              </p>

              {restoreProgress && (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] font-semibold text-teal-800 tabular-nums">
                    <span>Memulihkan data...</span>
                    <span>
                      {restoreProgress.done}/{restoreProgress.total}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-teal-700 transition-all"
                      style={{
                        width: `${Math.round(
                          (restoreProgress.done / Math.max(1, restoreProgress.total)) * 100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={restoreBusy}
                  onClick={onExportBackup}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Backup Saat Ini Dulu
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={restoreBusy}
                    onClick={() => setRestorePreview(null)}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={restoreBusy}
                    onClick={handleConfirmRestore}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {restoreBusy ? 'Memulihkan...' : 'Pulihkan Sekarang'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
