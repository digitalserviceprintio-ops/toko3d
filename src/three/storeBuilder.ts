import * as THREE from 'three';
import {
  createProductLabelTexture,
  createQrisStandeeTexture,
  createScreenTexture,
  createSignTexture,
  createTileFloorTexture,
  createWoodSlatTexture,
  createZoneLabelTexture,
} from './textures';
import { formatCompactIDR } from '../lib/format';
import { getStockStatus } from '../lib/inventoryUtils';
import type { Product, StoreZone } from '../types';

export interface ZoneAnchor {
  zone: StoreZone;
  label: string;
  position: THREE.Vector3;
  cameraPos: THREE.Vector3;
  cameraTarget: THREE.Vector3;
  hitBox: THREE.Mesh;
}

export interface BuiltStore {
  group: THREE.Group;
  zones: ZoneAnchor[];
  rackProductsGroup: THREE.Group;
  warehouseBoxesGroup: THREE.Group;
  signMesh: THREE.Mesh;
}

function makePlantedPot(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const potMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.1 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x3f2e21, roughness: 0.95 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.58 });
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.85 });

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.19, 0.44, 16), potMat);
  pot.position.y = 0.22;
  pot.castShadow = true;
  pot.receiveShadow = true;
  g.add(pot);

  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.04, 14), soilMat);
  soil.position.y = 0.43;
  g.add(soil);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.045, 0.72, 8), stemMat);
  stem.position.y = 0.76;
  stem.castShadow = true;
  g.add(stem);

  const leafAngles = [0, 1.1, 2.2, 3.3, 4.4, 5.4];
  leafAngles.forEach((ang, i) => {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.18 + (i % 2) * 0.04, 10, 8), leafMat);
    leaf.scale.set(1.1, 0.45, 1.4);
    leaf.position.set(Math.cos(ang) * 0.16, 0.92 + (i % 3) * 0.16, Math.sin(ang) * 0.16);
    leaf.rotation.set(0.3, ang, 0.2);
    leaf.castShadow = true;
    g.add(leaf);
  });
  return g;
}

function makeMonitor(
  renderer: THREE.WebGLRenderer,
  mode: 'pos' | 'service' | 'dashboard',
  x: number,
  y: number,
  z: number,
  rotY = 0,
): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = rotY;
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.65 });
  const standMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.3, metalness: 0.85 });

  const base = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.18), standMat);
  base.position.y = 0.01;
  g.add(base);

  const pole = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.04), standMat);
  pole.position.set(0, 0.12, -0.02);
  g.add(pole);

  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.35, 0.03), bezelMat);
  frame.position.set(0, 0.3, 0);
  frame.castShadow = true;
  g.add(frame);

  const screenMat = new THREE.MeshStandardMaterial({
    map: createScreenTexture(renderer, mode),
    emissive: 0xffffff,
    emissiveMap: createScreenTexture(renderer, mode),
    emissiveIntensity: 0.55,
    roughness: 0.18,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.51, 0.3), screenMat);
  screen.position.set(0, 0.3, 0.018);
  g.add(screen);

  return g;
}

export function buildVirtualStore(
  renderer: THREE.WebGLRenderer,
  storeName: string,
  productCount: number,
): BuiltStore {
  const group = new THREE.Group();
  const zones: ZoneAnchor[] = [];

  const registerZone = (
    zone: StoreZone,
    label: string,
    center: THREE.Vector3,
    boxSize: [number, number, number],
    cameraPos: THREE.Vector3,
    cameraTarget: THREE.Vector3,
  ) => {
    const hitBox = new THREE.Mesh(
      new THREE.BoxGeometry(...boxSize),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    hitBox.position.copy(center);
    hitBox.layers.set(1);
    hitBox.userData = { zone, label };
    group.add(hitBox);

    // Floor plate label (offset >= 0.02 on Y to prevent Z-fighting)
    const labelTex = createZoneLabelTexture(renderer, label);
    const labelPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.48),
      new THREE.MeshBasicMaterial({ map: labelTex, transparent: true, depthWrite: false }),
    );
    labelPlane.rotation.x = -Math.PI / 2;
    labelPlane.position.set(center.x, 0.03, center.z + boxSize[2] * 0.46);
    group.add(labelPlane);

    zones.push({ zone, label, position: center, cameraPos, cameraTarget, hitBox });
  };

  // Materials
  const floorTex = createTileFloorTexture(renderer);
  const woodTex = createWoodSlatTexture(renderer);

  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.38, metalness: 0.06 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78, metalness: 0.02 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.65 });
  const counterBodyMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.62, metalness: 0.04 });
  const counterTopMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.22, metalness: 0.08 });
  const tealAccentMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.42, metalness: 0.15 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.32, metalness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.3,
    roughness: 0.08,
    metalness: 0.05,
    depthWrite: false,
  });

  // Floor slab (14m x 10m interior)
  const floor = new THREE.Mesh(new THREE.BoxGeometry(14, 0.2, 10), floorMat);
  floor.position.y = -0.1;
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle floor base skirting / perimeter border
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(14.3, 0.24, 10.3),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 }),
  );
  plinth.position.y = -0.22;
  group.add(plinth);

  // Back Wall & Left Wall (cutaway architectural dollhouse view!)
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(14, 3.6, 0.22), wallMat);
  backWall.position.set(0, 1.8, -5);
  backWall.receiveShadow = true;
  backWall.castShadow = true;
  group.add(backWall);

  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.6, 10), wallMat);
  leftWall.position.set(-7, 1.8, 0);
  leftWall.receiveShadow = true;
  leftWall.castShadow = true;
  group.add(leftWall);

  // Feature wood slat wall panel behind counters
  const slatPanel = new THREE.Mesh(new THREE.BoxGeometry(8.6, 2.7, 0.08), counterBodyMat);
  slatPanel.position.set(-2.4, 1.45, -4.85);
  group.add(slatPanel);

  // Backlit Main Store Signage
  const signTex = createSignTexture(
    renderer,
    storeName.toUpperCase().slice(0, 22),
    'SMART COUNTER · PULSA · TOKEN · TRANSFER · RETAIL',
  );
  const signFrame = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.25, 0.14), trimMat);
  signFrame.position.set(-2.2, 2.75, -4.78);
  signFrame.castShadow = true;
  group.add(signFrame);

  const signMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(6.55, 1.05),
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissive: 0xffffff,
      emissiveMap: signTex,
      emissiveIntensity: 0.28,
      roughness: 0.3,
    }),
  );
  signMesh.position.set(-2.2, 2.75, -4.7);
  group.add(signMesh);

  // Glass partition separating Warehouse (right-back) and Owner area
  const wareDivider = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.8, 4.2), wallMat);
  wareDivider.position.set(2.4, 1.4, -2.9);
  wareDivider.castShadow = true;
  wareDivider.receiveShadow = true;
  group.add(wareDivider);

  // Overhead track lighting rail
  const trackRail = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.08, 0.12), trimMat);
  trackRail.position.set(-0.4, 3.52, -1.8);
  group.add(trackRail);

  // ── 1. PINTU MASUK (Front Center-Left: x=0, z=4.5) ──
  const entranceGroup = new THREE.Group();
  entranceGroup.position.set(0, 0, 4.8);
  const doorFrameL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.5, 0.18), trimMat);
  doorFrameL.position.set(-1.3, 1.25, 0);
  const doorFrameR = doorFrameL.clone();
  doorFrameR.position.x = 1.3;
  const doorTop = new THREE.Mesh(new THREE.BoxGeometry(2.76, 0.16, 0.18), trimMat);
  doorTop.position.set(0, 2.5, 0);
  const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.38, 0.05), glassMat);
  doorGlass.position.set(0, 1.2, 0);
  const welcomeMat = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.03, 1.0),
    new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.92 }),
  );
  welcomeMat.position.set(0, 0.02, -0.7);
  entranceGroup.add(doorFrameL, doorFrameR, doorTop, doorGlass, welcomeMat);
  group.add(entranceGroup);
  group.add(makePlantedPot(-2.2, 4.1));
  group.add(makePlantedPot(2.2, 4.1));
  registerZone(
    'entrance',
    'Pintu Masuk',
    new THREE.Vector3(0, 1, 4.1),
    [3.0, 2.4, 1.8],
    new THREE.Vector3(0, 4.5, 11.5),
    new THREE.Vector3(0, 1.2, 2.5),
  );

  // ── 2. MEJA KASIR (Left-Front: x=-3.4, z=-0.8) ──
  const cashierDesk = new THREE.Group();
  cashierDesk.position.set(-3.6, 0, -1.6);
  const deskBody = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.96, 0.9), counterBodyMat);
  deskBody.position.y = 0.48;
  deskBody.castShadow = true;
  deskBody.receiveShadow = true;
  const deskStrip = new THREE.Mesh(new THREE.BoxGeometry(2.82, 0.12, 0.92), tealAccentMat);
  deskStrip.position.y = 0.84;
  const deskTop = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.08, 1.05), counterTopMat);
  deskTop.position.y = 1.0;
  deskTop.castShadow = true;
  deskTop.receiveShadow = true;

  // Cash drawer + receipt printer + QRIS standee
  const cashDrawer = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 0.45), trimMat);
  cashDrawer.position.set(0.7, 1.1, -0.1);
  const printer = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.28), trimMat);
  printer.position.set(0.15, 1.14, 0.05);
  const qrisStand = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.3, 0.03),
    new THREE.MeshStandardMaterial({ map: createQrisStandeeTexture(renderer), roughness: 0.28 }),
  );
  qrisStand.position.set(-0.95, 1.19, 0.32);

  cashierDesk.add(deskBody, deskStrip, deskTop, cashDrawer, printer, qrisStand);
  cashierDesk.add(makeMonitor(renderer, 'pos', -0.2, 1.04, -0.05, 0));
  group.add(cashierDesk);
  registerZone(
    'cashier',
    'Meja Kasir / POS',
    new THREE.Vector3(-3.6, 0.9, -1.6),
    [3.2, 2.0, 2.4],
    new THREE.Vector3(-3.6, 3.8, 4.2),
    new THREE.Vector3(-3.6, 1.0, -1.6),
  );

  // ── 3. KONTER LAYANAN (Center-Back: x=0.1, z=-1.6) ──
  const serviceDesk = new THREE.Group();
  serviceDesk.position.set(-0.2, 0, -1.6);
  const sBody = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.96, 0.9), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.12 }));
  sBody.position.y = 0.48;
  sBody.castShadow = true;
  sBody.receiveShadow = true;
  const sStrip = new THREE.Mesh(new THREE.BoxGeometry(3.02, 0.1, 0.92), new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.2 }));
  sStrip.position.y = 0.84;
  const sTop = new THREE.Mesh(new THREE.BoxGeometry(3.16, 0.08, 1.05), counterTopMat);
  sTop.position.y = 1.0;
  sTop.castShadow = true;
  sTop.receiveShadow = true;
  const tray = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 0.3), new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.3 }));
  tray.position.set(0.8, 1.06, 0.2);

  serviceDesk.add(sBody, sStrip, sTop, tray);
  serviceDesk.add(makeMonitor(renderer, 'service', -0.45, 1.04, -0.05, 0));
  serviceDesk.add(makeMonitor(renderer, 'dashboard', 0.22, 1.04, -0.05, -0.25));
  group.add(serviceDesk);
  registerZone(
    'service',
    'Konter Layanan',
    new THREE.Vector3(-0.2, 0.9, -1.6),
    [3.2, 2.0, 2.4],
    new THREE.Vector3(0.4, 3.8, 4.2),
    new THREE.Vector3(-0.2, 1.0, -1.6),
  );

  // ── 4. RAK AKSESORI (Left wall & Mid Gondola) ──
  const rackGroup = new THREE.Group();
  rackGroup.position.set(-5.8, 0, 1.5);
  const rackFrameMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.72 });
  const shelfMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.32 });

  const rackBack = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.1, 3.4), rackFrameMat);
  rackBack.position.set(-0.28, 1.05, 0);
  rackBack.castShadow = true;
  rackGroup.add(rackBack);

  for (let s = 0; s < 4; s++) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.06, 3.35), shelfMat);
    shelf.position.set(0, 0.38 + s * 0.48, 0);
    shelf.castShadow = true;
    shelf.receiveShadow = true;
    rackGroup.add(shelf);
  }
  const rackProductsGroup = new THREE.Group();
  rackGroup.add(rackProductsGroup);
  populateRackProducts(rackProductsGroup, productCount);
  group.add(rackGroup);
  registerZone(
    'rack',
    'Rak Aksesori',
    new THREE.Vector3(-5.5, 1.0, 1.5),
    [1.8, 2.2, 3.8],
    new THREE.Vector3(-1.2, 3.6, 3.8),
    new THREE.Vector3(-5.8, 1.0, 1.5),
  );

  // ── 5. GUDANG KECIL (Back-Right: x=4.6, z=-3.0) ──
  const warehouseGroup = new THREE.Group();
  warehouseGroup.position.set(4.7, 0, -3.2);
  for (let r = 0; r < 2; r++) {
    const rx = r === 0 ? -0.9 : 1.0;
    [-0.95, 0.95].forEach((px) => {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.2, 0.08), metalMat);
      post.position.set(rx + px * 0.85, 1.1, -0.35);
      const postF = post.clone();
      postF.position.z = 0.35;
      warehouseGroup.add(post, postF);
    });
    for (let s = 0; s < 3; s++) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.06, 0.78), new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.5 }));
      beam.position.set(rx, 0.35 + s * 0.78, 0);
      beam.receiveShadow = true;
      warehouseGroup.add(beam);
    }
  }
  const warehouseBoxesGroup = new THREE.Group();
  warehouseGroup.add(warehouseBoxesGroup);
  populateWarehouseBoxes(warehouseBoxesGroup, productCount);
  group.add(warehouseGroup);
  registerZone(
    'warehouse',
    'Gudang Kecil',
    new THREE.Vector3(4.7, 1.0, -3.2),
    [4.0, 2.3, 2.6],
    new THREE.Vector3(6.8, 4.4, 2.8),
    new THREE.Vector3(4.7, 1.0, -3.2),
  );

  // ── 6. AREA OWNER (Right-Mid: x=4.6, z=0.8) ──
  const ownerGroup = new THREE.Group();
  ownerGroup.position.set(4.8, 0, 0.6);
  const oRug = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.03, 2.4),
    new THREE.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.9 }),
  );
  oRug.position.y = 0.015;
  oRug.receiveShadow = true;
  const oDesk = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.07, 0.85), counterBodyMat);
  oDesk.position.y = 0.78;
  oDesk.castShadow = true;
  const oLegL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.76, 0.75), trimMat);
  oLegL.position.set(-0.82, 0.38, 0);
  const oLegR = oLegL.clone();
  oLegR.position.x = 0.82;
  // Executive chair
  const chairBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12), trimMat);
  chairBase.position.set(0, 0.03, -0.78);
  const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.09, 0.52), trimMat);
  chairSeat.position.set(0, 0.46, -0.78);
  const chairBack = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.62, 0.08), trimMat);
  chairBack.position.set(0, 0.78, -1.0);
  ownerGroup.add(oRug, oDesk, oLegL, oLegR, chairBase, chairSeat, chairBack);
  ownerGroup.add(makeMonitor(renderer, 'dashboard', 0, 0.81, 0.08, Math.PI));
  group.add(ownerGroup);
  registerZone(
    'owner',
    'Area Owner',
    new THREE.Vector3(4.8, 0.9, 0.6),
    [3.2, 1.9, 2.4],
    new THREE.Vector3(7.6, 3.8, 5.2),
    new THREE.Vector3(4.8, 0.9, 0.6),
  );

  // ── 7. AREA ISTIRAHAT (Front-Right: x=4.6, z=3.4) ──
  const loungeGroup = new THREE.Group();
  loungeGroup.position.set(4.8, 0, 3.3);
  const sofaMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.82 });
  const sofaSeat = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.36, 0.78), sofaMat);
  sofaSeat.position.set(0, 0.24, 0.3);
  sofaSeat.castShadow = true;
  sofaSeat.receiveShadow = true;
  const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 0.18), sofaMat);
  sofaBack.position.set(0, 0.56, 0.62);
  sofaBack.castShadow = true;
  const sofaArmL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.46, 0.78), sofaMat);
  sofaArmL.position.set(-0.98, 0.42, 0.3);
  const sofaArmR = sofaArmL.clone();
  sofaArmR.position.x = 0.98;
  const coffeeTop = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 20), counterTopMat);
  coffeeTop.position.set(0, 0.42, -0.58);
  coffeeTop.castShadow = true;
  coffeeTop.receiveShadow = true;
  const coffeeLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 0.4, 12), trimMat);
  coffeeLeg.position.set(0, 0.2, -0.58);

  // Two coffee mugs + snack plate + magazine on coffee table (table top y = 0.445)
  const mugMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.08 });
  const coffeeLiqMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.35 });
  const makeTableMug = (mx: number, mz: number, colorHex: number) => {
    const m = new THREE.Group();
    m.position.set(mx, 0.495, mz);
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.038, 0.09, 12),
      colorHex === 0xf8fafc
        ? mugMat
        : new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.3, metalness: 0.08 }),
    );
    body.castShadow = true;
    const liq = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.012, 12), coffeeLiqMat);
    liq.position.y = 0.04;
    m.add(body, liq);
    return m;
  };
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.09, 0.018, 16), mugMat);
  plate.position.set(0.02, 0.454, -0.56);
  const pastryMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.78 });
  const pastry1 = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), pastryMat);
  pastry1.scale.set(1.2, 0.65, 1);
  pastry1.position.set(-0.01, 0.478, -0.54);
  const pastry2 = pastry1.clone();
  pastry2.position.set(0.05, 0.478, -0.59);
  const mag = new THREE.Mesh(
    new THREE.BoxGeometry(0.19, 0.014, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.55 }),
  );
  mag.position.set(0.22, 0.452, -0.45);
  mag.rotation.y = 0.32;

  // Water dispenser (dispenser galon) beside the sofa
  const dispenser = new THREE.Group();
  dispenser.position.set(1.42, 0, 0.22);
  const dispBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.88, 0.38),
    new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.12 }),
  );
  dispBase.position.y = 0.44;
  dispBase.castShadow = true;
  dispBase.receiveShadow = true;
  const dispTrim = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.14, 0.05), trimMat);
  dispTrim.position.set(0, 0.66, -0.18);
  const tapHot = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.05, 0.05),
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 }),
  );
  tapHot.position.set(-0.07, 0.66, -0.21);
  const tapCold = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.05, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 }),
  );
  tapCold.position.set(0.07, 0.66, -0.21);
  const gallonMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.52,
    roughness: 0.12,
    metalness: 0.05,
    depthWrite: false,
  });
  const gallonBody = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.34, 16), gallonMat);
  gallonBody.position.y = 1.05;
  const gallonShoulder = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.155, 0.09, 16), gallonMat);
  gallonShoulder.position.y = 1.26;
  dispenser.add(dispBase, dispTrim, tapHot, tapCold, gallonBody, gallonShoulder);

  loungeGroup.add(
    sofaSeat,
    sofaBack,
    sofaArmL,
    sofaArmR,
    coffeeTop,
    coffeeLeg,
    makeTableMug(-0.2, -0.68, 0xf8fafc),
    makeTableMug(-0.06, -0.78, 0x0f766e),
    plate,
    pastry1,
    pastry2,
    mag,
    dispenser,
  );
  group.add(loungeGroup);
  registerZone(
    'lounge',
    'Area Istirahat',
    new THREE.Vector3(4.8, 0.7, 3.3),
    [2.8, 1.5, 2.0],
    new THREE.Vector3(6.6, 3.2, 8.2),
    new THREE.Vector3(4.8, 0.6, 3.3),
  );

  return { group, zones, rackProductsGroup, warehouseBoxesGroup, signMesh };
}

export function populateRackProducts(
  group: THREE.Group,
  count: number,
  products: Product[] = [],
  renderer?: THREE.WebGLRenderer,
) {
  while (group.children.length > 0) {
    const child = group.children.pop()!;
    child.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
      const mat = (obj as THREE.Mesh).material;
      if (Array.isArray(mat)) {
        mat.forEach((m) => {
          if ((m as THREE.MeshBasicMaterial).map) (m as THREE.MeshBasicMaterial).map?.dispose();
          m.dispose();
        });
      } else if (mat) {
        if ((mat as THREE.MeshBasicMaterial).map) (mat as THREE.MeshBasicMaterial).map?.dispose();
        mat.dispose();
      }
    });
    group.remove(child);
  }

  const boxColors = [0x0f766e, 0x0284c7, 0xd97706, 0x334155, 0x0d9488, 0x4f46e5];
  const physicalActive = products.filter((p) => p.active && p.isPhysical !== false).slice(0, 24);

  if (physicalActive.length === 0) {
    const fallbackCount = Math.min(8, Math.max(4, count));
    for (let i = 0; i < fallbackCount; i++) {
      const shelfIdx = i % 4;
      const slotIdx = Math.floor(i / 4);
      const mat = new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.65,
        metalness: 0.05,
      });
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.24, 0.22), mat);
      box.position.set(0.06, 0.54 + shelfIdx * 0.48, -1.2 + slotIdx * 0.46);
      box.castShadow = true;
      group.add(box);
    }
    return;
  }

  physicalActive.forEach((prod, i) => {
    const shelfIdx = i % 4;
    const slotIdx = Math.floor(i / 4);
    const status = getStockStatus(prod);
    const boxColor =
      status === 'out' ? 0x94a3b8 : status === 'low' ? 0xd97706 : boxColors[i % boxColors.length];

    const slotGroup = new THREE.Group();
    slotGroup.position.set(0.08, 0.55 + shelfIdx * 0.48, -1.28 + slotIdx * 0.48);

    const mat = new THREE.MeshStandardMaterial({
      color: boxColor,
      roughness: status === 'out' ? 0.8 : 0.42,
      metalness: 0.08,
      transparent: status === 'out',
      opacity: status === 'out' ? 0.48 : 1,
    });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.26, 0.34), mat);
    box.castShadow = true;
    box.receiveShadow = true;
    box.userData = { product: prod };
    box.layers.enable(2);
    slotGroup.add(box);

    if (renderer) {
      const labelTex = createProductLabelTexture(
        renderer,
        prod.name,
        formatCompactIDR(prod.sellPrice),
        status === 'out' ? 'HABIS' : `Stok: ${prod.stockQty} ${prod.unit}`,
        status,
      );
      const labelMat = new THREE.MeshBasicMaterial({ map: labelTex });
      const labelPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.21), labelMat);
      // Positioned cleanly in front of the shelf facing the store interior (+X)
      labelPlane.position.set(0.14, -0.04, 0);
      labelPlane.rotation.y = Math.PI / 2;
      labelPlane.userData = { product: prod };
      labelPlane.layers.enable(2);
      slotGroup.add(labelPlane);
    }

    group.add(slotGroup);
  });
}

export function populateWarehouseBoxes(
  group: THREE.Group,
  count: number,
  products: Product[] = [],
) {
  while (group.children.length > 0) {
    const child = group.children.pop()!;
    group.remove(child);
  }
  const cartonMat = new THREE.MeshStandardMaterial({ color: 0xc29b6f, roughness: 0.88 });
  const tapeMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.65 });
  const totalStockUnits = products
    .filter((p) => p.active && p.isPhysical !== false)
    .reduce((sum, p) => sum + p.stockQty, 0);
  const derivedBoxes =
    products.length > 0
      ? Math.min(18, Math.max(totalStockUnits > 0 ? 1 : 0, Math.ceil(totalStockUnits / 8)))
      : Math.min(18, Math.max(4, count + 2));

  for (let i = 0; i < derivedBoxes; i++) {
    const rack = i % 2 === 0 ? -0.9 : 1.0;
    const level = Math.floor(i / 6) % 3;
    const col = Math.floor((i % 6) / 2);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.48), cartonMat);
    box.position.set(rack - 0.52 + col * 0.52, 0.57 + level * 0.78, 0);
    box.castShadow = true;
    box.receiveShadow = true;
    const tape = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.06, 0.1), tapeMat);
    tape.position.set(0, 0.17, 0);
    box.add(tape);
    group.add(box);
  }
}
