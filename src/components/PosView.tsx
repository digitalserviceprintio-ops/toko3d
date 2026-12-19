import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Settings2,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import BarcodeScannerModal from './BarcodeScannerModal';
import PrinterSettingsPanel from './PrinterSettingsPanel';
import {
  loadPrinterSettings,
  subscribePrinterSettings,
  type PrinterSettings,
} from '../lib/printerSettings';
import type {
  CashAccount,
  ChartOfAccount,
  PaymentMethod,
  PendingPosOrder,
  Product,
  Sale,
  SaleItem,
  SalePayment,
  Shift,
  UserProfile,
} from '../types';
import { formatDateTime, formatIDR, generateIdempotencyKey, toIntIDR } from '../lib/format';
import { postPosSale, requestVoidSale } from '../lib/storeService';
import { processSaleReturn, requestSaleReturn } from '../lib/inventoryService';

interface PosViewProps {
  profile: UserProfile;
  activeShift: Shift | null;
  products: Product[];
  cashAccounts: CashAccount[];
  coaList: ChartOfAccount[];
  sales: Sale[];
  pendingOrder?: PendingPosOrder | null;
  onClearPendingOrder?: () => void;
  onGoToShift: () => void;
  onShowReceipt: (sale: Sale, autoPrint?: boolean) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export default function PosView({
  profile,
  activeShift,
  products,
  cashAccounts,
  coaList,
  sales,
  pendingOrder,
  onClearPendingOrder,
  onGoToShift,
  onShowReceipt,
  onToast,
}: PosViewProps) {
  const [tab, setTab] = useState<'register' | 'history'>('register');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [cart, setCart] = useState<SaleItem[]>([]);
  const [customerName, setCustomerName] = useState('Pelanggan Umum');
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [notes, setNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState<'single' | 'split'>('single');
  const [singleMethod, setSingleMethod] = useState<PaymentMethod>('cash');
  const [splitCash, setSplitCash] = useState(0);
  const [splitTransfer, setSplitTransfer] = useState(0);
  const [splitQris, setSplitQris] = useState(0);
  const [cashReceived, setCashReceived] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [voidTarget, setVoidTarget] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [returnTarget, setReturnTarget] = useState<Sale | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnRestockable, setReturnRestockable] = useState(true);
  const [returnAccountId, setReturnAccountId] = useState('');
  const [returnBusy, setReturnBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [printer, setPrinter] = useState<PrinterSettings>(() => loadPrinterSettings());
  const [showPrinterPanel, setShowPrinterPanel] = useState(false);
  const [autoFlow, setAutoFlow] = useState<{
    step: 1 | 2 | 3 | 4;
    customerName: string;
    total: number;
    paidAmount: number;
  } | null>(null);
  const autoProcessedOrderIdRef = useRef<string | null>(null);
  const latestRef = useRef({
    profile,
    activeShift,
    products,
    cashAccounts,
    coaList,
    onClearPendingOrder,
    onShowReceipt,
    onToast,
  });
  latestRef.current = {
    profile,
    activeShift,
    products,
    cashAccounts,
    coaList,
    onClearPendingOrder,
    onShowReceipt,
    onToast,
  };

  useEffect(() => subscribePrinterSettings(setPrinter), []);

  const categories = useMemo(() => {
    const set = new Set(products.map((p) => p.categoryName));
    return ['all', ...Array.from(set)];
  }, [products]);

  // Pre-fill POS register (and auto-process through to receipt printing when consumer supplied sufficient payment)
  useEffect(() => {
    if (!pendingOrder || pendingOrder.items.length === 0) return;
    if (products.length === 0) return;
    if (autoProcessedOrderIdRef.current === pendingOrder.id) return;

    const serverLabel =
      pendingOrder.servedBy === 'owner'
        ? 'Owner'
        : pendingOrder.servedBy === 'service'
          ? 'Staf Layanan'
          : pendingOrder.servedBy === 'warehouse'
            ? 'Petugas Gudang'
            : 'Kasir';

    const nextCart: SaleItem[] = [];
    for (const pick of pendingOrder.items) {
      const prod = products.find((p) => p.id === pick.productId && p.active);
      if (!prod) continue;
      const isPhys = prod.isPhysical !== false;
      const maxQty = isPhys ? Math.max(0, prod.stockQty) : pick.qty;
      const qty = Math.min(pick.qty, maxQty);
      if (qty <= 0) continue;
      nextCart.push({
        productId: prod.id,
        sku: prod.sku,
        name: prod.name,
        unit: prod.unit,
        qty,
        unitPrice: prod.sellPrice,
        unitCost: prod.avgCost,
        discount: 0,
        subtotal: qty * prod.sellPrice,
      });
    }

    if (nextCart.length === 0) {
      autoProcessedOrderIdRef.current = pendingOrder.id;
      onToast('Produk yang dipilih dari katalog tidak tersedia atau stok habis.', 'error');
      onClearPendingOrder?.();
      return;
    }

    const orderTotal = nextCart.reduce((sum, item) => sum + item.subtotal, 0);
    const paidNominal =
      typeof pendingOrder.paidAmount === 'number' && pendingOrder.paidAmount > 0
        ? toIntIDR(pendingOrder.paidAmount)
        : 0;
    const orderNotes = `Dari katalog (diberikan oleh ${serverLabel} · kondisi ${pendingOrder.crowdLevel})`;
    const orderCustomer = pendingOrder.customerName || 'Pelanggan Umum';

    setTab('register');
    setCustomerName(orderCustomer);
    setCart(nextCart);
    setOrderDiscount(0);
    setPaymentMode('single');
    setSingleMethod('cash');
    setCashReceived(paidNominal);
    setNotes(orderNotes);

    if (paidNominal >= orderTotal && activeShift) {
      const cashAcc = cashAccounts.find((a) => a.type === 'cash');
      if (!cashAcc) {
        autoProcessedOrderIdRef.current = pendingOrder.id;
        onToast('Akun kas tunai belum tersedia untuk memproses pembayaran otomatis.', 'error');
        onClearPendingOrder?.();
        return;
      }

      autoProcessedOrderIdRef.current = pendingOrder.id;
      const runAutoCheckout = async () => {
        const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
        setSubmitting(true);
        try {
          setAutoFlow({ step: 1, customerName: orderCustomer, total: orderTotal, paidAmount: paidNominal });
          await wait(380);
          setAutoFlow({ step: 2, customerName: orderCustomer, total: orderTotal, paidAmount: paidNominal });
          await wait(420);
          setAutoFlow({ step: 3, customerName: orderCustomer, total: orderTotal, paidAmount: paidNominal });

          const snap = latestRef.current;
          const savedSale = await postPosSale({
            actor: snap.profile,
            shift: snap.activeShift!,
            customerName: orderCustomer,
            items: nextCart,
            orderDiscount: 0,
            payments: [
              {
                method: 'cash',
                accountId: cashAcc.id,
                accountName: cashAcc.name,
                amount: orderTotal,
              },
            ],
            cashReceived: paidNominal,
            notes: orderNotes,
            idempotencyKey: generateIdempotencyKey('pos_auto'),
            products: snap.products,
            cashAccounts: snap.cashAccounts,
            coaList: snap.coaList,
          });

          setAutoFlow({ step: 4, customerName: orderCustomer, total: orderTotal, paidAmount: paidNominal });
          await wait(320);

          setCart([]);
          setOrderDiscount(0);
          setNotes('');
          setCashReceived(0);
          setSplitCash(0);
          setSplitTransfer(0);
          setSplitQris(0);
          snap.onClearPendingOrder?.();
          snap.onToast(
            `Kasir otomatis memproses ${savedSale.invoiceNo} · Kembalian ${formatIDR(paidNominal - orderTotal)}.`,
            'success',
          );
          snap.onShowReceipt(savedSale, true);
        } catch (err) {
          latestRef.current.onToast(
            err instanceof Error ? err.message : 'Gagal memproses transaksi otomatis.',
            'error',
          );
          latestRef.current.onClearPendingOrder?.();
        } finally {
          setAutoFlow(null);
          setSubmitting(false);
        }
      };

      void runAutoCheckout();
      return;
    }

    autoProcessedOrderIdRef.current = pendingOrder.id;
    if (paidNominal > 0 && !activeShift) {
      onToast(
        `Nominal bayar ${formatIDR(paidNominal)} sudah terisi. Buka shift kasir dahulu agar transaksi & struk diproses otomatis.`,
        'error',
      );
    } else if (paidNominal > 0 && paidNominal < orderTotal) {
      onToast(
        `Nominal bayar ${orderCustomer} kurang ${formatIDR(orderTotal - paidNominal)} dari total ${formatIDR(orderTotal)}.`,
        'error',
      );
    } else {
      onToast(
        `Pesanan katalog ${orderCustomer} (${nextCart.length} produk) siap diproses Kasir.`,
        'success',
      );
    }
    onClearPendingOrder?.();
  }, [pendingOrder, products, activeShift, cashAccounts, onClearPendingOrder, onToast]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.active) return false;
      if (categoryFilter !== 'all' && p.categoryName !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, categoryFilter]);

  const subtotal = cart.reduce((sum, item) => sum + item.subtotal, 0);
  const total = Math.max(0, subtotal - Math.min(subtotal, toIntIDR(orderDiscount)));

  const cashPart = paymentMode === 'single' ? (singleMethod === 'cash' ? total : 0) : toIntIDR(splitCash);
  const changeAmount = Math.max(0, toIntIDR(cashReceived) - cashPart);

  const addToCart = (product: Product) => {
    const isPhys = product.isPhysical !== false;
    if (isPhys && product.stockQty <= 0) {
      onToast(`Stok "${product.name}" habis.`, 'error');
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.productId === product.id);
      if (existing) {
        if (isPhys && existing.qty >= product.stockQty) {
          onToast(`Stok maksimum tercapai (${product.stockQty} ${product.unit}).`, 'error');
          return prev;
        }
        return prev.map((i) =>
          i.productId === product.id
            ? { ...i, qty: i.qty + 1, subtotal: (i.qty + 1) * i.unitPrice - i.discount }
            : i,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          unit: product.unit,
          qty: 1,
          unitPrice: product.sellPrice,
          unitCost: product.avgCost,
          discount: 0,
          subtotal: product.sellPrice,
        },
      ];
    });
  };

  const updateQty = (productId: string, delta: number) => {
    const prod = products.find((p) => p.id === productId);
    setCart((prev) =>
      prev
        .map((i) => {
          if (i.productId !== productId) return i;
          const nextQty = i.qty + delta;
          if (nextQty <= 0) return null;
          if (prod && prod.isPhysical !== false && nextQty > prod.stockQty) return i;
          return { ...i, qty: nextQty, subtotal: nextQty * i.unitPrice - i.discount };
        })
        .filter(Boolean) as SaleItem[],
    );
  };

  const findAccountByMethod = (method: PaymentMethod): CashAccount | undefined => {
    if (method === 'cash') return cashAccounts.find((a) => a.type === 'cash');
    if (method === 'transfer') return cashAccounts.find((a) => a.type === 'bank');
    return cashAccounts.find((a) => a.type === 'clearing') ?? cashAccounts.find((a) => a.type === 'bank');
  };

  const handleCheckout = async () => {
    if (!activeShift) {
      onToast('Silakan buka shift kasir terlebih dahulu.', 'error');
      return;
    }
    if (cart.length === 0) return;

    const payments: SalePayment[] = [];
    if (paymentMode === 'single') {
      const acc = findAccountByMethod(singleMethod);
      if (!acc) {
        onToast('Akun pembayaran belum tersedia.', 'error');
        return;
      }
      payments.push({ method: singleMethod, accountId: acc.id, accountName: acc.name, amount: total });
    } else {
      if (splitCash > 0) {
        const acc = findAccountByMethod('cash')!;
        payments.push({ method: 'cash', accountId: acc.id, accountName: acc.name, amount: toIntIDR(splitCash) });
      }
      if (splitTransfer > 0) {
        const acc = findAccountByMethod('transfer')!;
        payments.push({ method: 'transfer', accountId: acc.id, accountName: acc.name, amount: toIntIDR(splitTransfer) });
      }
      if (splitQris > 0) {
        const acc = findAccountByMethod('qris')!;
        payments.push({ method: 'qris', accountId: acc.id, accountName: acc.name, amount: toIntIDR(splitQris) });
      }
    }

    const paidSum = payments.reduce((sum, p) => sum + p.amount, 0);
    if (paidSum !== total) {
      onToast(`Total split payment (${formatIDR(paidSum)}) belum sama dengan tagihan (${formatIDR(total)}).`, 'error');
      return;
    }

    if (cashPart > 0 && cashReceived > 0 && toIntIDR(cashReceived) < cashPart) {
      onToast(
        `Uang tunai kurang ${formatIDR(cashPart - toIntIDR(cashReceived))} dari total tagihan tunai.`,
        'error',
      );
      return;
    }

    setSubmitting(true);
    try {
      const savedSale = await postPosSale({
        actor: profile,
        shift: activeShift,
        customerName: customerName.trim() || 'Pelanggan Umum',
        items: cart,
        orderDiscount: toIntIDR(orderDiscount),
        payments,
        cashReceived: cashPart > 0 ? Math.max(cashPart, toIntIDR(cashReceived)) : 0,
        notes,
        idempotencyKey: generateIdempotencyKey('pos'),
        products,
        cashAccounts,
        coaList,
      });
      setCart([]);
      setOrderDiscount(0);
      setNotes('');
      setCashReceived(0);
      setSplitCash(0);
      setSplitTransfer(0);
      setSplitQris(0);
      onToast(`Transaksi ${savedSale.invoiceNo} berhasil disimpan & dijurnal.`, 'success');
      onShowReceipt(savedSale, printer.autoPrint);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal menyimpan transaksi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidSubmit = async () => {
    if (!voidTarget) return;
    try {
      await requestVoidSale(profile, voidTarget, voidReason);
      onToast(`Permintaan void ${voidTarget.invoiceNo} dikirim ke Owner.`, 'success');
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal mengajukan void.', 'error');
    }
  };

  const openReturnModal = (sale: Sale) => {
    setReturnTarget(sale);
    setReturnReason('');
    setReturnRestockable(true);
    setReturnAccountId(
      sale.payments[0]?.accountId ||
        cashAccounts.find((a) => a.type === 'cash')?.id ||
        cashAccounts[0]?.id ||
        '',
    );
  };

  const handleReturnSubmit = async () => {
    if (!returnTarget) return;
    const refundAccount =
      cashAccounts.find((a) => a.id === returnAccountId) ??
      cashAccounts.find((a) => a.type === 'cash') ??
      cashAccounts[0];
    if (!refundAccount) {
      onToast('Akun refund belum tersedia.', 'error');
      return;
    }
    setReturnBusy(true);
    try {
      if (profile.role === 'owner') {
        const retDocNo = await processSaleReturn({
          owner: profile,
          sale: returnTarget,
          reason: returnReason,
          restockable: returnRestockable,
          refundAccount,
          products,
          coaList,
        });
        onToast(`Retur ${retDocNo} berhasil diproses & jurnal pembalik diposting.`, 'success');
      } else {
        await requestSaleReturn({
          actor: profile,
          sale: returnTarget,
          reason: returnReason,
          restockable: returnRestockable,
          refundAccount,
        });
        onToast(`Pengajuan retur ${returnTarget.invoiceNo} dikirim ke Owner.`, 'success');
      }
      setReturnTarget(null);
      setReturnReason('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Gagal memproses retur barang.', 'error');
    } finally {
      setReturnBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">POS / Kasir Retail</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeShift
              ? `Shift aktif: ${activeShift.shiftNo} · Estimasi kas laci ${formatIDR(activeShift.expectedCash)}`
              : 'Shift belum dibuka · Buka shift untuk mencatat transaksi'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPrinterPanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border whitespace-nowrap cursor-pointer ${
              showPrinterPanel
                ? 'border-teal-700 bg-teal-50 text-teal-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>
              Setting Printer · {printer.paperWidth === 'a4' ? 'A4' : printer.paperWidth} · {printer.autoPrint ? 'Auto' : 'Manual'}
            </span>
          </button>
          {!activeShift && (
            <button
              onClick={onGoToShift}
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 whitespace-nowrap cursor-pointer"
            >
              Buka Shift Kasir
            </button>
          )}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
            <button
              onClick={() => setTab('register')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                tab === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Kasir Baru
            </button>
            <button
              onClick={() => setTab('history')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                tab === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              Riwayat Nota ({sales.length})
            </button>
          </div>
        </div>
      </div>

      {showPrinterPanel && (
        <div className="rounded-xl border border-teal-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Printer className="w-4 h-4 text-teal-700" />
              <span>Setting Printer Kasir ({printer.printerName})</span>
            </div>
            <button
              type="button"
              onClick={() => setShowPrinterPanel(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Tutup
            </button>
          </div>
          <PrinterSettingsPanel
            compact
            onTestPrint={() => {
              if (sales.length > 0) {
                onShowReceipt(sales[0], false);
              } else {
                onToast('Belum ada nota untuk tes cetak. Selesaikan satu transaksi dahulu.', 'error');
              }
            }}
            onToast={onToast}
          />
        </div>
      )}

      {autoFlow && (
        <div className="rounded-xl border border-teal-300 bg-teal-50 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="font-bold text-teal-900">
              Proses Kasir Otomatis · {autoFlow.customerName}
            </div>
            <div className="font-mono font-semibold text-teal-800 tabular-nums">
              Bayar {formatIDR(autoFlow.paidAmount)} / Tagihan {formatIDR(autoFlow.total)}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            {[
              { id: 1, label: 'Scan & Cek Keranjang' },
              { id: 2, label: 'Terima & Hitung Uang' },
              { id: 3, label: 'Simpan & Jurnal Otomatis' },
              { id: 4, label: 'Cetak Struk Otomatis' },
            ].map((s) => {
              const done = autoFlow.step > s.id;
              const active = autoFlow.step === s.id;
              return (
                <div
                  key={s.id}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium ${
                    done
                      ? 'border-teal-600 bg-teal-700 text-white'
                      : active
                        ? 'border-teal-500 bg-white text-teal-900 font-semibold'
                        : 'border-teal-200 bg-teal-100/50 text-teal-700'
                  }`}
                >
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${done || active ? '' : 'opacity-40'}`} />
                  <span className="truncate">{s.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'register' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Product Catalog */}
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari nama produk, SKU, atau scan barcode..."
                  className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-medium text-slate-700"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>{c === 'all' ? 'Semua Kategori' : c}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap cursor-pointer"
              >
                <Camera className="w-4 h-4" />
                Scan
              </button>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
                <p className="text-sm font-medium text-slate-900">Belum ada produk ditemukan</p>
                <p className="text-xs text-slate-500 mt-1">Tambahkan produk melalui menu Produk & Stok atau muat Data Demo di Dashboard.</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredProducts.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => addToCart(p)}
                    disabled={p.stockQty <= 0}
                    className="text-left rounded-xl border border-slate-200 bg-white p-3.5 hover:border-teal-600 transition-colors disabled:opacity-50"
                  >
                    <div className="text-[11px] text-slate-500 truncate">{p.sku} · {p.categoryName}</div>
                    <div className="text-sm font-semibold text-slate-900 mt-1 line-clamp-2 min-h-[2.5rem]">{p.name}</div>
                    <div className="flex items-end justify-between gap-2 mt-3">
                      <span className="text-sm font-mono font-bold text-teal-700 tabular-nums">
                        {formatIDR(p.sellPrice)}
                      </span>
                      <span className={`text-[11px] tabular-nums whitespace-nowrap ${p.stockQty <= p.minStock ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>
                        Stok {p.stockQty}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Cart & Checkout */}
          <div className="lg:col-span-5 xl:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                <h2 className="text-sm font-semibold text-slate-900">Keranjang ({cart.reduce((s, i) => s + i.qty, 0)})</h2>
              </div>
              {cart.length > 0 && (
                <button onClick={() => setCart([])} className="text-xs text-rose-600 hover:underline">Kosongkan</button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">Pilih produk dari katalog untuk mulai transaksi.</p>
            ) : (
              <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div key={item.productId} className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 truncate">{item.name}</div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">{formatIDR(item.unitPrice)}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => updateQty(item.productId, -1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-mono tabular-nums">{item.qty}</span>
                      <button
                        onClick={() => updateQty(item.productId, 1)}
                        className="w-7 h-7 flex items-center justify-center rounded-md border border-slate-200 hover:bg-slate-100"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => setCart((prev) => prev.filter((i) => i.productId !== item.productId))}
                        className="w-7 h-7 flex items-center justify-center rounded-md text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Pelanggan</label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Diskon (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    value={orderDiscount || ''}
                    onChange={(e) => setOrderDiscount(toIntIDR(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600 pt-1 tabular-nums">
                <span>Subtotal</span>
                <span className="font-mono">{formatIDR(subtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-base font-bold text-slate-900 tabular-nums">
                <span>Total Tagihan</span>
                <span className="font-mono text-teal-700">{formatIDR(total)}</span>
              </div>

              {/* Payment method */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">Metode Pembayaran</span>
                  <div className="flex items-center gap-1 p-0.5 rounded-md bg-slate-100">
                    <button
                      onClick={() => setPaymentMode('single')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded ${paymentMode === 'single' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      Tunggal
                    </button>
                    <button
                      onClick={() => {
                        setPaymentMode('split');
                        setSplitCash(total);
                        setSplitTransfer(0);
                        setSplitQris(0);
                      }}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded ${paymentMode === 'split' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
                    >
                      Split
                    </button>
                  </div>
                </div>

                {paymentMode === 'single' ? (
                  <div className="grid grid-cols-3 gap-1.5">
                    {(['cash', 'transfer', 'qris'] as PaymentMethod[]).map((m) => (
                      <button
                        key={m}
                        onClick={() => setSingleMethod(m)}
                        className={`py-2 text-xs font-medium rounded-lg border transition-colors ${
                          singleMethod === m
                            ? 'border-teal-700 bg-teal-50 text-teal-800'
                            : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {m === 'cash' ? 'Tunai' : m === 'transfer' ? 'Transfer' : 'QRIS'}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Tunai</label>
                      <input type="number" min={0} value={splitCash || ''} onChange={(e) => setSplitCash(toIntIDR(e.target.value))} className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono" />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Transfer</label>
                      <input type="number" min={0} value={splitTransfer || ''} onChange={(e) => setSplitTransfer(toIntIDR(e.target.value))} className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono" />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">QRIS</label>
                      <input type="number" min={0} value={splitQris || ''} onChange={(e) => setSplitQris(toIntIDR(e.target.value))} className="w-full rounded border border-slate-200 px-2 py-1 text-xs font-mono" />
                    </div>
                  </div>
                )}

                {cashPart > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">Uang Diterima</label>
                        <input
                          type="number"
                          min={0}
                          placeholder={String(cashPart)}
                          value={cashReceived || ''}
                          onChange={(e) => setCashReceived(toIntIDR(e.target.value))}
                          className={`w-full rounded-lg border px-2.5 py-1.5 text-xs font-mono tabular-nums ${
                            cashReceived > 0 && cashReceived < cashPart
                              ? 'border-rose-400 bg-rose-50/40'
                              : 'border-slate-200'
                          }`}
                        />
                      </div>
                      <div className="flex flex-col justify-end pb-1">
                        <span className="text-[11px] text-slate-500">
                          {cashReceived > 0 && cashReceived < cashPart ? 'Kurang Bayar' : 'Kembalian'}
                        </span>
                        <span
                          className={`text-sm font-mono font-bold tabular-nums ${
                            cashReceived > 0 && cashReceived < cashPart
                              ? 'text-rose-600'
                              : 'text-slate-900'
                          }`}
                        >
                          {cashReceived > 0 && cashReceived < cashPart
                            ? formatIDR(cashPart - toIntIDR(cashReceived))
                            : formatIDR(changeAmount)}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: 'Uang Pas', value: cashPart },
                        { label: '20rb', value: 20000 },
                        { label: '50rb', value: 50000 },
                        { label: '100rb', value: 100000 },
                        { label: '200rb', value: 200000 },
                      ].map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => setCashReceived(chip.value)}
                          className={`px-2 py-1 rounded-md border text-[10px] font-semibold cursor-pointer ${
                            cashReceived === chip.value
                              ? 'border-teal-700 bg-teal-50 text-teal-800'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Catatan transaksi (opsional)"
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>

              <button
                onClick={handleCheckout}
                disabled={submitting || cart.length === 0 || !activeShift}
                className="w-full py-2.5 text-sm font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {submitting ? 'Menyimpan & Menjurnal...' : `Bayar ${formatIDR(total)}`}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4">No. Nota</th>
                  <th className="py-3 px-4">Waktu</th>
                  <th className="py-3 px-4">Pelanggan</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">HPP</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sales.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">Belum ada transaksi POS tercatat.</td>
                  </tr>
                ) : (
                  sales.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-medium text-slate-900">{s.invoiceNo}</td>
                      <td className="py-3 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(s.createdAt)}</td>
                      <td className="py-3 px-4 text-slate-700">{s.customerName} · {s.items.length} item</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 tabular-nums">{formatIDR(s.total)}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 tabular-nums">{formatIDR(s.totalCogs)}</td>
                      <td className="py-3 px-4">
                        <span className={`font-medium ${s.status === 'voided' ? 'text-rose-600' : s.status === 'void_pending' ? 'text-amber-700' : 'text-teal-700'}`}>
                          {s.status === 'posted' ? 'Posted' : s.status === 'void_pending' ? 'Menunggu Void' : s.status === 'voided' ? 'Void / Dibalik' : 'Retur'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button onClick={() => onShowReceipt(s)} className="inline-flex items-center gap-1 text-teal-700 hover:underline mr-3">
                          <Receipt className="w-3.5 h-3.5" /> Nota
                        </button>
                        {s.status === 'posted' && (
                          <>
                            <button
                              onClick={() => openReturnModal(s)}
                              className="inline-flex items-center gap-1 text-amber-700 hover:underline mr-3 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Retur
                            </button>
                            <button onClick={() => setVoidTarget(s)} className="text-rose-600 hover:underline cursor-pointer">
                              Ajukan Void
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Void Request Modal */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Ajukan Void Nota {voidTarget.invoiceNo}</h3>
              <p className="text-xs text-slate-500 mt-1">
                Transaksi tidak dihapus permanen. Owner akan meninjau dan sistem membuat jurnal pembalik serta mengembalikan stok.
              </p>
            </div>
            <textarea
              rows={3}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Tuliskan alasan pembatalan / void..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setVoidTarget(null)} className="px-3.5 py-2 text-xs rounded-lg border border-slate-200">Batal</button>
              <button onClick={handleVoidSubmit} className="px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700">Kirim Pengajuan</button>
            </div>
          </div>
        </div>
      )}
      {/* Sale Return Modal */}
      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Retur Barang · {returnTarget.invoiceNo}
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                {profile.role === 'owner'
                  ? 'Retur diproses langsung: jurnal pembalik diposting dan saldo akun refund dikurangi.'
                  : 'Pengajuan retur dikirim ke Owner untuk persetujuan sebelum stok & kas berubah.'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Pelanggan</span>
                <span className="font-medium text-slate-900">{returnTarget.customerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Total Refund</span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">{formatIDR(returnTarget.total)}</span>
              </div>
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 space-y-0.5">
                {returnTarget.items.map((it) => (
                  <div key={it.productId} className="flex justify-between text-[11px] text-slate-600">
                    <span className="truncate pr-2">{it.name} × {it.qty}</span>
                    <span className="font-mono tabular-nums">{formatIDR(it.subtotal)}</span>
                  </div>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={returnRestockable}
                onChange={(e) => setReturnRestockable(e.target.checked)}
                className="mt-0.5 accent-teal-700"
              />
              <span>
                <span className="font-semibold text-slate-900 block">Barang layak jual (kembalikan ke stok)</span>
                <span className="text-[11px] text-slate-500">
                  Jika tidak dicentang (barang rusak/cacat), stok gudang tidak bertambah dan HPP tidak dibalik.
                </span>
              </span>
            </label>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Akun Sumber Refund</label>
              <select
                value={returnAccountId}
                onChange={(e) => setReturnAccountId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                {cashAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({formatIDR(a.balance)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Alasan Retur *</label>
              <textarea
                rows={3}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Contoh: salah tipe kabel, barang cacat pabrik, dsb..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setReturnTarget(null)}
                disabled={returnBusy}
                className="px-3.5 py-2 text-xs rounded-lg border border-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                onClick={handleReturnSubmit}
                disabled={returnBusy || !returnReason.trim()}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
              >
                {returnBusy
                  ? 'Memproses...'
                  : profile.role === 'owner'
                    ? 'Proses Retur Sekarang'
                    : 'Ajukan Retur ke Owner'}
              </button>
            </div>
          </div>
        </div>
      )}
      <BarcodeScannerModal
        open={scannerOpen}
        onDetected={(code) => {
          const found = products.find(
            (p) =>
              p.active &&
              ((p.barcode || '').toLowerCase() === code.toLowerCase() ||
                p.sku.toLowerCase() === code.toLowerCase()),
          );
          if (found) {
            addToCart(found);
            onToast(`Ditambahkan: ${found.name}`, 'success');
          } else {
            setSearch(code);
            onToast(`Kode "${code}" tidak ditemukan otomatis; ditampilkan di pencarian.`, 'error');
          }
        }}
        onClose={() => setScannerOpen(false)}
      />
    </div>
  );
}
