import { useMemo, useRef, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  Archive,
  Database,
  Download,
  Edit3,
  Eye,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { exportRowsToCsv, formatIDR, toIntIDR } from '../../lib/format';
import { deleteUnusedProduct } from '../../lib/inventoryService';
import { seedSampleCatalog50 } from '../../lib/storeService';
import {
  calcMargin,
  compressImageToDataUrl,
  generateBarcodeValue,
  getLocationQty,
  getStockStatus,
  getStockStatusLabel,
  parseCsvLine,
  validateProductInput,
} from '../../lib/inventoryUtils';
import type {
  Category,
  ChartOfAccount,
  InventoryMovement,
  Product,
  Purchase,
  Sale,
  StockLocation,
  Supplier,
  UserProfile,
} from '../../types';

interface ProductsManagerProps {
  profile: UserProfile;
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  locations: StockLocation[];
  sales: Sale[];
  purchases: Purchase[];
  movements: InventoryMovement[];
  coaList: ChartOfAccount[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const PAGE_SIZE = 10;

export default function ProductsManager({
  profile,
  products,
  categories,
  suppliers,
  locations,
  sales,
  purchases,
  movements,
  coaList,
  onToast,
}: ProductsManagerProps) {
  const isOwner = profile.role === 'owner';
  const fileImportRef = useRef<HTMLInputElement | null>(null);

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'safe' | 'low' | 'out' | 'archived'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'price_asc' | 'price_desc' | 'stock_asc' | 'stock_desc'>('name');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [detailTarget, setDetailTarget] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  // Form fields
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [avgCost, setAvgCost] = useState(0);
  const [sellPrice, setSellPrice] = useState(0);
  const [minStock, setMinStock] = useState(5);
  const [supplierId, setSupplierId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [isPhysical, setIsPhysical] = useState(true);
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [seeding50, setSeeding50] = useState(false);

  const usedProductIds = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) for (const i of s.items) set.add(i.productId);
    for (const po of purchases) for (const i of po.items) set.add(i.productId);
    for (const m of movements) set.add(m.productId);
    return set;
  }, [sales, purchases, movements]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = products.filter((p) => {
      if (statusFilter === 'archived') {
        if (p.active) return false;
      } else {
        if (!p.active) return false;
        if (statusFilter !== 'all' && getStockStatus(p) !== statusFilter) return false;
      }
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q)
      );
    });
    list.sort((a, b) => {
      if (sortBy === 'price_asc') return a.sellPrice - b.sellPrice;
      if (sortBy === 'price_desc') return b.sellPrice - a.sellPrice;
      if (sortBy === 'stock_asc') return a.stockQty - b.stockQty;
      if (sortBy === 'stock_desc') return b.stockQty - a.stockQty;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [products, search, catFilter, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openCreate = () => {
    setEditing(null);
    setSku('');
    setBarcode('');
    setName('');
    setDescription('');
    setImageUrl('');
    setCategoryId(categories[0]?.id ?? '');
    setBrand('');
    setUnit('pcs');
    setAvgCost(0);
    setSellPrice(0);
    setMinStock(5);
    setSupplierId(suppliers[0]?.id ?? '');
    setLocationId(locations[0]?.id ?? '');
    setIsPhysical(true);
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setSku(p.sku);
    setBarcode(p.barcode || '');
    setName(p.name);
    setDescription(p.description || '');
    setImageUrl(p.imageUrl || '');
    setCategoryId(p.categoryId);
    setBrand(p.brand || '');
    setUnit(p.unit);
    setAvgCost(p.avgCost);
    setSellPrice(p.sellPrice);
    setMinStock(p.minStock);
    setSupplierId(p.supplierId || '');
    setLocationId(p.locationId || '');
    setIsPhysical(p.isPhysical !== false);
    setActive(p.active);
    setModalOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setImageUrl(compressed);
      onToast('Foto produk dikompres dan siap disimpan.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses foto.', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOwner) return;

    const check = validateProductInput(
      { sku, barcode, name, categoryId, unit, sellPrice, avgCost, minStock },
      products,
      editing?.id,
    );
    if (!check.valid) {
      onToast(check.error || 'Input produk belum valid.', 'error');
      return;
    }

    const cat = categories.find((c) => c.id === categoryId);
    const sup = suppliers.find((s) => s.id === supplierId);
    const loc = locations.find((l) => l.id === locationId);

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        sku: sku.trim(),
        ...(barcode.trim() ? { barcode: barcode.trim() } : {}),
        name: name.trim().slice(0, 120),
        ...(description.trim() ? { description: description.trim().slice(0, 400) } : {}),
        ...(imageUrl.trim() ? { imageUrl: imageUrl.trim() } : {}),
        categoryId,
        categoryName: cat?.name ?? 'Umum',
        ...(brand.trim() ? { brand: brand.trim().slice(0, 80) } : {}),
        unit: unit.trim().slice(0, 24),
        avgCost: toIntIDR(avgCost),
        purchasePrice: toIntIDR(avgCost),
        sellPrice: toIntIDR(sellPrice),
        minStock: Math.max(0, Math.round(minStock)),
        isPhysical,
        ...(sup ? { supplierId: sup.id, supplierName: sup.name } : {}),
        ...(loc ? { locationId: loc.id, locationName: loc.name } : {}),
        active,
        updatedAt: serverTimestamp(),
      };

      if (editing) {
        await updateDoc(doc(db, 'products', editing.id), payload);
        onToast(`Produk "${name.trim()}" diperbarui.`, 'success');
      } else {
        await addDoc(collection(db, 'products'), {
          ...payload,
          stockQty: 0,
          locationStocks: loc ? { [loc.id]: 0 } : {},
          createdAt: serverTimestamp(),
        });
        onToast(`Produk "${name.trim()}" ditambahkan. Gunakan Pembelian / Stok Masuk untuk mengisi stok awal.`, 'success');
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'products');
    } finally {
      setSaving(false);
    }
  };

  const toggleArchive = async (p: Product) => {
    if (!isOwner) return;
    try {
      await updateDoc(doc(db, 'products', p.id), {
        active: !p.active,
        updatedAt: serverTimestamp(),
      });
      onToast(
        p.active ? `Produk "${p.name}" diarsipkan.` : `Produk "${p.name}" diaktifkan kembali.`,
        'success',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${p.id}`);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    if (usedProductIds.has(deleteTarget.id)) {
      onToast('Produk sudah pernah dipakai dalam transaksi. Silakan arsipkan saja.', 'error');
      setDeleteTarget(null);
      return;
    }
    try {
      await deleteUnusedProduct(profile, deleteTarget.id);
      onToast(`Produk "${deleteTarget.name}" dihapus permanen.`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menghapus produk.', 'error');
    }
  };

  const handleExportCsv = () => {
    exportRowsToCsv(
      `produk-${new Date().toISOString().slice(0, 10)}.csv`,
      ['SKU', 'Barcode', 'Nama', 'Kategori', 'Merek', 'Satuan', 'HPP', 'Harga Jual', 'Stok', 'Min Stok', 'Supplier', 'Lokasi', 'Status'],
      filtered.map((p) => [
        p.sku,
        p.barcode || '',
        p.name,
        p.categoryName,
        p.brand || '',
        p.unit,
        p.avgCost,
        p.sellPrice,
        p.stockQty,
        p.minStock,
        p.supplierName || '',
        p.locationName || '',
        p.active ? 'Aktif' : 'Arsip',
      ]),
    );
    onToast('Daftar produk diekspor ke CSV.', 'success');
  };

  const handleImportCsv = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isOwner) return;
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        onToast('File CSV kosong atau tidak memiliki baris data.', 'error');
        return;
      }
      let imported = 0;
      let skipped = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i]);
        const [csvSku, csvBarcode, csvName, csvCat, csvBrand, csvUnit, csvCost, csvPrice, , csvMin] = cols;
        if (!csvSku || !csvName) {
          skipped++;
          continue;
        }
        const cleanedSku = csvSku.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
        if (!cleanedSku || products.some((p) => p.sku.toLowerCase() === cleanedSku.toLowerCase())) {
          skipped++;
          continue;
        }
        const cat = categories.find((c) => c.name.toLowerCase() === (csvCat || '').toLowerCase()) ?? categories[0];
        if (!cat) {
          skipped++;
          continue;
        }
        await addDoc(collection(db, 'products'), {
          sku: cleanedSku,
          ...(csvBarcode ? { barcode: csvBarcode.slice(0, 48) } : {}),
          name: csvName.slice(0, 120),
          categoryId: cat.id,
          categoryName: cat.name,
          ...(csvBrand ? { brand: csvBrand.slice(0, 80) } : {}),
          unit: (csvUnit || 'pcs').slice(0, 24),
          avgCost: Math.max(0, toIntIDR(csvCost || 0)),
          purchasePrice: Math.max(0, toIntIDR(csvCost || 0)),
          sellPrice: Math.max(1, toIntIDR(csvPrice || 1)),
          stockQty: 0,
          minStock: Math.max(0, Math.round(Number(csvMin || 5))),
          locationStocks: {},
          isPhysical: true,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        imported++;
      }
      onToast(`Import CSV selesai: ${imported} ditambah, ${skipped} dilewati.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengimpor CSV.', 'error');
    } finally {
      if (fileImportRef.current) fileImportRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama, SKU, barcode, merek..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-teal-600/30"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            {isOwner && (
              <>
                <input
                  ref={fileImportRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleImportCsv}
                  className="hidden"
                />
                <button
                  onClick={() => fileImportRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import CSV
                </button>
                {products.length < 50 && (
                  <button
                    disabled={seeding50}
                    onClick={async () => {
                      setSeeding50(true);
                      try {
                        const res = await seedSampleCatalog50(profile, products, categories, coaList);
                        if (res.addedCount > 0) {
                          onToast(
                            `${res.addedCount} produk sample ditambahkan ke katalog (${res.skippedCount} sudah ada).`,
                            'success',
                          );
                        } else {
                          onToast('Semua 50 produk sample sudah ada di katalog.', 'success');
                        }
                      } catch (err) {
                        onToast(
                          err instanceof Error ? err.message : 'Gagal memuat 50 produk sample.',
                          'error',
                        );
                      } finally {
                        setSeeding50(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5" />
                    {seeding50 ? 'Memuat...' : 'Muat 50 Produk Sample'}
                  </button>
                )}
                <button
                  onClick={openCreate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Produk
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
          >
            <option value="all">Semua Kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as typeof statusFilter);
              setPage(1);
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
          >
            <option value="all">Semua Status Aktif</option>
            <option value="safe">Stok Aman</option>
            <option value="low">Stok Menipis</option>
            <option value="out">Stok Habis</option>
            <option value="archived">Diarsipkan</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
          >
            <option value="name">Urutkan: Nama A–Z</option>
            <option value="price_asc">Harga Termurah</option>
            <option value="price_desc">Harga Termahal</option>
            <option value="stock_asc">Stok Terkecil</option>
            <option value="stock_desc">Stok Terbanyak</option>
          </select>

          <span className="ml-auto text-slate-500 tabular-nums">
            {filtered.length} produk ditemukan
          </span>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3.5 py-2.5 text-left font-semibold">Produk</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">SKU / Barcode</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Kategori</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">HPP</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Harga Jual</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Margin</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Stok</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Lokasi</th>
                <th className="px-3.5 py-2.5 text-left font-semibold">Status</th>
                <th className="px-3.5 py-2.5 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageItems.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                    Tidak ada produk yang cocok dengan filter saat ini.
                  </td>
                </tr>
              ) : (
                pageItems.map((p) => {
                  const status = getStockStatus(p);
                  const margin = calcMargin(p.sellPrice, p.avgCost);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          {p.imageUrl ? (
                            <img
                              src={p.imageUrl}
                              alt={p.name}
                              className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center text-[10px] font-bold shrink-0">
                              {p.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate max-w-[180px]">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {p.brand || '-'} · {p.unit}
                              {p.isPhysical === false ? ' · Nonfisik' : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px]">
                        <div className="text-slate-900">{p.sku}</div>
                        <div className="text-slate-400">{p.barcode || '-'}</div>
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-700">{p.categoryName}</td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-700">
                        {formatIDR(p.avgCost)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums font-semibold text-slate-900">
                        {formatIDR(p.sellPrice)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums">
                        <div className="text-emerald-700 font-medium">{margin.percent}%</div>
                        <div className="text-[10px] text-slate-400">{formatIDR(margin.amount)}</div>
                      </td>
                      <td className="px-3.5 py-2.5 text-right tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {p.isPhysical === false ? '∞' : p.stockQty}
                        </div>
                        <div className="text-[10px] text-slate-400">min {p.minStock}</div>
                      </td>
                      <td className="px-3.5 py-2.5 text-slate-600">
                        <div>{p.locationName || 'Belum diatur'}</div>
                        <div className="text-[10px] text-slate-400">{p.supplierName || '-'}</div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        {!p.active ? (
                          <span className="text-[11px] font-semibold text-slate-500">Arsip</span>
                        ) : (
                          <span
                            className={`text-[11px] font-semibold ${
                              status === 'out'
                                ? 'text-red-700'
                                : status === 'low'
                                  ? 'text-amber-700'
                                  : 'text-emerald-700'
                            }`}
                          >
                            {getStockStatusLabel(status)}
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => setDetailTarget(p)}
                            className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="Detail"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {isOwner && (
                            <>
                              <button
                                onClick={() => openEdit(p)}
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                                title="Edit"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => toggleArchive(p)}
                                className="p-1.5 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
                                title={p.active ? 'Arsipkan' : 'Aktifkan'}
                              >
                                {p.active ? <Archive className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                onClick={() => setDeleteTarget(p)}
                                className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                                title="Hapus"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Halaman {safePage} dari {totalPages}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
            >
              Sebelumnya
            </button>
            <button
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1 rounded border border-slate-200 disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
            >
              Berikutnya
            </button>
          </div>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between sticky top-0 bg-white">
              <h3 className="text-sm font-bold text-slate-900">
                {editing ? `Edit Produk · ${editing.sku}` : 'Tambah Produk Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">SKU / Kode Produk *</label>
                <input
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  required
                  placeholder="KBL-TC-01"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Barcode</label>
                <div className="flex gap-1.5">
                  <input
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="Opsional (unik)"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setBarcode(generateBarcodeValue(sku || 'PRD'))}
                    className="px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 font-medium whitespace-nowrap cursor-pointer"
                  >
                    Generate
                  </button>
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Nama Produk *</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  placeholder="Kabel Data Type-C Fast Charging 65W"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Kategori *</label>
                <select
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">Pilih kategori</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Merek</label>
                <input
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="Baseus / Robot / Anker"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Satuan *</label>
                <input
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  required
                  placeholder="pcs / box / pack"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Stok Minimum *</label>
                <input
                  type="number"
                  min={0}
                  value={minStock}
                  onChange={(e) => setMinStock(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Harga Beli / HPP (Rp) *</label>
                <input
                  type="number"
                  min={0}
                  value={avgCost}
                  onChange={(e) => setAvgCost(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Harga Jual (Rp) *</label>
                <input
                  type="number"
                  min={0}
                  value={sellPrice}
                  onChange={(e) => setSellPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Supplier Utama</label>
                <select
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Tidak ditentukan --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Lokasi Rak / Gudang</label>
                <select
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">-- Tidak ditentukan --</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.code})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Foto Produk (Upload / URL)</label>
                <div className="flex items-center gap-2">
                  <input
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="URL gambar https://... atau upload file"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <label className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer whitespace-nowrap font-medium">
                    Upload Foto
                    <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                  </label>
                </div>
                <p className="mt-1 text-[10px] text-slate-500">
                  Ukuran foto akan diperkecil supaya halaman tetap ringan.
                </p>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Deskripsi</label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>
              <div className="flex items-center gap-5 sm:col-span-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPhysical}
                    onChange={(e) => setIsPhysical(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Barang fisik (mengurangi stok saat dijual)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Produk aktif</span>
                </label>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex items-center justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-teal-700 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Menyimpan...' : 'Simpan Produk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail Modal */}
      {detailTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Detail Produk</h3>
              <button onClick={() => setDetailTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="flex gap-3.5">
                {detailTarget.imageUrl ? (
                  <img
                    src={detailTarget.imageUrl}
                    alt={detailTarget.name}
                    className="w-20 h-20 rounded-xl object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 font-bold text-lg shrink-0">
                    {detailTarget.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="space-y-1">
                  <div className="text-base font-bold text-slate-900">{detailTarget.name}</div>
                  <div className="text-slate-500 font-mono">
                    {detailTarget.sku} · {detailTarget.barcode || 'Tanpa barcode'}
                  </div>
                  <div className="text-slate-600">
                    {detailTarget.categoryName} · {detailTarget.brand || '-'} · {detailTarget.unit}
                  </div>
                </div>
              </div>
              {detailTarget.description && (
                <p className="text-slate-600 leading-relaxed">{detailTarget.description}</p>
              )}
              <div className="grid grid-cols-2 gap-3 border-t border-b border-slate-100 py-3">
                <div>
                  <div className="text-slate-500">HPP Rata-rata</div>
                  <div className="font-bold text-slate-900 tabular-nums">{formatIDR(detailTarget.avgCost)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Harga Jual</div>
                  <div className="font-bold text-slate-900 tabular-nums">{formatIDR(detailTarget.sellPrice)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Total Stok Toko</div>
                  <div className="font-bold text-slate-900 tabular-nums">
                    {detailTarget.stockQty} {detailTarget.unit}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Stok Minimum</div>
                  <div className="font-bold text-slate-900 tabular-nums">
                    {detailTarget.minStock} {detailTarget.unit}
                  </div>
                </div>
              </div>
              <div>
                <div className="font-semibold text-slate-900 mb-2">Sebaran Stok per Lokasi</div>
                <div className="space-y-1.5">
                  {locations.map((loc) => (
                    <div key={loc.id} className="flex items-center justify-between text-slate-600">
                      <span>{loc.name}</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {getLocationQty(detailTarget, loc.id)} {detailTarget.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Hapus Produk?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {usedProductIds.has(deleteTarget.id)
                ? `Produk "${deleteTarget.name}" sudah pernah tercatat dalam transaksi atau mutasi stok sehingga tidak dapat dihapus permanen. Gunakan fitur Arsipkan.`
                : `Produk "${deleteTarget.name}" belum pernah digunakan dalam transaksi dan akan dihapus permanen.`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium cursor-pointer"
              >
                Tutup
              </button>
              {usedProductIds.has(deleteTarget.id) ? (
                <button
                  onClick={async () => {
                    await toggleArchive(deleteTarget);
                    setDeleteTarget(null);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Arsipkan Saja
                </button>
              ) : (
                <button
                  onClick={handleDeleteConfirm}
                  className="px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                >
                  Hapus Permanen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
