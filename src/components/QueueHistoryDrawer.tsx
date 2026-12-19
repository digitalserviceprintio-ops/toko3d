import { useMemo, useState } from 'react';
import {
  History,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { PendingPosOrder, Product, Sale } from '../types';
import { formatDateTime, formatIDR } from '../lib/format';

export type QueueHistoryTab = 'queue' | 'history';

interface QueueHistoryDrawerProps {
  open: boolean;
  tab: QueueHistoryTab;
  onChangeTab: (tab: QueueHistoryTab) => void;
  onClose: () => void;
  queue: PendingPosOrder[];
  products: Product[];
  salesHistory: Sale[];
  onProcessOrder: (orderId: string) => void;
  onAddMoreToOrder: (orderId: string) => void;
  onCancelOrder: (orderId: string) => void;
  onOpenCatalog: () => void;
  onPrintSale: (sale: Sale) => void;
}

const SERVER_ROLE_LABELS: Record<PendingPosOrder['servedBy'], string> = {
  cashier: 'Kasir',
  service: 'Staf Layanan',
  owner: 'Owner',
  warehouse: 'Petugas Gudang',
};

export default function QueueHistoryDrawer({
  open,
  tab,
  onChangeTab,
  onClose,
  queue,
  products,
  salesHistory,
  onProcessOrder,
  onAddMoreToOrder,
  onCancelOrder,
  onOpenCatalog,
  onPrintSale,
}: QueueHistoryDrawerProps) {
  const [search, setSearch] = useState('');

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return salesHistory;
    return salesHistory.filter(
      (s) =>
        s.customerName.toLowerCase().includes(q) ||
        s.invoiceNo.toLowerCase().includes(q) ||
        s.items.some((it) => it.name.toLowerCase().includes(q)),
    );
  }, [salesHistory, search]);

  const totalOmzet = useMemo(
    () =>
      salesHistory
        .filter((s) => s.status !== 'voided')
        .reduce((sum, s) => sum + s.total, 0),
    [salesHistory],
  );

  if (!open) return null;

  const getOrderSummary = (order: PendingPosOrder) => {
    const rows = order.items
      .map((it) => {
        const prod = products.find((p) => p.id === it.productId);
        if (!prod) return null;
        return { product: prod, qty: it.qty, subtotal: prod.sellPrice * it.qty };
      })
      .filter((r): r is { product: Product; qty: number; subtotal: number } => r !== null);
    const totalItems = rows.reduce((sum, r) => sum + r.qty, 0);
    const totalAmount = rows.reduce((sum, r) => sum + r.subtotal, 0);
    return { rows, totalItems, totalAmount };
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end no-print">
      <div className="fixed inset-0 bg-slate-900/45" onClick={onClose} />
      <aside className="relative z-10 w-full max-w-md bg-white h-full border-l border-slate-200 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 truncate">
              {tab === 'queue' ? 'List Antrian Pelanggan' : 'Riwayat Pelanggan'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {tab === 'queue'
                ? `${queue.length} pelanggan menunggu di kasir 3D`
                : `${salesHistory.length} transaksi tercatat`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            aria-label="Tutup panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="grid grid-cols-2 border-b border-slate-200 bg-slate-50 p-1.5 gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onChangeTab('queue')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              tab === 'queue'
                ? 'bg-white text-teal-800 shadow-sm border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>List Antrian ({queue.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('history')}
            className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              tab === 'history'
                ? 'bg-white text-teal-800 shadow-sm border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Riwayat ({salesHistory.length})</span>
          </button>
        </div>

        {/* Body */}
        {tab === 'queue' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {queue.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center space-y-3">
                <Users className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Belum ada antrean pelanggan
                  </p>
                  <p className="text-xs text-slate-500">
                    Klik pegawai di toko 3D atau buka katalog untuk menambahkan pesanan pelanggan ke antrean kasir.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCatalog();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Buka Katalog Belanja
                </button>
              </div>
            ) : (
              queue.map((order, idx) => {
                const { rows, totalItems, totalAmount } = getOrderSummary(order);
                const paid = order.paidAmount ?? 0;
                const enoughPaid = paid >= totalAmount && totalAmount > 0;
                return (
                  <div
                    key={order.id}
                    className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded bg-teal-700 text-white text-[10px] font-bold shrink-0">
                          #{idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {order.customerName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {totalItems} barang · Dilayani {SERVER_ROLE_LABELS[order.servedBy]}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-mono font-bold text-teal-800 tabular-nums shrink-0">
                        {formatIDR(totalAmount)}
                      </span>
                    </div>

                    <div className="px-3.5 py-2 divide-y divide-slate-100 max-h-36 overflow-y-auto">
                      {rows.map(({ product, qty, subtotal }) => (
                        <div
                          key={product.id}
                          className="py-1 flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="text-slate-700 truncate">
                            {product.name}{' '}
                            <span className="text-slate-400">×{qty}</span>
                          </span>
                          <span className="font-mono text-slate-900 tabular-nums shrink-0">
                            {formatIDR(subtotal)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-100 space-y-2">
                      {paid > 0 && (
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-600">
                            Nominal Bayar:{' '}
                            <strong className="font-mono text-slate-900">
                              {formatIDR(paid)}
                            </strong>
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${
                              enoughPaid ? 'text-teal-700' : 'text-rose-600'
                            }`}
                          >
                            {enoughPaid
                              ? `Kembali ${formatIDR(paid - totalAmount)}`
                              : `Kurang ${formatIDR(totalAmount - paid)}`}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onAddMoreToOrder(order.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          Tambah
                        </button>
                        <button
                          type="button"
                          onClick={() => onCancelOrder(order.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 bg-white text-[11px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onProcessOrder(order.id);
                          }}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-bold hover:bg-teal-800 cursor-pointer"
                        >
                          <ShoppingCart className="w-3.5 h-3.5" />
                          <span>{enoughPaid ? 'Proses & Cetak' : 'Proses Kasir'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="p-3.5 border-b border-slate-200 space-y-2.5 shrink-0">
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <div className="text-[10px] text-slate-500">Total Pelanggan</div>
                  <div className="text-sm font-bold text-slate-900 tabular-nums">
                    {salesHistory.length} Transaksi
                  </div>
                </div>
                <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-2">
                  <div className="text-[10px] text-teal-700">Total Belanja</div>
                  <div className="text-sm font-mono font-bold text-teal-900 tabular-nums">
                    {formatIDR(totalOmzet)}
                  </div>
                </div>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama pelanggan, no. nota, atau produk..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {filteredHistory.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-8 text-center text-xs text-slate-500">
                  {salesHistory.length === 0
                    ? 'Belum ada riwayat transaksi pelanggan. Proses pesanan dari toko 3D untuk mencatat riwayat.'
                    : 'Tidak ada riwayat yang sesuai dengan pencarian.'}
                </div>
              ) : (
                filteredHistory.map((sale) => (
                  <div
                    key={sale.id}
                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {sale.customerName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {sale.invoiceNo} · {formatDateTime(sale.createdAt)}
                        </div>
                      </div>
                      <span className="text-xs font-mono font-bold text-teal-800 tabular-nums shrink-0">
                        {formatIDR(sale.total)}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-600 line-clamp-2">
                      {sale.items
                        .map((it) => `${it.name} ×${it.qty}`)
                        .join(', ')}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[10px]">
                      <div className="text-slate-500 tabular-nums">
                        {sale.cashReceived > 0 ? (
                          <>
                            Bayar {formatIDR(sale.cashReceived)} · Kembali{' '}
                            <strong className="text-slate-800">
                              {formatIDR(sale.changeAmount)}
                            </strong>
                          </>
                        ) : (
                          <span>
                            {sale.payments.map((p) => p.method.toUpperCase()).join(' + ')}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onPrintSale(sale)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-200 bg-teal-50 text-teal-800 font-semibold hover:bg-teal-100 cursor-pointer shrink-0"
                      >
                        <Printer className="w-3 h-3" />
                        Cetak Struk
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
