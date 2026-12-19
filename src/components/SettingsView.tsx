import { useState } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Download, Printer } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_STORE_ID } from '../lib/storeService';
import { toIntIDR } from '../lib/format';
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
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Pengaturan Toko & Backup</h1>
          <p className="text-xs text-slate-500 mt-0.5">Identitas nota, kebijakan persetujuan owner, peran pengguna, dan ekspor cadangan JSON.</p>
        </div>
        <button
          onClick={onExportBackup}
          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" /> Backup JSON
        </button>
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
            <h2 className="text-sm font-semibold text-slate-900">Pengaturan Printer Struk</h2>
            <p className="text-[11px] text-slate-500">
              Atur perangkat printer thermal, ukuran kertas (58mm / 80mm / A4), jumlah salinan, dan cetak otomatis setelah pembayaran.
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
            <div key={u.uid} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold text-slate-900">{u.name}</div>
                <div className="text-slate-500">{u.email}</div>
              </div>
              <div className="flex items-center gap-3">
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
    </div>
  );
}
