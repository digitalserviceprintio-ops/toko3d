import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowLeftRight,
  BookOpen,
  CreditCard,
  Database,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Trash2,
  Users,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { formatIDR, toIntIDR } from '../lib/format';
import { getStockStatus, getStockStatusLabel } from '../lib/inventoryUtils';
import type {
  CatalogServerRole,
  CrowdLevel,
  PendingPosOrder,
  Product,
  ServiceType,
  UserProfile,
} from '../types';

export interface CatalogServiceRequest {
  customerName: string;
  serviceType: ServiceType;
  provider: string;
  destination: string;
  principalAmount: number;
  serviceFee: number;
  handoverMethod: 'cash' | 'transfer' | 'qris';
  notes?: string;
}

interface CustomerCatalogModalProps {
  open: boolean;
  storeName: string;
  products: Product[];
  crowdLevel: CrowdLevel;
  activeCustomerCount: number;
  assignedServer: CatalogServerRole;
  directSelected?: boolean;
  suggestedCustomerName?: string;
  initialQty?: Record<string, number>;
  guestMode?: boolean;
  profile?: UserProfile;
  onClose: () => void;
  onPreviewIn3D: (customerName: string, server: CatalogServerRole) => void;
  onSendToPos: (order: PendingPosOrder) => void;
  onSubmitServiceRequest?: (req: CatalogServiceRequest) => void;
  onLoadSample50?: () => Promise<void>;
}

const CROWD_META: Record<
  CrowdLevel,
  { label: string; desc: string; badgeClass: string }
> = {
  sepi: {
    label: 'Toko Sepi',
    desc: 'Kasir sedang luang dan langsung memberikan katalog barang ke pelanggan.',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  sedang: {
    label: 'Toko Sedang',
    desc: 'Kasir sedang melayani, sehingga Staf Layanan membantu memberikan katalog barang, layanan konter & tarik tunai.',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  ramai: {
    label: 'Toko Ramai',
    desc: 'Antrean padat, Staf Layanan membantu memberikan katalog produk, layanan konter & tarik tunai.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

const SERVER_LABELS: Record<CatalogServerRole, string> = {
  cashier: 'Kasir',
  service: 'Staf Layanan',
  owner: 'Staf Layanan',
  warehouse: 'Staf Layanan',
};

interface CounterServicePreset {
  type: ServiceType;
  label: string;
  desc: string;
  icon: typeof Zap;
  providers: string[];
  destLabel: string;
  destPlaceholder: string;
  defaultFee: number;
  quickNominals: number[];
}

const COUNTER_SERVICE_PRESETS: CounterServicePreset[] = [
  {
    type: 'tarik_tunai',
    label: 'Tarik Tunai',
    desc: 'Tarik uang tunai dari rekening bank / e-wallet langsung di konter.',
    icon: ArrowDownCircle,
    providers: ['BRI', 'BCA', 'Mandiri', 'BNI', 'DANA', 'OVO', 'GoPay', 'ShopeePay'],
    destLabel: 'No. Rekening / Akun Asal',
    destPlaceholder: 'Mis. 0812xxxx / no. referensi transfer',
    defaultFee: 5000,
    quickNominals: [50000, 100000, 200000, 300000, 500000, 1000000],
  },
  {
    type: 'ewallet',
    label: 'Top Up E-Wallet',
    desc: 'Isi saldo DANA, OVO, GoPay, ShopeePay, dan LinkAja.',
    icon: Wallet,
    providers: ['DANA', 'OVO', 'GoPay', 'ShopeePay', 'LinkAja'],
    destLabel: 'Nomor HP E-Wallet',
    destPlaceholder: 'Mis. 081234567890',
    defaultFee: 2000,
    quickNominals: [25000, 50000, 100000, 200000, 500000],
  },
  {
    type: 'transfer',
    label: 'Transfer Bank',
    desc: 'Kirim uang ke seluruh bank nasional dengan struk bukti transfer.',
    icon: ArrowLeftRight,
    providers: ['BRI', 'BCA', 'Mandiri', 'BNI', 'BSI', 'SeaBank'],
    destLabel: 'Nomor Rekening Tujuan',
    destPlaceholder: 'Mis. 1234567890 a.n. Nama Penerima',
    defaultFee: 5000,
    quickNominals: [50000, 100000, 250000, 500000, 1000000],
  },
  {
    type: 'pulsa',
    label: 'Pulsa & Paket Data',
    desc: 'Isi ulang pulsa reguler dan kuota internet semua operator.',
    icon: Smartphone,
    providers: ['Telkomsel', 'XL / Axis', 'Indosat', 'Tri', 'Smartfren'],
    destLabel: 'Nomor HP Tujuan',
    destPlaceholder: 'Mis. 081234567890',
    defaultFee: 2000,
    quickNominals: [10000, 25000, 50000, 100000, 150000],
  },
  {
    type: 'token_listrik',
    label: 'Token Listrik PLN',
    desc: 'Pembelian token prabayar PLN langsung cetak nomor stroom.',
    icon: Zap,
    providers: ['PLN Prabayar'],
    destLabel: 'ID Pelanggan / No. Meter',
    destPlaceholder: 'Mis. 512345678901',
    defaultFee: 2500,
    quickNominals: [20000, 50000, 100000, 200000, 500000],
  },
  {
    type: 'tagihan',
    label: 'Bayar Tagihan',
    desc: 'Pembayaran PDAM, BPJS, WiFi IndiHome, Pascabayar & cicilan.',
    icon: CreditCard,
    providers: ['PDAM', 'BPJS Kesehatan', 'IndiHome / WiFi', 'PLN Pascabayar', 'Cicilan'],
    destLabel: 'ID Pelanggan / No. Tagihan',
    destPlaceholder: 'Mis. 8899001122',
    defaultFee: 3000,
    quickNominals: [50000, 100000, 150000, 250000, 500000],
  },
];

function calcTarikTunaiFee(amount: number): number {
  if (amount <= 0) return 0;
  if (amount <= 100000) return 3000;
  if (amount <= 500000) return 5000;
  if (amount <= 1000000) return 8000;
  return 10000;
}

const SAMPLE_CUSTOMER_NAMES = ['Dina', 'Raka', 'Ayu', 'Budi', 'Siti', 'Andi', 'Putri', 'Dimas'];

export default function CustomerCatalogModal({
  open,
  storeName,
  products,
  crowdLevel,
  activeCustomerCount,
  assignedServer,
  directSelected = false,
  suggestedCustomerName,
  initialQty,
  guestMode = false,
  profile,
  onClose,
  onPreviewIn3D,
  onSendToPos,
  onSubmitServiceRequest,
  onLoadSample50,
}: CustomerCatalogModalProps) {
  const isServiceStaff = assignedServer === 'service';
  const [customerName, setCustomerName] = useState(
    () =>
      suggestedCustomerName?.trim() ||
      SAMPLE_CUSTOMER_NAMES[Math.floor(Math.random() * SAMPLE_CUSTOMER_NAMES.length)],
  );
  const [catalogMode, setCatalogMode] = useState<'products' | 'services'>(() =>
    assignedServer === 'service' && !initialQty ? 'services' : 'products',
  );
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>(
    () => (initialQty ? { ...initialQty } : {}),
  );
  const [loadingSample, setLoadingSample] = useState(false);
  const [mobileTab, setMobileTab] = useState<'catalog' | 'cart'>('catalog');

  // Counter Service & Cash Withdrawal catalog state
  const [selectedServiceType, setSelectedServiceType] = useState<ServiceType>('tarik_tunai');
  const [svcProvider, setSvcProvider] = useState('BRI');
  const [svcDest, setSvcDest] = useState('');
  const [svcPrincipal, setSvcPrincipal] = useState(100000);
  const [svcFee, setSvcFee] = useState(3000);
  const [svcHandover, setSvcHandover] = useState<'cash' | 'transfer' | 'qris'>('cash');
  const [svcNotes, setSvcNotes] = useState('');

  useEffect(() => {
    if (open) {
      setCatalogMode(
        assignedServer === 'service' && !(initialQty && Object.keys(initialQty).length > 0)
          ? 'services'
          : 'products',
      );
    }
  }, [open, assignedServer, initialQty]);

  useEffect(() => {
    if (open && suggestedCustomerName?.trim()) {
      setCustomerName(suggestedCustomerName.trim());
    }
  }, [open, suggestedCustomerName]);

  useEffect(() => {
    if (open && initialQty) {
      setSelectedQty({ ...initialQty });
    }
  }, [open, initialQty]);

  const activeServicePreset = useMemo(
    () =>
      COUNTER_SERVICE_PRESETS.find((p) => p.type === selectedServiceType) ??
      COUNTER_SERVICE_PRESETS[0],
    [selectedServiceType],
  );

  const handleSelectServicePreset = (preset: CounterServicePreset) => {
    setSelectedServiceType(preset.type);
    setSvcProvider(preset.providers[0]);
    const defaultNominal = preset.quickNominals[1] ?? preset.quickNominals[0] ?? 50000;
    setSvcPrincipal(defaultNominal);
    setSvcFee(
      preset.type === 'tarik_tunai' ? calcTarikTunaiFee(defaultNominal) : preset.defaultFee,
    );
    setSvcHandover(preset.type === 'tarik_tunai' ? 'transfer' : 'cash');
  };

  const handleSvcNominalChange = (val: number) => {
    const clean = Math.max(0, toIntIDR(val));
    setSvcPrincipal(clean);
    if (selectedServiceType === 'tarik_tunai') {
      setSvcFee(calcTarikTunaiFee(clean));
    }
  };

  const handleSubmitCounterService = () => {
    if (svcPrincipal <= 0) return;
    onSubmitServiceRequest?.({
      customerName: customerName.trim() || 'Pelanggan',
      serviceType: selectedServiceType,
      provider: svcProvider,
      destination: svcDest.trim() || '-',
      principalAmount: svcPrincipal,
      serviceFee: Math.max(0, svcFee),
      handoverMethod: svcHandover,
      notes: svcNotes.trim() || undefined,
    });
    setSvcDest('');
    setSvcNotes('');
    onClose();
  };

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const categories = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of activeProducts) {
      map.set(p.categoryName, (map.get(p.categoryName) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [activeProducts]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (categoryFilter !== 'all' && p.categoryName !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.brand || '').toLowerCase().includes(q) ||
        p.categoryName.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, search, categoryFilter]);

  const { totalItems, totalAmount, pickedItems, cartRows } = useMemo(() => {
    let items = 0;
    let amount = 0;
    const picked: { productId: string; qty: number }[] = [];
    const rows: { product: Product; qty: number; subtotal: number }[] = [];
    for (const p of activeProducts) {
      const q = selectedQty[p.id] ?? 0;
      if (q > 0) {
        const sub = q * p.sellPrice;
        items += q;
        amount += sub;
        picked.push({ productId: p.id, qty: q });
        rows.push({ product: p, qty: q, subtotal: sub });
      }
    }
    return { totalItems: items, totalAmount: amount, pickedItems: picked, cartRows: rows };
  }, [activeProducts, selectedQty]);

  if (!open) return null;

  const crowdMeta = CROWD_META[crowdLevel];
  const isOwner = profile?.role === 'owner';

  const adjustQty = (p: Product, delta: number) => {
    const isPhys = p.isPhysical !== false;
    setSelectedQty((prev) => {
      const curr = prev[p.id] ?? 0;
      const next = curr + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[p.id];
        return copy;
      }
      if (isPhys && next > p.stockQty) return prev;
      return { ...prev, [p.id]: next };
    });
  };

  const removeItem = (productId: string) => {
    setSelectedQty((prev) => {
      const copy = { ...prev };
      delete copy[productId];
      return copy;
    });
  };

  const handlePreview = () => {
    const resolvedName = customerName.trim() || 'Pelanggan';
    onPreviewIn3D(resolvedName, assignedServer);
    onClose();
  };

  const handleSendToPos = () => {
    if (pickedItems.length === 0) return;
    const resolvedName = customerName.trim() || 'Pelanggan';
    onSendToPos({
      id: `cat_${Date.now()}`,
      customerName: resolvedName,
      servedBy: assignedServer,
      crowdLevel,
      items: pickedItems,
    });
    setSelectedQty({});
    setMobileTab('catalog');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-5 bg-slate-900/45">
      <div className="w-full max-w-6xl h-[92dvh] max-h-[820px] rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <BookOpen className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  {isServiceStaff
                    ? `Katalog Layanan Konter, Tarik Tunai & Barang — ${storeName}`
                    : `Katalog Barang ${storeName}`}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-teal-700 text-white text-[11px] font-semibold whitespace-nowrap">
                Diberikan oleh: {SERVER_LABELS[assignedServer]}
              </span>
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${crowdMeta.badgeClass}`}
              >
                <Users className="w-3 h-3 shrink-0" />
                {crowdMeta.label} · {activeCustomerCount} pelanggan
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1">
              {isServiceStaff
                ? 'Staf Layanan memberikan katalog layanan konter (Pulsa, PLN, Tagihan, E-Wallet, Transfer), Tarik Tunai, serta produk retail.'
                : directSelected
                  ? 'Kasir menyerahkan katalog barang ke konsumen. Pilih barang ke keranjang belanjaan lalu kirim ke antrean Kasir.'
                  : crowdMeta.desc}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={handlePreview}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              Lihat Penyerahan di 3D
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 shrink-0 cursor-pointer"
              aria-label="Tutup katalog"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Service Staff Mode Switcher: Layanan Konter & Tarik Tunai vs Barang Retail */}
        {isServiceStaff && (
          <div className="px-4 sm:px-5 py-2 bg-white border-b border-slate-200 flex items-center gap-2 shrink-0 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setCatalogMode('services');
                setMobileTab('catalog');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                catalogMode === 'services'
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ArrowDownCircle className="w-3.5 h-3.5" />
              <span>Layanan Konter & Tarik Tunai</span>
            </button>
            <button
              type="button"
              onClick={() => setCatalogMode('products')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                catalogMode === 'products'
                  ? 'bg-teal-700 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              <span>Katalog Barang ({activeProducts.length})</span>
            </button>
          </div>
        )}

        {/* Guest Preview Banner */}
        {guestMode && catalogMode === 'products' && (
          <div className="px-4 sm:px-5 py-2 bg-teal-50 border-b border-teal-200 text-xs text-teal-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <span>
              Menampilkan <strong>katalog produk toko (50 item)</strong>. Pilih barang lalu antre ke Kasir 3D — <strong>langsung diproses & cetak struk otomatis tanpa perlu login</strong>.
            </span>
          </div>
        )}

        {/* Counter Services & Cash Withdrawal Catalog View (Staf Layanan) */}
        {isServiceStaff && catalogMode === 'services' ? (
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
            <div className="flex-1 min-w-0 lg:min-h-0 lg:overflow-y-auto p-4 sm:p-5 bg-slate-50/70 space-y-4">
              <div className="flex flex-wrap items-center gap-2.5 bg-white border border-slate-200 rounded-xl p-3">
                <label
                  htmlFor="svc-customer-name"
                  className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                >
                  Nama Konsumen
                </label>
                <input
                  id="svc-customer-name"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Mis. Dina, Raka..."
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 flex-1 min-w-[160px] max-w-xs focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                />
              </div>

              {/* 6 Counter Service Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {COUNTER_SERVICE_PRESETS.map((preset) => {
                  const Icon = preset.icon;
                  const active = selectedServiceType === preset.type;
                  return (
                    <button
                      key={preset.type}
                      type="button"
                      onClick={() => handleSelectServicePreset(preset)}
                      className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                        active
                          ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700/20'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div
                          className={`h-8 w-8 rounded-lg flex items-center justify-center ${
                            active ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="text-[10px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-md tabular-nums">
                          {preset.type === 'tarik_tunai'
                            ? 'Admin mulai Rp 3rb'
                            : `Fee ${formatIDR(preset.defaultFee)}`}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-900 mt-2.5">{preset.label}</div>
                      <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{preset.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Selected Service Input Form */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3.5">
                <div className="text-xs font-bold text-slate-900">
                  Detail {activeServicePreset.label}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      Provider / Bank / E-Wallet
                    </span>
                    <select
                      value={svcProvider}
                      onChange={(e) => setSvcProvider(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    >
                      {activeServicePreset.providers.map((prov) => (
                        <option key={prov} value={prov}>
                          {prov}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      {activeServicePreset.destLabel}
                    </span>
                    <input
                      value={svcDest}
                      onChange={(e) => setSvcDest(e.target.value)}
                      placeholder={activeServicePreset.destPlaceholder}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold text-slate-700 block">
                    Pilih Cepat Nominal
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {activeServicePreset.quickNominals.map((nom) => (
                      <button
                        key={nom}
                        type="button"
                        onClick={() => handleSvcNominalChange(nom)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold tabular-nums cursor-pointer ${
                          svcPrincipal === nom
                            ? 'bg-teal-700 text-white border-teal-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {formatIDR(nom)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      Nominal Pokok (Rp)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={svcPrincipal}
                      onChange={(e) => handleSvcNominalChange(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      Biaya Admin / Fee (Rp)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={svcFee}
                      onChange={(e) => setSvcFee(Math.max(0, toIntIDR(Number(e.target.value))))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs font-mono font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700">
                      {selectedServiceType === 'tarik_tunai' ? 'Asal Dana Konsumen' : 'Metode Bayar'}
                    </span>
                    <select
                      value={svcHandover}
                      onChange={(e) =>
                        setSvcHandover(e.target.value as 'cash' | 'transfer' | 'qris')
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                    >
                      <option value="transfer">Transfer Bank</option>
                      <option value="qris">QRIS</option>
                      <option value="cash">Tunai</option>
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Catatan (opsional)
                  </span>
                  <input
                    value={svcNotes}
                    onChange={(e) => setSvcNotes(e.target.value)}
                    placeholder="Mis. No. referensi transfer / nama penerima..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                  />
                </label>
              </div>
            </div>

            {/* Right Summary Panel for Counter Service & Cash Withdrawal */}
            <aside className="w-full lg:w-80 xl:w-[340px] border-t lg:border-t-0 lg:border-l border-slate-200 bg-white flex flex-col justify-between p-4 sm:p-5 shrink-0 gap-4">
              <div className="space-y-3">
                <div className="text-sm font-bold text-slate-900">
                  Ringkasan {activeServicePreset.label}
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Konsumen</span>
                    <span className="font-semibold text-slate-900 truncate">
                      {customerName.trim() || 'Pelanggan'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Dilayani oleh</span>
                    <span className="font-semibold text-teal-800">Staf Layanan</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Provider</span>
                    <span className="font-semibold text-slate-900">{svcProvider}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Nominal Pokok</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {formatIDR(svcPrincipal)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Biaya Admin / Fee</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {formatIDR(svcFee)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 pt-2 border-t border-slate-200 text-sm font-bold">
                    <span className="text-slate-900">
                      {selectedServiceType === 'tarik_tunai'
                        ? 'Total Diterima / Potong'
                        : 'Total Bayar'}
                    </span>
                    <span className="text-teal-800 font-mono tabular-nums">
                      {formatIDR(svcPrincipal + Math.max(0, svcFee))}
                    </span>
                  </div>
                </div>
                {selectedServiceType === 'tarik_tunai' && (
                  <p className="text-[11px] text-slate-600 bg-teal-50/70 border border-teal-200 rounded-lg p-2.5">
                    Uang tunai diserahkan ke konsumen:{' '}
                    <strong className="tabular-nums text-teal-900">
                      {formatIDR(svcPrincipal)}
                    </strong>{' '}
                    (biaya admin konter {formatIDR(Math.max(0, svcFee))}).
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={svcPrincipal <= 0}
                  onClick={handleSubmitCounterService}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ArrowDownCircle className="w-4 h-4" />
                  <span>
                    {selectedServiceType === 'tarik_tunai'
                      ? 'Proses Tarik Tunai & Cetak Struk'
                      : `Proses ${activeServicePreset.label} & Cetak Struk`}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handlePreview}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                  Lihat Staf Layanan di 3D
                </button>
              </div>
            </aside>
          </div>
        ) : (
        <>
        {/* Mobile Tab Switcher (Catalog vs Cart) */}
        <div className="flex lg:hidden border-b border-slate-200 bg-white shrink-0">
          <button
            onClick={() => setMobileTab('catalog')}
            className={`flex-1 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 cursor-pointer transition-colors ${
              mobileTab === 'catalog'
                ? 'border-teal-700 text-teal-800 bg-teal-50/40'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Katalog ({filteredProducts.length})
          </button>
          <button
            onClick={() => setMobileTab('cart')}
            className={`flex-1 py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 border-b-2 cursor-pointer transition-colors ${
              mobileTab === 'cart'
                ? 'border-teal-700 text-teal-800 bg-teal-50/40'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            Keranjang Belanjaan ({totalItems})
          </button>
        </div>

        {/* Main Split Body: Left Catalog | Right Shopping Cart */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* LEFT: Catalog Browser */}
          <div
            className={`${
              mobileTab === 'catalog' ? 'flex' : 'hidden'
            } lg:flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden`}
          >
            {/* Customer Name + Search + Category Filters */}
            <div className="px-4 sm:px-5 py-3 border-b border-slate-200 space-y-2.5 bg-white shrink-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-2 min-w-[200px]">
                  <label
                    htmlFor="catalog-customer-name"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Nama Konsumen
                  </label>
                  <input
                    id="catalog-customer-name"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Mis. Dina, Raka..."
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 w-32 sm:w-36 focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                  />
                </div>

                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari nama barang, merek, atau SKU..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25"
                  />
                </div>

                {isOwner && onLoadSample50 && products.length < 50 && (
                  <button
                    disabled={loadingSample}
                    onClick={async () => {
                      setLoadingSample(true);
                      try {
                        await onLoadSample50();
                      } finally {
                        setLoadingSample(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 bg-teal-50 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5 shrink-0" />
                    {loadingSample ? 'Memuat...' : 'Muat 50 Produk Sample'}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                <button
                  onClick={() => setCategoryFilter('all')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    categoryFilter === 'all'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  Semua ({activeProducts.length})
                </button>
                {categories.map(([cat, count]) => (
                  <button
                    key={cat}
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      categoryFilter === cat
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                ))}
              </div>
            </div>

            {/* Product Grid */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/70">
              {filteredProducts.length === 0 ? (
                <div className="text-center py-12 space-y-3">
                  <div className="text-sm text-slate-500">
                    {activeProducts.length === 0
                      ? 'Belum ada produk aktif di katalog toko.'
                      : 'Tidak ada produk yang cocok dengan pencarian.'}
                  </div>
                  {activeProducts.length === 0 && isOwner && onLoadSample50 && (
                    <button
                      disabled={loadingSample}
                      onClick={async () => {
                        setLoadingSample(true);
                        try {
                          await onLoadSample50();
                        } finally {
                          setLoadingSample(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5" />
                      {loadingSample ? 'Memuat...' : 'Muat 50 Produk Sample'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                  {filteredProducts.map((p) => {
                    const qty = selectedQty[p.id] ?? 0;
                    const status = getStockStatus(p);
                    const isPhys = p.isPhysical !== false;
                    const outOfStock = isPhys && p.stockQty <= 0;

                    return (
                      <div
                        key={p.id}
                        className={`rounded-xl border p-3.5 bg-white flex flex-col justify-between gap-2.5 transition-colors ${
                          qty > 0 ? 'border-teal-600 ring-1 ring-teal-600/20' : 'border-slate-200'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                                {p.name}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {p.sku} · {p.categoryName}
                              </div>
                            </div>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                                status === 'out'
                                  ? 'bg-red-50 text-red-700'
                                  : status === 'low'
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {getStockStatusLabel(status)} {isPhys ? `(${p.stockQty})` : ''}
                            </span>
                          </div>
                          {p.description && (
                            <p className="text-[11px] text-slate-500 line-clamp-2">{p.description}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-teal-800 tabular-nums whitespace-nowrap">
                              {formatIDR(p.sellPrice)}
                            </div>
                            <div className="text-[10px] text-slate-400">per {p.unit}</div>
                          </div>

                          {qty === 0 ? (
                            <button
                              disabled={outOfStock}
                              onClick={() => adjustQty(p, 1)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Plus className="w-3.5 h-3.5 shrink-0" />
                              Keranjang
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/70 p-0.5">
                              <button
                                onClick={() => adjustQty(p, -1)}
                                className="p-1 rounded-md hover:bg-white text-teal-800 cursor-pointer"
                                aria-label="Kurangi jumlah"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="min-w-[22px] text-center text-xs font-bold text-slate-900 tabular-nums">
                                {qty}
                              </span>
                              <button
                                disabled={isPhys && qty >= p.stockQty}
                                onClick={() => adjustQty(p, 1)}
                                className="p-1 rounded-md hover:bg-white text-teal-800 disabled:opacity-40 cursor-pointer"
                                aria-label="Tambah jumlah"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Dedicated Shopping Cart (Keranjang Belanjaan) Panel */}
          <aside
            className={`${
              mobileTab === 'cart' ? 'flex' : 'hidden'
            } lg:flex w-full lg:w-[330px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-200 bg-white flex-col min-h-0 overflow-hidden`}
          >
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <ShoppingCart className="w-4 h-4 text-teal-700" />
                <span>Keranjang Belanjaan</span>
                <span className="px-1.5 py-0.5 rounded bg-teal-700 text-white text-[10px] font-bold tabular-nums">
                  {totalItems}
                </span>
              </div>
              {cartRows.length > 0 && (
                <button
                  onClick={() => setSelectedQty({})}
                  className="text-[11px] font-medium text-red-600 hover:text-red-700 cursor-pointer"
                >
                  Kosongkan
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {cartRows.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-8 px-4 space-y-2">
                  <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                    <ShoppingBag className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-semibold text-slate-700">
                    Keranjang masih kosong
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Pilih barang dari katalog di sebelah kiri untuk dimasukkan ke keranjang belanjaan konsumen.
                  </p>
                </div>
              ) : (
                cartRows.map(({ product, qty, subtotal }) => {
                  const isPhys = product.isPhysical !== false;
                  return (
                    <div
                      key={product.id}
                      className="rounded-xl border border-slate-200 p-2.5 bg-slate-50/60 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2">
                            {product.name}
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums mt-0.5">
                            {formatIDR(product.sellPrice)} / {product.unit}
                          </div>
                        </div>
                        <button
                          onClick={() => removeItem(product.id)}
                          className="p-1 rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer shrink-0"
                          aria-label={`Hapus ${product.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between">
                        <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5">
                          <button
                            onClick={() => adjustQty(product, -1)}
                            className="p-1 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
                            aria-label="Kurangi jumlah"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-[20px] text-center text-xs font-bold text-slate-900 tabular-nums">
                            {qty}
                          </span>
                          <button
                            disabled={isPhys && qty >= product.stockQty}
                            onClick={() => adjustQty(product, 1)}
                            className="p-1 rounded hover:bg-slate-100 text-slate-700 disabled:opacity-40 cursor-pointer"
                            aria-label="Tambah jumlah"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="text-xs font-bold text-teal-800 tabular-nums">
                          {formatIDR(subtotal)}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Cart Summary & Send to Kasir CTA */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-3 shrink-0">
              <div className="space-y-1 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Konsumen</span>
                  <span className="font-semibold text-slate-900 truncate max-w-[160px]">
                    {customerName.trim() || 'Pelanggan'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Katalog dari</span>
                  <span className="font-medium text-slate-800">{SERVER_LABELS[assignedServer]}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Total Barang</span>
                  <span className="font-semibold text-slate-900 tabular-nums">{totalItems} item</span>
                </div>
                <div className="flex items-center justify-between pt-1.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                  <span>Total Belanja</span>
                  <span className="text-teal-800 tabular-nums">{formatIDR(totalAmount)}</span>
                </div>
              </div>

              <button
                disabled={pickedItems.length === 0}
                onClick={handleSendToPos}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>Masuk Antrean Kasir</span>
              </button>

              <button
                onClick={handlePreview}
                className="sm:hidden w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-teal-700" />
                Lihat Penyerahan di 3D
              </button>
            </div>
          </aside>
        </div>

        {/* Mobile quick sticky summary bar when browsing catalog tab with items in cart */}
        {mobileTab === 'catalog' && totalItems > 0 && (
          <div className="lg:hidden px-4 py-2.5 border-t border-teal-200 bg-teal-50 flex items-center justify-between gap-3 shrink-0">
            <div className="text-xs text-teal-900">
              <strong className="tabular-nums">{totalItems} barang</strong> ·{' '}
              <strong className="tabular-nums">{formatIDR(totalAmount)}</strong>
            </div>
            <button
              onClick={() => setMobileTab('cart')}
              className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold cursor-pointer"
            >
              Buka Keranjang
            </button>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
