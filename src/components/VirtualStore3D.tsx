import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Armchair,
  BookOpen,
  Briefcase,
  Compass,
  CreditCard,
  DoorOpen,
  Headphones,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  Package,
  Plus,
  RotateCcw,
  ShoppingCart,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CatalogServerRole,
  Category,
  ChartOfAccount,
  CrowdLevel,
  NavRoute,
  PendingPosOrder,
  Product,
  Sale,
  ServiceTransaction,
  StoreEvent,
  StoreZone,
  UserProfile,
} from '../types';
import { seedSampleCatalog50 } from '../lib/storeService';
import CustomerCatalogModal, { type CatalogServiceRequest } from './CustomerCatalogModal';
import { buildVirtualStore, populateRackProducts, populateWarehouseBoxes, type ZoneAnchor } from '../three/storeBuilder';
import {
  buildCharacter,
  disposeCharacter,
  inferCustomerGender,
  updateCharacterAnimation,
  updateCharacterLabel,
  type ArticulatedCharacter,
  type CharacterPose,
} from '../three/characters';
import { formatIDR, STORE_ZONE_LABELS, toIntIDR } from '../lib/format';
import { getStockStatus, getStockStatusLabel } from '../lib/inventoryUtils';
import { createCharacterLabelTexture } from '../three/textures';
import {
  isStoreSoundEnabled,
  playBarcodeScan,
  playCashRegisterOpen,
  playCustomerChime,
  playReceiptPrint,
  setStoreSoundEnabled,
  subscribeStoreSoundEnabled,
  unlockStoreAudio,
} from '../lib/storeAudio';

export interface VirtualStore3DExternalActions {
  processOrder: (orderId: string) => void;
  addMoreToOrder: (orderId: string) => void;
  cancelOrder: (orderId: string) => void;
  openCatalog: () => void;
  recenterCamera: () => void;
  triggerOwnerInspect: () => void;
  triggerWarehouseAudit: () => void;
  triggerCashierReport: () => void;
}

interface VirtualStore3DProps {
  storeName: string;
  productCount: number;
  products?: Product[];
  categories?: Category[];
  coaList?: ChartOfAccount[];
  profile?: UserProfile;
  sales?: Sale[];
  services?: ServiceTransaction[];
  events: StoreEvent[];
  compact?: boolean;
  fillContainer?: boolean;
  showCatalogButton?: boolean;
  guestMode?: boolean;
  catalogPreviewProducts?: Product[];
  onNavigate?: (route: NavRoute) => void;
  onSendCatalogToPos?: (order: PendingPosOrder) => void;
  onCompleteGuestOrder?: (
    order: PendingPosOrder,
    rows: { product: Product; qty: number; subtotal: number }[],
    paidAmount: number,
  ) => void;
  onQueueChange?: (queue: PendingPosOrder[]) => void;
  onSubmitServiceRequest?: (req: CatalogServiceRequest) => void;
  syncedQueue?: PendingPosOrder[];
  hasActiveShift?: boolean;
  externalActionRef?: React.MutableRefObject<VirtualStore3DExternalActions | null>;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
  lightweightMode?: boolean;
  onToggleLightweight?: () => void;
}

type CustomerTargetKind = 'cashier' | 'service' | 'catalog';

interface ActiveCustomer {
  id: string;
  referenceId?: string;
  char: ArticulatedCharacter;
  kind: CustomerTargetKind;
  state: 'entering' | 'waiting' | 'receiving' | 'browsing' | 'queued' | 'exiting';
  standPos: THREE.Vector3;
  lookAt: THREE.Vector3;
  stateTimer: number;
}

interface QueuedCustomerCart {
  order: PendingPosOrder;
  charId: string;
}

interface CashierDeliveryTask {
  customerId: string;
  phase:
    | 'scan'
    | 'count_money'
    | 'print_receipt'
    | 'exit_desk'
    | 'approach_side'
    | 'approach_front'
    | 'handing'
    | 'return_side'
    | 'return_back'
    | 'return_home';
  timer: number;
}

interface CatalogHandoverTask {
  customerId: string;
  serverRole: CatalogServerRole;
  staff: ArticulatedCharacter;
  approachWaypoints: THREE.Vector3[];
  returnWaypoints: THREE.Vector3[];
  returnLookAt: THREE.Vector3;
  returnSubtitle: string;
  returnPose: CharacterPose;
  wpIdx: number;
  phase: 'approach' | 'handing' | 'return';
  timer: number;
}

const FEMALE_PALETTES = [
  { skin: 0xf1c27d, hair: 0x2c1a12, shirt: 0xbe185d, accent: 0xfce7f3, pants: 0x1e293b, shoes: 0x111827 },
  { skin: 0xe8b88a, hair: 0x1c1917, shirt: 0x7c3aed, accent: 0xede9fe, pants: 0x334155, shoes: 0x1e293b },
  { skin: 0xf3cfb0, hair: 0x451a03, shirt: 0x0d9488, accent: 0xccfbf1, pants: 0x1f2937, shoes: 0x0f172a },
  { skin: 0xd9a06d, hair: 0x1e293b, shirt: 0xc2410c, accent: 0xffedd5, pants: 0x334155, shoes: 0x111827 },
];

const MALE_PALETTES = [
  { skin: 0xe0ac69, hair: 0x1e293b, shirt: 0x1d4ed8, accent: 0xdbeafe, pants: 0x0f172a, shoes: 0x111827 },
  { skin: 0xd49a6a, hair: 0x271914, shirt: 0x334155, accent: 0xe2e8f0, pants: 0x1e293b, shoes: 0x0f172a },
  { skin: 0xf1c27d, hair: 0x1c1917, shirt: 0x047857, accent: 0xd1fae5, pants: 0x1e293b, shoes: 0x111827 },
  { skin: 0xc68642, hair: 0x111827, shirt: 0xb45309, accent: 0xfef3c7, pants: 0x0f172a, shoes: 0x1e293b },
];

const MAX_ACTIVE_CUSTOMERS = 7;

const DEFAULT_CAM_POS = new THREE.Vector3(-1.2, 8.9, 13.5);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0.0, 0.85, -0.4);

function getResponsiveCameraPreset(w: number, h: number) {
  const aspect = Math.max(0.45, (w || 640) / Math.max(1, h || 400));
  if (aspect < 0.85) {
    return {
      pos: new THREE.Vector3(-0.8, 12.6, 20.6),
      target: new THREE.Vector3(-0.2, 0.8, -0.4),
    };
  }
  if (aspect < 1.25) {
    return {
      pos: new THREE.Vector3(-1.1, 10.6, 16.8),
      target: new THREE.Vector3(-0.1, 0.85, -0.45),
    };
  }
  return {
    pos: DEFAULT_CAM_POS.clone(),
    target: DEFAULT_CAM_TARGET.clone(),
  };
}

export default function VirtualStore3D({
  storeName,
  productCount,
  products = [],
  categories = [],
  coaList = [],
  profile,
  sales = [],
  services = [],
  events,
  compact = false,
  fillContainer = false,
  showCatalogButton = true,
  guestMode = false,
  catalogPreviewProducts,
  onNavigate,
  onSendCatalogToPos,
  onCompleteGuestOrder,
  onQueueChange,
  onSubmitServiceRequest,
  syncedQueue,
  hasActiveShift = false,
  externalActionRef,
  onToast,
  lightweightMode = false,
  onToggleLightweight,
}: VirtualStore3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [selectedZone, setSelectedZone] = useState<StoreZone | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [dockOpen, setDockOpen] = useState(false);
  const [areaMenuHovered, setAreaMenuHovered] = useState(false);
  const [webglError, setWebglError] = useState(false);
  const [sceneReady, setSceneReady] = useState(0);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [clickedServer, setClickedServer] = useState<CatalogServerRole | null>(null);
  const [catalogCustomerName, setCatalogCustomerName] = useState<string | undefined>(undefined);
  const [catalogInitialQty, setCatalogInitialQty] = useState<Record<string, number> | undefined>(
    undefined,
  );
  const [queuedCarts, setQueuedCarts] = useState<QueuedCustomerCart[]>([]);
  const [expandedCartId, setExpandedCartId] = useState<string | null>(null);
  const [boardCompact, setBoardCompact] = useState(false);
  const [catalogBanner, setCatalogBanner] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => isStoreSoundEnabled());
  const [crowdState, setCrowdState] = useState<{
    level: CrowdLevel;
    count: number;
    server: CatalogServerRole;
  }>({ level: 'sepi', count: 0, server: 'cashier' });

  useEffect(() => subscribeStoreSoundEnabled(setSoundEnabled), []);

  const toggleSound = () => {
    const next = !soundEnabled;
    setStoreSoundEnabled(next);
    setSoundEnabled(next);
    if (next) {
      playCustomerChime('queue');
    }
  };

  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const didInitialReplayRef = useRef(false);
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;
  const salesRef = useRef<Sale[]>(sales);
  salesRef.current = sales;
  const servicesRef = useRef<ServiceTransaction[]>(services);
  servicesRef.current = services;
  const customerSeqRef = useRef(0);
  const actorsRef = useRef<{
    scene: THREE.Scene;
    owner: ArticulatedCharacter;
    cashier: ArticulatedCharacter;
    serviceStaff: ArticulatedCharacter;
    warehouseStaff: ArticulatedCharacter;
    activeCustomers: ActiveCustomer[];
    cashierQueue: string[];
    cashierTask: CashierDeliveryTask | null;
    catalogTask: CatalogHandoverTask | null;
    cashierShiftClosed: boolean;
    ownerOverrideUntil: number;
    warehouseOverrideUntil: number;
    interruptRoutine: () => void;
    pulseParticles: { mesh: THREE.Mesh; vel: THREE.Vector3; life: number }[];
  } | null>(null);
  const storeGroupsRef = useRef<{
    rack: THREE.Group;
    warehouse: THREE.Group;
    zones: ZoneAnchor[];
  } | null>(null);
  const onSelectZoneRef = useRef<(z: StoreZone | null) => void>(setSelectedZone);
  onSelectZoneRef.current = setSelectedZone;
  const onSelectProductRef = useRef<(p: Product | null) => void>(setSelectedProduct);
  onSelectProductRef.current = setSelectedProduct;
  const onStaffClickRef = useRef<(role: CatalogServerRole) => void>(() => {});
  const catalogOpenRef = useRef(false);
  catalogOpenRef.current = catalogOpen;
  const autoOpenAfterHandoverRef = useRef(false);
  const onCatalogHandedOverRef = useRef<(customerName: string, role: CatalogServerRole) => void>(
    () => {},
  );
  onCatalogHandedOverRef.current = (custName: string, role: CatalogServerRole) => {
    setCatalogBanner(null);
    if (autoOpenAfterHandoverRef.current && showCatalogButton && !catalogOpenRef.current) {
      autoOpenAfterHandoverRef.current = false;
      setCatalogCustomerName(custName);
      setClickedServer(role);
      setCatalogOpen(true);
    }
  };
  const onCatalogBannerRef = useRef<(msg: string | null) => void>(setCatalogBanner);
  onCatalogBannerRef.current = setCatalogBanner;
  const cashierBoardElRef = useRef<HTMLDivElement | null>(null);
  const custPopupElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const queuedCartsRef = useRef<QueuedCustomerCart[]>([]);
  queuedCartsRef.current = queuedCarts;
  const catalogOpenRefForBoard = useRef(false);
  catalogOpenRefForBoard.current = catalogOpen;
  const boardCompactRef = useRef(false);
  boardCompactRef.current = boardCompact;
  const expandedCartIdRef = useRef<string | null>(null);
  expandedCartIdRef.current = expandedCartId;
  const lastCatalogCharIdRef = useRef<string | null>(null);
  const editingCartOrderIdRef = useRef<string | null>(null);
  const userInteractingRef = useRef(false);
  const lastInteractionAtRef = useRef(0);
  const skillTriggersRef = useRef<{
    ownerInspect: () => void;
    warehouseAudit: () => void;
    cashierReport: () => void;
  } | null>(null);

  const queueSig = (orders: PendingPosOrder[]) =>
    orders
      .map(
        (o) =>
          `${o.id}:${o.customerName}:${o.paidAmount ?? ''}:${o.items.map((it) => `${it.productId}x${it.qty}`).join(',')}`,
      )
      .join('|');

  const commitQueue = (nextQueue: QueuedCustomerCart[]) => {
    queuedCartsRef.current = nextQueue;
    setQueuedCarts(nextQueue);
    syncQueueCharactersIn3D(nextQueue);
    onQueueChange?.(nextQueue.map((qc) => qc.order));
  };

  const recenterToHome = () => {
    const el = mountRef.current;
    cameraGoalRef.current = getResponsiveCameraPreset(el?.clientWidth || 1024, el?.clientHeight || 640);
    lastInteractionAtRef.current = 0;
  };

  const focusZone = (zone: StoreZone | 'overview') => {
    if (zone === 'overview') {
      recenterToHome();
      setSelectedZone(null);
      return;
    }
    const anchor = storeGroupsRef.current?.zones.find((z) => z.zone === zone);
    if (anchor) {
      cameraGoalRef.current = {
        pos: anchor.cameraPos.clone(),
        target: anchor.cameraTarget.clone(),
      };
      setSelectedZone(zone);
    }
  };

  // Periodically compute live store crowd status so UI reflects who hands out the catalog
  useEffect(() => {
    if (lightweightMode) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const actors = actorsRef.current;
      if (!actors) return;
      const count = actors.activeCustomers.filter((ac) => ac.state !== 'exiting').length;
      const cashierBusy =
        actors.cashierShiftClosed ||
        actors.cashierTask !== null ||
        actors.cashierQueue.length > 0 ||
        actors.activeCustomers.some((ac) => ac.kind === 'cashier' && ac.state !== 'exiting');
      const serviceBusy = actors.activeCustomers.some(
        (ac) => ac.kind === 'service' && ac.state !== 'exiting',
      );
      let level: CrowdLevel = 'sepi';
      let server: CatalogServerRole = 'cashier';
      if (count >= 3 || (cashierBusy && serviceBusy)) {
        level = 'ramai';
        server = 'service';
      } else if (count >= 2 || cashierBusy) {
        level = 'sedang';
        server = 'service';
      }
      setCrowdState((prev) =>
        prev.level === level && prev.count === count && prev.server === server
          ? prev
          : { level, count, server },
      );
    }, 650);
    return () => window.clearInterval(timer);
  }, [lightweightMode]);

  const triggerCatalogHandover = (customerName: string, requestedRole: CatalogServerRole) => {
    const actors = actorsRef.current;
    const renderer = rendererRef.current;
    if (!actors || !renderer) return;

    // Exclusively Cashier and Service Staff hand out catalogs
    const serverRole: 'cashier' | 'service' = requestedRole === 'cashier' ? 'cashier' : 'service';

    // Cancel any break/chat scene & clear prior unfinished catalog handover
    actors.interruptRoutine();
    if (actors.catalogTask) {
      actors.catalogTask.staff.pose = actors.catalogTask.returnPose;
      updateCharacterLabel(actors.catalogTask.staff, renderer, actors.catalogTask.returnSubtitle);
      actors.catalogTask = null;
    }

    // Limit concurrent non-queued customers cleanly without evicting shoppers in line
    while (actors.activeCustomers.length >= MAX_ACTIVE_CUSTOMERS) {
      const evictIdx = actors.activeCustomers.findIndex(
        (ac) => ac.state === 'exiting' || ac.state === 'browsing',
      );
      const fallbackIdx =
        evictIdx >= 0
          ? evictIdx
          : actors.activeCustomers.findIndex((ac) => ac.state !== 'queued');
      if (fallbackIdx < 0) break;
      const [removed] = actors.activeCustomers.splice(fallbackIdx, 1);
      if (removed) {
        actors.scene.remove(removed.char.root);
        disposeCharacter(removed.char);
        actors.cashierQueue = actors.cashierQueue.filter((id) => id !== removed.id);
      }
    }

    const seq = customerSeqRef.current++;
    const resolved = customerName.trim() || 'Pelanggan';
    const gender = inferCustomerGender(resolved, seq);
    const paletteList = gender === 'female' ? FEMALE_PALETTES : MALE_PALETTES;
    const palette = paletteList[seq % paletteList.length];

    const standPos = new THREE.Vector3(-1.6, 0, 1.45);
    const lookTarget =
      serverRole === 'cashier'
        ? new THREE.Vector3(-2.35, 0, 0.85)
        : new THREE.Vector3(-0.85, 0, 0.85);

    const char = buildCharacter(
      'customer',
      resolved,
      {
        ...palette,
        gender,
        roleLabel: 'Tunggu Katalog',
        labelColor: gender === 'female' ? '#ec4899' : '#3b82f6',
        hasBag: true,
      },
      (seq * 0.85) % (Math.PI * 2),
      renderer,
    );
    char.root.position.set((Math.random() - 0.5) * 0.5, 0, 3.8);
    char.targetPos.copy(standPos);
    char.lookTarget = lookTarget.clone();
    char.pose = 'idle';
    actors.scene.add(char.root);

    const entry: ActiveCustomer = {
      id: `cust_cat_${seq}`,
      char,
      kind: 'catalog',
      state: 'entering',
      standPos,
      lookAt: lookTarget,
      stateTimer: 12.0,
    };
    actors.activeCustomers.push(entry);
    lastCatalogCharIdRef.current = entry.id;

    if (serverRole === 'cashier') {
      actors.cashierShiftClosed = false;
      actors.cashier.isSeated = false;
      actors.cashier.pose = 'giving_catalog';
      updateCharacterLabel(actors.cashier, renderer, 'Bawa Katalog');
      actors.catalogTask = {
        customerId: entry.id,
        serverRole,
        staff: actors.cashier,
        approachWaypoints: [
          new THREE.Vector3(-5.7, 0, -2.55),
          new THREE.Vector3(-5.7, 0, -0.4),
          new THREE.Vector3(-2.35, 0, 0.85),
        ],
        returnWaypoints: [
          new THREE.Vector3(-5.7, 0, -0.4),
          new THREE.Vector3(-5.7, 0, -2.55),
          new THREE.Vector3(-3.6, 0, -2.55),
        ],
        returnLookAt: new THREE.Vector3(-3.6, 0, 1),
        returnSubtitle: 'Meja Kasir POS',
        returnPose: 'idle',
        wpIdx: 0,
        phase: 'approach',
        timer: 2.8,
      };
    } else {
      actors.serviceStaff.pose = 'giving_catalog';
      updateCharacterLabel(actors.serviceStaff, renderer, 'Bawa Katalog');
      actors.catalogTask = {
        customerId: entry.id,
        serverRole,
        staff: actors.serviceStaff,
        approachWaypoints: [
          new THREE.Vector3(1.95, 0, -2.55),
          new THREE.Vector3(1.95, 0, -0.35),
          new THREE.Vector3(-0.85, 0, 0.85),
        ],
        returnWaypoints: [
          new THREE.Vector3(1.95, 0, -0.35),
          new THREE.Vector3(1.95, 0, -2.55),
          new THREE.Vector3(-0.2, 0, -2.55),
        ],
        returnLookAt: new THREE.Vector3(-0.2, 0, 1),
        returnSubtitle: 'Konter Layanan',
        returnPose: 'typing',
        wpIdx: 0,
        phase: 'approach',
        timer: 2.8,
      };
    }

    const bannerMsg =
      serverRole === 'service'
        ? `Staf Layanan sedang membawa katalog produk, layanan konter & tarik tunai ke ${resolved}...`
        : `Kasir sedang membawa katalog barang ke ${resolved}...`;
    onCatalogBannerRef.current(bannerMsg);
    playCustomerChime('arrive');

    cameraGoalRef.current = {
      pos: new THREE.Vector3(-1.3, 4.9, 6.2),
      target: new THREE.Vector3(-1.55, 0.9, 1.0),
    };
  };

  onStaffClickRef.current = (role: CatalogServerRole) => {
    if (role !== 'cashier' && role !== 'service') return;
    const names = ['Dina', 'Raka', 'Ayu', 'Budi', 'Siti', 'Andi', 'Putri', 'Dimas'];
    const pickedName = names[customerSeqRef.current % names.length];
    autoOpenAfterHandoverRef.current = false;
    onSelectProductRef.current(null);
    triggerCatalogHandover(pickedName, role);
    if (showCatalogButton) {
      setCatalogCustomerName(pickedName);
      setClickedServer(role);
      setCatalogOpen(true);
    }
  };

  // Sync real Firestore products & labels to 3D shelves without tearing down WebGL
  useEffect(() => {
    if (storeGroupsRef.current) {
      populateRackProducts(
        storeGroupsRef.current.rack,
        productCount,
        products,
        rendererRef.current ?? undefined,
      );
      populateWarehouseBoxes(storeGroupsRef.current.warehouse, productCount, products);
    }
  }, [productCount, products]);

  // Trigger event-driven animations & spawn real named customers strictly from persisted StoreEvents / Sales / Services
  useEffect(() => {
    if (sceneReady === 0 || !actorsRef.current) return;

    const actors = actorsRef.current;
    const { owner, cashier, serviceStaff, warehouseStaff, pulseParticles } = actors;

    const spawnBurst = (pos: THREE.Vector3, color: number) => {
      for (const p of pulseParticles) {
        p.mesh.position
          .copy(pos)
          .add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 1.4, (Math.random() - 0.5) * 0.6));
        const mat = p.mesh.material as THREE.MeshStandardMaterial;
        mat.color.setHex(color);
        mat.emissive.setHex(color);
        mat.emissiveIntensity = 0.7;
        p.vel.set((Math.random() - 0.5) * 1.4, 2.2 + Math.random() * 1.1, (Math.random() - 0.5) * 1.4);
        p.life = 1.6;
        p.mesh.visible = true;
      }
    };

    const resolveCustomerName = (referenceId?: string): string => {
      if (referenceId) {
        const matchedSale = salesRef.current.find((s) => s.id === referenceId);
        if (matchedSale?.customerName?.trim()) return matchedSale.customerName.trim();
        const matchedSvc = servicesRef.current.find((sv) => sv.id === referenceId);
        if (matchedSvc?.customerName?.trim()) return matchedSvc.customerName.trim();
      }
      return 'Konsumen';
    };

    const spawnCustomer = (
      idKey: string,
      referenceId: string | undefined,
      kind: CustomerTargetKind,
      explicitName?: string,
      fromInsideStore = false,
    ): ActiveCustomer | null => {
      const renderer = rendererRef.current;
      if (!renderer) return null;

      // Avoid duplicating the exact same transaction
      if (referenceId) {
        const existing = actors.activeCustomers.find(
          (ac) => ac.referenceId === referenceId && ac.state !== 'exiting',
        );
        if (existing) {
          return existing;
        }
      }

      // Enforce maximum concurrent shoppers cleanly
      while (actors.activeCustomers.length >= MAX_ACTIVE_CUSTOMERS) {
        const exitingIdx = actors.activeCustomers.findIndex((ac) => ac.state === 'exiting');
        const removeIdx = exitingIdx >= 0 ? exitingIdx : 0;
        const [removed] = actors.activeCustomers.splice(removeIdx, 1);
        if (removed) {
          actors.scene.remove(removed.char.root);
          disposeCharacter(removed.char);
          actors.cashierQueue = actors.cashierQueue.filter((id) => id !== removed.id);
        }
      }

      const seq = customerSeqRef.current++;
      const resolved = explicitName?.trim() || resolveCustomerName(referenceId);
      const gender = inferCustomerGender(resolved, seq);
      const paletteList = gender === 'female' ? FEMALE_PALETTES : MALE_PALETTES;
      const palette = paletteList[seq % paletteList.length];

      const sameKindCount = actors.activeCustomers.filter(
        (ac) => ac.kind === kind && ac.state !== 'exiting',
      ).length;

      const standPos =
        kind === 'cashier'
          ? sameKindCount === 0
            ? new THREE.Vector3(-3.4, 0, -0.45)
            : new THREE.Vector3(-3.4 + sameKindCount * 0.68, 0, 0.35 + (sameKindCount - 1) * 0.25)
          : sameKindCount === 0
            ? new THREE.Vector3(-0.2, 0, -0.35)
            : new THREE.Vector3(-0.2 + sameKindCount * 0.62, 0, 0.35);

      const lookAt =
        kind === 'cashier'
          ? new THREE.Vector3(-4.25, 0, -0.45)
          : new THREE.Vector3(-0.2, 0, -1.6);

      const char = buildCharacter(
        'customer',
        resolved,
        {
          ...palette,
          gender,
          roleLabel: kind === 'cashier' ? 'Konsumen POS' : 'Konsumen Layanan',
          labelColor: gender === 'female' ? '#ec4899' : '#3b82f6',
          hasBag: true,
        },
        (seq * 0.85) % (Math.PI * 2),
        renderer,
      );

      // On initial replay when opening 3D view, place shoppers visibly inside the store walking to counter
      if (fromInsideStore) {
        const startX = kind === 'cashier' ? -2.9 + sameKindCount * 0.6 : 0.2 + sameKindCount * 0.5;
        const startZ = kind === 'cashier' ? 1.55 : 1.35;
        char.root.position.set(startX, 0, startZ);
      } else {
        char.root.position.set((Math.random() - 0.5) * 0.8, 0, 3.85);
      }
      char.targetPos.copy(standPos);
      char.lookTarget = lookAt.clone();
      char.pose = 'idle';
      actors.scene.add(char.root);

      const entry: ActiveCustomer = {
        id: `cust_${idKey}_${seq}`,
        referenceId,
        char,
        kind,
        state: 'entering',
        standPos,
        lookAt,
        stateTimer: kind === 'service' ? 9.0 : 0,
      };
      actors.activeCustomers.push(entry);

      if (kind === 'cashier') {
        actors.cashierQueue.push(entry.id);
      }
      return entry;
    };

    const handleEvent = (ev: StoreEvent, isInitialReplay: boolean) => {
      switch (ev.eventType) {
        case 'SALE_CREATED':
        case 'PAYMENT_SUCCESS':
          actors.cashierShiftClosed = false;
          cashier.isSeated = false;
          if (!isInitialReplay) actors.interruptRoutine();
          spawnCustomer(ev.id, ev.referenceId, 'cashier', undefined, isInitialReplay);
          if (!isInitialReplay) {
            spawnBurst(new THREE.Vector3(-3.6, 0.5, -1.5), 0x10b981);
            playCustomerChime('arrive');
          }
          break;
        case 'CASH_WITHDRAWAL':
          if (!isInitialReplay) {
            actors.interruptRoutine();
            playCustomerChime('service');
            playCashRegisterOpen();
          }
          spawnCustomer(ev.id, ev.referenceId, 'service', undefined, isInitialReplay);
          serviceStaff.targetPos.set(-0.2, 0, -2.55);
          serviceStaff.lookTarget = new THREE.Vector3(-0.2, 0, 0);
          serviceStaff.pose = 'counting_money';
          serviceStaff.poseTimer = 6.0;
          updateCharacterLabel(serviceStaff, rendererRef.current, 'Layani Tarik Tunai');
          if (!isInitialReplay) spawnBurst(new THREE.Vector3(-0.2, 0.5, -1.5), 0xf59e0b);
          break;
        case 'DIGITAL_SERVICE':
          if (!isInitialReplay) actors.interruptRoutine();
          spawnCustomer(ev.id, ev.referenceId, 'service', undefined, isInitialReplay);
          serviceStaff.targetPos.set(-0.2, 0, -2.55);
          serviceStaff.lookTarget = new THREE.Vector3(-0.2, 0, 0);
          serviceStaff.pose = 'typing';
          serviceStaff.poseTimer = 5.5;
          updateCharacterLabel(serviceStaff, rendererRef.current, 'Proses Layanan');
          if (!isInitialReplay) spawnBurst(new THREE.Vector3(-0.2, 0.5, -1.5), 0x0284c7);
          break;
        case 'STOCK_IN':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          warehouseStaff.targetPos.set(4.5, 0, -2.05);
          warehouseStaff.lookTarget = new THREE.Vector3(4.5, 0, -3.2);
          warehouseStaff.pose = 'arranging';
          warehouseStaff.poseTimer = 5.5;
          updateCharacterLabel(warehouseStaff, rendererRef.current, 'Terima Stok Masuk');
          if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = true;
          actors.warehouseOverrideUntil = performance.now() + 6500;
          spawnBurst(new THREE.Vector3(4.5, 0.5, -3.0), 0x0f766e);
          break;
        case 'STOCK_OUT':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          warehouseStaff.targetPos.set(4.5, 0, -2.05);
          warehouseStaff.lookTarget = new THREE.Vector3(4.5, 0, -3.2);
          warehouseStaff.pose = 'scanning';
          warehouseStaff.poseTimer = 5.0;
          updateCharacterLabel(warehouseStaff, rendererRef.current, 'Cek Stok Keluar');
          if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = false;
          actors.warehouseOverrideUntil = performance.now() + 6000;
          spawnBurst(new THREE.Vector3(4.5, 0.5, -3.0), 0xd97706);
          break;
        case 'STOCK_TRANSFER':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          warehouseStaff.targetPos.set(-4.65, 0, 1.4);
          warehouseStaff.lookTarget = new THREE.Vector3(-5.8, 0, 1.4);
          warehouseStaff.pose = 'arranging';
          warehouseStaff.poseTimer = 6.0;
          updateCharacterLabel(warehouseStaff, rendererRef.current, 'Mutasi ke Rak');
          if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = true;
          actors.warehouseOverrideUntil = performance.now() + 7500;
          spawnBurst(new THREE.Vector3(-5.5, 0.6, 1.4), 0x0284c7);
          break;
        case 'STOCK_OPNAME':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          warehouseStaff.targetPos.set(3.7, 0, -2.05);
          warehouseStaff.lookTarget = new THREE.Vector3(3.7, 0, -3.2);
          warehouseStaff.pose = 'note_taking';
          warehouseStaff.poseTimer = 5.5;
          updateCharacterLabel(warehouseStaff, rendererRef.current, 'Stock Opname');
          if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = false;
          actors.warehouseOverrideUntil = performance.now() + 6500;
          spawnBurst(new THREE.Vector3(3.7, 0.5, -2.8), 0x6366f1);
          break;
        case 'SHIFT_OPENED':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          actors.cashierShiftClosed = false;
          cashier.isSeated = false;
          cashier.targetPos.set(-3.6, 0, -2.55);
          cashier.lookTarget = new THREE.Vector3(-3.6, 0, 0);
          cashier.pose = 'celebration';
          cashier.poseTimer = 2.6;
          updateCharacterLabel(cashier, rendererRef.current, 'Shift Dibuka');
          break;
        case 'SHIFT_CLOSED':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          actors.cashierShiftClosed = true;
          if (!actors.cashierTask) {
            if (cashier.carryBox) cashier.carryBox.visible = false;
            cashier.targetPos.set(4.25, 0, 3.45);
            cashier.lookTarget = new THREE.Vector3(4.8, 0, 1.5);
            cashier.pose = 'resting';
            cashier.isSeated = true;
            cashier.poseTimer = 12;
            updateCharacterLabel(cashier, rendererRef.current, 'Istirahat (Tutup Shift)');
          }
          break;
        case 'REVERSAL_POSTED':
          if (isInitialReplay) break;
          actors.interruptRoutine();
          actors.ownerOverrideUntil = performance.now() + 5000;
          owner.targetPos.set(4.8, 0, -0.35);
          owner.lookTarget = new THREE.Vector3(4.8, 0, 1.5);
          owner.pose = 'talking';
          owner.poseTimer = 4.2;
          updateCharacterLabel(owner, rendererRef.current, 'Tinjau Koreksi');
          spawnBurst(new THREE.Vector3(-1.5, 0.8, -1.5), 0xef4444);
          break;
        default:
          break;
      }
    };

    // Initial replay once data is available so returning from POS / Services immediately shows real customers
    if (!didInitialReplayRef.current) {
      const hasData = events.length > 0 || sales.length > 0 || services.length > 0;
      if (!hasData) return;

      didInitialReplayRef.current = true;
      for (const ev of events) {
        seenEventIdsRef.current.add(ev.id);
      }

      const latestSaleEv = events.find(
        (ev) => ev.eventType === 'SALE_CREATED' || ev.eventType === 'PAYMENT_SUCCESS',
      );
      const latestServiceEv = events.find(
        (ev) => ev.eventType === 'CASH_WITHDRAWAL' || ev.eventType === 'DIGITAL_SERVICE',
      );

      if (latestSaleEv) {
        handleEvent(latestSaleEv, true);
      } else {
        const latestSale = sales.find((s) => s.status === 'posted');
        if (latestSale) {
          actors.cashierShiftClosed = false;
          spawnCustomer(`sale_${latestSale.id}`, latestSale.id, 'cashier', latestSale.customerName, true);
        }
      }

      if (latestServiceEv) {
        handleEvent(latestServiceEv, true);
      } else if (services.length > 0) {
        const latestSvc = services[0];
        spawnCustomer(`svc_${latestSvc.id}`, latestSvc.id, 'service', latestSvc.customerName, true);
      }
      return;
    }

    // Live updates: process all newly arriving unseen events in chronological order
    const unseen = events.filter((ev) => !seenEventIdsRef.current.has(ev.id));
    if (unseen.length > 0) {
      for (const ev of unseen) {
        seenEventIdsRef.current.add(ev.id);
      }
      // Process oldest -> newest (capped to latest 5)
      const ordered = [...unseen].slice(0, MAX_ACTIVE_CUSTOMERS).reverse();
      for (const ev of ordered) {
        handleEvent(ev, false);
      }
    }
  }, [events, sales, services, sceneReady]);

  // Refresh floating name labels if sales/services hydrate slightly after store_events
  useEffect(() => {
    const actors = actorsRef.current;
    const renderer = rendererRef.current;
    if (!actors || !renderer || actors.activeCustomers.length === 0) return;

    for (const ac of actors.activeCustomers) {
      if (!ac.referenceId || ac.char.name !== 'Konsumen') continue;
      const saleName = sales.find((s) => s.id === ac.referenceId)?.customerName?.trim();
      const svcName = services.find((sv) => sv.id === ac.referenceId)?.customerName?.trim();
      const realName = saleName || svcName;
      if (realName && ac.char.labelSprite) {
        const roleLabel = ac.kind === 'cashier' ? 'Konsumen POS' : 'Konsumen Layanan';
        const gender = inferCustomerGender(realName, 0);
        const accentColor = gender === 'female' ? '#ec4899' : '#3b82f6';
        const mat = ac.char.labelSprite.material as THREE.SpriteMaterial;
        mat.map?.dispose();
        mat.map = createCharacterLabelTexture(renderer, realName, roleLabel, accentColor);
        mat.needsUpdate = true;
        ac.char.name = realName;
      }
    }
  }, [sales, services]);

  useEffect(() => {
    if (lightweightMode) return;
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    // Cap DPR at 1.5 for crisp visuals with ~44% lower fragment fill-rate vs DPR 2
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 640, container.clientHeight || 400);
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xeef2f6);
    scene.fog = new THREE.Fog(0xeef2f6, 22, 46);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const initW = container.clientWidth || 640;
    const initH = container.clientHeight || 400;
    const homePreset = getResponsiveCameraPreset(initW, initH);

    const camera = new THREE.PerspectiveCamera(40, initW / initH, 0.1, 100);
    camera.position.copy(homePreset.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(homePreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minDistance = 4.2;
    controls.maxDistance = 28;
    controls.addEventListener('start', () => {
      userInteractingRef.current = true;
      cameraGoalRef.current = null;
    });
    controls.addEventListener('end', () => {
      userInteractingRef.current = false;
      lastInteractionAtRef.current = performance.now();
    });
    const onWheelInteract = () => {
      cameraGoalRef.current = null;
      lastInteractionAtRef.current = performance.now();
    };
    renderer.domElement.addEventListener('wheel', onWheelInteract, { passive: true });

    // 3-Point Warm/Cool Studio Rig
    const hemi = new THREE.HemisphereLight(0xf0f9ff, 0xcbd5e1, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.45);
    keyLight.position.set(9, 14, 10);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    keyLight.shadow.camera.left = -10;
    keyLight.shadow.camera.right = 10;
    keyLight.shadow.camera.top = 10;
    keyLight.shadow.camera.bottom = -10;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xc7d2fe, 0.55);
    rimLight.position.set(-10, 8, -9);
    scene.add(rimLight);

    // Subtle exterior ground
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.95 }),
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.34;
    outerGround.receiveShadow = true;
    scene.add(outerGround);

    rendererRef.current = renderer;

    // Build store
    const built = buildVirtualStore(renderer, storeName || 'SmartCell 3D', productCount);
    scene.add(built.group);
    storeGroupsRef.current = {
      rack: built.rackProductsGroup,
      warehouse: built.warehouseBoxesGroup,
      zones: built.zones,
    };
    populateRackProducts(built.rackProductsGroup, productCount, productsRef.current, renderer);
    populateWarehouseBoxes(built.warehouseBoxesGroup, productCount, productsRef.current);

    // Build articulated characters with floating name labels
    const owner = buildCharacter(
      'owner',
      'Owner',
      {
        skin: 0xf1c27d,
        hair: 0x1e293b,
        shirt: 0x1e3a5f,
        accent: 0xf8fafc,
        pants: 0x0f172a,
        shoes: 0x111827,
        roleLabel: 'Manajer Toko',
        labelColor: '#38bdf8',
        hasGlasses: true,
      },
      0.4,
      renderer,
    );
    owner.root.position.set(4.8, 0, -0.35);
    owner.targetPos.set(4.8, 0, -0.35);
    owner.lookTarget = new THREE.Vector3(4.8, 0, 2);
    owner.pose = 'typing';
    scene.add(owner.root);

    const cashier = buildCharacter(
      'cashier',
      'Kasir',
      {
        skin: 0xedd0b0,
        hair: 0x3b2318,
        shirt: 0x0f766e,
        accent: 0xf0fdfa,
        pants: 0x1e293b,
        shoes: 0x0f172a,
        gender: 'female',
        roleLabel: 'Meja Kasir POS',
        labelColor: '#14b8a6',
        hasBadge: true,
        hasCarryBox: true,
        carryBoxColor: 0x0f766e,
        carryBoxAccent: 0xf8fafc,
      },
      1.7,
      renderer,
    );
    if (cashier.carryBox) cashier.carryBox.visible = false;
    cashier.root.position.set(-3.6, 0, -2.55);
    cashier.targetPos.set(-3.6, 0, -2.55);
    cashier.lookTarget = new THREE.Vector3(-3.6, 0, 1);
    cashier.pose = 'idle';
    scene.add(cashier.root);

    const serviceStaff = buildCharacter(
      'service',
      'Staf Layanan',
      {
        skin: 0xf1c8a0,
        hair: 0x1c1917,
        shirt: 0x0284c7,
        accent: 0xe0f2fe,
        pants: 0x1e293b,
        shoes: 0x0f172a,
        gender: 'female',
        roleLabel: 'Konter Layanan',
        labelColor: '#38bdf8',
        hasBadge: true,
        hasHeadset: true,
      },
      2.4,
      renderer,
    );
    serviceStaff.root.position.set(-0.2, 0, -2.55);
    serviceStaff.targetPos.set(-0.2, 0, -2.55);
    serviceStaff.lookTarget = new THREE.Vector3(-0.2, 0, 1);
    serviceStaff.pose = 'typing';
    scene.add(serviceStaff.root);

    const warehouseStaff = buildCharacter(
      'warehouse',
      'Petugas Gudang',
      {
        skin: 0xd49a6a,
        hair: 0x1f2937,
        shirt: 0x334155,
        pants: 0x0f172a,
        shoes: 0x1e293b,
        roleLabel: 'Stok & Rak Produk',
        labelColor: '#f59e0b',
        hasBadge: true,
        hasVest: true,
        hasCap: true,
        hasCarryBox: true,
      },
      0.9,
      renderer,
    );
    warehouseStaff.root.position.set(3.7, 0, -2.05);
    warehouseStaff.targetPos.set(3.7, 0, -2.05);
    warehouseStaff.lookTarget = new THREE.Vector3(3.7, 0, -3.2);
    warehouseStaff.pose = 'arranging';
    scene.add(warehouseStaff.root);

    // Invisible click hitboxes on layer 3 for all 4 staff members (covers body + floating label)
    const staffHitGeo = new THREE.CylinderGeometry(0.54, 0.54, 2.25, 10);
    const staffHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const addStaffHitbox = (char: ArticulatedCharacter, staffRole: CatalogServerRole) => {
      const hit = new THREE.Mesh(staffHitGeo, staffHitMat);
      hit.position.y = 1.125;
      hit.layers.set(3);
      hit.userData = { staffRole };
      char.root.add(hit);
      return hit;
    };
    // Catalog-giving hitboxes exclusively on Cashier & Service Staff
    const staffHitboxes = [
      addStaffHitbox(cashier, 'cashier'),
      addStaffHitbox(serviceStaff, 'service'),
    ];

    // Event celebration particles pool
    const pulseParticles: { mesh: THREE.Mesh; vel: THREE.Vector3; life: number }[] = [];
    const pGeo = new THREE.OctahedronGeometry(0.11, 0);
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(pGeo, new THREE.MeshStandardMaterial({ color: 0x10b981 }));
      mesh.visible = false;
      scene.add(mesh);
      pulseParticles.push({ mesh, vel: new THREE.Vector3(), life: 0 });
    }

    // Mutable workplace social/break routine holder (wired to interruptRoutine right after setup)
    let cancelActiveScene: () => void = () => {};

    actorsRef.current = {
      scene,
      owner,
      cashier,
      serviceStaff,
      warehouseStaff,
      activeCustomers: [],
      cashierQueue: [],
      cashierTask: null,
      catalogTask: null,
      cashierShiftClosed: false,
      ownerOverrideUntil: 0,
      warehouseOverrideUntil: 0,
      interruptRoutine: () => cancelActiveScene(),
      pulseParticles,
    };
    didInitialReplayRef.current = false;
    seenEventIdsRef.current.clear();
    setSceneReady((v) => v + 1);

    // Raycast staff hitboxes (layer 3), product labels (layer 2), and zone selection (layer 1)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheck = 0;
    let currentCursor = 'grab';
    renderer.domElement.style.cursor = currentCursor;

    const setCursor = (c: string) => {
      if (currentCursor !== c) {
        currentCursor = c;
        renderer.domElement.style.cursor = c;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if ((e.buttons & 1) !== 0) {
        setCursor('grabbing');
        return;
      }
      const now = performance.now();
      if (now - lastHoverCheck < 55) return;
      lastHoverCheck = now;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      raycaster.layers.set(3);
      const staffHover = raycaster.intersectObjects(staffHitboxes, false);
      setCursor(staffHover.length > 0 ? 'pointer' : 'grab');
    };

    const onPointerDown = (e: PointerEvent) => {
      unlockStoreAudio();
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      setCursor('grab');
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      // 1. Check staff characters first so clicking any employee hands over the catalog
      raycaster.layers.set(3);
      const staffHits = raycaster.intersectObjects(staffHitboxes, false);
      if (staffHits.length > 0 && staffHits[0].object.userData?.staffRole) {
        const staffRole = staffHits[0].object.userData.staffRole as CatalogServerRole;
        onStaffClickRef.current(staffRole);
        return;
      }

      // 2. Check real labeled product slots
      raycaster.layers.set(2);
      const prodHits = raycaster.intersectObjects(built.rackProductsGroup.children, true);
      if (prodHits.length > 0 && prodHits[0].object.userData?.product) {
        const p = prodHits[0].object.userData.product as Product;
        onSelectProductRef.current(p);
        onSelectZoneRef.current('rack');
        return;
      }

      // 3. Fallback to zone hitboxes
      raycaster.layers.set(1);
      const hits = raycaster.intersectObjects(built.zones.map((z) => z.hitBox), false);
      if (hits.length > 0) {
        const z = hits[0].object.userData.zone as StoreZone;
        onSelectProductRef.current(null);
        onSelectZoneRef.current(z);
        const anchor = built.zones.find((item) => item.zone === z);
        if (anchor) {
          cameraGoalRef.current = {
            pos: anchor.cameraPos.clone(),
            target: anchor.cameraTarget.clone(),
          };
        }
      }
    };
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for crisp responsive split/full views + auto center reframing
    const ro = new ResizeObserver(() => {
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 400;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (!userInteractingRef.current) {
        cameraGoalRef.current = getResponsiveCameraPreset(w, h);
      }
    });
    ro.observe(container);

    // Pre-warm shaders on GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    // Collision-free patrol loop for Owner monitoring all store zones:
    // Area Owner -> Gudang Kecil -> Konter Layanan -> Meja Kasir -> Rak Produk -> Area Istirahat
    const ownerRoute: {
      pos: THREE.Vector3;
      look: THREE.Vector3 | null;
      pose: CharacterPose;
      subtitle: string;
      dwell: number;
    }[] = [
      { pos: new THREE.Vector3(4.8, 0, -0.35), look: new THREE.Vector3(4.8, 0, 1.5), pose: 'typing', subtitle: 'Cek Laporan Harian/Bulanan', dwell: 3.4 },
      { pos: new THREE.Vector3(4.5, 0, -2.05), look: new THREE.Vector3(4.5, 0, -3.2), pose: 'note_taking', subtitle: 'Audit Stok Gudang', dwell: 3.0 },
      { pos: new THREE.Vector3(3.0, 0, -0.15), look: null, pose: 'walking', subtitle: 'Pantau Toko', dwell: 0.0 },
      { pos: new THREE.Vector3(1.85, 0, -0.4), look: new THREE.Vector3(-0.2, 0, -1.6), pose: 'talking', subtitle: 'Atur Tugas Staf Layanan', dwell: 3.0 },
      { pos: new THREE.Vector3(1.6, 0, 0.9), look: null, pose: 'walking', subtitle: 'Pantau Toko', dwell: 0.0 },
      { pos: new THREE.Vector3(-2.5, 0, 0.9), look: new THREE.Vector3(-3.6, 0, -1.6), pose: 'note_taking', subtitle: 'Cek Laporan Kasir', dwell: 3.0 },
      { pos: new THREE.Vector3(-4.55, 0, 1.5), look: new THREE.Vector3(-5.8, 0, 1.5), pose: 'scanning', subtitle: 'Inspeksi Barang di Rak', dwell: 3.2 },
      { pos: new THREE.Vector3(-2.4, 0, 1.35), look: null, pose: 'walking', subtitle: 'Evaluasi Kinerja Tim', dwell: 0.0 },
      { pos: new THREE.Vector3(1.8, 0, 1.35), look: null, pose: 'walking', subtitle: 'Pantau Toko', dwell: 0.0 },
      { pos: new THREE.Vector3(3.0, 0, -0.15), look: null, pose: 'walking', subtitle: 'Manajer Toko', dwell: 0.0 },
    ];
    let ownerIdx = 0;
    let ownerDwell = ownerRoute[0].dwell;
    let lastCashierPhase: CashierDeliveryTask['phase'] | null = null;

    // Collision-free patrol loop for Petugas Gudang arranging products between Gudang Kecil and Rak Aksesori
    const warehouseRoute: {
      pos: THREE.Vector3;
      look: THREE.Vector3 | null;
      pose: CharacterPose;
      subtitle: string;
      carry: boolean;
      carryWhileMoving: boolean;
      dwell: number;
    }[] = [
      { pos: new THREE.Vector3(3.7, 0, -2.05), look: new THREE.Vector3(3.7, 0, -3.2), pose: 'arranging', subtitle: 'Susun Detail Produk', carry: false, carryWhileMoving: false, dwell: 3.4 },
      { pos: new THREE.Vector3(5.4, 0, -2.05), look: new THREE.Vector3(5.4, 0, -3.2), pose: 'note_taking', subtitle: 'Catat Kartu Stok', carry: false, carryWhileMoving: false, dwell: 3.0 },
      { pos: new THREE.Vector3(3.0, 0, -0.15), look: null, pose: 'walking', subtitle: 'Restock Barang', carry: true, carryWhileMoving: true, dwell: 0.0 },
      { pos: new THREE.Vector3(1.6, 0, 1.05), look: null, pose: 'walking', subtitle: 'Angkut Barang', carry: true, carryWhileMoving: true, dwell: 0.0 },
      { pos: new THREE.Vector3(-2.6, 0, 1.1), look: null, pose: 'walking', subtitle: 'Angkut Barang', carry: true, carryWhileMoving: true, dwell: 0.0 },
      { pos: new THREE.Vector3(-4.65, 0, 0.75), look: new THREE.Vector3(-5.8, 0, 0.75), pose: 'arranging', subtitle: 'Restock & Tata Rak', carry: false, carryWhileMoving: true, dwell: 3.6 },
      { pos: new THREE.Vector3(-4.65, 0, 2.25), look: new THREE.Vector3(-5.8, 0, 2.25), pose: 'scanning', subtitle: 'Audit Stok & Barcode', carry: false, carryWhileMoving: false, dwell: 3.4 },
      { pos: new THREE.Vector3(-2.6, 0, 1.1), look: null, pose: 'walking', subtitle: 'Cek Stok Minimum', carry: false, carryWhileMoving: false, dwell: 0.0 },
      { pos: new THREE.Vector3(1.6, 0, 1.05), look: null, pose: 'walking', subtitle: 'Kembali ke Gudang', carry: false, carryWhileMoving: false, dwell: 0.0 },
      { pos: new THREE.Vector3(3.0, 0, -0.15), look: null, pose: 'walking', subtitle: 'Kembali ke Gudang', carry: false, carryWhileMoving: false, dwell: 0.0 },
    ];
    let whIdx = 0;
    let whDwell = warehouseRoute[0].dwell;

    // ── Lifelike Workplace Social & Break Scenes (Istirahat, Ngopi, Berbincang, Briefing, Peregangan) ──
    interface ActorScript {
      char: ArticulatedCharacter;
      waypoints: THREE.Vector3[];
      wpIdx: number;
      lookAt: THREE.Vector3;
      poses: CharacterPose[];
      seated?: boolean;
      subtitle: string;
      returnWaypoints: THREE.Vector3[];
      returnLookAt: THREE.Vector3;
      returnSubtitle: string;
      returnPose: CharacterPose;
    }

    type SceneId =
      | 'lounge_coffee_owner_wh'
      | 'briefing_owner_cashier'
      | 'cashier_report_to_owner'
      | 'chat_cashier_service'
      | 'lounge_break_service'
      | 'briefing_owner_service';

    interface ActiveScene {
      id: SceneId;
      scripts: ActorScript[];
      phase: 'travel_in' | 'perform' | 'travel_out';
      timer: number;
      poseTimer: number;
      poseIdx: number;
    }

    let activeScene: ActiveScene | null = null;
    let nextSceneCooldown = 8.5; // first lifelike moment appears smoothly after ~8.5s
    let sceneCursor = 0;

    // Solo micro-habits when staff are quietly waiting at their own desks
    const cashierHabits: { pose: CharacterPose; subtitle: string; dur: number }[] = [
      { pose: 'idle', subtitle: 'Siaga Kasir POS', dur: 3.8 },
      { pose: 'typing', subtitle: 'Cek Mesin EDC / QRIS', dur: 3.2 },
      { pose: 'counting_money', subtitle: 'Rapikan Uang Laci', dur: 3.6 },
      { pose: 'note_taking', subtitle: 'Susun Laporan Harian', dur: 3.6 },
      { pose: 'scanning', subtitle: 'Cek Kertas Printer', dur: 3.0 },
      { pose: 'typing', subtitle: 'Cek Rekap Bulanan', dur: 3.4 },
      { pose: 'wiping', subtitle: 'Rapikan Meja Kasir', dur: 3.2 },
      { pose: 'stretching', subtitle: 'Peregangan Sebentar', dur: 2.6 },
    ];
    let cashierHabitIdx = 0;
    let cashierHabitTimer = 4.5;

    const serviceHabits: { pose: CharacterPose; subtitle: string; dur: number }[] = [
      { pose: 'typing', subtitle: 'Konter Layanan', dur: 5.0 },
      { pose: 'wiping', subtitle: 'Rapikan Konter', dur: 3.4 },
      { pose: 'checking_phone', subtitle: 'Cek Pesan Layanan', dur: 3.6 },
      { pose: 'stretching', subtitle: 'Peregangan Sebentar', dur: 3.0 },
      { pose: 'drinking', subtitle: 'Minum Sebentar', dur: 3.6 },
    ];
    let serviceHabitIdx = 0;
    let serviceHabitTimer = 5.0;

    const restoreActorDefaultLabel = (c: ArticulatedCharacter) => {
      if (c === owner) updateCharacterLabel(owner, renderer, 'Manajer Toko');
      else if (c === cashier) updateCharacterLabel(cashier, renderer, 'Meja Kasir POS');
      else if (c === serviceStaff) updateCharacterLabel(serviceStaff, renderer, 'Konter Layanan');
      else if (c === warehouseStaff) updateCharacterLabel(warehouseStaff, renderer, 'Stok & Rak Produk');
    };

    cancelActiveScene = () => {
      if (!activeScene) return;
      for (const s of activeScene.scripts) {
        s.char.isSeated = false;
        s.char.pose = s.returnPose;
        if (s.char.carryBox && s.char === warehouseStaff) {
          s.char.carryBox.visible = false;
        }
        restoreActorDefaultLabel(s.char);
      }
      activeScene = null;
      nextSceneCooldown = 14.0;
    };

    const pickNextScene = (): ActiveScene | null => {
      const actors = actorsRef.current;
      if (!actors) return null;

      const cashierBusy =
        actors.cashierShiftClosed ||
        actors.cashierTask !== null ||
        actors.cashierQueue.length > 0 ||
        actors.activeCustomers.some((ac) => ac.kind === 'cashier' && ac.state !== 'exiting');

      const serviceBusy = actors.activeCustomers.some(
        (ac) => ac.kind === 'service' && ac.state !== 'exiting',
      );
      const ownerBusy = performance.now() <= actors.ownerOverrideUntil;
      const whBusy = performance.now() <= actors.warehouseOverrideUntil;

      const order: SceneId[] = [
        'cashier_report_to_owner',
        'lounge_coffee_owner_wh',
        'chat_cashier_service',
        'briefing_owner_cashier',
        'lounge_break_service',
        'briefing_owner_service',
      ];

      for (let attempt = 0; attempt < order.length; attempt++) {
        const id = order[(sceneCursor + attempt) % order.length];
        if (id === 'lounge_coffee_owner_wh' && !ownerBusy && !whBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = false;
          return {
            id,
            phase: 'travel_in',
            timer: 9.5,
            poseTimer: 3.1,
            poseIdx: 0,
            scripts: [
              {
                char: owner,
                waypoints: [
                  new THREE.Vector3(2.85, 0, 1.45),
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(4.2, 0, 3.48),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(5.35, 0, 3.0),
                poses: ['resting', 'drinking', 'chatting'],
                seated: true,
                subtitle: 'Ngopi & Berbincang',
                returnWaypoints: [
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(2.85, 0, 1.45),
                  new THREE.Vector3(3.0, 0, -0.15),
                ],
                returnLookAt: new THREE.Vector3(4.8, 0, 1.5),
                returnSubtitle: 'Manajer Toko',
                returnPose: 'idle',
              },
              {
                char: warehouseStaff,
                waypoints: [
                  new THREE.Vector3(3.0, 0, -0.15),
                  new THREE.Vector3(2.85, 0, 1.45),
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(5.3, 0, 3.48),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(4.2, 0, 3.0),
                poses: ['drinking', 'resting', 'laughing'],
                seated: true,
                subtitle: 'Istirahat Kopi',
                returnWaypoints: [
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(2.85, 0, 1.45),
                  new THREE.Vector3(3.0, 0, -0.15),
                ],
                returnLookAt: new THREE.Vector3(3.7, 0, -3.2),
                returnSubtitle: 'Stok & Rak Produk',
                returnPose: 'idle',
              },
            ],
          };
        }

        if (id === 'chat_cashier_service' && !cashierBusy && !serviceBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          return {
            id,
            phase: 'travel_in',
            timer: 7.5,
            poseTimer: 2.5,
            poseIdx: 0,
            scripts: [
              {
                char: cashier,
                waypoints: [new THREE.Vector3(-2.3, 0, -2.55)],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-1.45, 0, -2.55),
                poses: ['chatting', 'laughing', 'drinking'],
                subtitle: 'Ngobrol dgn Staf',
                returnWaypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
                returnLookAt: new THREE.Vector3(-3.6, 0, 1),
                returnSubtitle: 'Meja Kasir POS',
                returnPose: 'idle',
              },
              {
                char: serviceStaff,
                waypoints: [new THREE.Vector3(-1.45, 0, -2.55)],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-2.3, 0, -2.55),
                poses: ['laughing', 'chatting', 'stretching'],
                subtitle: 'Ngobrol dgn Kasir',
                returnWaypoints: [new THREE.Vector3(-0.2, 0, -2.55)],
                returnLookAt: new THREE.Vector3(-0.2, 0, 1),
                returnSubtitle: 'Konter Layanan',
                returnPose: 'typing',
              },
            ],
          };
        }

        if (id === 'briefing_owner_cashier' && !ownerBusy && !cashierBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          return {
            id,
            phase: 'travel_in',
            timer: 7.5,
            poseTimer: 2.6,
            poseIdx: 0,
            scripts: [
              {
                char: owner,
                waypoints: [
                  new THREE.Vector3(1.8, 0, 1.15),
                  new THREE.Vector3(-2.25, 0, 0.25),
                  new THREE.Vector3(-2.65, 0, -0.42),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-3.6, 0, -2.55),
                poses: ['note_taking', 'chatting', 'waving'],
                subtitle: 'Briefing Kasir',
                returnWaypoints: [
                  new THREE.Vector3(-1.8, 0, 1.1),
                  new THREE.Vector3(2.2, 0, 1.1),
                  new THREE.Vector3(3.0, 0, -0.15),
                ],
                returnLookAt: new THREE.Vector3(4.8, 0, 1.5),
                returnSubtitle: 'Manajer Toko',
                returnPose: 'idle',
              },
              {
                char: cashier,
                waypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-2.65, 0, -0.42),
                poses: ['chatting', 'laughing', 'waving'],
                subtitle: 'Diskusi dgn Owner',
                returnWaypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
                returnLookAt: new THREE.Vector3(-3.6, 0, 1),
                returnSubtitle: 'Meja Kasir POS',
                returnPose: 'idle',
              },
            ],
          };
        }

        if (id === 'cashier_report_to_owner' && !ownerBusy && !cashierBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          return {
            id,
            phase: 'travel_in',
            timer: 6.8,
            poseTimer: 2.3,
            poseIdx: 0,
            scripts: [
              {
                char: owner,
                waypoints: [
                  new THREE.Vector3(1.8, 0, 1.15),
                  new THREE.Vector3(-2.25, 0, 0.25),
                  new THREE.Vector3(-2.65, 0, -0.42),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-3.6, 0, -2.55),
                poses: ['note_taking', 'handing_item', 'talking'],
                subtitle: 'Terima Laporan Kasir',
                returnWaypoints: [
                  new THREE.Vector3(-1.8, 0, 1.1),
                  new THREE.Vector3(2.2, 0, 1.1),
                  new THREE.Vector3(3.0, 0, -0.15),
                ],
                returnLookAt: new THREE.Vector3(4.8, 0, 1.5),
                returnSubtitle: 'Manajer Toko',
                returnPose: 'idle',
              },
              {
                char: cashier,
                waypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-2.65, 0, -0.42),
                poses: ['giving_catalog', 'handing_item', 'note_taking'],
                subtitle: 'Serah Laporan ke Owner',
                returnWaypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
                returnLookAt: new THREE.Vector3(-3.6, 0, 1),
                returnSubtitle: 'Meja Kasir POS',
                returnPose: 'idle',
              },
            ],
          };
        }

        if (id === 'lounge_break_service' && !serviceBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          return {
            id,
            phase: 'travel_in',
            timer: 8.5,
            poseTimer: 2.8,
            poseIdx: 0,
            scripts: [
              {
                char: serviceStaff,
                waypoints: [
                  new THREE.Vector3(1.85, 0, -2.55),
                  new THREE.Vector3(1.85, 0, -0.45),
                  new THREE.Vector3(2.65, 0, 1.45),
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(4.8, 0, 3.48),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(4.8, 0, 1.2),
                poses: ['drinking', 'checking_phone', 'resting'],
                seated: true,
                subtitle: 'Istirahat & Minum',
                returnWaypoints: [
                  new THREE.Vector3(3.25, 0, 3.25),
                  new THREE.Vector3(2.65, 0, 1.45),
                  new THREE.Vector3(1.85, 0, -0.45),
                  new THREE.Vector3(1.85, 0, -2.55),
                  new THREE.Vector3(-0.2, 0, -2.55),
                ],
                returnLookAt: new THREE.Vector3(-0.2, 0, 1),
                returnSubtitle: 'Konter Layanan',
                returnPose: 'typing',
              },
            ],
          };
        }

        if (id === 'briefing_owner_service' && !ownerBusy && !serviceBusy) {
          sceneCursor = (sceneCursor + attempt + 1) % order.length;
          return {
            id,
            phase: 'travel_in',
            timer: 7.0,
            poseTimer: 2.4,
            poseIdx: 0,
            scripts: [
              {
                char: owner,
                waypoints: [
                  new THREE.Vector3(2.4, 0, 0.9),
                  new THREE.Vector3(1.45, 0, -0.42),
                ],
                wpIdx: 0,
                lookAt: new THREE.Vector3(-0.2, 0, -2.55),
                poses: ['chatting', 'note_taking', 'waving'],
                subtitle: 'Diskusi Layanan',
                returnWaypoints: [
                  new THREE.Vector3(2.4, 0, 0.9),
                  new THREE.Vector3(3.0, 0, -0.15),
                ],
                returnLookAt: new THREE.Vector3(4.8, 0, 1.5),
                returnSubtitle: 'Manajer Toko',
                returnPose: 'idle',
              },
              {
                char: serviceStaff,
                waypoints: [new THREE.Vector3(-0.2, 0, -2.55)],
                wpIdx: 0,
                lookAt: new THREE.Vector3(1.45, 0, -0.42),
                poses: ['chatting', 'laughing', 'waving'],
                subtitle: 'Diskusi dgn Owner',
                returnWaypoints: [new THREE.Vector3(-0.2, 0, -2.55)],
                returnLookAt: new THREE.Vector3(-0.2, 0, 1),
                returnSubtitle: 'Konter Layanan',
                returnPose: 'typing',
              },
            ],
          };
        }
      }
      return null;
    };

    // Wire on-demand 3D skill triggers callable from StaffReportsDrawer
    skillTriggersRef.current = {
      ownerInspect: () => {
        const actors = actorsRef.current;
        if (!actors) return;
        cancelActiveScene();
        actors.ownerOverrideUntil = performance.now() + 9000;
        owner.targetPos.set(-4.55, 0, 1.5);
        owner.lookTarget = new THREE.Vector3(-5.8, 0, 1.5);
        owner.pose = 'scanning';
        updateCharacterLabel(owner, renderer, 'Inspeksi Barang & Tim');
      },
      warehouseAudit: () => {
        const actors = actorsRef.current;
        if (!actors) return;
        cancelActiveScene();
        actors.warehouseOverrideUntil = performance.now() + 9500;
        warehouseStaff.targetPos.set(-4.65, 0, 2.25);
        warehouseStaff.lookTarget = new THREE.Vector3(-5.8, 0, 2.25);
        warehouseStaff.pose = 'scanning';
        if (warehouseStaff.carryBox) warehouseStaff.carryBox.visible = false;
        updateCharacterLabel(warehouseStaff, renderer, 'Audit Stok & Detail Produk');
      },
      cashierReport: () => {
        const actors = actorsRef.current;
        if (!actors || actors.cashierTask) return;
        cancelActiveScene();
        actors.ownerOverrideUntil = 0;
        activeScene = {
          id: 'cashier_report_to_owner',
          phase: 'travel_in',
          timer: 6.8,
          poseTimer: 2.3,
          poseIdx: 0,
          scripts: [
            {
              char: owner,
              waypoints: [
                new THREE.Vector3(1.8, 0, 1.15),
                new THREE.Vector3(-2.25, 0, 0.25),
                new THREE.Vector3(-2.65, 0, -0.42),
              ],
              wpIdx: 0,
              lookAt: new THREE.Vector3(-3.6, 0, -2.55),
              poses: ['note_taking', 'handing_item', 'talking'],
              subtitle: 'Terima Laporan Kasir',
              returnWaypoints: [
                new THREE.Vector3(-1.8, 0, 1.1),
                new THREE.Vector3(2.2, 0, 1.1),
                new THREE.Vector3(3.0, 0, -0.15),
              ],
              returnLookAt: new THREE.Vector3(4.8, 0, 1.5),
              returnSubtitle: 'Manajer Toko',
              returnPose: 'idle',
            },
            {
              char: cashier,
              waypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
              wpIdx: 0,
              lookAt: new THREE.Vector3(-2.65, 0, -0.42),
              poses: ['giving_catalog', 'handing_item', 'note_taking'],
              subtitle: 'Serah Laporan ke Owner',
              returnWaypoints: [new THREE.Vector3(-3.6, 0, -2.55)],
              returnLookAt: new THREE.Vector3(-3.6, 0, 1),
              returnSubtitle: 'Meja Kasir POS',
              returnPose: 'idle',
            },
          ],
        };
      },
    };

    // Reusable vectors to avoid per-frame allocations and GC micro-stutters
    const popupProjVec = new THREE.Vector3();
    const LOOK_CASHIER_COUNTER = new THREE.Vector3(-3.6, 0, -0.45);
    const LOOK_CASHIER_HAND = new THREE.Vector3(-3.4, 0, -0.45);
    const LOOK_CUST_AT_CASHIER = new THREE.Vector3(-4.25, 0, -0.45);
    const LOOK_CASHIER_HOME = new THREE.Vector3(-3.6, 0, 1);
    const LOOK_OWNER_ZONE = new THREE.Vector3(4.8, 0, 1.5);
    let pausedByHidden = typeof document !== 'undefined' && document.hidden;

    const handleVisibilityChange = () => {
      pausedByHidden = document.hidden;
      if (pausedByHidden) {
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
      } else if (!disposed) {
        clock.getDelta(); // Reset elapsed delta gap so actors do not jump
        tick();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    function tick() {
      if (disposed || pausedByHidden) return;
      const delta = Math.min(0.05, clock.getDelta());
      const elapsed = clock.elapsedTime;

      // Damped camera preset transitions
      const goal = cameraGoalRef.current;
      if (goal) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, goal.pos.x, 6, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, goal.pos.y, 6, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, goal.pos.z, 6, delta);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, goal.target.x, 6, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, goal.target.y, 6, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, goal.target.z, 6, delta);
        if (camera.position.distanceTo(goal.pos) < 0.08 && controls.target.distanceTo(goal.target) < 0.08) {
          cameraGoalRef.current = null;
        }
      }

      controls.update();

      const actors = actorsRef.current;
      const nowMs = performance.now();

      // Auto-return camera smoothly to responsive centered normal view after user finishes moving
      if (
        !userInteractingRef.current &&
        !cameraGoalRef.current &&
        lastInteractionAtRef.current > 0 &&
        !catalogOpenRefForBoard.current &&
        nowMs - lastInteractionAtRef.current > 4000
      ) {
        const home = getResponsiveCameraPreset(container?.clientWidth || 640, container?.clientHeight || 400);
        if (camera.position.distanceTo(home.pos) > 0.35 || controls.target.distanceTo(home.target) > 0.25) {
          cameraGoalRef.current = home;
        }
        lastInteractionAtRef.current = 0;
      }

      // Advance coordinated workplace break / chat / briefing scene
      const isInScene = (c: ArticulatedCharacter) =>
        (activeScene !== null && activeScene.scripts.some((s) => s.char === c)) ||
        (actors?.catalogTask !== null && actors?.catalogTask?.staff === c);

      if (actors && !activeScene && !actors.catalogTask) {
        nextSceneCooldown -= delta;
        if (nextSceneCooldown <= 0) {
          activeScene = pickNextScene();
          nextSceneCooldown = 11.5;
        }
      }

      if (activeScene) {
        if (activeScene.phase === 'travel_in') {
          let allArrived = true;
          for (const s of activeScene.scripts) {
            const wp = s.waypoints[s.wpIdx];
            s.char.targetPos.copy(wp);
            const dist = Math.hypot(
              wp.x - s.char.root.position.x,
              wp.z - s.char.root.position.z,
            );
            if (dist <= 0.16) {
              if (s.wpIdx < s.waypoints.length - 1) {
                s.wpIdx += 1;
                allArrived = false;
              } else {
                s.char.lookTarget = s.lookAt;
                s.char.isSeated = Boolean(s.seated);
                s.char.pose = s.poses[0];
                updateCharacterLabel(s.char, renderer, s.subtitle);
              }
            } else {
              s.char.lookTarget = null;
              allArrived = false;
            }
          }
          if (allArrived) {
            activeScene.phase = 'perform';
            activeScene.poseIdx = 0;
            activeScene.poseTimer = 2.6;
          }
        } else if (activeScene.phase === 'perform') {
          activeScene.timer -= delta;
          activeScene.poseTimer -= delta;
          if (activeScene.poseTimer <= 0) {
            activeScene.poseIdx += 1;
            activeScene.poseTimer = 2.6;
          }
          for (const s of activeScene.scripts) {
            s.char.lookTarget = s.lookAt;
            s.char.isSeated = Boolean(s.seated);
            s.char.pose = s.poses[activeScene.poseIdx % s.poses.length];
            updateCharacterLabel(s.char, renderer, s.subtitle);
          }
          if (activeScene.timer <= 0) {
            activeScene.phase = 'travel_out';
            for (const s of activeScene.scripts) {
              s.char.isSeated = false;
              s.wpIdx = 0;
              updateCharacterLabel(s.char, renderer, s.returnSubtitle);
            }
          }
        } else {
          let allHome = true;
          for (const s of activeScene.scripts) {
            const wp = s.returnWaypoints[s.wpIdx];
            s.char.targetPos.copy(wp);
            const dist = Math.hypot(
              wp.x - s.char.root.position.x,
              wp.z - s.char.root.position.z,
            );
            if (dist <= 0.16) {
              if (s.wpIdx < s.returnWaypoints.length - 1) {
                s.wpIdx += 1;
                allHome = false;
              } else {
                s.char.lookTarget = s.returnLookAt;
                s.char.pose = s.returnPose;
                updateCharacterLabel(s.char, renderer, s.returnSubtitle);
              }
            } else {
              s.char.lookTarget = null;
              allHome = false;
            }
          }
          if (allHome) {
            activeScene = null;
            nextSceneCooldown = 11.0;
          }
        }
      }

      // Autonomous monitoring patrol for Owner (paused during live overrides or social/break scenes)
      if (actors && nowMs > actors.ownerOverrideUntil && !isInScene(owner)) {
        const owp = ownerRoute[ownerIdx];
        owner.targetPos.copy(owp.pos);
        owner.lookTarget = owp.look;
        const dOwn = Math.hypot(
          owp.pos.x - owner.root.position.x,
          owp.pos.z - owner.root.position.z,
        );
        if (dOwn <= 0.14) {
          owner.pose = owp.pose;
          updateCharacterLabel(owner, renderer, owp.subtitle);
          ownerDwell -= delta;
          if (ownerDwell <= 0) {
            ownerIdx = (ownerIdx + 1) % ownerRoute.length;
            ownerDwell = ownerRoute[ownerIdx].dwell;
          }
        } else {
          updateCharacterLabel(owner, renderer, 'Pantau Toko');
        }
      }

      // Autonomous patrol for warehouse staff arranging products (paused during live stock events or break scenes)
      if (actors && nowMs > actors.warehouseOverrideUntil && !isInScene(warehouseStaff)) {
        const wp = warehouseRoute[whIdx];
        warehouseStaff.targetPos.copy(wp.pos);
        warehouseStaff.lookTarget = wp.look;
        const dWh = Math.hypot(
          wp.pos.x - warehouseStaff.root.position.x,
          wp.pos.z - warehouseStaff.root.position.z,
        );
        if (dWh <= 0.14) {
          warehouseStaff.pose = wp.pose;
          updateCharacterLabel(warehouseStaff, renderer, wp.subtitle);
          if (warehouseStaff.carryBox) {
            warehouseStaff.carryBox.visible = wp.carry;
          }
          whDwell -= delta;
          if (whDwell <= 0) {
            whIdx = (whIdx + 1) % warehouseRoute.length;
            const nextWp = warehouseRoute[whIdx];
            whDwell = nextWp.dwell;
            if (warehouseStaff.carryBox) {
              warehouseStaff.carryBox.visible = nextWp.carryWhileMoving;
            }
          }
        } else {
          updateCharacterLabel(warehouseStaff, renderer, wp.carryWhileMoving ? 'Angkut Barang' : 'Keliling Rak');
          if (warehouseStaff.carryBox) {
            warehouseStaff.carryBox.visible = wp.carryWhileMoving;
          }
        }
      }

      // Crowd-aware catalog handover task (Kasir, Staf Layanan, or Owner walks to customer holding catalog booklet)
      if (actors?.catalogTask) {
        const ct = actors.catalogTask;
        const cust = actors.activeCustomers.find((ac) => ac.id === ct.customerId);
        const distStaff = (p: THREE.Vector3) =>
          Math.hypot(p.x - ct.staff.root.position.x, p.z - ct.staff.root.position.z);

        if (ct.phase === 'approach') {
          const wp = ct.approachWaypoints[ct.wpIdx];
          ct.staff.targetPos.copy(wp);
          ct.staff.pose = 'giving_catalog';
          if (distStaff(wp) <= 0.16) {
            if (ct.wpIdx < ct.approachWaypoints.length - 1) {
              ct.wpIdx += 1;
              ct.staff.lookTarget = null;
            } else {
              const custNear =
                !cust ||
                Math.hypot(
                  cust.standPos.x - cust.char.root.position.x,
                  cust.standPos.z - cust.char.root.position.z,
                ) < 0.35;
              if (cust) ct.staff.lookTarget = cust.char.root.position.clone();
              if (custNear) {
                ct.phase = 'handing';
                ct.timer = 2.6;
                updateCharacterLabel(ct.staff, renderer, 'Berikan Katalog');
                const serverLabel =
                  ct.serverRole === 'owner'
                    ? 'Owner'
                    : ct.serverRole === 'service'
                      ? 'Staf Layanan'
                      : ct.serverRole === 'warehouse'
                        ? 'Petugas Gudang'
                        : 'Kasir';
                if (cust) {
                  onCatalogBannerRef.current(
                    `${serverLabel} menyerahkan katalog barang ke ${cust.char.name}...`,
                  );
                  cust.state = 'receiving';
                  cust.char.lookTarget = ct.staff.root.position.clone();
                  cust.char.pose = 'handing_item';
                  updateCharacterLabel(cust.char, renderer, 'Terima Katalog');
                }
              }
            }
          } else {
            ct.staff.lookTarget = null;
          }
        } else if (ct.phase === 'handing') {
          ct.staff.pose = 'giving_catalog';
          if (cust) ct.staff.lookTarget = cust.char.root.position.clone();
          ct.timer -= delta;
          if (ct.timer <= 0) {
            if (cust) {
              cust.state = 'browsing';
              cust.stateTimer = 45.0;
              cust.char.pose = 'reading_catalog';
              updateCharacterLabel(cust.char, renderer, 'Pilih dari Katalog');
              onCatalogHandedOverRef.current(cust.char.name, ct.serverRole);
            } else {
              onCatalogBannerRef.current(null);
            }
            ct.phase = 'return';
            ct.wpIdx = 0;
            ct.staff.pose = 'idle';
            updateCharacterLabel(ct.staff, renderer, ct.returnSubtitle);
          }
        } else if (ct.phase === 'return') {
          const wp = ct.returnWaypoints[ct.wpIdx];
          ct.staff.targetPos.copy(wp);
          ct.staff.pose = 'idle';
          if (distStaff(wp) <= 0.16) {
            if (ct.wpIdx < ct.returnWaypoints.length - 1) {
              ct.wpIdx += 1;
              ct.staff.lookTarget = null;
            } else {
              ct.staff.lookTarget = ct.returnLookAt;
              ct.staff.pose = ct.returnPose;
              updateCharacterLabel(ct.staff, renderer, ct.returnSubtitle);
              if (ct.serverRole === 'owner') {
                actors.ownerOverrideUntil = 0;
              } else if (ct.serverRole === 'warehouse') {
                actors.warehouseOverrideUntil = 0;
              }
              actors.catalogTask = null;
            }
          } else {
            ct.staff.lookTarget = null;
          }
        }
      }

      // Cashier multi-step delivery animation carrying a shopping parcel around POS desk to customer
      if (actors) {
        const cashierInCatalog = actors.catalogTask?.staff === cashier;
        if (!cashierInCatalog && !actors.cashierTask && actors.cashierQueue.length > 0 && !actors.cashierShiftClosed) {
          if (isInScene(cashier)) {
            cancelActiveScene();
          }
          const nextId = actors.cashierQueue.shift()!;
          const targetCust = actors.activeCustomers.find((ac) => ac.id === nextId);
          if (targetCust && targetCust.state !== 'exiting') {
            targetCust.standPos.set(-3.4, 0, -0.45);
            targetCust.char.targetPos.copy(targetCust.standPos);
            targetCust.char.lookTarget = LOOK_CUST_AT_CASHIER;
            actors.cashierTask = { customerId: nextId, phase: 'scan', timer: 1.3 };
          }
        }

        const task = actors.cashierTask;
        const currentPhase = task ? task.phase : null;
        if (currentPhase !== lastCashierPhase) {
          if (currentPhase === 'scan') {
            playBarcodeScan(2);
          } else if (currentPhase === 'count_money') {
            playCashRegisterOpen();
          } else if (currentPhase === 'print_receipt') {
            playReceiptPrint();
          }
          lastCashierPhase = currentPhase;
        }
        if (task) {
          const cust = actors.activeCustomers.find((ac) => ac.id === task.customerId);
          const distToTarget = (tx: number, tz: number) =>
            Math.hypot(tx - cashier.root.position.x, tz - cashier.root.position.z);

          switch (task.phase) {
            case 'scan':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-3.6, 0, -2.55);
              cashier.lookTarget = LOOK_CASHIER_COUNTER;
              cashier.pose = 'scanning';
              updateCharacterLabel(cashier, renderer, 'Scan Barang Belanjaan');
              task.timer -= delta;
              if (task.timer <= 0) {
                task.phase = 'count_money';
                task.timer = 1.5;
              }
              break;
            case 'count_money':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-3.6, 0, -2.55);
              cashier.lookTarget = LOOK_CASHIER_COUNTER;
              cashier.pose = 'counting_money';
              updateCharacterLabel(cashier, renderer, 'Terima & Hitung Uang');
              task.timer -= delta;
              if (task.timer <= 0) {
                task.phase = 'print_receipt';
                task.timer = 1.3;
              }
              break;
            case 'print_receipt':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-3.6, 0, -2.55);
              cashier.lookTarget = LOOK_CASHIER_COUNTER;
              cashier.pose = 'typing';
              updateCharacterLabel(cashier, renderer, 'Cetak Struk Thermal');
              task.timer -= delta;
              if (task.timer <= 0) {
                task.phase = 'exit_desk';
              }
              break;
            case 'exit_desk':
              if (cashier.carryBox) cashier.carryBox.visible = true;
              cashier.targetPos.set(-5.7, 0, -2.55);
              cashier.lookTarget = null;
              updateCharacterLabel(cashier, renderer, 'Antar Pesanan');
              if (distToTarget(-5.7, -2.55) < 0.14) {
                task.phase = 'approach_side';
              }
              break;
            case 'approach_side':
              if (cashier.carryBox) cashier.carryBox.visible = true;
              cashier.targetPos.set(-5.7, 0, -0.6);
              cashier.lookTarget = null;
              if (distToTarget(-5.7, -0.6) < 0.14) {
                task.phase = 'approach_front';
              }
              break;
            case 'approach_front':
              if (cashier.carryBox) cashier.carryBox.visible = true;
              cashier.targetPos.set(-4.25, 0, -0.45);
              cashier.lookTarget = LOOK_CASHIER_HAND;
              if (distToTarget(-4.25, -0.45) < 0.14) {
                const custNear =
                  !cust ||
                  Math.hypot(cust.char.root.position.x - -3.4, cust.char.root.position.z - -0.45) < 0.45;
                if (custNear) {
                  task.phase = 'handing';
                  task.timer = 3.0;
                  updateCharacterLabel(cashier, renderer, 'Serahkan Barang & Struk');
                  if (cust) {
                    cust.state = 'receiving';
                    cust.char.pose = 'handing_item';
                    cust.char.lookTarget = LOOK_CUST_AT_CASHIER;
                  }
                } else {
                  cashier.pose = 'idle';
                }
              }
              break;
            case 'handing':
              if (cashier.carryBox) cashier.carryBox.visible = true;
              cashier.pose = 'handing_item';
              cashier.lookTarget = LOOK_CASHIER_HAND;
              task.timer -= delta;
              if (task.timer <= 0) {
                if (cashier.carryBox) cashier.carryBox.visible = false;
                if (cust) {
                  cust.state = 'exiting';
                  cust.stateTimer = 0.85;
                  cust.char.pose = 'celebration';
                }
                updateCharacterLabel(cashier, renderer, 'Kembali ke Kasir');
                task.phase = 'return_side';
              }
              break;
            case 'return_side':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-5.7, 0, -0.6);
              cashier.lookTarget = null;
              if (distToTarget(-5.7, -0.6) < 0.14) {
                task.phase = 'return_back';
              }
              break;
            case 'return_back':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-5.7, 0, -2.55);
              cashier.lookTarget = null;
              if (distToTarget(-5.7, -2.55) < 0.14) {
                task.phase = 'return_home';
              }
              break;
            case 'return_home':
              if (cashier.carryBox) cashier.carryBox.visible = false;
              cashier.targetPos.set(-3.6, 0, -2.55);
              cashier.lookTarget = LOOK_CASHIER_HOME;
              if (distToTarget(-3.6, -2.55) < 0.14) {
                cashier.pose = actors.cashierShiftClosed ? 'resting' : 'idle';
                actors.cashierTask = null;
                updateCharacterLabel(cashier, renderer, actors.cashierShiftClosed ? 'Istirahat' : 'Meja Kasir POS');
                if (actors.cashierShiftClosed && actors.cashierQueue.length === 0) {
                  cashier.targetPos.set(4.25, 0, 3.45);
                  cashier.lookTarget = LOOK_OWNER_ZONE;
                  cashier.pose = 'resting';
                  cashier.isSeated = true;
                }
              }
              break;
          }
        } else if (!cashierInCatalog && !actors.cashierShiftClosed && !isInScene(cashier)) {
          // Subtle solo workplace micro-habits behind POS desk
          cashierHabitTimer -= delta;
          if (cashierHabitTimer <= 0) {
            cashierHabitIdx = (cashierHabitIdx + 1) % cashierHabits.length;
            const h = cashierHabits[cashierHabitIdx];
            cashier.pose = h.pose;
            cashierHabitTimer = h.dur;
            updateCharacterLabel(cashier, renderer, h.subtitle);
          }
        }
      }

      // Subtle solo workplace micro-habits for service counter staff when idle & not in a scene
      const hasActiveServiceCust =
        actors?.activeCustomers.some((ac) => ac.kind === 'service' && ac.state !== 'exiting') ?? false;
      if (!isInScene(serviceStaff) && !hasActiveServiceCust && serviceStaff.poseTimer === 0) {
        serviceHabitTimer -= delta;
        if (serviceHabitTimer <= 0) {
          serviceHabitIdx = (serviceHabitIdx + 1) % serviceHabits.length;
          const h = serviceHabits[serviceHabitIdx];
          serviceStaff.pose = h.pose;
          serviceHabitTimer = h.dur;
          updateCharacterLabel(serviceStaff, renderer, h.subtitle);
        }
      }

      // Update staff characters
      updateCharacterAnimation(owner, elapsed, delta);
      updateCharacterAnimation(cashier, elapsed, delta);
      updateCharacterAnimation(serviceStaff, elapsed, delta);
      updateCharacterAnimation(warehouseStaff, elapsed, delta);

      // Update spawned named customers
      if (actors) {
        for (let i = actors.activeCustomers.length - 1; i >= 0; i--) {
          const ac = actors.activeCustomers[i];
          updateCharacterAnimation(ac.char, elapsed, delta);
          const dStand = Math.hypot(
            ac.standPos.x - ac.char.root.position.x,
            ac.standPos.z - ac.char.root.position.z,
          );

          if (ac.state === 'entering' && dStand < 0.18) {
            ac.state = 'waiting';
            ac.char.lookTarget = ac.lookAt;
            if (ac.kind === 'service') {
              ac.char.pose = 'handing_item';
            }
          } else if (ac.state === 'waiting' && ac.kind === 'service') {
            ac.stateTimer -= delta;
            if (ac.stateTimer <= 0) {
              ac.state = 'exiting';
              ac.stateTimer = 0.7;
              ac.char.pose = 'celebration';
            }
          } else if (ac.state === 'queued') {
            // Shoppers in line hold their chosen items/catalog patiently until processed or canceled
            const queueIdx = queuedCartsRef.current.findIndex((qc) => qc.charId === ac.id);
            ac.char.pose = queueIdx === 0 ? 'handing_item' : 'reading_catalog';
          } else if (ac.state === 'browsing') {
            ac.char.pose = 'reading_catalog';
            ac.stateTimer -= delta;
            if (ac.stateTimer <= 0) {
              ac.state = 'exiting';
              ac.stateTimer = 0.4;
              ac.char.pose = 'idle';
              updateCharacterLabel(ac.char, renderer, 'Menuju Kasir');
            }
          } else if (ac.state === 'exiting') {
            if (ac.stateTimer > 0) {
              ac.stateTimer -= delta;
              if (ac.stateTimer <= 0) {
                ac.char.pose = 'idle';
                ac.char.targetPos.set(0, 0, 4.7);
                ac.char.lookTarget = null;
              }
            } else {
              const dExit = Math.hypot(ac.char.root.position.x, ac.char.root.position.z - 4.7);
              if (dExit < 0.32) {
                actors.scene.remove(ac.char.root);
                disposeCharacter(ac.char);
                actors.activeCustomers.splice(i, 1);
              }
            }
          }
        }

        // Update event burst particles
        for (const p of pulseParticles) {
          if (p.life > 0) {
            p.life -= delta;
            p.vel.y -= 4.2 * delta;
            p.mesh.position.addScaledVector(p.vel, delta);
            p.mesh.rotation.y += delta * 4;
            const s = Math.max(0.01, p.life / 1.6);
            p.mesh.scale.setScalar(s);
            if (p.life <= 0) p.mesh.visible = false;
          }
        }
      }

      renderer.render(scene, camera);

      // Project Kasir Order Board + individual floating popups above every queued consumer (60fps, zero React re-renders)
      const qList = queuedCartsRef.current;
      const showOverlays = qList.length > 0 && !catalogOpenRefForBoard.current;
      const cw = container?.clientWidth || 640;
      const ch = container?.clientHeight || 400;

      // 1. Responsive Zoom-Out Order Board anchored above the 3D Kasir character
      const boardEl = cashierBoardElRef.current;
      if (boardEl) {
        if (showOverlays) {
          popupProjVec.set(
            cashier.root.position.x,
            cashier.root.position.y + 2.68,
            cashier.root.position.z,
          );
          popupProjVec.project(camera);
          if (popupProjVec.z < 1) {
            const camDist = camera.position.distanceTo(cashier.root.position);
            const distScale = THREE.MathUtils.clamp(
              11.5 / Math.max(camDist, 6.5),
              boardCompactRef.current ? 0.78 : 0.7,
              1.0,
            );
            const rawX = (popupProjVec.x * 0.5 + 0.5) * cw;
            const rawY = (-popupProjVec.y * 0.5 + 0.5) * ch;
            const halfW = ((boardEl.offsetWidth || 256) * distScale) * 0.5;
            const bH = (boardEl.offsetHeight || 160) * distScale;
            const clampedX = Math.max(halfW + 10, Math.min(cw - halfW - 10, rawX));
            const clampedY = Math.max(bH + 54, Math.min(ch - 20, rawY));
            boardEl.style.opacity = '1';
            boardEl.style.pointerEvents = 'auto';
            boardEl.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%) scale(${distScale.toFixed(3)})`;
          } else {
            boardEl.style.opacity = '0';
            boardEl.style.pointerEvents = 'none';
          }
        } else {
          boardEl.style.opacity = '0';
          boardEl.style.pointerEvents = 'none';
        }
      }

      // 2. Individual floating cart popup right above EACH queued 3D consumer character
      if (actors && showOverlays) {
        const expId = expandedCartIdRef.current;
        for (let i = 0; i < qList.length; i++) {
          const qc = qList[i];
          const el = custPopupElsRef.current.get(qc.order.id);
          if (!el) continue;
          const ac = actors.activeCustomers.find((item) => item.id === qc.charId);
          if (!ac) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }
          const isExpanded = expId === qc.order.id;
          popupProjVec.set(
            ac.char.root.position.x,
            ac.char.root.position.y + 2.42,
            ac.char.root.position.z,
          );
          popupProjVec.project(camera);
          if (popupProjVec.z < 1) {
            const camDist = camera.position.distanceTo(ac.char.root.position);
            const distScale = THREE.MathUtils.clamp(
              11.2 / Math.max(camDist, 6.5),
              isExpanded ? 0.78 : 0.7,
              1.0,
            );
            const rawX = (popupProjVec.x * 0.5 + 0.5) * cw;
            const rawY = (-popupProjVec.y * 0.5 + 0.5) * ch;
            const halfW = ((el.offsetWidth || (isExpanded ? 268 : 165)) * distScale) * 0.5;
            const popH = (el.offsetHeight || (isExpanded ? 220 : 38)) * distScale;
            const clampedX = Math.max(halfW + 10, Math.min(cw - halfW - 10, rawX));
            const clampedY = Math.max(popH + 14, Math.min(ch - 52, rawY));
            el.style.opacity = '1';
            el.style.pointerEvents = 'auto';
            el.style.transform = `translate3d(${clampedX.toFixed(1)}px, ${clampedY.toFixed(1)}px, 0) translate(-50%, -100%) scale(${distScale.toFixed(3)})`;
          } else {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
          }
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheelInteract);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      // Dispose all static and spawned characters, hitboxes & particles
      staffHitGeo.dispose();
      staffHitMat.dispose();
      [owner, cashier, serviceStaff, warehouseStaff].forEach((c) => disposeCharacter(c));
      if (actorsRef.current) {
        actorsRef.current.activeCustomers.forEach((ac) => {
          actorsRef.current?.scene.remove(ac.char.root);
          disposeCharacter(ac.char);
        });
        actorsRef.current.activeCustomers = [];
        actorsRef.current = null;
      }
      storeGroupsRef.current = null;
      rendererRef.current = null;
      pGeo.dispose();
      pulseParticles.forEach((p) => (p.mesh.material as THREE.Material).dispose());
      outerGround.geometry.dispose();
      (outerGround.material as THREE.Material).dispose();
      // Dispose entire built store hierarchy safely (prevent GPU leaks on view switches)
      const disposedGeos = new Set<THREE.BufferGeometry>();
      const disposedMats = new Set<THREE.Material>();
      const disposedTex = new Set<THREE.Texture>();
      built.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
          disposedGeos.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (!m || disposedMats.has(m)) continue;
            disposedMats.add(m);
            const std = m as THREE.MeshStandardMaterial;
            if (std.map && !disposedTex.has(std.map)) {
              disposedTex.add(std.map);
              std.map.dispose();
            }
            if (std.roughnessMap && !disposedTex.has(std.roughnessMap)) {
              disposedTex.add(std.roughnessMap);
              std.roughnessMap.dispose();
            }
            if (std.bumpMap && !disposedTex.has(std.bumpMap)) {
              disposedTex.add(std.bumpMap);
              std.bumpMap.dispose();
            }
            m.dispose();
          }
        }
      });
      envTarget.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [lightweightMode, storeName]);

  const latestEvent = events[0];

  const zoneRouteMap: Partial<Record<StoreZone, { label: string; route: NavRoute }>> = {
    cashier: { label: 'Buka POS', route: 'pos' },
    service: { label: 'Layanan Konter', route: 'services' },
    rack: { label: 'Lihat Produk', route: 'inventory' },
    warehouse: { label: 'Pembelian & Stok', route: 'inventory' },
    owner: { label: 'Laporan Akuntansi', route: 'accounting' },
    lounge: { label: 'Shift Kasir', route: 'shifts' },
  };

  const SERVER_NAME_MAP: Record<CatalogServerRole, string> = {
    cashier: 'Kasir',
    service: 'Staf Layanan',
    owner: 'Owner',
    warehouse: 'Petugas Gudang',
  };

  const modalProducts =
    products.length > 0 ? products : catalogPreviewProducts ?? [];

  const getQueueSlotPos = (idx: number): THREE.Vector3 => {
    const col = Math.floor(idx / 4);
    const row = idx % 4;
    return new THREE.Vector3(-3.4 + col * 0.96, 0, -0.25 + row * 0.98);
  };

  const syncQueueCharactersIn3D = (nextQueue: QueuedCustomerCart[]) => {
    const actors = actorsRef.current;
    const renderer = rendererRef.current;
    if (!actors || !renderer) return;

    nextQueue.forEach((qc, idx) => {
      const ac = actors.activeCustomers.find((item) => item.id === qc.charId);
      if (!ac) return;
      const slot = getQueueSlotPos(idx);
      ac.state = 'queued';
      ac.standPos.copy(slot);
      ac.char.targetPos.copy(slot);
      ac.lookAt.set(-3.6, 0, -1.6);
      ac.char.lookTarget = ac.lookAt.clone();
      ac.char.pose = idx === 0 ? 'handing_item' : 'reading_catalog';
      const qtyTotal = qc.order.items.reduce((s, it) => s + it.qty, 0);
      updateCharacterLabel(ac.char, renderer, `Antre #${idx + 1} · ${qtyTotal} item`);
    });

    if (nextQueue.length > 0) {
      updateCharacterLabel(actors.cashier, renderer, `${nextQueue.length} Pesanan Antre`);
    } else {
      updateCharacterLabel(actors.cashier, renderer, 'Meja Kasir POS');
    }
  };

  const releaseCustomerToExit = (charId: string) => {
    const actors = actorsRef.current;
    const renderer = rendererRef.current;
    if (!actors) return;
    const ac = actors.activeCustomers.find((item) => item.id === charId);
    if (!ac) return;
    ac.state = 'exiting';
    ac.stateTimer = 0.25;
    ac.char.pose = 'idle';
    ac.char.targetPos.set(0, 0, 4.7);
    ac.char.lookTarget = null;
    if (renderer) updateCharacterLabel(ac.char, renderer, 'Keluar Toko');
  };

  const ensureQueueCharacter = (order: PendingPosOrder, slotIndex: number): string => {
    const actors = actorsRef.current;
    const renderer = rendererRef.current;
    if (!actors || !renderer) return `virtual_${order.id}`;

    // Reuse the customer character spawned by the latest catalog handover if available & not already queued
    const recentId = lastCatalogCharIdRef.current;
    if (recentId) {
      const existing = actors.activeCustomers.find(
        (ac) =>
          ac.id === recentId &&
          ac.state !== 'exiting' &&
          !queuedCartsRef.current.some((q) => q.charId === recentId),
      );
      if (existing) {
        existing.char.name = order.customerName;
        lastCatalogCharIdRef.current = null;
        return existing.id;
      }
    }

    // Spawn a fresh named customer character walking from entrance straight into the cashier queue
    const seq = customerSeqRef.current++;
    const resolved = order.customerName.trim() || 'Pelanggan';
    const gender = inferCustomerGender(resolved, seq);
    const paletteList = gender === 'female' ? FEMALE_PALETTES : MALE_PALETTES;
    const palette = paletteList[seq % paletteList.length];
    const slot = getQueueSlotPos(slotIndex);

    const char = buildCharacter(
      'customer',
      resolved,
      {
        ...palette,
        gender,
        roleLabel: `Antre #${slotIndex + 1}`,
        labelColor: gender === 'female' ? '#ec4899' : '#3b82f6',
        hasBag: true,
      },
      (seq * 0.85) % (Math.PI * 2),
      renderer,
    );
    char.root.position.set(-1.5 + (Math.random() - 0.5) * 0.4, 0, 3.85);
    char.targetPos.copy(slot);
    char.lookTarget = new THREE.Vector3(-3.6, 0, -1.6);
    char.pose = 'reading_catalog';
    actors.scene.add(char.root);

    const entry: ActiveCustomer = {
      id: `cust_q_${seq}`,
      char,
      kind: 'catalog',
      state: 'queued',
      standPos: slot.clone(),
      lookAt: new THREE.Vector3(-3.6, 0, -1.6),
      stateTimer: 0,
    };
    actors.activeCustomers.push(entry);
    return entry.id;
  };

  // Hydrate & reconcile local 3D queue characters whenever shared syncedQueue or 3D scene changes
  useEffect(() => {
    if (!syncedQueue) return;
    const incomingSig = queueSig(syncedQueue);
    const localSig = queueSig(queuedCartsRef.current.map((qc) => qc.order));
    const actors = actorsRef.current;
    const hasUnspawnedChar =
      actors !== null &&
      queuedCartsRef.current.some(
        (qc) =>
          !actors.activeCustomers.some((ac) => ac.id === qc.charId && ac.state !== 'exiting'),
      );

    if (incomingSig === localSig && !hasUnspawnedChar) {
      if (sceneReady > 0 && syncedQueue.length > 0) {
        syncQueueCharactersIn3D(queuedCartsRef.current);
      }
      return;
    }

    const existingMap = new Map<string, QueuedCustomerCart>();
    for (const qc of queuedCartsRef.current) existingMap.set(qc.order.id, qc);

    const incomingIds = new Set(syncedQueue.map((o) => o.id));
    for (const qc of queuedCartsRef.current) {
      if (!incomingIds.has(qc.order.id)) {
        releaseCustomerToExit(qc.charId);
      }
    }

    const nextQueue: QueuedCustomerCart[] = syncedQueue.map((order, idx) => {
      const existing = existingMap.get(order.id);
      const hasLiveChar =
        existing &&
        (!actors ||
          actors.activeCustomers.some((ac) => ac.id === existing.charId && ac.state !== 'exiting'));
      if (existing && hasLiveChar) {
        return { order, charId: existing.charId };
      }
      const charId = actors ? ensureQueueCharacter(order, idx) : `virtual_${order.id}`;
      if (actors) {
        const entry = actors.activeCustomers.find((ac) => ac.id === charId);
        if (entry) {
          const slot = getQueueSlotPos(idx);
          entry.char.root.position.copy(slot);
          entry.char.targetPos.copy(slot);
          entry.standPos.copy(slot);
        }
      }
      return { order, charId };
    });

    queuedCartsRef.current = nextQueue;
    setQueuedCarts(nextQueue);
    setExpandedCartId((prev) =>
      prev && nextQueue.some((qc) => qc.order.id === prev) ? prev : nextQueue[0]?.order.id ?? null,
    );
    if (actors) {
      syncQueueCharactersIn3D(nextQueue);
    }
  }, [syncedQueue, sceneReady]);

  const focusQueueAndCashier = () => {
    cameraGoalRef.current = {
      pos: new THREE.Vector3(-1.8, 7.6, 11.8),
      target: new THREE.Vector3(-3.2, 0.9, 0.35),
    };
  };

  const handleAdjustQueuedItem = (orderId: string, productId: string, delta: number) => {
    const prod = modalProducts.find((p) => p.id === productId);
    const isPhys = prod ? prod.isPhysical !== false : true;
    const maxStock = prod ? prod.stockQty : 99;
    let exitedCharId: string | null = null;
    const nextQueue: QueuedCustomerCart[] = [];

    for (const qc of queuedCartsRef.current) {
      if (qc.order.id !== orderId) {
        nextQueue.push(qc);
        continue;
      }
      const nextItems = qc.order.items
        .map((it) => {
          if (it.productId !== productId) return it;
          const nextQty = it.qty + delta;
          if (isPhys && nextQty > maxStock) return it;
          return { ...it, qty: nextQty };
        })
        .filter((it) => it.qty > 0);
      if (nextItems.length === 0) {
        exitedCharId = qc.charId;
      } else {
        nextQueue.push({ ...qc, order: { ...qc.order, items: nextItems } });
      }
    }

    if (exitedCharId) {
      releaseCustomerToExit(exitedCharId);
      onToast?.('Keranjang belanjaan dibatalkan.', 'success');
      if (expandedCartId === orderId) {
        setExpandedCartId(nextQueue[0]?.order.id ?? null);
      }
    }
    commitQueue(nextQueue);
  };

  const handleRemoveQueuedItem = (orderId: string, productId: string) => {
    let exitedCharId: string | null = null;
    const nextQueue: QueuedCustomerCart[] = [];

    for (const qc of queuedCartsRef.current) {
      if (qc.order.id !== orderId) {
        nextQueue.push(qc);
        continue;
      }
      const nextItems = qc.order.items.filter((it) => it.productId !== productId);
      if (nextItems.length === 0) {
        exitedCharId = qc.charId;
      } else {
        nextQueue.push({ ...qc, order: { ...qc.order, items: nextItems } });
      }
    }

    if (exitedCharId) {
      releaseCustomerToExit(exitedCharId);
      onToast?.('Keranjang belanjaan dibatalkan.', 'success');
      if (expandedCartId === orderId) {
        setExpandedCartId(nextQueue[0]?.order.id ?? null);
      }
    }
    commitQueue(nextQueue);
  };

  const handleCancelQueuedCart = (orderId: string) => {
    const target = queuedCartsRef.current.find((qc) => qc.order.id === orderId);
    const nextQueue = queuedCartsRef.current.filter((qc) => qc.order.id !== orderId);
    if (target) releaseCustomerToExit(target.charId);
    if (expandedCartId === orderId) {
      setExpandedCartId(nextQueue[0]?.order.id ?? null);
    }
    setCatalogInitialQty(undefined);
    commitQueue(nextQueue);
    onToast?.('Belanjaan konsumen dibatalkan.', 'success');
  };

  const handleAddMoreToQueuedCart = (orderId: string) => {
    const target = queuedCartsRef.current.find((qc) => qc.order.id === orderId);
    if (!target) return;
    const qtyMap: Record<string, number> = {};
    for (const it of target.order.items) {
      qtyMap[it.productId] = it.qty;
    }
    editingCartOrderIdRef.current = orderId;
    setCatalogInitialQty(qtyMap);
    setCatalogCustomerName(target.order.customerName);
    setClickedServer(target.order.servedBy);
    setCatalogOpen(true);
  };

  const handleUpdateQueuedPayment = (orderId: string, paidAmount: number) => {
    const cleanNominal = toIntIDR(paidAmount);
    const nextQueue = queuedCartsRef.current.map((qc) =>
      qc.order.id === orderId
        ? { ...qc, order: { ...qc.order, paidAmount: cleanNominal > 0 ? cleanNominal : undefined } }
        : qc,
    );
    commitQueue(nextQueue);
  };

  const handleProcessQueuedOrder = (orderId: string) => {
    const target = queuedCartsRef.current.find((qc) => qc.order.id === orderId);
    if (!target || target.order.items.length === 0) return;

    const { rows, totalAmount } = getCartSummary(target.order);
    if (rows.length === 0) {
      onToast?.('Produk dalam keranjang tidak tersedia atau stok habis.', 'error');
      return;
    }

    const enteredPaid =
      typeof target.order.paidAmount === 'number' && target.order.paidAmount > 0
        ? toIntIDR(target.order.paidAmount)
        : 0;

    if (enteredPaid > 0 && enteredPaid < totalAmount) {
      onToast?.(
        `Nominal bayar ${target.order.customerName} kurang ${formatIDR(totalAmount - enteredPaid)} dari total ${formatIDR(totalAmount)}.`,
        'error',
      );
      return;
    }

    const effectivePaid = enteredPaid >= totalAmount ? enteredPaid : totalAmount;
    const effectiveOrder: PendingPosOrder = { ...target.order, paidAmount: effectivePaid };

    // Remove from waiting queue right away
    const nextQueue = queuedCartsRef.current.filter((qc) => qc.order.id !== orderId);
    setExpandedCartId(nextQueue[0]?.order.id ?? null);
    commitQueue(nextQueue);

    const canPostToFirestorePos =
      !guestMode && Boolean(profile) && hasActiveShift && products.length > 0 && Boolean(onSendCatalogToPos);

    if (!canPostToFirestorePos) {
      // Trigger realistic 3D cashier checkout -> count money -> print receipt -> deliver parcel
      const actors = actorsRef.current;
      const renderer = rendererRef.current;
      const custEntry = actors?.activeCustomers.find((ac) => ac.id === target.charId);
      if (actors && custEntry && custEntry.state !== 'exiting') {
        custEntry.state = 'waiting';
        if (renderer) updateCharacterLabel(custEntry.char, renderer, 'Proses Kasir');
        actors.cashierQueue.push(custEntry.id);
      }
      recenterToHome();
      if (onCompleteGuestOrder) {
        onCompleteGuestOrder(effectiveOrder, rows, effectivePaid);
      } else {
        onToast?.(
          `Transaksi ${effectiveOrder.customerName} diproses · Kembalian ${formatIDR(effectivePaid - totalAmount)}.`,
          'success',
        );
      }
      return;
    }

    // Logged-in mode with active shift: hand off directly to POS (which auto-posts journal, updates stock & prints receipt)
    releaseCustomerToExit(target.charId);
    onSendCatalogToPos?.(effectiveOrder);
  };

  if (externalActionRef) {
    externalActionRef.current = {
      processOrder: handleProcessQueuedOrder,
      addMoreToOrder: handleAddMoreToQueuedCart,
      cancelOrder: handleCancelQueuedCart,
      openCatalog: () => {
        setClickedServer(null);
        setCatalogOpen(true);
      },
      recenterCamera: recenterToHome,
      triggerOwnerInspect: () => {
        skillTriggersRef.current?.ownerInspect();
        recenterToHome();
      },
      triggerWarehouseAudit: () => {
        skillTriggersRef.current?.warehouseAudit();
        recenterToHome();
      },
      triggerCashierReport: () => {
        skillTriggersRef.current?.cashierReport();
        recenterToHome();
      },
    };
  }

  const getCartSummary = (order: PendingPosOrder) => {
    const rows = order.items
      .map((it) => {
        const prod = modalProducts.find((p) => p.id === it.productId);
        if (!prod) return null;
        return { product: prod, qty: it.qty, subtotal: prod.sellPrice * it.qty };
      })
      .filter((r): r is { product: Product; qty: number; subtotal: number } => r !== null);
    const totalItems = rows.reduce((acc, r) => acc + r.qty, 0);
    const totalAmount = rows.reduce((acc, r) => acc + r.subtotal, 0);
    return { rows, totalItems, totalAmount };
  };

  const renderConsumerPopupCard = (qc: QueuedCustomerCart, queueIndex: number, isExpanded: boolean) => {
    const { order } = qc;
    const { rows, totalItems, totalAmount } = getCartSummary(order);

    if (!isExpanded) {
      return (
        <button
          onClick={() => setExpandedCartId(order.id)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-teal-300 bg-white/95 shadow-lg hover:bg-teal-50 text-[11px] font-semibold text-slate-900 whitespace-nowrap cursor-pointer transition-colors"
        >
          <span className="px-1.5 py-0.5 rounded bg-teal-700 text-white text-[10px] font-bold">
            #{queueIndex + 1}
          </span>
          <span className="max-w-[78px] truncate">{order.customerName}</span>
          <span className="text-slate-300">·</span>
          <span className="text-teal-800 tabular-nums">{totalItems} item</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-700 tabular-nums">{formatIDR(totalAmount)}</span>
        </button>
      );
    }

    return (
      <div className="w-[264px] sm:w-[288px] max-w-[calc(100vw-24px)] rounded-2xl border border-teal-300 bg-white shadow-2xl overflow-hidden text-xs">
        <div className="px-3 py-2 bg-teal-700 text-white flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-1.5">
            <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold shrink-0">
              #{queueIndex + 1}
            </span>
            <div className="min-w-0">
              <div className="font-bold text-[11px] truncate">{order.customerName}</div>
              <div className="text-[10px] text-teal-100 truncate">
                {totalItems} barang · Antre Kasir
              </div>
            </div>
          </div>
          <button
            onClick={() => setExpandedCartId(null)}
            className="p-1 rounded hover:bg-teal-600 text-teal-100 hover:text-white cursor-pointer shrink-0"
            title="Ringkas popup"
            aria-label="Ringkas popup"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>

        <div className="max-h-28 sm:max-h-36 overflow-y-auto divide-y divide-slate-100 bg-white">
          {rows.map(({ product, qty, subtotal }) => {
            const isPhys = product.isPhysical !== false;
            return (
              <div key={product.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-semibold text-slate-900 line-clamp-1">
                    {product.name}
                  </div>
                  <div className="text-[10px] text-teal-800 font-bold tabular-nums">
                    {formatIDR(subtotal)}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleAdjustQueuedItem(order.id, product.id, -1)}
                    className="w-5 h-5 rounded border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                    aria-label={`Kurangi ${product.name}`}
                  >
                    <Minus className="w-2.5 h-2.5" />
                  </button>
                  <span className="min-w-[14px] text-center text-[11px] font-bold tabular-nums text-slate-900">
                    {qty}
                  </span>
                  <button
                    disabled={isPhys && qty >= product.stockQty}
                    onClick={() => handleAdjustQueuedItem(order.id, product.id, 1)}
                    className="w-5 h-5 rounded border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                    aria-label={`Tambah ${product.name}`}
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                  <button
                    onClick={() => handleRemoveQueuedItem(order.id, product.id)}
                    className="p-0.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                    aria-label={`Hapus ${product.name}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-2.5 bg-slate-50 border-t border-slate-200 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-bold text-slate-900">
            <span>Total</span>
            <span className="text-teal-800 tabular-nums">{formatIDR(totalAmount)}</span>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <label className="font-semibold text-slate-700">Nominal Bayar Konsumen (Rp)</label>
              {(order.paidAmount ?? 0) > 0 && (
                <span
                  className={`font-bold tabular-nums ${
                    (order.paidAmount ?? 0) >= totalAmount ? 'text-teal-700' : 'text-rose-600'
                  }`}
                >
                  {(order.paidAmount ?? 0) >= totalAmount
                    ? `Kembali ${formatIDR((order.paidAmount ?? 0) - totalAmount)}`
                    : `Kurang ${formatIDR(totalAmount - (order.paidAmount ?? 0))}`}
                </span>
              )}
            </div>
            <input
              type="number"
              min={0}
              value={order.paidAmount || ''}
              onChange={(e) => handleUpdateQueuedPayment(order.id, toIntIDR(e.target.value))}
              placeholder={`Min. ${totalAmount}`}
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-[11px] font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
            <div className="grid grid-cols-4 gap-1">
              {[
                { label: 'Pas', value: totalAmount },
                { label: '50rb', value: 50000 },
                { label: '100rb', value: 100000 },
                { label: '200rb', value: 200000 },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleUpdateQueuedPayment(order.id, chip.value)}
                  className={`py-0.5 rounded border text-[10px] font-semibold cursor-pointer ${
                    order.paidAmount === chip.value
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => handleAddMoreToQueuedCart(order.id)}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg border border-teal-200 bg-white text-[10px] font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3 h-3" />
              Tambah Lagi
            </button>
            <button
              onClick={() => handleCancelQueuedCart(order.id)}
              className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg border border-red-200 bg-white text-[10px] font-semibold text-red-600 hover:bg-red-50 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              Batal Semua
            </button>
          </div>

          <button
            onClick={() => handleProcessQueuedOrder(order.id)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-bold hover:bg-teal-800 cursor-pointer"
          >
            <ShoppingCart className="w-3 h-3" />
            <span>
              {(order.paidAmount ?? 0) >= totalAmount && totalAmount > 0
                ? 'Proses & Cetak Struk Otomatis'
                : 'Proses di Kasir & Cetak Struk'}
            </span>
          </button>
        </div>
      </div>
    );
  };

  const renderCashierOrderBoard = () => {
    if (queuedCarts.length === 0) return null;
    const grandTotal = queuedCarts.reduce((sum, qc) => sum + getCartSummary(qc.order).totalAmount, 0);
    const grandItems = queuedCarts.reduce((sum, qc) => sum + getCartSummary(qc.order).totalItems, 0);

    return (
      <div
        className={`${
          boardCompact ? 'w-[218px]' : 'w-[258px] sm:w-[292px]'
        } max-w-[calc(100vw-24px)] rounded-2xl border-2 border-slate-900 bg-slate-900/95 text-white shadow-2xl overflow-hidden text-xs transition-all`}
      >
        <div className="px-3 py-2 bg-slate-800 flex items-center justify-between gap-2 border-b border-slate-700">
          <div className="min-w-0 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-bold text-[11px] truncate">
                Papan Pesanan ({queuedCarts.length})
              </div>
              {!boardCompact && (
                <div className="text-[10px] text-slate-300 tabular-nums truncate">
                  {grandItems} item · {formatIDR(grandTotal)}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => {
                setBoardCompact((v) => !v);
                recenterToHome();
              }}
              title={boardCompact ? 'Perbesar papan pesanan' : 'Zoom out & ringkas papan'}
              className="p-1 rounded bg-slate-700 text-slate-200 hover:bg-slate-600 hover:text-white cursor-pointer"
              aria-label={boardCompact ? 'Perbesar papan pesanan' : 'Zoom out papan pesanan'}
            >
              {boardCompact ? (
                <Maximize2 className="w-3 h-3" />
              ) : (
                <Minimize2 className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>

        {boardCompact ? (
          <div className="px-3 py-2 flex items-center justify-between gap-2 text-[10px]">
            <span className="text-slate-300 truncate">
              #1 {queuedCarts[0].order.customerName}
            </span>
            <span className="font-bold text-teal-400 tabular-nums shrink-0">
              {formatIDR(grandTotal)}
            </span>
          </div>
        ) : (
          <div className="p-2.5 space-y-2">
            <div className="max-h-36 overflow-y-auto space-y-1.5">
              {queuedCarts.map((qc, idx) => {
                const { totalItems, totalAmount } = getCartSummary(qc.order);
                const selected = expandedCartId === qc.order.id;
                return (
                  <div
                    key={qc.order.id}
                    className={`rounded-lg px-2 py-1.5 border flex items-center justify-between gap-2 transition-colors ${
                      selected
                        ? 'bg-teal-900/60 border-teal-500'
                        : 'bg-slate-800/80 border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    <button
                      onClick={() => setExpandedCartId(qc.order.id)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-1 text-[11px] font-semibold truncate">
                        <span className="text-teal-400 font-bold">#{idx + 1}</span>
                        <span className="truncate">{qc.order.customerName}</span>
                      </div>
                      <div className="text-[10px] text-slate-300 tabular-nums">
                        {totalItems} item · {formatIDR(totalAmount)}
                        {(qc.order.paidAmount ?? 0) >= totalAmount && (
                          <span className="ml-1 text-teal-400 font-semibold">· Siap Cetak</span>
                        )}
                      </div>
                    </button>
                    <button
                      onClick={() => handleProcessQueuedOrder(qc.order.id)}
                      className="px-2 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white text-[10px] font-bold whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Proses
                    </button>
                  </div>
                );
              })}
            </div>

            <button
              onClick={() => handleProcessQueuedOrder(queuedCarts[0].order.id)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold cursor-pointer"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>Proses Antrean #1 & Cetak Struk</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  const catalogModalNode = (
    <CustomerCatalogModal
      open={catalogOpen}
      storeName={storeName}
      products={modalProducts}
      crowdLevel={crowdState.level}
      activeCustomerCount={crowdState.count}
      assignedServer={clickedServer ?? crowdState.server}
      directSelected={clickedServer !== null}
      suggestedCustomerName={catalogCustomerName}
      initialQty={catalogInitialQty}
      guestMode={guestMode}
      profile={profile}
      onClose={() => {
        setCatalogOpen(false);
        setClickedServer(null);
        setCatalogInitialQty(undefined);
        editingCartOrderIdRef.current = null;
      }}
      onPreviewIn3D={(name, server) => {
        autoOpenAfterHandoverRef.current = true;
        triggerCatalogHandover(name, server);
      }}
      onSubmitServiceRequest={(req) => {
        const actors = actorsRef.current;
        const renderer = rendererRef.current;
        if (actors && renderer) {
          updateCharacterLabel(
            actors.serviceStaff,
            renderer,
            req.serviceType === 'tarik_tunai' ? 'Proses Tarik Tunai' : 'Proses Layanan',
          );
          window.setTimeout(() => {
            if (actorsRef.current && rendererRef.current) {
              updateCharacterLabel(actorsRef.current.serviceStaff, rendererRef.current, 'Konter Layanan');
            }
          }, 4200);
        }
        focusZone('service');
        lastInteractionAtRef.current = performance.now() + 2000;
        if (req.serviceType === 'tarik_tunai') {
          playCashRegisterOpen();
        } else {
          playCustomerChime('service');
        }
        onSubmitServiceRequest?.(req);
      }}
      onSendToPos={(order) => {
        playCustomerChime('queue');
        const editId = editingCartOrderIdRef.current;
        editingCartOrderIdRef.current = null;
        setCatalogInitialQty(undefined);

        let nextQueue: QueuedCustomerCart[];
        let focusId: string;
        if (editId && queuedCartsRef.current.some((q) => q.order.id === editId)) {
          nextQueue = queuedCartsRef.current.map((q) =>
            q.order.id === editId ? { ...q, order: { ...order, id: editId } } : q,
          );
          focusId = editId;
        } else {
          const charId = ensureQueueCharacter(order, queuedCartsRef.current.length);
          nextQueue = [...queuedCartsRef.current, { order, charId }];
          focusId = order.id;
        }

        setExpandedCartId(focusId);
        commitQueue(nextQueue);
        focusQueueAndCashier();
        // Keep queue view briefly so user sees consumer popup, then auto-recenter smoothly back to normal store view
        lastInteractionAtRef.current = performance.now() + 2500;
        onToast?.(
          `${order.customerName} masuk antrean #${nextQueue.findIndex((q) => q.order.id === focusId) + 1} (${order.items.reduce((s, it) => s + it.qty, 0)} item).`,
          'success',
        );
      }}
      onLoadSample50={
        profile?.role === 'owner'
          ? async () => {
              try {
                const res = await seedSampleCatalog50(profile, products, categories, coaList);
                onToast?.(
                  res.addedCount > 0
                    ? `${res.addedCount} produk sample ditambahkan ke katalog.`
                    : 'Semua 50 produk sample sudah ada di katalog.',
                  'success',
                );
              } catch (err) {
                onToast?.(
                  err instanceof Error ? err.message : 'Gagal memuat 50 produk sample.',
                  'error',
                );
              }
            }
          : undefined
      }
    />
  );

  if (lightweightMode || webglError) {
    return (
      <div
        className={`flex flex-col justify-between bg-white p-5 ${
          fillContainer
            ? 'h-full overflow-y-auto lg:rounded-2xl lg:border lg:border-slate-200 border-b border-slate-200'
            : `rounded-xl border border-slate-200 ${compact ? 'h-full min-h-[260px]' : 'h-full min-h-[480px]'}`
        }`}
      >
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Mode Ringkas 2D Toko</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {webglError
                  ? 'WebGL tidak tersedia di perangkat ini. Menampilkan peta aktivitas 2D.'
                  : 'Mode hemat daya aktif agar operasional POS tetap ringan.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {showCatalogButton && (
                <button
                  onClick={() => {
                    setClickedServer(null);
                    setCatalogOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Katalog</span>
                </button>
              )}
              {onToggleLightweight && !webglError && (
                <button
                  onClick={onToggleLightweight}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Aktifkan 3D
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mt-5">
            {(Object.keys(STORE_ZONE_LABELS) as StoreZone[]).map((z) => {
              const isRecent = latestEvent?.zone === z;
              const target = zoneRouteMap[z];
              return (
                <button
                  key={z}
                  onClick={() => target && onNavigate?.(target.route)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    isRecent
                      ? 'border-teal-600 bg-teal-50/60'
                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900">{STORE_ZONE_LABELS[z]}</div>
                  <div className="text-[11px] text-slate-500 mt-1 truncate">
                    {isRecent ? latestEvent.label : 'Siap operasional'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {queuedCarts.length > 0 && !catalogOpen && (
          <div className="mt-4 space-y-3">
            <div className="flex justify-center">{renderCashierOrderBoard()}</div>
            <div className="flex flex-wrap justify-center gap-2.5">
              {queuedCarts.map((qc, idx) =>
                renderConsumerPopupCard(qc, idx, expandedCartId === qc.order.id),
              )}
            </div>
          </div>
        )}
        <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">
          {latestEvent
            ? `Event terakhir: ${latestEvent.label} · ${formatIDR(latestEvent.amount)}`
            : 'Belum ada aktivitas transaksi tercatat.'}
        </div>
        {catalogModalNode}
      </div>
    );
  }

  return (
    <div
      className={`relative w-full overflow-hidden bg-[#eef2f6] ${
        fillContainer
          ? 'h-full min-h-[380px] border-0 rounded-none'
          : `rounded-xl border border-slate-200 ${compact ? 'h-[320px] lg:h-[380px]' : 'h-[calc(100vh-140px)] min-h-[520px]'}`
      }`}
    >
      {/* Isolated WebGL mount container (no sibling React HUD inside!) */}
      <div ref={mountRef} className="absolute inset-0 w-full h-full" />

      {/* Minimal Top-Left Info Strip with live crowd & catalog handler indicator */}
      <div className="absolute top-3 left-3 z-10 pointer-events-auto flex items-center gap-2 rounded-lg border border-slate-300/80 bg-white/95 px-3 py-1.5 shadow-sm">
        <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">{storeName}</span>
        <span className="text-slate-300" aria-hidden="true">·</span>
        <span className="text-xs text-slate-600 tabular-nums whitespace-nowrap">{productCount} SKU</span>
        <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
        <span
          className={`hidden sm:inline text-xs font-semibold whitespace-nowrap ${
            crowdState.level === 'ramai'
              ? 'text-amber-700'
              : crowdState.level === 'sedang'
                ? 'text-sky-700'
                : 'text-emerald-700'
          }`}
        >
          {crowdState.level === 'ramai'
            ? 'Ramai (Staf Layanan bantu)'
            : crowdState.level === 'sedang'
              ? 'Sedang (Staf Layanan bantu)'
              : 'Sepi (Kasir siap)'}
        </span>
        {showCatalogButton && (
          <>
            <span className="hidden lg:inline text-slate-300" aria-hidden="true">·</span>
            <span className="hidden lg:inline text-[11px] font-medium text-teal-700 whitespace-nowrap">
              Klik Kasir / Staf Layanan untuk katalog
            </span>
          </>
        )}
      </div>

      {/* Live Catalog Handover Banner when a staff member walks over with the catalog */}
      {catalogBanner && !catalogOpen && queuedCarts.length === 0 && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-20 pointer-events-none max-w-[90%]">
          <div className="inline-flex items-center gap-2 rounded-lg border border-teal-200 bg-white/95 px-3.5 py-2 shadow-md text-xs font-semibold text-teal-900">
            <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="truncate">{catalogBanner}</span>
          </div>
        </div>
      )}

      {/* Responsive Zoom-Out Order Board anchored above the 3D Kasir character */}
      {queuedCarts.length > 0 && !catalogOpen && (
        <div
          ref={cashierBoardElRef}
          className="absolute top-0 left-0 z-[25] pointer-events-auto transition-opacity duration-150 will-change-transform origin-bottom"
          style={{
            opacity: 0,
            transform: 'translate3d(35%, 45%, 0) translate(-50%, -100%)',
          }}
        >
          <div className="flex flex-col items-center">
            {renderCashierOrderBoard()}
            <div className="w-0 h-0 border-l-[8px] border-r-[8px] border-t-[9px] border-l-transparent border-r-transparent border-t-slate-900 -mt-px" />
          </div>
        </div>
      )}

      {/* Individual Floating Cart Popup above EACH queued 3D consumer character */}
      {queuedCarts.length > 0 &&
        !catalogOpen &&
        queuedCarts.map((qc, idx) => {
          const isExpanded = expandedCartId === qc.order.id;
          return (
            <div
              key={qc.order.id}
              ref={(el) => {
                if (el) custPopupElsRef.current.set(qc.order.id, el);
                else custPopupElsRef.current.delete(qc.order.id);
              }}
              className={`absolute top-0 left-0 transition-opacity duration-150 will-change-transform origin-bottom ${
                isExpanded ? 'z-30' : 'z-20'
              }`}
              style={{
                opacity: 0,
                pointerEvents: 'none',
                transform: 'translate3d(50%, 60%, 0) translate(-50%, -100%)',
              }}
            >
              <div className="flex flex-col items-center">
                {renderConsumerPopupCard(qc, idx, isExpanded)}
                <div
                  className={`w-0 h-0 border-l-[6px] border-r-[6px] border-t-[7px] border-l-transparent border-r-transparent -mt-px ${
                    isExpanded ? 'border-t-white' : 'border-t-teal-300'
                  }`}
                />
              </div>
            </div>
          );
        })}

      {/* Top-Right actions */}
      <div className="absolute top-3 right-3 z-10 pointer-events-auto flex items-center gap-1.5">
        <button
          type="button"
          onClick={toggleSound}
          title={soundEnabled ? 'Matikan efek suara toko' : 'Aktifkan efek suara toko'}
          aria-label={soundEnabled ? 'Matikan efek suara toko' : 'Aktifkan efek suara toko'}
          className={`flex items-center justify-center p-1.5 rounded-lg border shadow-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            soundEnabled
              ? 'border-teal-200 bg-white/95 text-teal-700 hover:bg-teal-50'
              : 'border-slate-300/80 bg-white/95 text-slate-400 hover:bg-slate-50 hover:text-slate-700'
          }`}
        >
          {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
        </button>
        {showCatalogButton && (
          <button
            onClick={() => {
              unlockStoreAudio();
              setClickedServer(null);
              setCatalogOpen(true);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-teal-700 text-white hover:bg-teal-800 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Katalog</span>
          </button>
        )}
        {selectedZone && zoneRouteMap[selectedZone] && onNavigate && (
          <button
            onClick={() => onNavigate(zoneRouteMap[selectedZone]!.route)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            {zoneRouteMap[selectedZone]!.label}
          </button>
        )}
        {onToggleLightweight && (
          <button
            onClick={onToggleLightweight}
            title="Beralih ke mode ringan 2D"
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300/80 bg-white/95 text-slate-700 hover:bg-slate-50 shadow-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mode 2D</span>
          </button>
        )}
      </div>

      {/* Product Detail Overlay when clicking a labeled 3D rack item */}
      {selectedProduct && (
        <div
          className={`absolute top-14 left-3 ${
            compact ? '' : 'sm:left-[70px]'
          } z-30 w-64 max-w-[calc(100vw-24px)] rounded-2xl border border-white/80 bg-white/92 backdrop-blur-xl p-3.5 shadow-xl text-xs space-y-2`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="font-bold text-slate-900 truncate">{selectedProduct.name}</div>
              <div className="text-[10px] font-mono text-slate-500">
                {selectedProduct.sku} · {selectedProduct.categoryName}
              </div>
            </div>
            <button
              onClick={() => setSelectedProduct(null)}
              className="text-slate-400 hover:text-slate-800 text-xs font-bold cursor-pointer"
              aria-label="Tutup detail produk"
            >
              ×
            </button>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-100">
            <span className="font-bold text-teal-800 tabular-nums">{formatIDR(selectedProduct.sellPrice)}</span>
            <span
              className={`text-[11px] font-semibold tabular-nums ${
                getStockStatus(selectedProduct) === 'out'
                  ? 'text-red-700'
                  : getStockStatus(selectedProduct) === 'low'
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {getStockStatusLabel(getStockStatus(selectedProduct))} ({selectedProduct.stockQty} {selectedProduct.unit})
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            Lokasi: {selectedProduct.locationName || 'Rak Aksesori'}
          </div>
          {onNavigate && (
            <button
              onClick={() => onNavigate('inv_products')}
              className="w-full py-1.5 rounded-full bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 cursor-pointer"
            >
              Kelola di Daftar Produk
            </button>
          )}
        </div>
      )}

      {/* Floating Pill Side Menu Auto (Pilih Area Toko) */}
      {(() => {
        const zoneItems: { zone: StoreZone; label: string; Icon: typeof Compass }[] = [
          { zone: 'entrance', label: STORE_ZONE_LABELS.entrance, Icon: DoorOpen },
          { zone: 'cashier', label: STORE_ZONE_LABELS.cashier, Icon: CreditCard },
          { zone: 'service', label: STORE_ZONE_LABELS.service, Icon: Headphones },
          { zone: 'rack', label: STORE_ZONE_LABELS.rack, Icon: LayoutGrid },
          { zone: 'warehouse', label: STORE_ZONE_LABELS.warehouse, Icon: Package },
          { zone: 'owner', label: STORE_ZONE_LABELS.owner, Icon: Briefcase },
          { zone: 'lounge', label: STORE_ZONE_LABELS.lounge, Icon: Armchair },
        ];
        const railExpanded = areaMenuHovered;

        return (
          <>
            {/* Desktop / Tablet auto-expanding floating pill side rail */}
            {!compact && (
              <nav
                aria-label="Pilih area toko"
                onMouseEnter={() => setAreaMenuHovered(true)}
                onMouseLeave={() => setAreaMenuHovered(false)}
                onFocusCapture={() => setAreaMenuHovered(true)}
                onBlurCapture={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setAreaMenuHovered(false);
                  }
                }}
                className={`hidden sm:flex flex-col gap-1 absolute left-3 top-1/2 -translate-y-1/2 z-20 pointer-events-auto max-h-[calc(100%-112px)] overflow-y-auto overflow-x-hidden no-scrollbar p-1.5 border border-white/80 bg-white/76 backdrop-blur-xl shadow-[0_14px_38px_-14px_rgba(15,23,42,0.22),0_2px_6px_rgba(15,23,42,0.05),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-slate-900/[0.06] transition-[width,border-radius] duration-200 ease-out ${
                  railExpanded ? 'w-[184px] rounded-[24px]' : 'w-[46px] rounded-full'
                }`}
              >
                <div
                  className={`flex items-center h-7 shrink-0 text-[10px] font-bold uppercase tracking-wider text-slate-500 ${
                    railExpanded ? 'justify-between px-2.5' : 'justify-center'
                  }`}
                >
                  {railExpanded ? (
                    <>
                      <span className="truncate">Area Toko</span>
                      <Compass className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    </>
                  ) : (
                    <Compass className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-hidden="true" />
                  )}
                </div>

                <div
                  className={`h-px bg-slate-900/10 shrink-0 ${railExpanded ? 'mx-2' : 'mx-1.5'}`}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  onClick={() => focusZone('overview')}
                  title={railExpanded ? undefined : 'Semua Area'}
                  aria-label="Semua Area"
                  aria-pressed={selectedZone === null}
                  className={`h-8 w-full flex items-center rounded-full text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    railExpanded ? 'gap-2.5 px-2.5' : 'justify-center'
                  } ${
                    selectedZone === null
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-white/95 hover:text-slate-900'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  {railExpanded && <span className="truncate">Semua Area</span>}
                </button>

                {zoneItems.map(({ zone, label, Icon }) => {
                  const active = selectedZone === zone;
                  return (
                    <button
                      key={zone}
                      type="button"
                      onClick={() => focusZone(zone)}
                      title={railExpanded ? undefined : label}
                      aria-label={label}
                      aria-pressed={active}
                      className={`h-8 w-full flex items-center rounded-full text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                        railExpanded ? 'gap-2.5 px-2.5' : 'justify-center'
                      } ${
                        active
                          ? 'bg-teal-700 text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white/95 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      {railExpanded && <span className="truncate">{label}</span>}
                    </button>
                  );
                })}
              </nav>
            )}

            {/* Mobile (and compact preview) floating pill toggle + auto-closing side menu */}
            <div className={compact ? 'block' : 'sm:hidden'}>
              {dockOpen && (
                <div
                  className="absolute inset-0 z-10 pointer-events-auto"
                  onClick={() => setDockOpen(false)}
                  aria-hidden="true"
                />
              )}
              <div className="absolute bottom-3 left-3 z-20 pointer-events-auto flex flex-col-reverse items-start gap-2 max-w-[calc(100%-24px)]">
                <button
                  type="button"
                  onClick={() => setDockOpen((v) => !v)}
                  aria-expanded={dockOpen}
                  aria-label="Pilih Area Toko"
                  className={`inline-flex h-9 items-center gap-1.5 px-3.5 rounded-full border text-xs font-semibold backdrop-blur-xl shadow-[0_12px_30px_-10px_rgba(15,23,42,0.28),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-slate-900/[0.06] transition-all whitespace-nowrap cursor-pointer ${
                    dockOpen
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-white/80 bg-white/82 text-slate-800 hover:bg-white'
                  }`}
                >
                  {dockOpen ? (
                    <X className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Compass className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  )}
                  <span>
                    {dockOpen
                      ? 'Tutup Area'
                      : selectedZone
                        ? STORE_ZONE_LABELS[selectedZone]
                        : 'Area Toko'}
                  </span>
                </button>

                {dockOpen && (
                  <nav
                    aria-label="Daftar area toko"
                    className={`flex flex-col gap-1 w-[196px] max-w-[calc(100vw-24px)] overflow-y-auto no-scrollbar rounded-[24px] border border-white/80 bg-white/84 backdrop-blur-xl p-1.5 shadow-[0_16px_40px_-14px_rgba(15,23,42,0.28),inset_0_1px_0_rgba(255,255,255,0.95)] ring-1 ring-slate-900/[0.06] ${
                      compact ? 'max-h-[210px]' : 'max-h-[290px]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        focusZone('overview');
                        setDockOpen(false);
                      }}
                      className={`h-8 w-full flex items-center gap-2.5 px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedZone === null
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'text-slate-700 hover:bg-white/95 hover:text-slate-900'
                      }`}
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>Semua Area</span>
                    </button>
                    {zoneItems.map(({ zone, label, Icon }) => (
                      <button
                        key={zone}
                        type="button"
                        onClick={() => {
                          focusZone(zone);
                          setDockOpen(false);
                        }}
                        className={`h-8 w-full flex items-center gap-2.5 px-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          selectedZone === zone
                            ? 'bg-teal-700 text-white shadow-xs'
                            : 'text-slate-700 hover:bg-white/95 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{label}</span>
                      </button>
                    ))}
                  </nav>
                )}
              </div>
            </div>
          </>
        );
      })()}

      {catalogModalNode}
    </div>
  );
}
