import { useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Archive, Edit3, Eye, Plus, RotateCcw, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatDateOnly, formatIDR } from '../../lib/format';
import type { Product, Purchase, Supplier, UserProfile } from '../../types';

interface SuppliersManagerProps {
  profile: UserProfile;
  suppliers: Supplier[];
  purchases: Purchase[];
  products: Product[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function SuppliersManager({
  profile,
  suppliers,
  purchases,
  products,
  onToast,
}: SuppliersManagerProps) {
  const isOwner = profile.role === 'owner';
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [detail, setDetail] = useState<Supplier | null>(null);

  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [active, setActive] = useState(true);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setContact('');
    setPhone('');
    setWhatsapp('');
    setEmail('');
    setAddress('');
    setNotes('');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (s: Supplier) => {
    setEditing(s);
    setName(s.name);
    setContact(s.contact || '');
    setPhone(s.phone || '');
    setWhatsapp(s.whatsapp || '');
    setEmail(s.email || '');
    setAddress(s.address || '');
    setNotes(s.notes || '');
    setActive(s.active !== false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !name.trim()) return;
    try {
      const payload = {
        name: name.trim().slice(0, 120),
        contact: contact.trim().slice(0, 80),
        phone: phone.trim().slice(0, 40),
        whatsapp: whatsapp.trim().slice(0, 40),
        email: email.trim().slice(0, 160),
        address: address.trim().slice(0, 200),
        notes: notes.trim().slice(0, 300),
        active,
      };
      if (editing) {
        await updateDoc(doc(db, 'suppliers', editing.id), payload);
        onToast('Supplier diperbarui.', 'success');
      } else {
        await addDoc(collection(db, 'suppliers'), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        onToast('Supplier baru ditambahkan.', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'suppliers');
    }
  };

  const toggleArchive = async (s: Supplier) => {
    if (!isOwner) return;
    try {
      await updateDoc(doc(db, 'suppliers', s.id), { active: s.active === false });
      onToast(s.active === false ? 'Supplier diaktifkan.' : 'Supplier diarsipkan.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `suppliers/${s.id}`);
    }
  };

  const supplierPurchases = (id: string) =>
    purchases.filter((po) => po.supplierId === id && po.status !== 'cancelled');
  const supplierProducts = (id: string) => products.filter((p) => p.supplierId === id);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Supplier / Pemasok</h3>
          <p className="text-[11px] text-slate-500">
            Kelola kontak pemasok, riwayat pembelian, dan daftar produk yang dipasok.
          </p>
        </div>
        {isOwner && (
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Supplier
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Supplier</th>
                <th className="px-4 py-2.5 text-left font-semibold">Kontak</th>
                <th className="px-4 py-2.5 text-left font-semibold">Telepon / WA</th>
                <th className="px-4 py-2.5 text-right font-semibold">Produk Dipasok</th>
                <th className="px-4 py-2.5 text-right font-semibold">Total Pembelian</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Belum ada data supplier.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => {
                  const pos = supplierPurchases(s.id);
                  const total = pos.reduce((sum, po) => sum + po.totalAmount, 0);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-slate-900">{s.name}</div>
                        <div className="text-[11px] text-slate-500">{s.email || s.address || '-'}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{s.contact || '-'}</td>
                      <td className="px-4 py-2.5 text-slate-700">
                        <div>{s.phone || '-'}</div>
                        {s.whatsapp && <div className="text-[10px] text-emerald-700">WA: {s.whatsapp}</div>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{supplierProducts(s.id).length}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {formatIDR(total)}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={s.active !== false ? 'text-emerald-700 font-semibold' : 'text-slate-500 font-semibold'}>
                          {s.active !== false ? 'Aktif' : 'Arsip'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button onClick={() => setDetail(s)} className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer" title="Detail">
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {isOwner && (
                          <>
                            <button onClick={() => openEdit(s)} className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer" title="Edit">
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button onClick={() => toggleArchive(s)} className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer" title="Arsipkan">
                              {s.active === false ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                            </button>
                          </>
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">{editing ? 'Edit Supplier' : 'Tambah Supplier'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Nama Supplier *</label>
                <input value={name} onChange={(e) => setName(e.target.value)} required className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Kontak</label>
                <input value={contact} onChange={(e) => setContact(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Telepon</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">WhatsApp</label>
                <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Alamat</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Catatan</label>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer sm:col-span-2">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span>Supplier aktif</span>
              </label>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 bg-slate-50">
              <button type="button" onClick={() => setModalOpen(false)} className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium cursor-pointer">
                Batal
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold cursor-pointer">
                Simpan
              </button>
            </div>
          </form>
        </div>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <h3 className="text-sm font-bold text-slate-900">Detail Supplier · {detail.name}</h3>
              <button onClick={() => setDetail(null)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-5 text-xs">
              <div className="grid grid-cols-2 gap-3 text-slate-700">
                <div><span className="text-slate-400 block">Kontak</span>{detail.contact || '-'}</div>
                <div><span className="text-slate-400 block">Telepon / WA</span>{detail.phone || '-'} {detail.whatsapp ? `· ${detail.whatsapp}` : ''}</div>
                <div><span className="text-slate-400 block">Email</span>{detail.email || '-'}</div>
                <div><span className="text-slate-400 block">Alamat</span>{detail.address || '-'}</div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-2">Produk yang Dipasok ({supplierProducts(detail.id).length})</h4>
                {supplierProducts(detail.id).length === 0 ? (
                  <p className="text-slate-500">Belum ada produk yang ditautkan ke supplier ini.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {supplierProducts(detail.id).map((p) => (
                      <div key={p.id} className="px-3 py-2 flex justify-between">
                        <span>{p.name} <span className="text-slate-400 font-mono">({p.sku})</span></span>
                        <span className="font-semibold tabular-nums">Stok: {p.stockQty} {p.unit}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-2">Riwayat Pembelian ({supplierPurchases(detail.id).length})</h4>
                {supplierPurchases(detail.id).length === 0 ? (
                  <p className="text-slate-500">Belum ada transaksi pembelian dari supplier ini.</p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                    {supplierPurchases(detail.id).map((po) => (
                      <div key={po.id} className="px-3 py-2 flex justify-between items-center">
                        <div>
                          <div className="font-semibold font-mono">{po.purchaseNo}</div>
                          <div className="text-[11px] text-slate-500">{po.purchaseDate || formatDateOnly(po.createdAt)} · {po.status}</div>
                        </div>
                        <span className="font-bold tabular-nums">{formatIDR(po.totalAmount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
