import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Crown,
  Headphones,
  Minus,
  Package,
  Plus,
  Printer,
  Save,
  Search,
  Send,
  ShoppingCart,
  X,
} from 'lucide-react';
import type {
  CatalogServerRole,
  PendingPosOrder,
  Product,
  Sale,
  ServiceTransaction,
} from '../types';
import { formatDateTime, formatIDR, SERVICE_TYPE_LABELS, toIntIDR } from '../lib/format';
import {
  applyStockOverrides,
  loadCashierReports,
  loadStaffAssignments,
  loadStockOverrides,
  markCashierReportReviewed,
  saveStockOverride,
  submitCashierReport,
  subscribeCashierReports,
  subscribeStaffAssignments,
  subscribeStockOverrides,
  updateStaffAssignment,
  type CashierReportSubmission,
  type ReportPeriodType,
  type StaffAssignment,
  type StockOverrideMap,
} from '../lib/staffReportsStore';

export type StaffReportTab = 'owner' | 'cashier' | 'warehouse' | 'service';

interface StaffReportsDrawerProps {
  open: boolean;
  tab: StaffReportTab;
  onChangeTab: (tab: StaffReportTab) => void;
  onClose: () => void;
  products: Product[];
  salesHistory: Sale[];
  services?: ServiceTransaction[];
  activeQueue: PendingPosOrder[];
  onTrigger3DSkill?: (skill: 'owner_inspect' | 'warehouse_audit' | 'cashier_report') => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const ROLE_ICON: Record<CatalogServerRole, typeof Crown> = {
  owner: Crown,
  cashier: ShoppingCart,
  warehouse: Package,
  service: Headphones,
};

function getDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function toSaleDate(sale: Sale): Date {
  if (sale.createdAt && typeof sale.createdAt.toDate === 'function') {
    return sale.createdAt.toDate();
  }
  return new Date();
}

export default function StaffReportsDrawer({
  open,
  tab,
  onChangeTab,
  onClose,
  products,
  salesHistory,
  services = [],
  activeQueue,
  onTrigger3DSkill,
  onToast,
}: StaffReportsDrawerProps) {
  const today = new Date();
  const [periodType, setPeriodType] = useState<ReportPeriodType>('harian');
  const [dateFilter, setDateFilter] = useState(() => getDateKey(today));
  const [monthFilter, setMonthFilter] = useState(() => getMonthKey(today));
  const [cashierNote, setCashierNote] = useState('');

  const [reports, setReports] = useState<CashierReportSubmission[]>(() => loadCashierReports());
  const [assignments, setAssignments] = useState<StaffAssignment[]>(() => loadStaffAssignments());
  const [overrides, setOverrides] = useState<StockOverrideMap>(() => loadStockOverrides());

  const [whSearch, setWhSearch] = useState('');
  const [whCategory, setWhCategory] = useState('all');
  const [whStatus, setWhStatus] = useState<'all' | 'low' | 'out' | 'safe'>('all');
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    stockQty: 0,
    minStock: 0,
    avgCost: 0,
    sellPrice: 0,
  });

  useEffect(() => subscribeCashierReports(setReports), []);
  useEffect(() => subscribeStaffAssignments(setAssignments), []);
  useEffect(() => subscribeStockOverrides(setOverrides), []);

  const liveProducts = useMemo(
    () => applyStockOverrides(products, overrides),
    [products, overrides],
  );

  const periodKey = periodType === 'harian' ? dateFilter : monthFilter;
  const periodLabel = periodType === 'harian' ? `Harian (${dateFilter})` : `Bulanan (${monthFilter})`;

  const filteredSales = useMemo(() => {
    return salesHistory.filter((s) => {
      if (s.status === 'voided') return false;
      const dt = toSaleDate(s);
      if (periodType === 'harian') return getDateKey(dt) === dateFilter;
      return getMonthKey(dt) === monthFilter;
    });
  }, [salesHistory, periodType, dateFilter, monthFilter]);

  const metrics = useMemo(() => {
    let grossSales = 0;
    let totalCogs = 0;
    let totalItemsSold = 0;
    let cashTotal = 0;
    let nonCashTotal = 0;
    let cashReceived = 0;
    let changeAmount = 0;

    const categoryTotals = new Map<string, { qty: number; revenue: number }>();
    const productTotals = new Map<string, { name: string; sku: string; qty: number; revenue: number }>();

    for (const s of filteredSales) {
      grossSales += s.total;
      totalCogs += s.totalCogs;
      cashReceived += s.cashReceived;
      changeAmount += s.changeAmount;

      for (const p of s.payments) {
        if (p.method === 'cash') cashTotal += p.amount;
        else nonCashTotal += p.amount;
      }

      for (const it of s.items) {
        totalItemsSold += it.qty;
        const prod = liveProducts.find((lp) => lp.id === it.productId);
        const cat = prod?.categoryName || 'Umum';
        const curCat = categoryTotals.get(cat) ?? { qty: 0, revenue: 0 };
        curCat.qty += it.qty;
        curCat.revenue += it.subtotal;
        categoryTotals.set(cat, curCat);

        const curProd = productTotals.get(it.productId) ?? {
          name: it.name,
          sku: it.sku,
          qty: 0,
          revenue: 0,
        };
        curProd.qty += it.qty;
        curProd.revenue += it.subtotal;
        productTotals.set(it.productId, curProd);
      }
    }

    const grossProfit = grossSales - totalCogs;
    const marginPct = grossSales > 0 ? Math.round((grossProfit / grossSales) * 100) : 0;
    const avgOrder = filteredSales.length > 0 ? Math.round(grossSales / filteredSales.length) : 0;

    const topProducts = Array.from(productTotals.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8);
    const categoryBreakdown = Array.from(categoryTotals.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.revenue - a.revenue);

    return {
      totalTransactions: filteredSales.length,
      totalItemsSold,
      grossSales,
      totalCogs,
      grossProfit,
      marginPct,
      avgOrder,
      cashTotal,
      nonCashTotal,
      cashReceived,
      changeAmount,
      topProducts,
      categoryBreakdown,
    };
  }, [filteredSales, liveProducts]);

  const inventoryStats = useMemo(() => {
    let totalUnits = 0;
    let totalCostValue = 0;
    let totalRetailValue = 0;
    let lowCount = 0;
    let outCount = 0;

    for (const p of liveProducts) {
      totalUnits += p.stockQty;
      totalCostValue += p.stockQty * p.avgCost;
      totalRetailValue += p.stockQty * p.sellPrice;
      if (p.stockQty <= 0) outCount += 1;
      else if (p.stockQty <= p.minStock) lowCount += 1;
    }

    return {
      skuCount: liveProducts.length,
      totalUnits,
      totalCostValue,
      totalRetailValue,
      lowCount,
      outCount,
    };
  }, [liveProducts]);

  const categories = useMemo(
    () => ['all', ...Array.from(new Set(liveProducts.map((p) => p.categoryName)))],
    [liveProducts],
  );

  const filteredProducts = useMemo(() => {
    const q = whSearch.trim().toLowerCase();
    return liveProducts.filter((p) => {
      if (whCategory !== 'all' && p.categoryName !== whCategory) return false;
      if (whStatus === 'out' && p.stockQty > 0) return false;
      if (whStatus === 'low' && (p.stockQty <= 0 || p.stockQty > p.minStock)) return false;
      if (whStatus === 'safe' && p.stockQty <= p.minStock) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q)
      );
    });
  }, [liveProducts, whSearch, whCategory, whStatus]);

  const serviceStats = useMemo(() => {
    const assistedSales = salesHistory.filter(
      (s) => (s.notes || '').toLowerCase().includes('staf layanan'),
    );
    const assistedQueue = activeQueue.filter((q) => q.servedBy === 'service');
    const feeRevenue = services.reduce((sum, srv) => sum + srv.serviceFee, 0);
    const salesTotal = assistedSales.reduce((sum, s) => sum + s.total, 0);
    return {
      assistedSales,
      assistedQueue,
      feeRevenue,
      salesTotal,
    };
  }, [salesHistory, activeQueue, services]);

  const unreadReportCount = reports.filter((r) => r.status === 'submitted').length;

  const handleSubmitCashierReport = () => {
    const updated = submitCashierReport({
      periodType,
      periodKey,
      periodLabel,
      cashierName: assignments.find((a) => a.role === 'cashier')?.displayName || 'Kasir Utama',
      totalTransactions: metrics.totalTransactions,
      totalItemsSold: metrics.totalItemsSold,
      grossSales: metrics.grossSales,
      totalCogs: metrics.totalCogs,
      grossProfit: metrics.grossProfit,
      cashTotal: metrics.cashTotal,
      nonCashTotal: metrics.nonCashTotal,
      cashReceived: metrics.cashReceived,
      changeAmount: metrics.changeAmount,
      notes: cashierNote.trim() || `Laporan ${periodLabel} diserahkan ke Owner.`,
    });
    setReports(updated);
    setCashierNote('');
    onTrigger3DSkill?.('cashier_report');
    onToast(`Laporan ${periodLabel} berhasil dikirim ke Owner.`, 'success');
  };

  const handleStartEditProduct = (p: Product) => {
    setEditingProdId(p.id);
    setEditDraft({
      stockQty: p.stockQty,
      minStock: p.minStock,
      avgCost: p.avgCost,
      sellPrice: p.sellPrice,
    });
  };

  const handleSaveProductEdit = (productId: string) => {
    const next = saveStockOverride(productId, {
      stockQty: toIntIDR(editDraft.stockQty),
      minStock: toIntIDR(editDraft.minStock),
      avgCost: toIntIDR(editDraft.avgCost),
      sellPrice: toIntIDR(editDraft.sellPrice),
    });
    setOverrides(next);
    setEditingProdId(null);
    onToast('Detail produk & stok berhasil diperbarui oleh Pegawai Gudang.', 'success');
  };

  const handleQuickStockAdjust = (p: Product, delta: number) => {
    const nextQty = Math.max(0, p.stockQty + delta);
    const next = saveStockOverride(p.id, { stockQty: nextQty });
    setOverrides(next);
    onToast(`Stok "${p.name}" diubah menjadi ${nextQty} ${p.unit}.`, 'success');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/45 no-print" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-4xl bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <ClipboardList className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Laporan Pegawai & Rekap Lengkap Owner
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Atur tim, detail stok gudang, laporan kasir harian/bulanan, dan rekap keuangan toko.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Cetak rekap laporan"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cetak Rekap</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              aria-label="Tutup laporan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Role Tabs */}
        <div className="px-4 sm:px-6 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-1.5 overflow-x-auto shrink-0 no-print">
          {([
            { id: 'owner', label: 'Owner (Rekap Lengkap)', icon: Crown, badge: unreadReportCount },
            { id: 'cashier', label: 'Kasir (Harian & Bulanan)', icon: ShoppingCart, badge: 0 },
            {
              id: 'warehouse',
              label: 'Pegawai Gudang (Stok)',
              icon: Package,
              badge: inventoryStats.lowCount + inventoryStats.outCount,
            },
            { id: 'service', label: 'Staf Layanan', icon: Headphones, badge: 0 },
          ] as { id: StaffReportTab; label: string; icon: typeof Crown; badge: number }[]).map(
            (t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTab(t.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    active
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                  {t.badge > 0 && (
                    <span
                      className={`min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center tabular-nums ${
                        active ? 'bg-white text-teal-800' : 'bg-amber-600 text-white'
                      }`}
                    >
                      {t.badge}
                    </span>
                  )}
                </button>
              );
            },
          )}
        </div>

        {/* Shared Period Filter Bar for Owner & Cashier tabs */}
        {(tab === 'owner' || tab === 'cashier') && (
          <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0 no-print">
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100">
              <button
                type="button"
                onClick={() => setPeriodType('harian')}
                className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  periodType === 'harian'
                    ? 'bg-white text-teal-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Harian
              </button>
              <button
                type="button"
                onClick={() => setPeriodType('bulanan')}
                className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  periodType === 'bulanan'
                    ? 'bg-white text-teal-800 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bulanan
              </button>
            </div>

            <div className="flex items-center gap-2">
              {periodType === 'harian' ? (
                <input
                  type="date"
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-800"
                />
              ) : (
                <input
                  type="month"
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-800"
                />
              )}
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                {metrics.totalTransactions} nota ditemukan
              </span>
            </div>
          </div>
        )}

        {/* Content */}
        <div id="printable-report" className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-[#f8fafc]">
          {/* ==================== OWNER TAB ==================== */}
          {tab === 'owner' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Rekap Eksekutif Owner · {periodLabel}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ringkasan lengkap omzet, HPP, laba kotor, stok gudang, dan pengaturan tim toko.
                  </p>
                </div>
                {onTrigger3DSkill && (
                  <button
                    type="button"
                    onClick={() => {
                      onTrigger3DSkill('owner_inspect');
                      onToast('Owner sedang berkeliling mengecek toko, barang & tim di 3D.', 'success');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    Owner Cek Toko 3D
                  </button>
                )}
              </div>

              {/* KPI Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Omzet Penjualan</div>
                  <div className="text-base sm:text-lg font-mono font-bold text-teal-800 mt-1 tabular-nums">
                    {formatIDR(metrics.grossSales)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {metrics.totalTransactions} nota · {metrics.totalItemsSold} barang
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total HPP (Modal)</div>
                  <div className="text-base sm:text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {formatIDR(metrics.totalCogs)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    Rata-rata nota {formatIDR(metrics.avgOrder)}
                  </div>
                </div>
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <div className="text-[11px] text-emerald-800">Laba Kotor</div>
                  <div className="text-base sm:text-lg font-mono font-bold text-emerald-900 mt-1 tabular-nums">
                    {formatIDR(metrics.grossProfit)}
                  </div>
                  <div className="text-[10px] text-emerald-700 font-semibold mt-0.5">
                    Margin {metrics.marginPct}%
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Nilai Persediaan Gudang</div>
                  <div className="text-base sm:text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {formatIDR(inventoryStats.totalCostValue)}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    {inventoryStats.skuCount} SKU · {inventoryStats.totalUnits} unit
                    {inventoryStats.lowCount + inventoryStats.outCount > 0 && (
                      <span className="text-amber-700 font-semibold">
                        {' '}· {inventoryStats.lowCount + inventoryStats.outCount} perlu restock
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Pengaturan Pegawai */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      Pengaturan Pegawai & Pembagian Tugas
                    </h4>
                    <p className="text-[10px] text-slate-500">
                      Owner dapat mengatur nama, status shift, dan instruksi kerja masing-masing pegawai.
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-slate-100">
                  {assignments.map((staff) => {
                    const Icon = ROLE_ICON[staff.role];
                    return (
                      <div
                        key={staff.role}
                        className="p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center text-xs"
                      >
                        <div className="sm:col-span-4 flex items-center gap-2.5 min-w-0">
                          <div className="h-8 w-8 rounded-lg bg-slate-100 text-teal-800 flex items-center justify-center shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <input
                              value={staff.displayName}
                              onChange={(e) =>
                                setAssignments(
                                  updateStaffAssignment(staff.role, { displayName: e.target.value }),
                                )
                              }
                              className="w-full font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-teal-600 focus:outline-none truncate"
                            />
                            <div className="text-[10px] text-slate-500">{staff.title}</div>
                          </div>
                        </div>

                        <div className="sm:col-span-5">
                          <input
                            value={staff.task}
                            onChange={(e) =>
                              setAssignments(
                                updateStaffAssignment(staff.role, { task: e.target.value }),
                              )
                            }
                            placeholder="Instruksi tugas pegawai..."
                            className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-800 bg-slate-50 focus:bg-white"
                          />
                        </div>

                        <div className="sm:col-span-3 flex items-center justify-end">
                          <select
                            value={staff.shiftStatus}
                            onChange={(e) => {
                              const val = e.target.value as StaffAssignment['shiftStatus'];
                              setAssignments(updateStaffAssignment(staff.role, { shiftStatus: val }));
                              onToast(`Status ${staff.displayName} diperbarui ke ${val}.`, 'success');
                            }}
                            className="w-full sm:w-auto rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
                          >
                            <option value="aktif">Aktif Bertugas</option>
                            <option value="inspeksi">Cek / Inspeksi</option>
                            <option value="istirahat">Istirahat</option>
                          </select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Laporan Masuk dari Kasir */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900">
                      Laporan Masuk dari Kasir ({reports.length})
                    </h4>
                    <p className="text-[10px] text-slate-500">
                      Laporan harian dan bulanan yang dikirim langsung oleh Kasir ke Owner.
                    </p>
                  </div>
                </div>
                {reports.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada laporan dari Kasir. Buka tab <strong>Kasir (Harian & Bulanan)</strong> lalu klik <strong>Kirim Laporan ke Owner</strong>.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                    {reports.map((rpt) => (
                      <div
                        key={rpt.id}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{rpt.periodLabel}</span>
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {rpt.cashierName}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                rpt.status === 'reviewed'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {rpt.status === 'reviewed' ? 'Sudah Ditinjau' : 'Menunggu Tinjauan'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 tabular-nums">
                            {rpt.totalTransactions} nota · Omzet{' '}
                            <strong className="font-mono text-teal-800">
                              {formatIDR(rpt.grossSales)}
                            </strong>{' '}
                            · Laba{' '}
                            <strong className="font-mono text-emerald-700">
                              {formatIDR(rpt.grossProfit)}
                            </strong>{' '}
                            · Tunai {formatIDR(rpt.cashTotal)}
                          </div>
                          <div className="text-[10px] text-slate-500 italic truncate">
                            {rpt.notes} · {formatDateTime(new Date(rpt.submittedAtIso))}
                          </div>
                        </div>
                        {rpt.status === 'submitted' && (
                          <button
                            type="button"
                            onClick={() => {
                              setReports(markCashierReportReviewed(rpt.id));
                              onToast('Laporan kasir ditandai sudah ditinjau Owner.', 'success');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 shrink-0 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Setujui / Terima
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Detail Penjualan per Kategori & Produk Terlaris */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                    Rekap Penjualan per Kategori
                  </div>
                  {metrics.categoryBreakdown.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-500">
                      Belum ada transaksi pada periode ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {metrics.categoryBreakdown.map((c) => (
                        <div key={c.category} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">{c.category}</div>
                            <div className="text-[10px] text-slate-500">{c.qty} unit terjual</div>
                          </div>
                          <span className="font-mono font-bold text-teal-800 tabular-nums">
                            {formatIDR(c.revenue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                    Produk Terlaris ({periodType === 'harian' ? 'Hari Ini' : 'Bulan Ini'})
                  </div>
                  {metrics.topProducts.length === 0 ? (
                    <div className="p-5 text-center text-xs text-slate-500">
                      Belum ada produk terjual pada periode ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 text-xs">
                      {metrics.topProducts.map((p, i) => (
                        <div key={p.sku} className="px-4 py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {i + 1}. {p.name}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {p.sku} · {p.qty} terjual
                            </div>
                          </div>
                          <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                            {formatIDR(p.revenue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ==================== CASHIER TAB ==================== */}
          {tab === 'cashier' && (
            <>
              <div className="rounded-xl border border-teal-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Kirim Laporan Transaksi Kasir ke Owner
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Periode aktif: <strong>{periodLabel}</strong> ({metrics.totalTransactions} nota, omzet {formatIDR(metrics.grossSales)}).
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={cashierNote}
                    onChange={(e) => setCashierNote(e.target.value)}
                    placeholder="Catatan kasir (mis. uang laci sesuai, selisih 0, stok kantong habis)..."
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                  />
                  <button
                    type="button"
                    onClick={handleSubmitCashierReport}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Kirim Laporan ke Owner
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total Nota</div>
                  <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {metrics.totalTransactions}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Penerimaan Tunai</div>
                  <div className="text-base font-mono font-bold text-teal-800 mt-1 tabular-nums">
                    {formatIDR(metrics.cashTotal)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Non-Tunai / QRIS</div>
                  <div className="text-base font-mono font-bold text-sky-700 mt-1 tabular-nums">
                    {formatIDR(metrics.nonCashTotal)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total Kembalian</div>
                  <div className="text-base font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {formatIDR(metrics.changeAmount)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                  Rincian Transaksi Kasir · {periodLabel}
                </div>
                {filteredSales.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    Belum ada transaksi pada periode {periodLabel}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                          <th className="py-2.5 px-3.5">No. Nota</th>
                          <th className="py-2.5 px-3.5">Waktu</th>
                          <th className="py-2.5 px-3.5">Pelanggan</th>
                          <th className="py-2.5 px-3.5 text-right">Total</th>
                          <th className="py-2.5 px-3.5 text-right">Diterima</th>
                          <th className="py-2.5 px-3.5 text-right">Kembalian</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSales.map((s) => (
                          <tr key={s.id} className="hover:bg-slate-50">
                            <td className="py-2.5 px-3.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {s.invoiceNo}
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-500 whitespace-nowrap">
                              {formatDateTime(s.createdAt)}
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-700">
                              <div className="font-medium">{s.customerName}</div>
                              <div className="text-[10px] text-slate-500">
                                {s.items.reduce((sum, it) => sum + it.qty, 0)} item
                              </div>
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono font-bold text-teal-800 tabular-nums whitespace-nowrap">
                              {formatIDR(s.total)}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                              {formatIDR(s.cashReceived)}
                            </td>
                            <td className="py-2.5 px-3.5 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                              {formatIDR(s.changeAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}

          {/* ==================== WAREHOUSE TAB ==================== */}
          {tab === 'warehouse' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Kelola Detail Produk & Stok Gudang
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Skill Pegawai Gudang: pantau SKU, barcode, harga modal/jual, restock cepat, dan audit stok minimum.
                  </p>
                </div>
                {onTrigger3DSkill && (
                  <button
                    type="button"
                    onClick={() => {
                      onTrigger3DSkill('warehouse_audit');
                      onToast('Pegawai Gudang memulai audit rak & stok barang di toko 3D.', 'success');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                  >
                    <Package className="w-3.5 h-3.5" />
                    Audit Gudang 3D
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total SKU / Produk</div>
                  <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {inventoryStats.skuCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Total Unit Stok</div>
                  <div className="text-lg font-mono font-bold text-teal-800 mt-1 tabular-nums">
                    {inventoryStats.totalUnits}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                  <div className="text-[11px] text-amber-800">Stok Menipis / Habis</div>
                  <div className="text-lg font-mono font-bold text-amber-900 mt-1 tabular-nums">
                    {inventoryStats.lowCount} / {inventoryStats.outCount}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Potensi Nilai Jual</div>
                  <div className="text-base font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {formatIDR(inventoryStats.totalRetailValue)}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={whSearch}
                    onChange={(e) => setWhSearch(e.target.value)}
                    placeholder="Cari SKU, barcode, nama produk, atau merek..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                  />
                </div>
                <select
                  value={whCategory}
                  onChange={(e) => setWhCategory(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c === 'all' ? 'Semua Kategori' : c}
                    </option>
                  ))}
                </select>
                <select
                  value={whStatus}
                  onChange={(e) => setWhStatus(e.target.value as typeof whStatus)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                >
                  <option value="all">Semua Status</option>
                  <option value="safe">Stok Aman</option>
                  <option value="low">Menipis</option>
                  <option value="out">Habis</option>
                </select>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600">
                        <th className="py-2.5 px-3">Produk & Detail</th>
                        <th className="py-2.5 px-3 text-right">Harga Modal</th>
                        <th className="py-2.5 px-3 text-right">Harga Jual</th>
                        <th className="py-2.5 px-3 text-center">Stok / Min</th>
                        <th className="py-2.5 px-3 text-right">Aksi Gudang</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredProducts.map((p) => {
                        const isEditing = editingProdId === p.id;
                        const statusClass =
                          p.stockQty <= 0
                            ? 'text-rose-700 bg-rose-50 border-rose-200'
                            : p.stockQty <= p.minStock
                              ? 'text-amber-700 bg-amber-50 border-amber-200'
                              : 'text-emerald-700 bg-emerald-50 border-emerald-200';
                        return (
                          <tr key={p.id} className="hover:bg-slate-50 align-top">
                            <td className="py-2.5 px-3 min-w-[200px]">
                              <div className="font-semibold text-slate-900">{p.name}</div>
                              <div className="text-[10px] font-mono text-slate-500">
                                {p.sku} · {p.barcode || 'Tanpa barcode'}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {p.categoryName} · {p.brand || 'Umum'} · {p.locationName || 'Rak Toko'}
                              </div>
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {isEditing ? (
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.avgCost}
                                  onChange={(e) =>
                                    setEditDraft((d) => ({ ...d, avgCost: toIntIDR(e.target.value) }))
                                  }
                                  className="w-24 rounded border border-teal-400 px-1.5 py-1 text-right text-xs"
                                />
                              ) : (
                                formatIDR(p.avgCost)
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-teal-800 tabular-nums whitespace-nowrap">
                              {isEditing ? (
                                <input
                                  type="number"
                                  min={0}
                                  value={editDraft.sellPrice}
                                  onChange={(e) =>
                                    setEditDraft((d) => ({ ...d, sellPrice: toIntIDR(e.target.value) }))
                                  }
                                  className="w-24 rounded border border-teal-400 px-1.5 py-1 text-right text-xs"
                                />
                              ) : (
                                formatIDR(p.sellPrice)
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    value={editDraft.stockQty}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, stockQty: toIntIDR(e.target.value) }))
                                    }
                                    className="w-14 rounded border border-teal-400 px-1.5 py-1 text-center text-xs font-mono"
                                  />
                                  <span className="text-slate-400">/</span>
                                  <input
                                    type="number"
                                    min={0}
                                    value={editDraft.minStock}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, minStock: toIntIDR(e.target.value) }))
                                    }
                                    className="w-12 rounded border border-slate-300 px-1 py-1 text-center text-xs font-mono"
                                  />
                                </div>
                              ) : (
                                <div className="inline-flex flex-col items-center gap-0.5">
                                  <span
                                    className={`px-2 py-0.5 rounded border text-[11px] font-bold font-mono tabular-nums ${statusClass}`}
                                  >
                                    {p.stockQty} {p.unit}
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    Min {p.minStock}
                                  </span>
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              {isEditing ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveProductEdit(p.id)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-700 text-white text-[10px] font-bold hover:bg-teal-800 cursor-pointer"
                                  >
                                    <Save className="w-3 h-3" />
                                    Simpan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingProdId(null)}
                                    className="px-2 py-1 rounded border border-slate-200 text-[10px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleQuickStockAdjust(p, -1)}
                                    className="w-6 h-6 rounded border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    title="Kurangi stok"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleQuickStockAdjust(p, 5)}
                                    className="px-1.5 h-6 rounded border border-teal-200 bg-teal-50 text-teal-800 text-[10px] font-bold hover:bg-teal-100 cursor-pointer"
                                    title="Restock +5"
                                  >
                                    +5
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditProduct(p)}
                                    className="px-2 h-6 rounded border border-slate-200 bg-white text-[10px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    Detail
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* ==================== SERVICE STAFF TAB ==================== */}
          {tab === 'service' && (
            <>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Laporan Kinerja Staf Layanan</h3>
                <p className="text-[11px] text-slate-500">
                  Mencatat bantuan penyerahan katalog kepada pelanggan serta transaksi konter layanan digital.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Pelanggan Dibantu (Katalog)</div>
                  <div className="text-lg font-mono font-bold text-slate-900 mt-1 tabular-nums">
                    {serviceStats.assistedSales.length + serviceStats.assistedQueue.length}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {serviceStats.assistedQueue.length} sedang antre
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Nilai Belanja via Staf</div>
                  <div className="text-base font-mono font-bold text-teal-800 mt-1 tabular-nums">
                    {formatIDR(serviceStats.salesTotal)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-3.5">
                  <div className="text-[11px] text-slate-500">Fee Layanan Digital</div>
                  <div className="text-base font-mono font-bold text-emerald-700 mt-1 tabular-nums">
                    {formatIDR(serviceStats.feeRevenue)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {services.length} transaksi konter
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                  Riwayat Pesanan Dibantu Staf Layanan
                </div>
                {serviceStats.assistedSales.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Belum ada transaksi katalog yang dilayani langsung oleh Staf Layanan.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {serviceStats.assistedSales.map((s) => (
                      <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {s.customerName} · {s.invoiceNo}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {formatDateTime(s.createdAt)} · {s.items.reduce((sum, it) => sum + it.qty, 0)} item
                          </div>
                        </div>
                        <span className="font-mono font-bold text-teal-800 tabular-nums shrink-0">
                          {formatIDR(s.total)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {services.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
                    Transaksi Layanan Konter Digital ({services.length})
                  </div>
                  <div className="divide-y divide-slate-100 text-xs">
                    {services.map((srv) => (
                      <div key={srv.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {SERVICE_TYPE_LABELS[srv.serviceType]} · {srv.provider}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {srv.trxNo} · {srv.destination}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatIDR(srv.totalCustomerPay)}
                          </div>
                          <div className="text-[10px] text-emerald-700">
                            Fee {formatIDR(srv.serviceFee)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
