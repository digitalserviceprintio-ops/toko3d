import { useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  Bell,
  BookOpen,
  Boxes,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock,
  History,
  KeyRound,
  LayoutDashboard,
  LogIn,
  LogOut,
  Mail,
  Menu,
  Monitor,
  Pin,
  PinOff,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { auth, db } from './lib/firebase';
import {
  computeFinancialStatements,
  DEFAULT_CASH_ACCOUNTS,
  DEFAULT_COA,
} from './lib/accounting';
import { DEFAULT_STOCK_LOCATIONS } from './lib/inventoryUtils';
import {
  DEFAULT_STORE_ID,
  ensureUserProfile,
  initializeStoreBaseData,
  seedDemoData,
} from './lib/storeService';
import type {
  AppNotification,
  Approval,
  AuditLog,
  CashAccount,
  CashMovement,
  Category,
  ChartOfAccount,
  Expense,
  InventoryMovement,
  InventorySubRoute,
  JournalEntry,
  NavRoute,
  PendingPosOrder,
  Product,
  Purchase,
  Sale,
  ServiceTransaction,
  Shift,
  StockLocation,
  StockOpname,
  StockTransfer,
  StoreEvent,
  StoreSettings,
  Supplier,
  UserProfile,
} from './types';
import ErrorBoundary from './components/ErrorBoundary';
import DashboardView from './components/DashboardView';
import PosView from './components/PosView';
import ServicesView from './components/ServicesView';
import InventoryView, { INVENTORY_SUBMENUS } from './components/InventoryView';
import FinanceView from './components/FinanceView';
import AccountingView from './components/AccountingView';
import ShiftsView from './components/ShiftsView';
import AuditView from './components/AuditView';
import SettingsView from './components/SettingsView';
import VirtualStore3D, { type VirtualStore3DExternalActions } from './components/VirtualStore3D';
import ReceiptModal from './components/ReceiptModal';
import QueueHistoryDrawer, { type QueueHistoryTab } from './components/QueueHistoryDrawer';
import StaffReportsDrawer, { type StaffReportTab } from './components/StaffReportsDrawer';
import OperationalHoursDrawer, { type OperationalTab } from './components/OperationalHoursDrawer';
import AuthModal, { mapFirebaseAuthError, type AuthModalMode } from './components/AuthModal';
import PWAInstallButton from './components/PWAInstallButton';
import OfflineIndicator from './components/OfflineIndicator';
import type { CatalogServiceRequest } from './components/CustomerCatalogModal';
import {
  buildDirectCashierSale,
  buildDirectServiceTransaction,
  loadActiveQueue,
  loadDirectServices,
  loadGuestCustomerHistory,
  saveActiveQueue,
  saveDirectService,
  saveGuestCustomerSale,
  subscribeActiveQueue,
  subscribeDirectServices,
  subscribeGuestCustomerHistory,
} from './lib/guestStore';
import {
  applyStockOverrides,
  loadCashierReports,
  loadStockOverrides,
  subscribeCashierReports,
  subscribeStockOverrides,
  type CashierReportSubmission,
  type StockOverrideMap,
} from './lib/staffReportsStore';
import { SAMPLE_PRODUCTS_50 } from './lib/sampleCatalog';
import {
  loadActiveClosingDraft,
  loadSchedule,
  subscribeActiveClosingDraft,
  subscribeSchedule,
  type OperationalClosingDraft,
  type OperationalSchedule,
} from './lib/operationsStore';

const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'Konter SmartCell 3D',
  tagline: 'Kasir, stok barang, layanan konter, dan pembukuan harian toko',
  address: 'Jl. Merdeka Raya No. 18, Jakarta',
  phone: '0812-3456-7890',
  receiptFooter: 'Terima kasih sudah berbelanja. Simpan struk ini jika perlu penukaran.',
  requireApprovalForVoid: true,
  requireApprovalForAdjustment: true,
  expenseApprovalLimit: 250000,
  initialized: false,
  demoSeeded: false,
  ownerUid: '',
};

function tsMillis(ts?: Timestamp | null): number {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  return 0;
}

function sortByFieldDesc<T>(rows: T[], getter: (row: T) => Timestamp | undefined): T[] {
  return [...rows].sort((a, b) => tsMillis(getter(b)) - tsMillis(getter(a)));
}

function isInventoryRoute(route: NavRoute): boolean {
  return route === 'inventory' || route.startsWith('inv_');
}

function toInventorySubRoute(route: NavRoute): InventorySubRoute {
  if (route.startsWith('inv_')) return route as InventorySubRoute;
  return 'inv_dashboard';
}

interface NavItem {
  id: NavRoute;
  label: string;
  icon: typeof LayoutDashboard;
  ownerOnly?: boolean;
}

const TOP_NAV: NavItem[] = [
  { id: 'store3d', label: 'Toko Virtual 3D', icon: Monitor },
  { id: 'dashboard', label: 'Dashboard Admin', icon: LayoutDashboard },
  { id: 'pos', label: 'POS / Kasir', icon: ShoppingBag },
  { id: 'services', label: 'Layanan Konter', icon: Smartphone },
];

const BOTTOM_NAV: NavItem[] = [
  { id: 'finance', label: 'Kas & Rekening', icon: Wallet },
  { id: 'accounting', label: 'Akuntansi', icon: BookOpen, ownerOnly: true },
  { id: 'shifts', label: 'Shift Kasir', icon: Clock },
  { id: 'audit', label: 'Audit & Persetujuan', icon: ShieldCheck },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

const ROUTE_TITLES: Record<NavRoute, string> = {
  dashboard: 'Dashboard Admin',
  pos: 'POS / Kasir',
  services: 'Layanan Konter & Keuangan',
  inventory: 'Produk & Stok Barang',
  inv_dashboard: 'Dashboard Persediaan',
  inv_products: 'Daftar Produk',
  inv_categories: 'Kategori Produk',
  inv_suppliers: 'Supplier / Pemasok',
  inv_purchases: 'Pembelian Barang',
  inv_stock_in: 'Stok Masuk',
  inv_stock_out: 'Stok Keluar',
  inv_transfers: 'Mutasi Stok',
  inv_opname: 'Stock Opname',
  inv_min_stock: 'Stok Minimum',
  inv_history: 'Riwayat Stok',
  inv_labels: 'Barcode & Label',
  inv_reports: 'Laporan Persediaan',
  finance: 'Kas, Rekening & Pengeluaran',
  accounting: 'Akuntansi & Laporan Keuangan',
  shifts: 'Shift Kasir & Tutup Kas',
  audit: 'Audit Log, Notifikasi & Persetujuan',
  store3d: 'Simulasi Toko Virtual 3D',
  settings: 'Pengaturan Toko & Pengguna',
};

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode>('login');
  const [pendingVerifyUser, setPendingVerifyUser] = useState<FirebaseUser | null>(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [route, setRoute] = useState<NavRoute>('store3d');
  const [invExpanded, setInvExpanded] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vs3d_sidebar_pinned') === '1';
    } catch {
      return false;
    }
  });
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [lightweightMode, setLightweightMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vs3d_lightweight') === '1';
    } catch {
      return false;
    }
  });

  // Domain state synced strictly from Firestore
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_SETTINGS);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [locations, setLocations] = useState<StockLocation[]>(
    DEFAULT_STOCK_LOCATIONS as StockLocation[],
  );
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [opnames, setOpnames] = useState<StockOpname[]>([]);
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>(
    DEFAULT_CASH_ACCOUNTS as CashAccount[],
  );
  const [cashMovements, setCashMovements] = useState<CashMovement[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [services, setServices] = useState<ServiceTransaction[]>([]);
  const [coaList, setCoaList] = useState<ChartOfAccount[]>(DEFAULT_COA as ChartOfAccount[]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [events, setEvents] = useState<StoreEvent[]>([]);

  // Modal & toast state
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [receiptService, setReceiptService] = useState<ServiceTransaction | null>(null);
  const [autoPrintReceipt, setAutoPrintReceipt] = useState(false);
  const [pendingPosOrder, setPendingPosOrder] = useState<PendingPosOrder | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  // Shared live queue & customer history drawer (works with and without login)
  const [guestSales, setGuestSales] = useState<Sale[]>(() => loadGuestCustomerHistory());
  const [directServices, setDirectServices] = useState<ServiceTransaction[]>(() =>
    loadDirectServices(),
  );
  const [activeQueue, setActiveQueue] = useState<PendingPosOrder[]>(() => loadActiveQueue());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<QueueHistoryTab>('queue');
  const [reportsOpen, setReportsOpen] = useState(false);
  const [reportsTab, setReportsTab] = useState<StaffReportTab>('owner');
  const [cashierReports, setCashierReports] = useState<CashierReportSubmission[]>(() =>
    loadCashierReports(),
  );
  const [stockOverrides, setStockOverrides] = useState<StockOverrideMap>(() =>
    loadStockOverrides(),
  );
  const [opsOpen, setOpsOpen] = useState(false);
  const [opsTab, setOpsTab] = useState<OperationalTab>('schedule');
  const [opsSchedule, setOpsSchedule] = useState<OperationalSchedule>(() => loadSchedule());
  const [opsClosingDraft, setOpsClosingDraft] = useState<OperationalClosingDraft | null>(() =>
    loadActiveClosingDraft(),
  );
  const store3dActionsRef = useRef<VirtualStore3DExternalActions | null>(null);

  useEffect(() => subscribeGuestCustomerHistory(setGuestSales), []);
  useEffect(() => subscribeDirectServices(setDirectServices), []);
  useEffect(() => subscribeActiveQueue(setActiveQueue), []);
  useEffect(() => subscribeCashierReports(setCashierReports), []);
  useEffect(() => subscribeStockOverrides(setStockOverrides), []);
  useEffect(() => subscribeSchedule(setOpsSchedule), []);
  useEffect(() => subscribeActiveClosingDraft(setOpsClosingDraft), []);

  const opsClosingProgress = useMemo(() => {
    if (!opsClosingDraft) return null;
    const done = opsClosingDraft.reports.filter((r) => r.status === 'submitted').length;
    return { done, total: opsClosingDraft.reports.length };
  }, [opsClosingDraft]);

  const openOps = (nextTab: OperationalTab = 'schedule') => {
    setOpsTab(nextTab);
    setOpsOpen(true);
  };

  const handleQueueChange = (nextQueue: PendingPosOrder[]) => {
    setActiveQueue(nextQueue);
    saveActiveQueue(nextQueue);
  };

  const unreadReportsCount = useMemo(
    () => cashierReports.filter((r) => r.status === 'submitted').length,
    [cashierReports],
  );

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
  };

  const combinedSalesHistory = useMemo(() => {
    const map = new Map<string, Sale>();
    for (const s of sales) map.set(s.invoiceNo || s.id, s);
    for (const s of guestSales) {
      if (!map.has(s.invoiceNo || s.id)) map.set(s.invoiceNo || s.id, s);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt ? b.createdAt.toMillis() : 0;
      return tb - ta;
    });
  }, [sales, guestSales]);

  const combinedServicesHistory = useMemo(() => {
    const map = new Map<string, ServiceTransaction>();
    for (const sv of services) map.set(sv.trxNo || sv.id, sv);
    for (const sv of directServices) {
      if (!map.has(sv.trxNo || sv.id)) map.set(sv.trxNo || sv.id, sv);
    }
    return Array.from(map.values()).sort((a, b) => {
      const ta = a.createdAt ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt ? b.createdAt.toMillis() : 0;
      return tb - ta;
    });
  }, [services, directServices]);

  const handleSubmitDirectService = (req: CatalogServiceRequest) => {
    const trx = buildDirectServiceTransaction(req);
    const updated = saveDirectService(trx);
    setDirectServices(updated);
    setReceiptSale(null);
    setAutoPrintReceipt(true);
    setReceiptService(trx);
    const svcTitle = trx.serviceType === 'tarik_tunai' ? 'Tarik Tunai' : 'Layanan Konter';
    showToast(
      `Staf Layanan memproses ${svcTitle} ${trx.trxNo} (${trx.customerName}) · Admin Rp ${trx.serviceFee.toLocaleString('id-ID')}.`,
      'success',
    );
  };

  const handleCompleteGuestOrder = (
    order: PendingPosOrder,
    rows: { product: Product; qty: number; subtotal: number }[],
    paidAmount: number,
  ) => {
    const directSale = buildDirectCashierSale(order, rows, paidAmount);
    const updated = saveGuestCustomerSale(directSale);
    setGuestSales(updated);
    setReceiptService(null);
    setAutoPrintReceipt(true);
    setReceiptSale(directSale);
    showToast(
      `Kasir memproses ${directSale.invoiceNo} (${directSale.customerName}) · Kembali Rp ${directSale.changeAmount.toLocaleString('id-ID')}.`,
      'success',
    );
  };

  const openDrawer = (nextTab: QueueHistoryTab) => {
    setDrawerTab(nextTab);
    setDrawerOpen(true);
  };

  const openReports = (nextTab: StaffReportTab = 'owner') => {
    setReportsTab(nextTab);
    setReportsOpen(true);
  };

  const handleTrigger3DSkill = (skill: 'owner_inspect' | 'warehouse_audit' | 'cashier_report') => {
    if (profile && route !== 'store3d' && route !== 'dashboard') navigateTo('store3d');
    window.setTimeout(() => {
      if (skill === 'owner_inspect') store3dActionsRef.current?.triggerOwnerInspect();
      else if (skill === 'warehouse_audit') store3dActionsRef.current?.triggerWarehouseAudit();
      else store3dActionsRef.current?.triggerCashierReport();
    }, 60);
  };

  // Read-only catalog preview items strictly for the unauthenticated landing showcase (with live warehouse overrides)
  const guestPreviewProducts = useMemo<Product[]>(
    () =>
      applyStockOverrides(
        SAMPLE_PRODUCTS_50.map((p) => ({
          id: p.id,
          sku: p.sku,
          barcode: p.barcode,
          name: p.name,
          description: p.description,
          categoryId: p.categoryId,
          categoryName: p.categoryName,
          brand: p.brand,
          unit: p.unit,
          avgCost: p.avgCost,
          sellPrice: p.sellPrice,
          stockQty: p.stockQty,
          minStock: p.minStock,
          isPhysical: true,
          supplierId: p.supplierId,
          supplierName: p.supplierName,
          locationId: p.locationId,
          locationName: p.locationName,
          active: true,
        })),
        stockOverrides,
      ),
    [stockOverrides],
  );

  // Unified catalog shared identically across Main View, Dashboard Admin, and Toko Virtual 3D
  const syncedStoreProducts = useMemo<Product[]>(
    () =>
      products.length > 0
        ? applyStockOverrides(products, stockOverrides)
        : guestPreviewProducts,
    [products, guestPreviewProducts, stockOverrides],
  );

  // If a guest checked out items from the landing catalog and signed in, go straight to Kasir POS
  useEffect(() => {
    if (profile && pendingPosOrder && route === 'store3d') {
      setRoute('pos');
    }
  }, [profile, pendingPosOrder, route]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const toggleLightweight = () => {
    setLightweightMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('vs3d_lightweight', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const loadAuthenticatedProfile = async (fbUser: FirebaseUser) => {
    const p = await ensureUserProfile({
      uid: fbUser.uid,
      email: fbUser.email,
      displayName: fbUser.displayName,
    });
    setProfile(p);
    setPendingVerifyUser(null);
    if (p.role === 'owner') {
      await initializeStoreBaseData(p);
    }
    if (p.role !== 'owner') {
      setRoute((curr) => (curr === 'accounting' ? 'pos' : curr));
    }
  };

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setAuthError('');
      if (!fbUser) {
        setProfile(null);
        setPendingVerifyUser(null);
        setAuthReady(true);
        return;
      }
      if (!fbUser.emailVerified) {
        setProfile(null);
        setPendingVerifyUser(fbUser);
        setAuthReady(true);
        return;
      }
      try {
        await loadAuthenticatedProfile(fbUser);
      } catch (err) {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Gagal memuat profil pengguna. Silakan coba masuk kembali.',
        );
        setProfile(null);
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  // Role-scoped Firestore real-time listeners
  useEffect(() => {
    if (!authReady || !profile) return;

    const isOwner = profile.role === 'owner';
    const uid = profile.uid;
    const unsubs: (() => void)[] = [];

    const onSubError = (label: string) => (err: Error) => {
      console.error(`Snapshot error [${label}]:`, err.message);
    };

    unsubs.push(
      onSnapshot(
        doc(db, 'store_settings', DEFAULT_STORE_ID),
        (snap) => {
          if (snap.exists()) {
            setSettings({ id: snap.id, ...(snap.data() as StoreSettings) });
          }
        },
        onSubError('store_settings'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'categories'), limit(100)),
        (snap) => {
          setCategories(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Category, 'id'>) })));
        },
        onSubError('categories'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'products'), limit(300)),
        (snap) => {
          setProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
        },
        onSubError('products'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'suppliers'), limit(100)),
        (snap) => {
          setSuppliers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Supplier, 'id'>) })));
        },
        onSubError('suppliers'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'stock_locations'), limit(50)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StockLocation, 'id'>),
          }));
          rows.sort((a, b) => a.code.localeCompare(b.code));
          setLocations(rows.length > 0 ? rows : (DEFAULT_STOCK_LOCATIONS as StockLocation[]));
        },
        onSubError('stock_locations'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'stock_transfers'), limit(150)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StockTransfer, 'id'>),
          }));
          setTransfers(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('stock_transfers'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'stock_opnames'), limit(150)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StockOpname, 'id'>),
          }));
          setOpnames(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('stock_opnames'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'cash_accounts'), limit(30)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CashAccount, 'id'>),
          }));
          rows.sort((a, b) => a.code.localeCompare(b.code));
          setCashAccounts(rows.length > 0 ? rows : (DEFAULT_CASH_ACCOUNTS as CashAccount[]));
        },
        onSubError('cash_accounts'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'chart_of_accounts'), limit(100)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            ...(d.data() as ChartOfAccount),
            code: d.id,
          }));
          rows.sort((a, b) => a.code.localeCompare(b.code));
          setCoaList(rows.length > 0 ? rows : (DEFAULT_COA as ChartOfAccount[]));
        },
        onSubError('chart_of_accounts'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'inventory_movements'), limit(300)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<InventoryMovement, 'id'>),
          }));
          setMovements(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('inventory_movements'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'store_events'), orderBy('createdAt', 'desc'), limit(80)),
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StoreEvent, 'id'>),
          }));
          setEvents(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('store_events'),
      ),
    );

    const salesQuery = isOwner
      ? query(collection(db, 'sales'), limit(200))
      : query(collection(db, 'sales'), where('cashierUid', '==', uid), limit(150));
    unsubs.push(
      onSnapshot(
        salesQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Sale, 'id'>) }));
          setSales(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('sales'),
      ),
    );

    const servicesQuery = isOwner
      ? query(collection(db, 'service_transactions'), limit(200))
      : query(collection(db, 'service_transactions'), where('cashierUid', '==', uid), limit(150));
    unsubs.push(
      onSnapshot(
        servicesQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<ServiceTransaction, 'id'>),
          }));
          setServices(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('service_transactions'),
      ),
    );

    const shiftsQuery = isOwner
      ? query(collection(db, 'shifts'), limit(100))
      : query(collection(db, 'shifts'), where('cashierUid', '==', uid), limit(60));
    unsubs.push(
      onSnapshot(
        shiftsQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Shift, 'id'>) }));
          setShifts(sortByFieldDesc(rows, (r) => r.openedAt));
        },
        onSubError('shifts'),
      ),
    );

    const expensesQuery = isOwner
      ? query(collection(db, 'expenses'), limit(150))
      : query(collection(db, 'expenses'), where('createdBy', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        expensesQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Expense, 'id'>) }));
          setExpenses(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('expenses'),
      ),
    );

    const approvalsQuery = isOwner
      ? query(collection(db, 'approvals'), limit(150))
      : query(collection(db, 'approvals'), where('requestedBy', '==', uid), limit(100));
    unsubs.push(
      onSnapshot(
        approvalsQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Approval, 'id'>),
          }));
          setApprovals(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('approvals'),
      ),
    );

    const cashMovesQuery = isOwner
      ? query(collection(db, 'cash_movements'), limit(200))
      : query(collection(db, 'cash_movements'), where('createdBy', '==', uid), limit(120));
    unsubs.push(
      onSnapshot(
        cashMovesQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<CashMovement, 'id'>),
          }));
          setCashMovements(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('cash_movements'),
      ),
    );

    const notifQuery = isOwner
      ? query(collection(db, 'notifications'), limit(100))
      : query(
          collection(db, 'notifications'),
          where('targetRole', 'in', ['all', 'kasir']),
          limit(80),
        );
    unsubs.push(
      onSnapshot(
        notifQuery,
        (snap) => {
          const rows = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AppNotification, 'id'>),
          }));
          setNotifications(sortByFieldDesc(rows, (r) => r.createdAt));
        },
        onSubError('notifications'),
      ),
    );

    const usersQuery = isOwner
      ? query(collection(db, 'users'), limit(50))
      : query(collection(db, 'users'), where('uid', '==', uid), limit(5));
    unsubs.push(
      onSnapshot(
        usersQuery,
        (snap) => {
          setUsers(snap.docs.map((d) => d.data() as UserProfile));
        },
        onSubError('users'),
      ),
    );

    if (isOwner) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'purchases'), limit(150)),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<Purchase, 'id'>),
            }));
            setPurchases(sortByFieldDesc(rows, (r) => r.createdAt));
          },
          onSubError('purchases'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'journal_entries'), limit(300)),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<JournalEntry, 'id'>),
            }));
            setJournals(sortByFieldDesc(rows, (r) => r.createdAt));
          },
          onSubError('journal_entries'),
        ),
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'audit_logs'), limit(200)),
          (snap) => {
            const rows = snap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<AuditLog, 'id'>),
            }));
            setAuditLogs(sortByFieldDesc(rows, (r) => r.createdAt));
          },
          onSubError('audit_logs'),
        ),
      );
    } else {
      setPurchases([]);
      setJournals([]);
      setAuditLogs([]);
    }

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [authReady, profile]);

  const statements = useMemo(
    () => computeFinancialStatements(coaList, journals),
    [coaList, journals],
  );

  const activeShift = useMemo(
    () =>
      profile
        ? shifts.find((s) => s.status === 'open' && s.cashierUid === profile.uid) ?? null
        : null,
    [shifts, profile],
  );

  const pendingApprovalsCount = useMemo(
    () => approvals.filter((a) => a.status === 'pending').length,
    [approvals],
  );

  const unreadNotifsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const quickSearchResults = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return [];
    return products
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          (p.barcode || '').toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [globalSearch, products]);

  const openAuthModal = (mode: AuthModalMode = 'login') => {
    setAuthError('');
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  };

  const handleResendVerification = async () => {
    if (!pendingVerifyUser) return;
    setVerifyBusy(true);
    try {
      await sendEmailVerification(pendingVerifyUser);
      showToast(
        `Email verifikasi dikirim ulang ke ${pendingVerifyUser.email ?? 'alamat email Anda'}.`,
        'success',
      );
    } catch (err) {
      showToast(mapFirebaseAuthError(err), 'error');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleCheckEmailVerified = async () => {
    const current = auth.currentUser ?? pendingVerifyUser;
    if (!current) return;
    setVerifyBusy(true);
    setAuthError('');
    try {
      await current.reload();
      if (!current.emailVerified) {
        showToast('Email belum terverifikasi. Klik tautan di inbox/spam Anda terlebih dahulu.', 'error');
        return;
      }
      await current.getIdToken(true);
      await loadAuthenticatedProfile(current);
      showToast('Email terverifikasi! Selamat datang di dashboard toko.', 'success');
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleSendResetForCurrentUser = async () => {
    if (!profile?.email) return;
    const hasPasswordProvider = (auth.currentUser?.providerData ?? []).some(
      (pd) => pd.providerId === 'password',
    );
    if (!hasPasswordProvider) {
      showToast(
        'Akun ini masuk menggunakan Google. Pengaturan password dikelola langsung dari akun Google Anda.',
        'error',
      );
      return;
    }
    setResetBusy(true);
    try {
      await sendPasswordResetEmail(auth, profile.email);
      showToast(`Tautan reset password dikirim ke ${profile.email}.`, 'success');
    } catch (err) {
      showToast(mapFirebaseAuthError(err), 'error');
    } finally {
      setResetBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setPendingVerifyUser(null);
      setRoute('dashboard');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal keluar.', 'error');
    }
  };

  const handleSeedDemo = async () => {
    if (!profile) return;
    try {
      await seedDemoData(profile, coaList, cashAccounts);
      showToast('Data [DEMO] berhasil dimuat ke database.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Gagal memuat data demo.', 'error');
    }
  };

  const handleExportBackup = () => {
    const payload = {
      backupVersion: 2,
      exportedAt: new Date().toISOString(),
      storeSettings: settings,
      categories,
      products,
      suppliers,
      stockLocations: locations,
      purchases,
      inventoryMovements: movements,
      stockTransfers: transfers,
      stockOpnames: opnames,
      cashAccounts,
      cashMovements,
      chartOfAccounts: coaList,
      sales,
      serviceTransactions: services,
      shifts,
      expenses,
      journalEntries: journals,
      approvals,
      auditLogs,
      notifications,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-virtual-store-3d-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup JSON lengkap berhasil diunduh.', 'success');
  };

  const navigateTo = (next: NavRoute) => {
    setRoute(next);
    setInvExpanded(isInventoryRoute(next));
    setMobileMenuOpen(false);
  };

  const toggleSidebarPin = () => {
    setSidebarPinned((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('vs3d_sidebar_pinned', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f5f6f8] p-6">
        <div className="text-center space-y-2">
          <div className="text-sm font-semibold text-slate-900">Virtual Store 3D</div>
          <div className="text-xs text-slate-500">Menghubungkan ke database toko...</div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="h-[100dvh] w-full overflow-hidden bg-[#eef2f6] flex flex-col">
        {/* Floating Pill Navbar (Guest Mode) */}
        <div className="shrink-0 z-30 px-2.5 pt-2.5 sm:px-5 sm:pt-3.5 pb-1.5 pointer-events-none no-print">
          <header className="pointer-events-auto mx-auto w-full md:w-fit max-w-full rounded-[24px] md:rounded-full border border-white/80 bg-white/74 backdrop-blur-xl shadow-[0_14px_38px_-14px_rgba(15,23,42,0.22),0_2px_6px_rgba(15,23,42,0.05),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-slate-900/[0.06] px-2.5 py-2 md:px-2.5 md:py-1.5 flex flex-col md:flex-row md:items-center gap-2 md:gap-2.5">
            {/* Row 1 on mobile / Left on desktop: Brand + mobile Auth actions */}
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 pl-0.5 md:pr-1 min-w-0">
                <div className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-teal-700 text-white shadow-[0_6px_14px_-6px_rgba(15,118,110,0.65),inset_0_1px_0_rgba(255,255,255,0.3)] shrink-0">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div className="min-w-0 md:max-w-[165px]">
                  <h1 className="text-sm font-bold tracking-tight text-slate-900 truncate leading-tight">
                    {settings.storeName}
                  </h1>
                  <p className="text-[10px] text-slate-500 truncate leading-tight">
                    Toko 3D · Tanpa login
                  </p>
                </div>
              </div>

              {/* Mobile-only auth pills beside title */}
              <div className="flex md:hidden items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="inline-flex h-8 items-center gap-1 px-2.5 rounded-full border border-teal-200/80 bg-teal-50/85 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Daftar</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="inline-flex h-8 items-center gap-1 px-3 rounded-full bg-teal-700 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 whitespace-nowrap cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Masuk</span>
                </button>
              </div>
            </div>

            <span className="hidden md:block h-6 w-px bg-slate-900/10 shrink-0" aria-hidden="true" />

            {/* Row 2 on mobile / Center on desktop: Floating inner pill tray */}
            <div className="flex items-center justify-between md:justify-center gap-2 min-w-0">
              <nav
                aria-label="Menu cepat toko"
                className="flex-1 md:flex-none flex items-center gap-0.5 p-1 rounded-full bg-slate-900/[0.045] border border-white/70 ring-1 ring-slate-900/[0.03] overflow-x-auto no-scrollbar"
              >
                <button
                  type="button"
                  onClick={() => openDrawer('queue')}
                  className="relative inline-flex flex-1 md:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="List Antrian"
                >
                  <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="md:hidden lg:inline">Antrian</span>
                  {activeQueue.length > 0 && (
                    <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-teal-700 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {activeQueue.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => openDrawer('history')}
                  className="inline-flex flex-1 md:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="Riwayat Pelanggan"
                >
                  <History className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span className="md:hidden lg:inline">Riwayat</span>
                  {guestSales.length > 0 && (
                    <span className="text-[10px] font-bold text-teal-700 tabular-nums">
                      ({guestSales.length})
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => openReports('owner')}
                  className="relative inline-flex flex-1 md:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="Laporan"
                >
                  <ClipboardList className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="md:hidden lg:inline">Laporan</span>
                  {unreadReportsCount > 0 && (
                    <span className="min-w-[17px] h-[17px] px-1 rounded-full bg-amber-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {unreadReportsCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => openOps('schedule')}
                  className={`relative inline-flex flex-1 md:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    opsSchedule.isOpen
                      ? 'bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100'
                      : 'bg-rose-50/95 text-rose-800 hover:bg-rose-100'
                  }`}
                  aria-label="Jam operasional dan tutup operasional"
                >
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xl:inline">Operasional</span>
                  <span className="text-[10px] font-bold tabular-nums">
                    {opsClosingProgress
                      ? `${opsClosingProgress.done}/${opsClosingProgress.total}`
                      : opsSchedule.isOpen
                        ? 'Buka'
                        : 'Tutup'}
                  </span>
                </button>
              </nav>

              <span className="hidden md:block h-6 w-px bg-slate-900/10 shrink-0" aria-hidden="true" />

              <div className="flex items-center gap-1.5 shrink-0">
                <PWAInstallButton variant="header" onToast={showToast} />
                <button
                  type="button"
                  onClick={() => openAuthModal('register')}
                  className="hidden md:inline-flex h-8 items-center gap-1.5 px-3 rounded-full border border-teal-200/80 bg-teal-50/85 text-xs font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap transition-all cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Daftar</span>
                </button>
                <button
                  type="button"
                  onClick={() => openAuthModal('login')}
                  className="hidden md:inline-flex h-8 items-center gap-1.5 px-3.5 rounded-full bg-teal-700 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 whitespace-nowrap transition-all cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Masuk</span>
                </button>
              </div>
            </div>
          </header>
        </div>

        {pendingVerifyUser && (
          <div className="px-3 sm:px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2 no-print shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Mail className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="break-words">
                Akun <strong>{pendingVerifyUser.email}</strong> menunggu verifikasi email sebelum
                masuk ke dashboard.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={verifyBusy}
                onClick={handleCheckEmailVerified}
                className="px-2.5 py-1 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800 disabled:opacity-55 whitespace-nowrap cursor-pointer"
              >
                {verifyBusy ? 'Memeriksa...' : 'Sudah Verifikasi'}
              </button>
              <button
                type="button"
                disabled={verifyBusy}
                onClick={handleResendVerification}
                className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 disabled:opacity-55 whitespace-nowrap cursor-pointer"
              >
                Kirim Ulang
              </button>
              <button
                type="button"
                disabled={verifyBusy}
                onClick={handleLogout}
                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-100 whitespace-nowrap cursor-pointer"
              >
                Keluar
              </button>
            </div>
          </div>
        )}

        {authError && (
          <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700 flex items-center justify-between gap-2 no-print shrink-0">
            <span className="break-words">{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError('')}
              className="p-0.5 text-red-500 hover:text-red-800 cursor-pointer"
              aria-label="Tutup error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Full-Width Responsive 3D Virtual Store */}
        <main className="relative flex-1 min-h-0 w-full">
          <VirtualStore3D
            storeName={settings.storeName}
            productCount={guestPreviewProducts.length}
            products={guestPreviewProducts}
            events={[]}
            sales={guestSales}
            fillContainer
            showCatalogButton
            guestMode
            catalogPreviewProducts={guestPreviewProducts}
            syncedQueue={activeQueue}
            onCompleteGuestOrder={handleCompleteGuestOrder}
            onSubmitServiceRequest={handleSubmitDirectService}
            onQueueChange={handleQueueChange}
            externalActionRef={store3dActionsRef}
            onToast={showToast}
            lightweightMode={lightweightMode}
            onToggleLightweight={toggleLightweight}
          />
        </main>

        <QueueHistoryDrawer
          open={drawerOpen}
          tab={drawerTab}
          onChangeTab={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          queue={activeQueue}
          products={guestPreviewProducts}
          salesHistory={guestSales}
          onProcessOrder={(orderId) => store3dActionsRef.current?.processOrder(orderId)}
          onAddMoreToOrder={(orderId) => store3dActionsRef.current?.addMoreToOrder(orderId)}
          onCancelOrder={(orderId) => store3dActionsRef.current?.cancelOrder(orderId)}
          onOpenCatalog={() => store3dActionsRef.current?.openCatalog()}
          onPrintSale={(sale) => {
            setReceiptService(null);
            setAutoPrintReceipt(false);
            setReceiptSale(sale);
          }}
        />

        <StaffReportsDrawer
          open={reportsOpen}
          tab={reportsTab}
          onChangeTab={setReportsTab}
          onClose={() => setReportsOpen(false)}
          products={guestPreviewProducts}
          salesHistory={guestSales}
          services={directServices}
          activeQueue={activeQueue}
          onTrigger3DSkill={handleTrigger3DSkill}
          onToast={showToast}
        />

        <OperationalHoursDrawer
          open={opsOpen}
          tab={opsTab}
          onChangeTab={setOpsTab}
          onClose={() => setOpsOpen(false)}
          storeName={settings.storeName}
          products={guestPreviewProducts}
          salesHistory={guestSales}
          services={directServices}
          activeQueue={activeQueue}
          onTrigger3DSkill={handleTrigger3DSkill}
          onToast={showToast}
        />

        <ReceiptModal
          settings={settings}
          sale={receiptSale}
          service={receiptService}
          autoPrintOnOpen={autoPrintReceipt}
          onToast={showToast}
          onClose={() => {
            setReceiptSale(null);
            setReceiptService(null);
            setAutoPrintReceipt(false);
          }}
        />

        <AuthModal
          open={authModalOpen}
          initialMode={authModalMode}
          storeName={settings.storeName}
          onClose={() => setAuthModalOpen(false)}
          onRegistered={(regEmail) =>
            showToast(
              `Akun Admin berhasil dibuat! Cek email ${regEmail} untuk verifikasi sebelum masuk ke dashboard.`,
              'success',
            )
          }
          onResetSent={(resetEmail) =>
            showToast(`Link reset password dikirim ke ${resetEmail}.`, 'success')
          }
        />

        <OfflineIndicator />

        {toast && (
          <div
            className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg no-print ${
              toast.type === 'error'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-teal-200 bg-white text-slate-900'
            }`}
          >
            {toast.msg}
          </div>
        )}
      </div>
    );
  }

  const visibleBottomNav = BOTTOM_NAV.filter((item) => !item.ownerOnly || profile.role === 'owner');
  const invActive = isInventoryRoute(route);
  const sidebarExpanded = sidebarPinned || sidebarHovered;
  const sidebarCollapsed = !sidebarExpanded;

  const renderSidebarLinks = (collapsed = false) => (
    <nav className={`flex-1 overflow-y-auto overflow-x-hidden py-3 space-y-0.5 ${collapsed ? 'px-2' : 'px-2.5'}`}>
      {TOP_NAV.map((item) => {
        const Icon = item.icon;
        const active = route === item.id;
        return (
          <button
            key={item.id}
            onClick={() => navigateTo(item.id)}
            title={collapsed ? item.label : undefined}
            aria-label={item.label}
            className={`w-full flex items-center rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              collapsed ? 'justify-center p-2.5' : 'gap-2.5 px-3 py-2'
            } ${
              active
                ? 'bg-teal-50 text-teal-800 font-semibold'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </button>
        );
      })}

      {/* Collapsible Produk & Stok Barang with 13 Submenus */}
      <div className="pt-1">
        <button
          onClick={() => {
            if (collapsed) {
              if (!invActive) navigateTo('inv_dashboard');
              else setInvExpanded(true);
              return;
            }
            if (!invExpanded) {
              setInvExpanded(true);
              if (!invActive) navigateTo('inv_dashboard');
            } else {
              setInvExpanded(false);
            }
          }}
          title={collapsed ? 'Produk & Stok Barang' : undefined}
          aria-label="Produk & Stok Barang"
          className={`w-full flex items-center rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            collapsed ? 'justify-center p-2.5' : 'justify-between gap-2 px-3 py-2'
          } ${
            invActive
              ? 'bg-teal-50 text-teal-800 font-semibold'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Boxes className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="truncate">Produk & Stok Barang</span>}
          </span>
          {!collapsed &&
            (invExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 shrink-0" />
            ))}
        </button>

        {invExpanded && !collapsed && (
          <div className="mt-1 ml-4 pl-2.5 border-l border-slate-200 space-y-0.5">
            {INVENTORY_SUBMENUS.map((sub) => {
              const active = toInventorySubRoute(route) === sub.id && invActive;
              return (
                <button
                  key={sub.id}
                  onClick={() => navigateTo(sub.id)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md text-[11px] whitespace-nowrap truncate transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {sub.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="pt-1 space-y-0.5">
        {visibleBottomNav.map((item) => {
          const Icon = item.icon;
          const active = route === item.id;
          const badge =
            item.id === 'audit' && (pendingApprovalsCount > 0 || unreadNotifsCount > 0)
              ? pendingApprovalsCount + unreadNotifsCount
              : 0;
          return (
            <button
              key={item.id}
              onClick={() => navigateTo(item.id)}
              title={collapsed ? item.label : undefined}
              aria-label={item.label}
              className={`relative w-full flex items-center rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                collapsed ? 'justify-center p-2.5' : 'justify-between gap-2.5 px-3 py-2'
              } ${
                active
                  ? 'bg-teal-50 text-teal-800 font-semibold'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && badge > 0 && (
                <span className="text-[11px] font-semibold tabular-nums text-amber-700">
                  {badge}
                </span>
              )}
              {collapsed && badge > 0 && (
                <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-amber-500" />
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            openOps('schedule');
          }}
          title={
            collapsed
              ? `Jam & Tutup Operasional (${opsSchedule.isOpen ? 'Buka' : 'Tutup'})`
              : undefined
          }
          aria-label="Jam & Tutup Operasional"
          className={`w-full flex items-center rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            collapsed ? 'justify-center p-2.5' : 'justify-between gap-2.5 px-3 py-2'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Clock className="w-4 h-4 shrink-0 text-teal-700" />
            {!collapsed && <span className="truncate">Jam & Tutup Operasional</span>}
          </span>
          {!collapsed && (
            <span
              className={`text-[10px] font-bold tabular-nums ${
                opsSchedule.isOpen ? 'text-emerald-700' : 'text-rose-600'
              }`}
            >
              {opsClosingProgress
                ? `${opsClosingProgress.done}/${opsClosingProgress.total}`
                : opsSchedule.isOpen
                  ? 'Buka'
                  : 'Tutup'}
            </span>
          )}
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-[100dvh] bg-[#f5f6f8] text-slate-900 flex overflow-x-clip">
      {/* Desktop Sidebar (Auto-collapse icon rail, expands on hover or when pinned) */}
      <aside
        onMouseEnter={() => setSidebarHovered(true)}
        onMouseLeave={() => setSidebarHovered(false)}
        className={`hidden lg:flex lg:flex-col lg:shrink-0 border-r border-slate-200 bg-white sticky top-0 h-[100dvh] overflow-x-hidden transition-[width] duration-200 ease-out no-print ${
          sidebarExpanded ? 'lg:w-64' : 'lg:w-[68px]'
        }`}
      >
        <div
          className={`border-b border-slate-200 flex items-center ${
            sidebarCollapsed ? 'justify-center px-2 py-4' : 'justify-between gap-2 px-4 py-4'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="h-8 w-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0"
              title={sidebarCollapsed ? settings.storeName : undefined}
            >
              <ShoppingBag className="w-4 h-4" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">{settings.storeName}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {profile.role === 'owner' ? 'Admin (Owner)' : 'Kasir'}
                </div>
              </div>
            )}
          </div>
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={toggleSidebarPin}
              title={
                sidebarPinned
                  ? 'Kembali ke mode auto (ciutkan saat tidak disentuh)'
                  : 'Sematkan sidebar agar tetap terbuka'
              }
              aria-label={sidebarPinned ? 'Aktifkan mode auto sidebar' : 'Sematkan sidebar'}
              className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer ${
                sidebarPinned
                  ? 'bg-teal-50 text-teal-700 hover:bg-teal-100'
                  : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              {sidebarPinned ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>

        {renderSidebarLinks(sidebarCollapsed)}

        <div className={`border-t border-slate-200 space-y-1.5 ${sidebarCollapsed ? 'p-2' : 'p-3'}`}>
          {!sidebarCollapsed && (
            <div className="px-2 py-1">
              <div className="text-xs font-semibold text-slate-900 truncate">{profile.name}</div>
              <div className="text-[11px] text-slate-500 truncate">{profile.email}</div>
            </div>
          )}
          <PWAInstallButton variant="sidebar" compact={sidebarCollapsed} onToast={showToast} />
          <button
            type="button"
            disabled={resetBusy}
            onClick={handleSendResetForCurrentUser}
            title="Reset Password"
            aria-label="Reset Password"
            className={`w-full flex items-center justify-center rounded-lg border border-teal-200 bg-teal-50/70 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-55 cursor-pointer ${
              sidebarCollapsed ? 'p-2' : 'gap-2 px-3 py-1.5'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && (
              <span className="truncate">{resetBusy ? 'Mengirim...' : 'Reset Password'}</span>
            )}
          </button>
          <button
            onClick={handleLogout}
            title="Keluar"
            aria-label="Keluar"
            className={`w-full flex items-center justify-center rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer ${
              sidebarCollapsed ? 'p-2' : 'gap-2 px-3 py-2'
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Keluar</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">{settings.storeName}</div>
                <div className="text-[11px] text-slate-500">
                  {profile.role === 'owner' ? 'Owner' : 'Kasir'}
                </div>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
                aria-label="Tutup menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderSidebarLinks(false)}
            <div className="px-2.5 pb-2 space-y-1 border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openDrawer('history');
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <History className="w-4 h-4 shrink-0 text-slate-500" />
                <span>Riwayat Pelanggan</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openReports('owner');
                }}
                className="w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <ClipboardList className="w-4 h-4 shrink-0 text-teal-700" />
                  <span>Laporan Pegawai</span>
                </span>
                {unreadReportsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-600 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                    {unreadReportsCount}
                  </span>
                )}
              </button>
            </div>
            <div className="p-3 border-t border-slate-200 space-y-1.5">
              <PWAInstallButton variant="sidebar" onToast={showToast} />
              <button
                type="button"
                disabled={resetBusy}
                onClick={handleSendResetForCurrentUser}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-teal-200 bg-teal-50/70 text-xs font-medium text-teal-800 hover:bg-teal-100 disabled:opacity-55 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                {resetBusy ? 'Mengirim...' : 'Reset Password'}
              </button>
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Floating Pill Navbar (Authenticated Mode) */}
        <div className="sticky top-0 z-30 px-2.5 pt-2.5 sm:px-4 sm:pt-3.5 lg:px-6 pb-1.5 pointer-events-none no-print">
          <header className="pointer-events-auto mx-auto w-full md:w-fit max-w-full rounded-[24px] md:rounded-full border border-white/80 bg-white/76 backdrop-blur-xl shadow-[0_14px_38px_-14px_rgba(15,23,42,0.2),0_2px_6px_rgba(15,23,42,0.05),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-slate-900/[0.06] px-2.5 py-2 md:px-2.5 md:py-1.5 flex flex-col sm:flex-row sm:items-center gap-2 md:gap-2.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 pl-0.5 md:pr-1 min-w-0">
                <button
                  onClick={() => setMobileMenuOpen(true)}
                  className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/75 bg-white/75 text-slate-700 hover:bg-white shadow-xs shrink-0 cursor-pointer"
                  aria-label="Buka menu"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <div className="min-w-0 md:max-w-[180px] xl:max-w-[230px]">
                  <div className="flex items-center gap-1 text-sm font-bold text-slate-900 truncate whitespace-nowrap leading-tight">
                    {invActive && (
                      <>
                        <span className="hidden xl:inline text-slate-400 font-medium">Stok</span>
                        <span className="hidden xl:inline text-slate-300">/</span>
                      </>
                    )}
                    <span className="truncate">{ROUTE_TITLES[route]}</span>
                  </div>
                  <div className="hidden sm:block text-[10px] text-slate-500 truncate whitespace-nowrap leading-tight">
                    {activeShift ? `Shift ${activeShift.shiftNo}` : 'Belum buka shift'} ·{' '}
                    {profile.role === 'owner' ? 'Admin' : 'Kasir'}
                  </div>
                </div>
              </div>

              {/* Mobile-only right utility pills beside title */}
              <div className="flex sm:hidden items-center gap-1.5 shrink-0">
                <button
                  onClick={toggleLightweight}
                  className="inline-flex h-8 items-center px-2.5 rounded-full border border-white/75 bg-white/75 text-[11px] font-semibold text-slate-700 hover:bg-white whitespace-nowrap cursor-pointer"
                >
                  {lightweightMode ? '2D' : '3D'}
                </button>
                <button
                  onClick={() => navigateTo('audit')}
                  className="relative inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/75 bg-white/75 text-slate-700 hover:bg-white shrink-0 cursor-pointer"
                  aria-label="Notifikasi dan persetujuan"
                >
                  <Bell className="w-4 h-4" />
                  {pendingApprovalsCount + unreadNotifsCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                      {pendingApprovalsCount + unreadNotifsCount}
                    </span>
                  )}
                </button>
              </div>
            </div>

            <span className="hidden md:block h-6 w-px bg-slate-900/10 shrink-0" aria-hidden="true" />

            <div className="flex items-center gap-2 shrink-0 min-w-0">
              {/* Global Product Quick Search */}
              <div className="relative hidden xl:block w-44">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={globalSearch}
                  onChange={(e) => setGlobalSearch(e.target.value)}
                  placeholder="Cari SKU..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-full border border-white/70 bg-slate-900/[0.045] text-xs placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25 transition-all"
                />
                {quickSearchResults.length > 0 && (
                  <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-24px)] rounded-2xl border border-white/80 bg-white/95 backdrop-blur-md shadow-xl overflow-hidden z-40">
                    {quickSearchResults.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setGlobalSearch('');
                          navigateTo('inv_products');
                        }}
                        className="w-full px-3 py-2 text-left text-xs hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                          <div className="text-[10px] font-mono text-slate-400">{p.sku}</div>
                        </div>
                        <span className="text-[11px] font-semibold text-teal-700 tabular-nums shrink-0">
                          Stok {p.stockQty}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Grouped Floating Pill Menu Tray */}
              <nav
                aria-label="Menu cepat kasir"
                className="flex-1 sm:flex-none flex items-center gap-0.5 p-1 rounded-full bg-slate-900/[0.045] border border-white/70 ring-1 ring-slate-900/[0.03] overflow-x-auto no-scrollbar"
              >
                <button
                  type="button"
                  onClick={() => openDrawer('queue')}
                  className="relative inline-flex flex-1 sm:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="List antrian pelanggan"
                >
                  <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="sm:hidden lg:inline">Antrian</span>
                  {activeQueue.length > 0 && (
                    <span className="min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                      {activeQueue.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => openDrawer('history')}
                  className="inline-flex flex-1 sm:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="Riwayat pelanggan"
                >
                  <History className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span className="sm:hidden lg:inline">Riwayat</span>
                </button>
                <button
                  type="button"
                  onClick={() => openReports('owner')}
                  className="relative inline-flex flex-1 sm:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold text-slate-700 hover:bg-white/95 hover:text-slate-900 hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                  aria-label="Laporan pegawai dan owner"
                >
                  <ClipboardList className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span className="sm:hidden lg:inline">Laporan</span>
                  {unreadReportsCount > 0 && (
                    <span className="min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                      {unreadReportsCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => openOps('schedule')}
                  className={`relative inline-flex flex-1 sm:flex-none h-8 items-center justify-center gap-1.5 px-2.5 lg:px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    opsSchedule.isOpen
                      ? 'bg-emerald-50/90 text-emerald-900 hover:bg-emerald-100'
                      : 'bg-rose-50/95 text-rose-800 hover:bg-rose-100'
                  }`}
                  aria-label="Jam operasional dan tutup operasional"
                >
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden xl:inline">Operasional</span>
                  <span className="text-[10px] font-bold tabular-nums">
                    {opsClosingProgress
                      ? `${opsClosingProgress.done}/${opsClosingProgress.total}`
                      : opsSchedule.isOpen
                        ? 'Buka'
                        : 'Tutup'}
                  </span>
                </button>
              </nav>

              <span className="hidden sm:block h-6 w-px bg-slate-900/10 shrink-0" aria-hidden="true" />

              <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                <button
                  onClick={toggleLightweight}
                  className="inline-flex h-8 items-center px-3 rounded-full border border-white/75 bg-white/75 text-xs font-semibold text-slate-700 hover:bg-white hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
                >
                  {lightweightMode ? '2D Ringan' : '3D Aktif'}
                </button>
                <button
                  onClick={() => navigateTo('audit')}
                  className="relative inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/75 bg-white/75 text-slate-700 hover:bg-white hover:shadow-xs shrink-0 transition-all cursor-pointer"
                  aria-label="Notifikasi dan persetujuan"
                >
                  <Bell className="w-4 h-4" />
                  {pendingApprovalsCount + unreadNotifsCount > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-600 text-[10px] font-bold text-white flex items-center justify-center tabular-nums">
                      {pendingApprovalsCount + unreadNotifsCount}
                    </span>
                  )}
                </button>
              </div>
            </div>
          </header>
        </div>

        <main
          className={`flex-1 w-full mx-auto min-w-0 ${
            route === 'store3d'
              ? 'p-2 sm:p-4 lg:p-5 max-w-none'
              : 'p-3 sm:p-4 lg:p-6 max-w-[1600px]'
          }`}
        >
          {route === 'dashboard' && (
            <DashboardView
              profile={profile}
              settings={settings}
              statements={statements}
              sales={sales}
              combinedSales={combinedSalesHistory}
              services={combinedServicesHistory}
              products={products}
              storeProducts={syncedStoreProducts}
              categories={categories}
              coaList={coaList}
              purchases={purchases}
              cashAccounts={cashAccounts}
              shifts={shifts}
              hasActiveShift={Boolean(activeShift)}
              approvals={approvals}
              events={events}
              activeQueue={activeQueue}
              onQueueChange={handleQueueChange}
              onSendCatalogToPos={(order) => {
                setPendingPosOrder(order);
                navigateTo('pos');
              }}
              onCompleteGuestOrder={handleCompleteGuestOrder}
              onSubmitServiceRequest={handleSubmitDirectService}
              store3dActionsRef={store3dActionsRef}
              lightweightMode={lightweightMode}
              onToggleLightweight={toggleLightweight}
              onToast={showToast}
              onNavigate={navigateTo}
              onSeedDemo={handleSeedDemo}
            />
          )}

          {route === 'pos' && (
            <PosView
              profile={profile}
              activeShift={activeShift}
              products={products}
              cashAccounts={cashAccounts}
              coaList={coaList}
              sales={sales}
              pendingOrder={pendingPosOrder}
              onClearPendingOrder={() => setPendingPosOrder(null)}
              onGoToShift={() => navigateTo('shifts')}
              onShowReceipt={(sale, autoPrint = false) => {
                setReceiptService(null);
                setAutoPrintReceipt(autoPrint);
                setReceiptSale(sale);
              }}
              onToast={showToast}
            />
          )}

          {route === 'services' && (
            <ServicesView
              profile={profile}
              activeShift={activeShift}
              cashAccounts={cashAccounts}
              coaList={coaList}
              journals={journals}
              services={services}
              onGoToShift={() => navigateTo('shifts')}
              onShowServiceReceipt={(trx) => {
                setReceiptSale(null);
                setAutoPrintReceipt(false);
                setReceiptService(trx);
              }}
              onToast={showToast}
            />
          )}

          {invActive && (
            <InventoryView
              activeSubRoute={toInventorySubRoute(route)}
              onSelectSubRoute={navigateTo}
              profile={profile}
              products={products}
              categories={categories}
              suppliers={suppliers}
              locations={locations}
              purchases={purchases}
              movements={movements}
              transfers={transfers}
              opnames={opnames}
              sales={sales}
              cashAccounts={cashAccounts}
              coaList={coaList}
              onToast={showToast}
            />
          )}

          {route === 'finance' && (
            <FinanceView
              profile={profile}
              settings={settings}
              cashAccounts={cashAccounts}
              cashMovements={cashMovements}
              expenses={expenses}
              coaList={coaList}
              onToast={showToast}
            />
          )}

          {route === 'accounting' && profile.role === 'owner' && (
            <AccountingView
              profile={profile}
              coaList={coaList}
              journals={journals}
              statements={statements}
              onToast={showToast}
            />
          )}

          {route === 'shifts' && (
            <ShiftsView
              profile={profile}
              shifts={shifts}
              activeShift={activeShift}
              cashAccounts={cashAccounts}
              coaList={coaList}
              onToast={showToast}
            />
          )}

          {route === 'audit' && (
            <AuditView
              profile={profile}
              approvals={approvals}
              auditLogs={auditLogs}
              notifications={notifications}
              sales={sales}
              products={products}
              journals={journals}
              cashAccounts={cashAccounts}
              coaList={coaList}
              expenses={expenses}
              shifts={shifts}
              onToast={showToast}
            />
          )}

          {route === 'store3d' && (
            <div className="h-[calc(100dvh-104px)] min-h-[520px] w-full rounded-xl border border-slate-200 overflow-hidden bg-[#eef2f6]">
              <VirtualStore3D
                storeName={settings.storeName}
                productCount={syncedStoreProducts.length}
                products={syncedStoreProducts}
                catalogPreviewProducts={syncedStoreProducts}
                categories={categories}
                coaList={coaList}
                profile={profile}
                events={events}
                sales={combinedSalesHistory}
                services={combinedServicesHistory}
                fillContainer
                showCatalogButton
                hasActiveShift={Boolean(activeShift)}
                syncedQueue={activeQueue}
                onNavigate={navigateTo}
                onSendCatalogToPos={(order) => {
                  setPendingPosOrder(order);
                  navigateTo('pos');
                }}
                onCompleteGuestOrder={handleCompleteGuestOrder}
                onSubmitServiceRequest={handleSubmitDirectService}
                onQueueChange={handleQueueChange}
                externalActionRef={store3dActionsRef}
                onToast={showToast}
                lightweightMode={lightweightMode}
                onToggleLightweight={toggleLightweight}
              />
            </div>
          )}

          {route === 'settings' && (
            <SettingsView
              profile={profile}
              settings={settings}
              users={users}
              onExportBackup={handleExportBackup}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      <QueueHistoryDrawer
        open={drawerOpen}
        tab={drawerTab}
        onChangeTab={setDrawerTab}
        onClose={() => setDrawerOpen(false)}
        queue={activeQueue}
        products={syncedStoreProducts}
        salesHistory={combinedSalesHistory}
        onProcessOrder={(orderId) => {
          if (route !== 'store3d' && route !== 'dashboard') navigateTo('store3d');
          window.setTimeout(() => store3dActionsRef.current?.processOrder(orderId), 60);
        }}
        onAddMoreToOrder={(orderId) => {
          if (route !== 'store3d' && route !== 'dashboard') navigateTo('store3d');
          window.setTimeout(() => store3dActionsRef.current?.addMoreToOrder(orderId), 60);
        }}
        onCancelOrder={(orderId) => {
          if ((route === 'store3d' || route === 'dashboard') && store3dActionsRef.current) {
            store3dActionsRef.current.cancelOrder(orderId);
          } else {
            handleQueueChange(activeQueue.filter((o) => o.id !== orderId));
            showToast('Belanjaan konsumen dibatalkan.', 'success');
          }
        }}
        onOpenCatalog={() => {
          if (route !== 'store3d' && route !== 'dashboard') navigateTo('store3d');
          window.setTimeout(() => store3dActionsRef.current?.openCatalog(), 60);
        }}
        onPrintSale={(sale) => {
          setReceiptService(null);
          setAutoPrintReceipt(false);
          setReceiptSale(sale);
        }}
      />

      <StaffReportsDrawer
        open={reportsOpen}
        tab={reportsTab}
        onChangeTab={setReportsTab}
        onClose={() => setReportsOpen(false)}
        products={syncedStoreProducts}
        salesHistory={combinedSalesHistory}
        services={combinedServicesHistory}
        activeQueue={activeQueue}
        onTrigger3DSkill={handleTrigger3DSkill}
        onToast={showToast}
      />

      <OperationalHoursDrawer
        open={opsOpen}
        tab={opsTab}
        onChangeTab={setOpsTab}
        onClose={() => setOpsOpen(false)}
        storeName={settings.storeName}
        products={syncedStoreProducts}
        salesHistory={combinedSalesHistory}
        services={combinedServicesHistory}
        activeQueue={activeQueue}
        onTrigger3DSkill={handleTrigger3DSkill}
        onToast={showToast}
      />

      <ReceiptModal
        settings={settings}
        sale={receiptSale}
        service={receiptService}
        autoPrintOnOpen={autoPrintReceipt}
        onToast={showToast}
        onClose={() => {
          setReceiptSale(null);
          setReceiptService(null);
          setAutoPrintReceipt(false);
        }}
      />

      <OfflineIndicator />

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg no-print ${
            toast.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-teal-200 bg-teal-50 text-teal-900'
          }`}
          role="status"
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
