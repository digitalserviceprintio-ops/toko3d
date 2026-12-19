import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  Layers,
  PackageX,
  ShoppingCart,
  TrendingUp,
} from 'lucide-react';
import type {
  InventoryMovement,
  NavRoute,
  Product,
  Purchase,
  Sale,
} from '../../types';
import { formatCompactIDR, formatIDR } from '../../lib/format';
import { calcRestockQty, getStockStatus } from '../../lib/inventoryUtils';

interface InventoryDashboardProps {
  products: Product[];
  purchases: Purchase[];
  movements: InventoryMovement[];
  sales: Sale[];
  onNavigate: (route: NavRoute) => void;
  onStartRestockDraft: (product: Product) => void;
}

const CHART_COLORS = ['#0f766e', '#0284c7', '#6366f1', '#d97706', '#059669', '#64748b'];

export default function InventoryDashboard({
  products,
  purchases,
  movements,
  sales,
  onNavigate,
  onStartRestockDraft,
}: InventoryDashboardProps) {
  const physicalProducts = useMemo(
    () => products.filter((p) => p.active && p.isPhysical !== false),
    [products],
  );

  const metrics = useMemo(() => {
    const totalTypes = physicalProducts.length;
    const totalQty = physicalProducts.reduce((s, p) => s + p.stockQty, 0);
    const totalValue = physicalProducts.reduce((s, p) => s + p.stockQty * p.avgCost, 0);
    const lowProducts = physicalProducts.filter((p) => getStockStatus(p) === 'low');
    const outProducts = physicalProducts.filter((p) => getStockStatus(p) === 'out');

    const currentMonth = new Date().toISOString().slice(0, 7);
    const monthPurchaseTotal = purchases
      .filter((po) => {
        if (po.status === 'cancelled') return false;
        const d = po.purchaseDate || (po.createdAt?.toDate ? po.createdAt.toDate().toISOString() : '');
        return d.slice(0, 7) === currentMonth;
      })
      .reduce((s, po) => s + po.totalAmount, 0);

    const soldMap = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const sale of sales) {
      if (sale.status === 'voided' || sale.status === 'returned') continue;
      for (const item of sale.items) {
        const curr = soldMap.get(item.productId) ?? { name: item.name, qty: 0, revenue: 0 };
        curr.qty += item.qty;
        curr.revenue += item.subtotal;
        soldMap.set(item.productId, curr);
      }
    }
    const topSelling = Array.from(soldMap.values()).sort((a, b) => b.qty - a.qty);
    const highestStock = [...physicalProducts].sort((a, b) => b.stockQty - a.stockQty)[0] ?? null;

    return {
      totalTypes,
      totalQty,
      totalValue,
      lowProducts,
      outProducts,
      monthPurchaseTotal,
      topSelling,
      highestStock,
    };
  }, [physicalProducts, purchases, sales]);

  const movementChartData = useMemo(() => {
    const buckets = new Map<string, { date: string; masuk: number; keluar: number }>();
    const today = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      buckets.set(key, {
        date: d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }),
        masuk: 0,
        keluar: 0,
      });
    }
    for (const m of movements) {
      if (m.type === 'TRANSFER_IN' || m.type === 'TRANSFER_OUT') continue;
      const d = m.createdAt?.toDate ? m.createdAt.toDate().toISOString().slice(0, 10) : '';
      const b = buckets.get(d);
      if (!b) continue;
      if (m.qtyDelta > 0) b.masuk += m.qtyDelta;
      else b.keluar += Math.abs(m.qtyDelta);
    }
    return Array.from(buckets.values());
  }, [movements]);

  const categoryValueData = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of physicalProducts) {
      map.set(p.categoryName, (map.get(p.categoryName) ?? 0) + p.stockQty * p.avgCost);
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .filter((x) => x.value > 0)
      .sort((a, b) => b.value - a.value);
  }, [physicalProducts]);

  const monthlyPurchaseData = useMemo(() => {
    const map = new Map<string, number>();
    for (const po of purchases) {
      if (po.status === 'cancelled') continue;
      const key = (po.purchaseDate || (po.createdAt?.toDate ? po.createdAt.toDate().toISOString() : '')).slice(0, 7);
      if (!key) continue;
      map.set(key, (map.get(key) ?? 0) + po.totalAmount);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([month, total]) => ({ month, total }));
  }, [purchases]);

  const urgentRestock = useMemo(
    () =>
      [...metrics.outProducts, ...metrics.lowProducts]
        .sort((a, b) => a.stockQty - b.stockQty)
        .slice(0, 8),
    [metrics.outProducts, metrics.lowProducts],
  );

  return (
    <div className="space-y-5">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Jenis Produk</span>
            <Boxes className="w-4 h-4 text-teal-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalTypes}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Produk fisik aktif di toko
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Total Kuantitas Stok</span>
            <Layers className="w-4 h-4 text-sky-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {metrics.totalQty.toLocaleString('id-ID')}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Akumulasi seluruh lokasi
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Nilai Persediaan (HPP)</span>
            <TrendingUp className="w-4 h-4 text-emerald-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatIDR(metrics.totalValue)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Dihitung dengan rata-rata bergerak
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Pembelian Bulan Ini</span>
            <ShoppingCart className="w-4 h-4 text-indigo-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
            {formatIDR(metrics.monthPurchaseTotal)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Tidak termasuk PO dibatalkan
          </div>
        </div>

        <button
          onClick={() => onNavigate('inv_min_stock')}
          className="text-left rounded-xl border border-amber-200 bg-amber-50/40 p-4 hover:bg-amber-50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-amber-800">
            <span>Stok Menipis</span>
            <AlertTriangle className="w-4 h-4 text-amber-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-900 tabular-nums">
            {metrics.lowProducts.length}
          </div>
          <div className="mt-1 text-[11px] text-amber-700">
            Klik untuk lihat daftar restock
          </div>
        </button>

        <button
          onClick={() => onNavigate('inv_min_stock')}
          className="text-left rounded-xl border border-red-200 bg-red-50/40 p-4 hover:bg-red-50 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-red-800">
            <span>Produk Habis</span>
            <PackageX className="w-4 h-4 text-red-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-red-900 tabular-nums">
            {metrics.outProducts.length}
          </div>
          <div className="mt-1 text-[11px] text-red-700">
            Perlu pembelian segera
          </div>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Produk Terlaris</span>
            <ArrowUpRight className="w-4 h-4 text-teal-700" />
          </div>
          <div className="mt-2 text-sm font-bold text-slate-900 truncate">
            {metrics.topSelling[0]?.name || 'Belum ada penjualan'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {metrics.topSelling[0] ? `${metrics.topSelling[0].qty} unit terjual` : 'Menunggu transaksi POS'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Stok Terbanyak</span>
            <ArrowDownRight className="w-4 h-4 text-slate-600" />
          </div>
          <div className="mt-2 text-sm font-bold text-slate-900 truncate">
            {metrics.highestStock?.name || 'Belum ada produk'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {metrics.highestStock
              ? `${metrics.highestStock.stockQty.toLocaleString('id-ID')} ${metrics.highestStock.unit}`
              : '-'}
          </div>
        </div>
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Pergerakan Stok 7 Hari</h3>
              <p className="text-[11px] text-slate-500">Perbandingan stok masuk dan stok keluar (unit)</p>
            </div>
          </div>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={movementChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="masuk" name="Stok Masuk" fill="#0f766e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="keluar" name="Stok Keluar" fill="#d97706" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-900">Nilai Persediaan per Kategori</h3>
            <p className="text-[11px] text-slate-500">Berdasarkan HPP rata-rata bergerak</p>
          </div>
          {categoryValueData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              Belum ada nilai persediaan fisik.
            </div>
          ) : (
            <div className="h-60 grid grid-cols-1 sm:grid-cols-2 items-center gap-2">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryValueData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={45}
                    outerRadius={78}
                    paddingAngle={2}
                  >
                    {categoryValueData.map((_, idx) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: unknown) => formatIDR(Number(val))} />
                </PieChart>
              </ResponsiveContainer>
              <div className="space-y-1.5 text-xs overflow-y-auto max-h-52 pr-1">
                {categoryValueData.map((row, idx) => (
                  <div key={row.name} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="truncate text-slate-700">{row.name}</span>
                    </span>
                    <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                      {formatCompactIDR(row.value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-900">Produk Paling Banyak Terjual</h3>
            <p className="text-[11px] text-slate-500">Top 6 dari transaksi POS tersimpan</p>
          </div>
          {metrics.topSelling.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-slate-500">
              Belum ada data penjualan produk.
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.topSelling.slice(0, 6)} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="qty" name="Qty Terjual" fill="#0284c7" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3">
            <h3 className="text-sm font-bold text-slate-900">Riwayat Pembelian Bulanan</h3>
            <p className="text-[11px] text-slate-500">Total nilai PO aktif per bulan</p>
          </div>
          {monthlyPurchaseData.length === 0 ? (
            <div className="h-52 flex items-center justify-center text-xs text-slate-500">
              Belum ada riwayat pembelian.
            </div>
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyPurchaseData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tickFormatter={(v) => formatCompactIDR(Number(v))} tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: unknown) => formatIDR(Number(val))} />
                  <Bar dataKey="total" name="Nilai Pembelian" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Urgent Restock Notifications */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Notifikasi Produk Perlu Dibeli Ulang</h3>
            <p className="text-[11px] text-slate-500">
              Produk dengan stok tersedia kurang dari atau sama dengan batas minimum
            </p>
          </div>
          <button
            onClick={() => onNavigate('inv_min_stock')}
            className="text-xs font-semibold text-teal-700 hover:text-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Lihat Semua
          </button>
        </div>
        {urgentRestock.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Seluruh stok produk fisik berada di atas batas minimum.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 text-left font-semibold">Produk</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Kategori</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Stok</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Min.</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Rekomendasi Beli</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {urgentRestock.map((p) => {
                  const status = getStockStatus(p);
                  const rec = calcRestockQty(p.stockQty, p.minStock);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        <div>{p.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{p.categoryName}</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {p.stockQty} {p.unit}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500 tabular-nums">{p.minStock}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-teal-800 tabular-nums">
                        +{rec} {p.unit}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`text-[11px] font-semibold ${
                            status === 'out' ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {status === 'out' ? 'Habis' : 'Menipis'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => onStartRestockDraft(p)}
                          className="px-2.5 py-1 rounded-md border border-teal-200 text-teal-800 hover:bg-teal-50 font-semibold whitespace-nowrap cursor-pointer"
                        >
                          Draft PO
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
