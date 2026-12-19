import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Database,
  Monitor,
  Package,
  Receipt,
  Smartphone,
  Wallet,
} from 'lucide-react';
import type {
  Approval,
  CashAccount,
  Category,
  ChartOfAccount,
  NavRoute,
  PendingPosOrder,
  Product,
  Purchase,
  Sale,
  ServiceTransaction,
  Shift,
  StoreEvent,
  StoreSettings,
  UserProfile,
} from '../types';
import type { FinancialStatements } from '../lib/accounting';
import { formatCompactIDR, formatDateTime, formatIDR } from '../lib/format';
import VirtualStore3D, { type VirtualStore3DExternalActions } from './VirtualStore3D';
import type { CatalogServiceRequest } from './CustomerCatalogModal';

interface DashboardViewProps {
  profile: UserProfile;
  settings: StoreSettings;
  statements: FinancialStatements;
  sales: Sale[];
  combinedSales: Sale[];
  services: ServiceTransaction[];
  products: Product[];
  storeProducts: Product[];
  categories: Category[];
  coaList: ChartOfAccount[];
  purchases: Purchase[];
  cashAccounts: CashAccount[];
  shifts: Shift[];
  hasActiveShift: boolean;
  approvals: Approval[];
  events: StoreEvent[];
  activeQueue: PendingPosOrder[];
  onQueueChange: (queue: PendingPosOrder[]) => void;
  onSendCatalogToPos: (order: PendingPosOrder) => void;
  onCompleteGuestOrder: (
    order: PendingPosOrder,
    rows: { product: Product; qty: number; subtotal: number }[],
    paidAmount: number,
  ) => void;
  onSubmitServiceRequest: (req: CatalogServiceRequest) => void;
  store3dActionsRef: React.MutableRefObject<VirtualStore3DExternalActions | null>;
  lightweightMode: boolean;
  onToggleLightweight: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
  onNavigate: (route: NavRoute) => void;
  onSeedDemo: () => Promise<void>;
}

export default function DashboardView({
  profile,
  settings,
  statements,
  sales,
  combinedSales,
  services,
  products,
  storeProducts,
  categories,
  coaList,
  purchases,
  cashAccounts,
  shifts,
  hasActiveShift,
  approvals,
  events,
  activeQueue,
  onQueueChange,
  onSendCatalogToPos,
  onCompleteGuestOrder,
  onSubmitServiceRequest,
  store3dActionsRef,
  lightweightMode,
  onToggleLightweight,
  onToast,
  onNavigate,
  onSeedDemo,
}: DashboardViewProps) {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [seeding, setSeeding] = useState(false);

  const postedSales = useMemo(() => sales.filter((s) => s.status === 'posted'), [sales]);
  const lowStockProducts = useMemo(
    () => products.filter((p) => p.active && p.stockQty <= p.minStock),
    [products],
  );
  const inventoryValue = useMemo(
    () => products.reduce((sum, p) => sum + p.stockQty * p.avgCost, 0),
    [products],
  );
  const activeShifts = useMemo(() => shifts.filter((s) => s.status === 'open'), [shifts]);
  const pendingApprovals = useMemo(() => approvals.filter((a) => a.status === 'pending'), [approvals]);

  const topProducts = useMemo(() => {
    const qtyMap = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of postedSales) {
      for (const item of s.items) {
        const cur = qtyMap.get(item.productId) ?? { name: item.name, qty: 0, revenue: 0 };
        cur.qty += item.qty;
        cur.revenue += item.subtotal;
        qtyMap.set(item.productId, cur);
      }
    }
    return Array.from(qtyMap.values()).sort((a, b) => b.qty - a.qty).slice(0, 5);
  }, [postedSales]);

  const chartData = useMemo(() => {
    const buckets = new Map<string, { label: string; penjualan: number; jasa: number }>();
    const addPoint = (dateObj: Date, salesVal: number, serviceVal: number) => {
      let key = '';
      let label = '';
      if (period === 'daily') {
        key = dateObj.toISOString().slice(0, 10);
        label = dateObj.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      } else if (period === 'weekly') {
        const wk = Math.ceil(dateObj.getDate() / 7);
        key = `${dateObj.getFullYear()}-${dateObj.getMonth() + 1}-W${wk}`;
        label = `M${wk} ${dateObj.toLocaleDateString('id-ID', { month: 'short' })}`;
      } else {
        key = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}`;
        label = dateObj.toLocaleDateString('id-ID', { month: 'short', year: '2-digit' });
      }
      const cur = buckets.get(key) ?? { label, penjualan: 0, jasa: 0 };
      cur.penjualan += salesVal;
      cur.jasa += serviceVal;
      buckets.set(key, cur);
    };

    for (const s of postedSales) {
      const d = s.createdAt && typeof s.createdAt.toDate === 'function' ? s.createdAt.toDate() : new Date();
      addPoint(d, s.total, 0);
    }
    for (const srv of services) {
      if (srv.status !== 'success' && srv.status !== 'pending') continue;
      const d = srv.createdAt && typeof srv.createdAt.toDate === 'function' ? srv.createdAt.toDate() : new Date();
      addPoint(d, 0, srv.serviceFee);
    }

    const result = Array.from(buckets.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
    if (result.length === 0) {
      return [{ label: 'Hari ini', penjualan: 0, jasa: 0 }];
    }
    return result;
  }, [postedSales, services, period]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onSeedDemo();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Dashboard {profile.role === 'owner' ? 'Owner' : 'Kasir'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {settings.storeName} · {activeShifts.length} shift aktif · {pendingApprovals.length} menunggu persetujuan
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {profile.role === 'owner' && !settings.demoSeeded && products.length === 0 && (
            <button
              onClick={handleSeed}
              disabled={seeding}
              className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{seeding ? 'Memuat Data Demo...' : 'Muat Data Demo'}</span>
            </button>
          )}
          <button
            onClick={() => onNavigate('pos')}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Buka POS / Kasir</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Omzet Retail</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1.5">
            {formatIDR(statements.incomeStatement.retailSales - statements.incomeStatement.salesDiscount)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">{postedSales.length} transaksi nota</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Pendapatan Jasa</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1.5">
            {formatIDR(statements.incomeStatement.serviceFeeRevenue)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">{services.length} layanan · pokok dipisah</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Laba Kotor</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1.5">
            {formatIDR(statements.incomeStatement.grossProfit)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">HPP {formatCompactIDR(statements.incomeStatement.totalCogs)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Laba Bersih</div>
          <div className={`text-lg font-bold tabular-nums mt-1.5 ${statements.incomeStatement.netProfit < 0 ? 'text-rose-600' : 'text-teal-700'}`}>
            {formatIDR(statements.incomeStatement.netProfit)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">Beban {formatCompactIDR(statements.incomeStatement.totalExpenses)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">Nilai Persediaan</div>
          <div className="text-lg font-bold text-slate-900 tabular-nums mt-1.5">{formatIDR(inventoryValue)}</div>
          <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
            {products.length} SKU · {lowStockProducts.length} menipis
          </div>
        </div>
      </div>

      {/* Synchronized Live 3D Virtual Store (mirrors main app landing view) */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Toko Virtual 3D</h2>
              {activeQueue.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 text-[11px] font-semibold tabular-nums">
                  {activeQueue.length} Antre
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Tersinkron langsung dengan tampilan utama aplikasi (antrean, stok, kasir & staf)
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('store3d')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Monitor className="w-3.5 h-3.5 text-teal-700" />
            <span>Buka Layar Penuh</span>
          </button>
        </div>
        <div className="h-[440px] sm:h-[490px] w-full">
          <VirtualStore3D
            storeName={settings.storeName}
            productCount={storeProducts.length}
            products={storeProducts}
            catalogPreviewProducts={storeProducts}
            categories={categories}
            coaList={coaList}
            profile={profile}
            events={events}
            sales={combinedSales}
            services={services}
            fillContainer
            showCatalogButton
            hasActiveShift={hasActiveShift}
            syncedQueue={activeQueue}
            onQueueChange={onQueueChange}
            onNavigate={onNavigate}
            onSendCatalogToPos={onSendCatalogToPos}
            onCompleteGuestOrder={onCompleteGuestOrder}
            onSubmitServiceRequest={onSubmitServiceRequest}
            externalActionRef={store3dActionsRef}
            onToast={onToast}
            lightweightMode={lightweightMode}
            onToggleLightweight={onToggleLightweight}
          />
        </div>
      </div>

      {/* Sales & Service Trend Chart */}
      <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Tren Penjualan & Jasa</h2>
            <p className="text-xs text-slate-500 mt-0.5">Sumber: transaksi tervalidasi database</p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  period === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p === 'daily' ? 'Harian' : p === 'weekly' ? 'Mingguan' : 'Bulanan'}
              </button>
            ))}
          </div>
        </div>

        <div className="h-[270px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="fillSales" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="fillSrv" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0284c7" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
              <YAxis
                tickFormatter={(v) => formatCompactIDR(Number(v))}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={62}
              />
              <Tooltip
                formatter={(value) => formatIDR(Number(value))}
                contentStyle={{
                  borderRadius: 10,
                  border: '1px solid #e2e8f0',
                  fontSize: 12,
                }}
              />
              <Area type="monotone" dataKey="penjualan" name="Penjualan Retail" stroke="#0f766e" strokeWidth={2} fill="url(#fillSales)" />
              <Area type="monotone" dataKey="jasa" name="Fee Layanan" stroke="#0284c7" strokeWidth={2} fill="url(#fillSrv)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Quick Actions */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-4 mt-4 border-t border-slate-100">
          <button onClick={() => onNavigate('store3d')} className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border border-teal-200 bg-teal-50/70 text-xs font-medium text-teal-800 hover:bg-teal-100 cursor-pointer">
            <Monitor className="w-3.5 h-3.5 text-teal-700" />
            <span>Toko 3D</span>
          </button>
          <button onClick={() => onNavigate('services')} className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
            <Smartphone className="w-3.5 h-3.5 text-sky-600" />
            <span>Layanan</span>
          </button>
          <button onClick={() => onNavigate('inventory')} className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
            <Package className="w-3.5 h-3.5 text-amber-600" />
            <span>Stok</span>
          </button>
          <button onClick={() => onNavigate('finance')} className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
            <Wallet className="w-3.5 h-3.5 text-teal-600" />
            <span>Kas</span>
          </button>
        </div>
      </div>

      {/* Bottom Operational Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Cash / Bank / Clearing Balances */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Posisi Kas & Rekening</h3>
            <button onClick={() => onNavigate('finance')} className="text-xs font-medium text-teal-700 hover:underline">Detail</button>
          </div>
          <div className="divide-y divide-slate-100">
            {cashAccounts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Akun kas belum diinisialisasi.</p>
            ) : (
              cashAccounts.map((acc) => (
                <div key={acc.id} className="flex items-center justify-between py-2.5 gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{acc.name}</div>
                    <div className="text-[11px] text-slate-500">{acc.code} · {acc.type === 'clearing' ? 'Settlement tertunda' : acc.type}</div>
                  </div>
                  <div className={`text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${acc.balance < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                    {formatIDR(acc.balance)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Low Stock & Top Products */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Stok Menipis & Terlaris</h3>
            <button onClick={() => onNavigate('inventory')} className="text-xs font-medium text-teal-700 hover:underline">Kelola</button>
          </div>
          {lowStockProducts.length > 0 ? (
            <div className="divide-y divide-slate-100 mb-3">
              {lowStockProducts.slice(0, 3).map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{p.name}</div>
                    <div className="text-[11px] text-amber-700">Batas minimum: {p.minStock} {p.unit}</div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-amber-700 tabular-nums whitespace-nowrap">
                    Sisa {p.stockQty}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 py-2">Semua stok aman di atas batas minimum.</p>
          )}
          <div className="pt-3 border-t border-slate-100">
            <div className="text-[11px] font-medium text-slate-500 mb-2">Produk Terlaris · Pembelian: {purchases.length} PO</div>
            {topProducts.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada penjualan produk tercatat.</p>
            ) : (
              <div className="space-y-1.5">
                {topProducts.map((tp, idx) => (
                  <div key={idx} className="flex items-center justify-between text-xs gap-2">
                    <span className="text-slate-700 truncate">{idx + 1}. {tp.name}</span>
                    <span className="font-mono text-slate-900 tabular-nums whitespace-nowrap">{tp.qty} terjual</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent Real Store Events */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">Aktivitas Operasional Terbaru</h3>
            <button onClick={() => onNavigate('audit')} className="text-xs font-medium text-teal-700 hover:underline">Audit</button>
          </div>
          <div className="divide-y divide-slate-100">
            {events.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">Belum ada aktivitas transaksi tercatat.</p>
            ) : (
              events.slice(0, 6).map((ev) => (
                <div key={ev.id} className="py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-900 truncate">{ev.label}</span>
                    <span className="text-[11px] font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {formatCompactIDR(ev.amount)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {ev.actorName} · {formatDateTime(ev.createdAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
