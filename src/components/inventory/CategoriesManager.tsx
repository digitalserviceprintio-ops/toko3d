import { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { Category, Product, UserProfile } from '../../types';

interface CategoriesManagerProps {
  profile: UserProfile;
  categories: Category[];
  products: Product[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const DEFAULT_EXAMPLE_CATEGORIES = [
  { name: 'Aksesori HP', code: 'AKS', icon: 'smartphone', description: 'Case, tempered glass, holder, pelindung kamera' },
  { name: 'Charger dan Kabel Data', code: 'CHG', icon: 'cable', description: 'Adaptor fast charging dan kabel data' },
  { name: 'Headset dan Audio', code: 'AUD', icon: 'headphones', description: 'Earphone, TWS, speaker mini' },
  { name: 'Kartu Perdana', code: 'PRD', icon: 'sim', description: 'Perdana seluler & voucher fisik' },
  { name: 'Elektronik', code: 'ELK', icon: 'cpu', description: 'Powerbank, kipas mini, senter LED' },
  { name: 'ATK', code: 'ATK', icon: 'pen', description: 'Alat tulis kantor & perlengkapan cetak' },
  { name: 'Perlengkapan Rumah Tangga', code: 'PRT', icon: 'home', description: 'Kebutuhan harian ringan' },
  { name: 'Produk Lainnya', code: 'LNY', icon: 'box', description: 'Kategori cadangan / serba-serbi' },
];

export default function CategoriesManager({
  profile,
  categories,
  products,
  onToast,
}: CategoriesManagerProps) {
  const isOwner = profile.role === 'owner';
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('box');
  const [active, setActive] = useState(true);

  const countByCat = (catId: string) => products.filter((p) => p.categoryId === catId).length;

  const openCreate = () => {
    setEditing(null);
    setName('');
    setCode('');
    setDescription('');
    setIcon('box');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setCode(cat.code || '');
    setDescription(cat.description || '');
    setIcon(cat.icon || 'box');
    setActive(cat.active !== false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner || !name.trim()) return;
    try {
      const payload = {
        name: name.trim().slice(0, 80),
        code: (code.trim() || name.trim().slice(0, 3)).toUpperCase().slice(0, 24),
        description: description.trim().slice(0, 200),
        icon: icon.trim().slice(0, 40),
        active,
      };
      if (editing) {
        await updateDoc(doc(db, 'categories', editing.id), payload);
        onToast('Kategori diperbarui.', 'success');
      } else {
        await addDoc(collection(db, 'categories'), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        onToast('Kategori baru ditambahkan.', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'categories');
    }
  };

  const handleDelete = async (cat: Category) => {
    if (!isOwner) return;
    const used = countByCat(cat.id);
    if (used > 0) {
      onToast(`Kategori "${cat.name}" masih dipakai ${used} produk dan tidak dapat dihapus.`, 'error');
      return;
    }
    try {
      await deleteDoc(doc(db, 'categories', cat.id));
      onToast(`Kategori "${cat.name}" dihapus.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `categories/${cat.id}`);
    }
  };

  const seedDefaultCategories = async () => {
    if (!isOwner) return;
    let added = 0;
    try {
      for (const c of DEFAULT_EXAMPLE_CATEGORIES) {
        if (categories.some((ex) => ex.name.toLowerCase() === c.name.toLowerCase())) continue;
        await addDoc(collection(db, 'categories'), {
          ...c,
          active: true,
          createdAt: serverTimestamp(),
        });
        added++;
      }
      onToast(added > 0 ? `${added} kategori standar ditambahkan.` : 'Seluruh kategori standar sudah ada.', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'categories');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Kategori Produk</h3>
          <p className="text-[11px] text-slate-500">
            Kategori yang masih dipakai produk tidak dapat dihapus sembarangan.
          </p>
        </div>
        {isOwner && (
          <div className="flex items-center gap-2">
            <button
              onClick={seedDefaultCategories}
              className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Muat Kategori Standar
            </button>
            <button
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Kategori
            </button>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 text-left font-semibold">Kode</th>
                <th className="px-4 py-2.5 text-left font-semibold">Nama Kategori</th>
                <th className="px-4 py-2.5 text-left font-semibold">Deskripsi</th>
                <th className="px-4 py-2.5 text-right font-semibold">Jumlah Produk</th>
                <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                {isOwner && <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Belum ada kategori produk.
                  </td>
                </tr>
              ) : (
                categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-[11px] font-semibold text-slate-700">
                      {cat.code || '-'}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{cat.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{cat.description || '-'}</td>
                    <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                      {countByCat(cat.id)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className={cat.active !== false ? 'text-emerald-700 font-semibold' : 'text-slate-500 font-semibold'}>
                        {cat.active !== false ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    {isOwner && (
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <button
                          onClick={() => openEdit(cat)}
                          className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(cat)}
                          className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form onSubmit={handleSave} className="w-full max-w-md rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {editing ? 'Edit Kategori' : 'Tambah Kategori'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1 rounded hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Nama Kategori *</label>
                <input value={name} onChange={(e) => setName(e.target.value)} required className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Kode Kategori</label>
                  <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="AKS" className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono uppercase" />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Ikon</label>
                  <input value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="box" className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Deskripsi</label>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                <span>Kategori aktif</span>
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
    </div>
  );
}
