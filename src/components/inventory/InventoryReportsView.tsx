import { useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { exportRowsToCsv, formatDateOnly, formatDateTime, formatIDR } from '../../lib/format';
import { calcMargin, getStockStatus, getStockStatusLabel } from '../../lib/inventoryUtils';
import type {
  Category,
  InventoryMovement,
  Product,
  Purchase,
  Sale,
  StockOpname,
  Supplier,
} from '../../types';

interface InventoryReportsViewProps {
  products: Product[];
  categories: Category[];
  suppliers: Supplier[];
  purchases: Purchase[];
  movements: InventoryMovement[];
  sales: Sale[];
  opnames: StockOpname[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

type ReportTab =
  | 'current'
  | 'value'
  | 'card'
  | 'min'
  | 'out'
  | 'top'
  | 'slow'
  | 'purchases'
  | 'inout'
  | 'opname'
  | 'margin';

const REPORT_TABS: { id: ReportTab; label: string }[] = [
  { id: 'current', label: 'Stok Saat Ini' },
  { id: 'value', label: 'Nilai Persediaan' },
  { id: 'card', label: 'Kartu Stok' },
  { id: 'min', label: 'Stok Minimum' },
  { id: 'out', label: 'Produk Habis' },
  { id: 'top', label: 'Produk Terlaris' },
  { id: 'slow', label: 'Tidak Bergerak' },
  { id: 'purchases', label: 'Pembelian' },
  { id: 'inout', label: 'Masuk & Keluar' },
  { id: 'opname', label: 'Stock Opname' },
  { id: 'margin', label: 'Margin Produk' },
];

export default function InventoryReportsView({
  products,
  categories,
  suppliers,
  purchases,
  movements,
  sales,
  opnames,
  onToast,
}: InventoryReportsViewProps) {
  const [tab, setTab] = useState<ReportTab>('current');
  const [catFilter, setCatFilter] = useState('all');
  const [supFilter, setSupFilter] = useState('all');
  const [prodFilter, setProdFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (!p.active || p.isPhysical === false) return false;
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (supFilter !== 'all' && (p.supplierId || '') !== supFilter) return false;
      if (prodFilter !== 'all' && p.id !== prodFilter) return false;
      return true;
    });
  }, [products, catFilter, supFilter, prodFilter]);

  const soldQtyMap = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number; cogs: number }>();
    for (const s of sales) {
      if (s.status === 'voided' || s.status === 'returned') continue;
      const d = formatDateOnly(s.createdAt);
      if (dateFrom && d < dateFrom) continue;
      if (dateTo && d > dateTo) continue;
      for (const item of s.items) {
        const curr = map.get(item.productId) ?? { qty: 0, revenue: 0, cogs: 0 };
        curr.qty += item.qty;
        curr.revenue += item.subtotal;
        curr.cogs += item.qty * item.unitCost;
        map.set(item.productId, curr);
      }
    }
    return map;
  }, [sales, dateFrom, dateTo]);

  const reportData = useMemo((): { headers: string[]; rows: (string | number)[][] } => {
    switch (tab) {
      case 'current':
        return {
          headers: ['SKU', 'Produk', 'Kategori', 'Lokasi', 'Stok', 'Min', 'Status'],
          rows: filteredProducts.map((p) => [
            p.sku,
            p.name,
            p.categoryName,
            p.locationName || '-',
            p.stockQty,
            p.minStock,
            getStockStatusLabel(getStockStatus(p)),
          ]),
        };
      case 'value':
        return {
          headers: ['SKU', 'Produk', 'Kategori', 'Stok', 'HPP', 'Nilai Persediaan'],
          rows: filteredProducts.map((p) => [
            p.sku,
            p.name,
            p.categoryName,
            p.stockQty,
            p.avgCost,
            p.stockQty * p.avgCost,
          ]),
        };
      case 'card':
        return {
          headers: ['Waktu', 'Ref', 'Produk', 'Jenis', 'Delta', 'Saldo', 'HPP', 'Catatan'],
          rows: movements
            .filter((m) => {
              const d = formatDateOnly(m.createdAt);
              if (dateFrom && d < dateFrom) return false;
              if (dateTo && d > dateTo) return false;
              if (prodFilter !== 'all' && m.productId !== prodFilter) return false;
              return true;
            })
            .map((m) => [
              formatDateTime(m.createdAt),
              m.docNo || m.referenceId,
              m.productName,
              m.type,
              m.qtyDelta,
              m.qtyAfter,
              m.unitCost,
              m.notes || '-',
            ]),
        };
      case 'min':
        return {
          headers: ['SKU', 'Produk', 'Kategori', 'Stok', 'Min', 'Status'],
          rows: filteredProducts
            .filter((p) => getStockStatus(p) === 'low' || getStockStatus(p) === 'out')
            .map((p) => [p.sku, p.name, p.categoryName, p.stockQty, p.minStock, getStockStatusLabel(getStockStatus(p))]),
        };
      case 'out':
        return {
          headers: ['SKU', 'Produk', 'Kategori', 'Supplier', 'Min'],
          rows: filteredProducts
            .filter((p) => p.stockQty <= 0)
            .map((p) => [p.sku, p.name, p.categoryName, p.supplierName || '-', p.minStock]),
        };
      case 'top':
        return {
          headers: ['SKU', 'Produk', 'Qty Terjual', 'Omzet', 'HPP', 'Laba Kotor'],
          rows: filteredProducts
            .map((p) => {
              const s = soldQtyMap.get(p.id) ?? { qty: 0, revenue: 0, cogs: 0 };
              return { p, s };
            })
            .filter((x) => x.s.qty > 0)
            .sort((a, b) => b.s.qty - a.s.qty)
            .map(({ p, s }) => [p.sku, p.name, s.qty, s.revenue, s.cogs, s.revenue - s.cogs]),
        };
      case 'slow':
        return {
          headers: ['SKU', 'Produk', 'Kategori', 'Stok Tersedia', 'Nilai Mengendap'],
          rows: filteredProducts
            .filter((p) => !soldQtyMap.has(p.id) && p.stockQty > 0)
            .map((p) => [p.sku, p.name, p.categoryName, p.stockQty, p.stockQty * p.avgCost]),
        };
      case 'purchases':
        return {
          headers: ['No. PO', 'Tanggal', 'Supplier', 'Metode', 'Status', 'Total'],
          rows: purchases
            .filter((po) => {
              const d = po.purchaseDate || formatDateOnly(po.createdAt);
              if (dateFrom && d < dateFrom) return false;
              if (dateTo && d > dateTo) return false;
              if (supFilter !== 'all' && po.supplierId !== supFilter) return false;
              return true;
            })
            .map((po) => [po.purchaseNo, po.purchaseDate || formatDateOnly(po.createdAt), po.supplierName, po.paymentMethod, po.status, po.totalAmount]),
        };
      case 'inout':
        return {
          headers: ['Waktu', 'Dokumen', 'Produk', 'Jenis', 'Masuk', 'Keluar', 'Nilai'],
          rows: movements
            .filter((m) => {
              if (m.type === 'TRANSFER_IN' || m.type === 'TRANSFER_OUT') return false;
              const d = formatDateOnly(m.createdAt);
              if (dateFrom && d < dateFrom) return false;
              if (dateTo && d > dateTo) return false;
              if (prodFilter !== 'all' && m.productId !== prodFilter) return false;
              return true;
            })
            .map((m) => [
              formatDateTime(m.createdAt),
              m.docNo || m.referenceId,
              m.productName,
              m.type,
              m.qtyIn ?? (m.qtyDelta > 0 ? m.qtyDelta : 0),
              m.qtyOut ?? (m.qtyDelta < 0 ? Math.abs(m.qtyDelta) : 0),
              m.totalValue ?? Math.abs(m.qtyDelta) * m.unitCost,
            ]),
        };
      case 'opname':
        return {
          headers: ['No. Opname', 'Tanggal', 'Cakupan', 'Petugas', 'Status', 'Selisih Nilai'],
          rows: opnames.map((o) => [o.opnameNo, o.opnameDate, o.scope === 'all' ? 'Semua' : o.categoryName || 'Kategori', o.createdByName, o.status, o.totalDiffValue]),
        };
      case 'margin':
        return {
          headers: ['SKU', 'Produk', 'HPP', 'Harga Jual', 'Margin (Rp)', 'Margin (%)'],
          rows: filteredProducts.map((p) => {
            const m = calcMargin(p.sellPrice, p.avgCost);
            return [p.sku, p.name, p.avgCost, p.sellPrice, m.amount, `${m.percent}%`];
          }),
        };
    }
  }, [tab, filteredProducts, movements, purchases, opnames, soldQtyMap, dateFrom, dateTo, prodFilter, supFilter]);

  const isCurrencyCol = (header: string) => /HPP|Harga|Nilai|Total|Omzet|Laba|Margin \(Rp\)|Selisih Nilai/i.test(header);

  const handleCsv = () => {
    exportRowsToCsv(`laporan-${tab}-${new Date().toISOString().slice(0, 10)}.csv`, reportData.headers, reportData.rows);
    onToast('Laporan diekspor ke CSV.', 'success');
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Laporan Persediaan</h3>
            <p className="text-[11px] text-slate-500">11 laporan real-time langsung dari database transaksi.</p>
          </div>
          <div className="flex gap-2">
            <button onClick={handleCsv} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
            <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 cursor-pointer">
              <Printer className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-xs">
          {REPORT_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap cursor-pointer ${
                tab === t.id ? 'bg-teal-700 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200" />
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Kategori</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select value={prodFilter} onChange={(e) => setProdFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Produk</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select value={supFilter} onChange={(e) => setSupFilter(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="all">Semua Supplier</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </div>

      <div id="printable-area" className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900">
            {REPORT_TABS.find((t) => t.id === tab)?.label}
          </h4>
          <span className="text-[11px] text-slate-500 tabular-nums">{reportData.rows.length} baris</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {reportData.headers.map((h) => (
                  <th key={h} className={`px-4 py-2.5 font-semibold ${isCurrencyCol(h) ? 'text-right' : 'text-left'}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reportData.rows.length === 0 ? (
                <tr>
                  <td colSpan={reportData.headers.length} className="px-4 py-8 text-center text-slate-500">
                    Tidak ada data pada laporan ini.
                  </td>
                </tr>
              ) : (
                reportData.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {row.map((cell, ci) => {
                      const header = reportData.headers[ci];
                      const isCur = isCurrencyCol(header) && typeof cell === 'number';
                      return (
                        <td
                          key={ci}
                          className={`px-4 py-2.5 ${isCur ? 'text-right tabular-nums font-medium' : 'text-left text-slate-700'}`}
                        >
                          {isCur ? formatIDR(cell) : String(cell)}
                        </td>
                      );
                    })}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
