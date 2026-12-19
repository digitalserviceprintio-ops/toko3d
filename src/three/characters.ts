import * as THREE from 'three';
import { createCatalogCoverTexture, createCharacterLabelTexture } from './textures';

export type CharacterRole = 'owner' | 'cashier' | 'service' | 'warehouse' | 'customer';

export type CharacterPose =
  | 'idle'
  | 'walking'
  | 'typing'
  | 'scanning'
  | 'counting_money'
  | 'handing_item'
  | 'arranging'
  | 'talking'
  | 'chatting'
  | 'laughing'
  | 'waving'
  | 'drinking'
  | 'stretching'
  | 'checking_phone'
  | 'wiping'
  | 'note_taking'
  | 'giving_catalog'
  | 'reading_catalog'
  | 'resting'
  | 'celebration';

export interface ArticulatedCharacter {
  role: CharacterRole;
  name: string;
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  carryBox?: THREE.Mesh;
  coffeeCup?: THREE.Group;
  phoneProp?: THREE.Group;
  clipboardProp?: THREE.Group;
  catalogProp?: THREE.Group;
  labelSprite?: THREE.Sprite;
  labelSubtitle?: string;
  labelColor?: string;
  pose: CharacterPose;
  isSeated?: boolean;
  targetPos: THREE.Vector3;
  lookTarget: THREE.Vector3 | null;
  poseTimer: number;
  baseY: number;
  phaseOffset: number;
}

export interface CharacterColors {
  skin: number;
  hair: number;
  shirt: number;
  accent?: number;
  pants: number;
  shoes: number;
  gender?: 'male' | 'female';
  labelColor?: string;
  roleLabel?: string;
  hasGlasses?: boolean;
  hasBadge?: boolean;
  hasBag?: boolean;
  hasVest?: boolean;
  hasCap?: boolean;
  hasHeadset?: boolean;
  hasCarryBox?: boolean;
  carryBoxColor?: number;
  carryBoxAccent?: number;
}

const FEMALE_TOKENS = new Set([
  'siti', 'ayu', 'dewi', 'putri', 'rina', 'nina', 'maya', 'fitri', 'lestari', 'nur',
  'ani', 'sari', 'dina', 'tina', 'lisa', 'bella', 'intan', 'nadia', 'wulan', 'indri',
  'yuni', 'mega', 'ratna', 'kartika', 'ibu', 'bu', 'mbak', 'sdri', 'ny', 'sheila',
  'clara', 'citra', 'amel', 'alya', 'zahra', 'salma', 'shinta', 'vivi', 'wati', 'lia',
  'tari', 'diah', 'novi', 'rini', 'lina', 'mira', 'nia', 'fani', 'hani', 'tiara',
  'naura', 'amelia', 'nabila', 'aulia', 'annisa', 'farah', 'giselle', 'indah', 'laras',
]);

const MALE_TOKENS = new Set([
  'budi', 'andi', 'joko', 'agus', 'rudi', 'dedi', 'bambang', 'hendra', 'eko', 'rizki',
  'reza', 'dimas', 'fajar', 'pak', 'bapak', 'mas', 'bang', 'om', 'sdr', 'tn', 'arif',
  'bagus', 'candra', 'danu', 'ferdi', 'gilang', 'ilham', 'indra', 'lukman', 'nanda',
  'pandu', 'raka', 'satria', 'taufik', 'wahyu', 'yusuf', 'zaki', 'ahmad', 'muhammad',
  'doni', 'bayu', 'adit', 'iqbal', 'kevin', 'rio', 'yoga', 'deni', 'fandi', 'hadi',
]);

export function inferCustomerGender(name: string, seed = 0): 'male' | 'female' {
  const tokens = name.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const tk of tokens) {
    if (FEMALE_TOKENS.has(tk)) return 'female';
    if (MALE_TOKENS.has(tk)) return 'male';
  }
  return Math.abs(seed) % 2 === 0 ? 'male' : 'female';
}

/**
 * Karakter 3D cartoon-realistic komposit (12+ sub-bagian) dengan pivot di telapak kaki (y = 0)
 * agar selalu menempel sempurna di lantai tanpa melayang.
 */
export function buildCharacter(
  role: CharacterRole,
  name: string,
  colors: CharacterColors,
  phaseOffset = 0,
  renderer?: THREE.WebGLRenderer,
): ArticulatedCharacter {
  const root = new THREE.Group();
  root.name = `char_${role}_${name}`;

  const skinMat = new THREE.MeshStandardMaterial({ color: colors.skin, roughness: 0.62, metalness: 0.02 });
  const hairMat = new THREE.MeshStandardMaterial({ color: colors.hair, roughness: 0.78, metalness: 0.05 });
  const shirtMat = new THREE.MeshStandardMaterial({ color: colors.shirt, roughness: 0.68, metalness: 0.05 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: colors.pants, roughness: 0.82, metalness: 0.02 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: colors.shoes, roughness: 0.42, metalness: 0.15 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.1 });

  // Soft contact shadow disc
  const shadowGeo = new THREE.CircleGeometry(0.32, 24);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  shadowDisc.rotation.x = -Math.PI / 2;
  shadowDisc.position.y = 0.015;
  root.add(shadowDisc);

  // Legs (pivot at hip y = 0.78)
  const makeLeg = (xOffset: number) => {
    const legGroup = new THREE.Group();
    legGroup.position.set(xOffset, 0.78, 0);

    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.44, 6, 12), pantsMat);
    thigh.position.y = -0.32;
    thigh.castShadow = true;
    legGroup.add(thigh);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.26), shoeMat);
    shoe.position.set(0, -0.71, 0.05);
    shoe.castShadow = true;
    legGroup.add(shoe);

    return legGroup;
  };

  const leftLeg = makeLeg(-0.12);
  const rightLeg = makeLeg(0.12);
  root.add(leftLeg, rightLeg);

  // Upper body group (pivot at waist y = 0.78)
  const body = new THREE.Group();
  body.position.y = 0.78;
  root.add(body);

  // Pelvis / belt
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.2, 0.09, 14), shoeMat);
  belt.position.y = 0.04;
  body.add(belt);

  // Torso
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.34, 8, 16), shirtMat);
  const isFemale = colors.gender === 'female';
  torso.scale.set(isFemale ? 0.96 : 1.06, 1, 0.78);
  torso.position.y = 0.34;
  torso.castShadow = true;
  body.add(torso);

  // Subtle skirt / tunic hem for female silhouette
  if (isFemale) {
    const skirtMat = new THREE.MeshStandardMaterial({
      color: colors.pants,
      roughness: 0.72,
      metalness: 0.03,
    });
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.31, 0.34, 16), skirtMat);
    skirt.position.set(0, -0.02, 0);
    skirt.castShadow = true;
    body.add(skirt);
  }

  // Shirt collar / blazer lapel detail
  if (colors.accent !== undefined) {
    const lapelMat = new THREE.MeshStandardMaterial({ color: colors.accent, roughness: 0.55, metalness: 0.05 });
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.28, 0.05), lapelMat);
    collar.position.set(0, 0.42, 0.16);
    body.add(collar);
  }

  // Lanyard ID badge for staff
  if (colors.hasBadge) {
    const badgeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.1 });
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.11, 0.015), badgeMat);
    badge.position.set(0.09, 0.38, 0.175);
    body.add(badge);
  }

  // High-visibility safety vest for warehouse staff
  if (colors.hasVest) {
    const vestMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55, metalness: 0.08 });
    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.38, 0.34), vestMat);
    vest.position.set(0, 0.32, 0);
    vest.castShadow = true;
    body.add(vest);

    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.25,
      metalness: 0.6,
    });
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.045, 0.35), stripeMat);
    stripe.position.set(0, 0.26, 0);
    body.add(stripe);
  }

  // Crossbody bag for customer
  if (colors.hasBag) {
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.65, metalness: 0.08 });
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.08), bagMat);
    bag.position.set(0.26, 0.1, 0.03);
    bag.castShadow = true;
    body.add(bag);
  }

  // Neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.075, 0.12, 12), skinMat);
  neck.position.y = 0.62;
  body.add(neck);

  // Head group
  const head = new THREE.Group();
  head.position.y = 0.78;
  body.add(head);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.19, 18, 16), skinMat);
  cranium.scale.set(0.95, 1.06, 0.96);
  cranium.castShadow = true;
  head.add(cranium);

  // Hair cap
  const hairTop = new THREE.Mesh(
    new THREE.SphereGeometry(0.198, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58),
    hairMat,
  );
  hairTop.position.y = 0.03;
  hairTop.scale.set(0.97, 1.05, 1.0);
  hairTop.castShadow = true;
  head.add(hairTop);

  // Longer flowing hair silhouette for female characters
  if (isFemale) {
    const backHair = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.24, 6, 12), hairMat);
    backHair.scale.set(1.2, 1.0, 0.68);
    backHair.position.set(0, -0.09, -0.105);
    backHair.castShadow = true;
    head.add(backHair);

    const sideHairL = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.16, 4, 8), hairMat);
    sideHairL.position.set(-0.145, -0.065, 0.03);
    const sideHairR = sideHairL.clone();
    sideHairR.position.x = 0.145;
    head.add(sideHairL, sideHairR);

    // Subtle front bangs framing forehead
    const bangs = new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 14, 10, 0, Math.PI, 0, Math.PI * 0.34),
      hairMat,
    );
    bangs.position.set(0, 0.065, 0.055);
    bangs.rotation.x = 0.38;
    head.add(bangs);

    // Soft hair tie / clip accent for polished look
    const clipMat = new THREE.MeshStandardMaterial({
      color: colors.shirt,
      roughness: 0.4,
      metalness: 0.15,
    });
    const hairClip = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.024, 0.03), clipMat);
    hairClip.position.set(0.115, 0.085, 0.125);
    hairClip.rotation.z = -0.35;
    hairClip.rotation.y = 0.5;
    head.add(hairClip);
  }

  // Ears
  const earGeo = new THREE.SphereGeometry(0.04, 10, 8);
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.position.set(-0.18, 0, 0);
  const rightEar = new THREE.Mesh(earGeo, skinMat);
  rightEar.position.set(0.18, 0, 0);
  head.add(leftEar, rightEar);

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.022, 10, 8);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.062, 0.025, 0.165);
  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.062, 0.025, 0.165);
  head.add(leftEye, rightEye);

  // Soft cheek blush for female characters
  if (isFemale) {
    const blushMat = new THREE.MeshStandardMaterial({
      color: 0xf9a8d4,
      roughness: 0.9,
      metalness: 0,
      transparent: true,
      opacity: 0.55,
    });
    const blushGeo = new THREE.SphereGeometry(0.028, 8, 8);
    const blushL = new THREE.Mesh(blushGeo, blushMat);
    blushL.scale.set(1.2, 0.7, 0.35);
    blushL.position.set(-0.095, -0.022, 0.156);
    const blushR = blushL.clone();
    blushR.position.x = 0.095;
    head.add(blushL, blushR);
  }

  // Smile accent
  const smile = new THREE.Mesh(
    new THREE.TorusGeometry(0.042, 0.008, 6, 12, Math.PI),
    new THREE.MeshStandardMaterial({ color: isFemale ? 0xbe123c : 0x9a3412, roughness: 0.6 }),
  );
  smile.position.set(0, -0.048, 0.162);
  smile.rotation.z = Math.PI;
  head.add(smile);

  // Glasses for owner
  if (colors.hasGlasses) {
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.8 });
    const leftRim = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.007, 6, 16), rimMat);
    leftRim.position.set(-0.062, 0.025, 0.178);
    const rightRim = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.007, 6, 16), rimMat);
    rightRim.position.set(0.062, 0.025, 0.178);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.009), rimMat);
    bridge.position.set(0, 0.025, 0.178);
    head.add(leftRim, rightRim, bridge);
  }

  // Work cap for warehouse staff
  if (colors.hasCap) {
    const capMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.1 });
    const capDome = new THREE.Mesh(
      new THREE.SphereGeometry(0.205, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52),
      capMat,
    );
    capDome.position.y = 0.05;
    capDome.castShadow = true;
    const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.028, 0.18), capMat);
    capBrim.position.set(0, 0.06, 0.19);
    capBrim.rotation.x = 0.14;
    capBrim.castShadow = true;
    head.add(capDome, capBrim);
  }

  // Headset microphone for service counter staff
  if (colors.hasHeadset) {
    const hsMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.7 });
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.015, 6, 18, Math.PI), hsMat);
    band.position.y = 0.05;
    const earCupL = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.035, 12), hsMat);
    earCupL.rotation.z = Math.PI / 2;
    earCupL.position.set(-0.2, 0.01, 0);
    const micBoom = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.015, 0.18), hsMat);
    micBoom.position.set(-0.15, -0.05, 0.11);
    micBoom.rotation.y = 0.42;
    head.add(band, earCupL, micBoom);
  }

  // Arms (pivot at shoulder y = 0.54)
  const makeArm = (xOffset: number) => {
    const armGroup = new THREE.Group();
    armGroup.position.set(xOffset, 0.54, 0);

    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.34, 6, 12), shirtMat);
    sleeve.position.y = -0.18;
    sleeve.castShadow = true;
    armGroup.add(sleeve);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.056, 12, 10), skinMat);
    hand.position.y = -0.41;
    hand.castShadow = true;
    armGroup.add(hand);

    return armGroup;
  };

  const leftArm = makeArm(-0.29);
  const rightArm = makeArm(0.29);
  body.add(leftArm, rightArm);

  // Small workplace hand props (toggled automatically by active pose)
  const coffeeCup = new THREE.Group();
  const mugMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.08 });
  const coffeeMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.35, metalness: 0.05 });
  const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.044, 0.1, 12), mugMat);
  mugBody.castShadow = true;
  const mugLiquid = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.014, 12), coffeeMat);
  mugLiquid.position.y = 0.044;
  const mugHandle = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.008, 6, 10, Math.PI), mugMat);
  mugHandle.position.set(0.048, 0.005, 0);
  mugHandle.rotation.z = -Math.PI / 2;
  coffeeCup.add(mugBody, mugLiquid, mugHandle);
  coffeeCup.position.set(0, -0.42, 0.075);
  coffeeCup.visible = false;
  rightArm.add(coffeeCup);

  const phoneProp = new THREE.Group();
  const phoneBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.145, 0.014),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.72 }),
  );
  const phoneScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.062, 0.125),
    new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.45,
      roughness: 0.15,
    }),
  );
  phoneScreen.position.z = 0.008;
  phoneProp.add(phoneBody, phoneScreen);
  phoneProp.position.set(0, -0.41, 0.065);
  phoneProp.rotation.x = -Math.PI / 3;
  phoneProp.visible = false;
  rightArm.add(phoneProp);

  const clipboardProp = new THREE.Group();
  const boardMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.19, 0.25, 0.016),
    new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.72, metalness: 0.05 }),
  );
  const paperMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.21, 0.006),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.85, metalness: 0.0 }),
  );
  paperMesh.position.z = 0.01;
  const clipMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.07, 0.025, 0.018),
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.28, metalness: 0.88 }),
  );
  clipMesh.position.set(0, 0.11, 0.012);
  clipboardProp.add(boardMesh, paperMesh, clipMesh);
  clipboardProp.position.set(0.02, -0.42, 0.08);
  clipboardProp.rotation.x = -Math.PI / 2.6;
  clipboardProp.visible = false;
  leftArm.add(clipboardProp);

  // Printed store product catalog booklet (toggled automatically during catalog handover & browsing)
  const catalogProp = new THREE.Group();
  const catCoverMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.42, metalness: 0.08 });
  const catPageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0 });
  const catBandMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4, metalness: 0.08 });

  const catCover = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.036), catCoverMat);
  catCover.castShadow = true;
  // Crisp white pages visibly extending along top and right edge
  const catPages = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.41, 0.052), catPageMat);
  catPages.position.set(0.012, 0.008, 0.0);
  // Amber spine stripe
  const catSpine = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.446, 0.044), catBandMat);
  catSpine.position.set(-0.172, 0, 0);
  catalogProp.add(catCover, catPages, catSpine);

  // Printed KATALOG front & back cover panels (faces visible from any camera angle)
  if (renderer) {
    const catTex = createCatalogCoverTexture(renderer);
    const catFaceMat = new THREE.MeshBasicMaterial({ map: catTex });
    const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.41), catFaceMat);
    frontFace.position.set(0.01, 0, 0.028);
    const backFace = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.41), catFaceMat);
    backFace.position.set(0.01, 0, -0.028);
    backFace.rotation.y = Math.PI;
    catalogProp.add(frontFace, backFace);
  }

  catalogProp.position.set(0.0, -0.43, 0.16);
  catalogProp.rotation.x = -Math.PI / 2.6;
  catalogProp.visible = false;
  rightArm.add(catalogProp);

  // Optional carried cardboard box / shopping bag for warehouse & cashier
  let carryBox: THREE.Mesh | undefined;
  if (colors.hasCarryBox) {
    const boxColor = colors.carryBoxColor ?? 0xc29b6f;
    const accentColor = colors.carryBoxAccent ?? 0x92400e;
    const cartonMat = new THREE.MeshStandardMaterial({ color: boxColor, roughness: 0.72, metalness: 0.05 });
    carryBox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.24), cartonMat);
    carryBox.position.set(0, 0.3, 0.36);
    carryBox.castShadow = true;
    carryBox.receiveShadow = true;
    const tape = new THREE.Mesh(
      new THREE.BoxGeometry(0.35, 0.045, 0.08),
      new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.5 }),
    );
    tape.position.set(0, 0.12, 0);
    carryBox.add(tape);
    body.add(carryBox);
  }

  // Floating billboard name label above head
  let labelSprite: THREE.Sprite | undefined;
  const defaultRoleMap: Record<CharacterRole, string> = {
    owner: 'Owner',
    cashier: 'Kasir POS',
    service: 'Konter Layanan',
    warehouse: 'Petugas Gudang',
    customer: 'Pelanggan',
  };
  const defaultColorMap: Record<CharacterRole, string> = {
    owner: '#38bdf8',
    cashier: '#14b8a6',
    service: '#0ea5e9',
    warehouse: '#f59e0b',
    customer: '#94a3b8',
  };
  const initialSubtitle = colors.roleLabel || defaultRoleMap[role];
  const initialColor = colors.labelColor || defaultColorMap[role];
  if (renderer) {
    const labelTex = createCharacterLabelTexture(
      renderer,
      name,
      initialSubtitle,
      initialColor,
    );
    const labelMat = new THREE.SpriteMaterial({
      map: labelTex,
      transparent: true,
      depthWrite: false,
    });
    labelSprite = new THREE.Sprite(labelMat);
    labelSprite.position.set(0, 2.15, 0);
    labelSprite.scale.set(1.5, 0.42, 1);
    labelSprite.renderOrder = 10;
    root.add(labelSprite);
  }

  return {
    role,
    name,
    root,
    body,
    head,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    carryBox,
    coffeeCup,
    phoneProp,
    clipboardProp,
    catalogProp,
    labelSprite,
    labelSubtitle: initialSubtitle,
    labelColor: initialColor,
    pose: 'idle',
    targetPos: new THREE.Vector3(),
    lookTarget: null,
    poseTimer: 0,
    baseY: 0,
    phaseOffset,
  };
}

export function updateCharacterLabel(
  c: ArticulatedCharacter,
  renderer: THREE.WebGLRenderer | null,
  subtitle: string,
  accentColor?: string,
): void {
  if (!renderer || !c.labelSprite) return;
  const nextColor = accentColor ?? c.labelColor ?? '#14b8a6';
  if (c.labelSubtitle === subtitle && c.labelColor === nextColor) return;
  const mat = c.labelSprite.material as THREE.SpriteMaterial;
  mat.map?.dispose();
  mat.map = createCharacterLabelTexture(renderer, c.name, subtitle, nextColor);
  mat.needsUpdate = true;
  c.labelSubtitle = subtitle;
  c.labelColor = nextColor;
}

export function updateCharacterAnimation(
  c: ArticulatedCharacter,
  elapsed: number,
  delta: number,
) {
  const t = elapsed + c.phaseOffset;

  // Move smoothly towards targetPos
  const dx = c.targetPos.x - c.root.position.x;
  const dz = c.targetPos.z - c.root.position.z;
  const dist = Math.hypot(dx, dz);

  let effectivePose: CharacterPose = c.pose;
  if (dist > 0.08) {
    const speed = c.role === 'customer' ? 2.1 : c.role === 'warehouse' ? 1.45 : 1.7;
    const step = Math.min(dist, speed * delta);
    c.root.position.x += (dx / dist) * step;
    c.root.position.z += (dz / dist) * step;
    const targetYaw = Math.atan2(dx, dz);
    c.root.rotation.y = lerpAngle(c.root.rotation.y, targetYaw, 1 - Math.exp(-10 * delta));
    effectivePose = 'walking';
  } else if (c.lookTarget) {
    const ldx = c.lookTarget.x - c.root.position.x;
    const ldz = c.lookTarget.z - c.root.position.z;
    const targetYaw = Math.atan2(ldx, ldz);
    c.root.rotation.y = lerpAngle(c.root.rotation.y, targetYaw, 1 - Math.exp(-8 * delta));
  }

  // Smooth damp limbs toward pose
  const k = 1 - Math.exp(-10 * delta);

  let rootY = c.baseY;
  let bodyRotX = 0;
  let headRotX = 0;
  let headRotY = 0;
  let lArmX = 0;
  let rArmX = 0;
  let lArmZ = -0.06;
  let rArmZ = 0.06;
  let lLegX = 0;
  let rLegX = 0;

  if (effectivePose === 'walking') {
    const swing = Math.sin(t * 7.5);
    lLegX = swing * 0.52;
    rLegX = -swing * 0.52;
    if (c.carryBox?.visible) {
      lArmX = -0.95;
      rArmX = -0.95;
      lArmZ = 0.08;
      rArmZ = -0.08;
    } else if (c.pose === 'giving_catalog') {
      // Carry the printed product catalog visibly out in front while walking to customer
      lArmX = -swing * 0.28;
      rArmX = -1.12;
      rArmZ = -0.14;
    } else {
      lArmX = -swing * 0.42;
      rArmX = swing * 0.42;
    }
    rootY = c.baseY + Math.abs(Math.sin(t * 7.5)) * 0.045;
  } else if (effectivePose === 'arranging') {
    lArmX = -1.25 + Math.sin(t * 3.8) * 0.25;
    rArmX = -1.25 + Math.cos(t * 3.8) * 0.25;
    lArmZ = 0.16;
    rArmZ = -0.16;
    bodyRotX = 0.14 + Math.sin(t * 1.9) * 0.05;
    headRotX = 0.08 + Math.sin(t * 1.9) * 0.08;
    headRotY = Math.sin(t * 1.6) * 0.22;
  } else if (effectivePose === 'typing') {
    lArmX = -0.95 + Math.sin(t * 14) * 0.08;
    rArmX = -0.95 + Math.cos(t * 15) * 0.08;
    lArmZ = 0.14;
    rArmZ = -0.14;
    headRotX = 0.16;
  } else if (effectivePose === 'scanning') {
    rArmX = -1.1 + Math.sin(t * 6) * 0.25;
    rArmZ = Math.cos(t * 6) * 0.18;
    lArmX = -0.55;
    headRotX = 0.18;
  } else if (effectivePose === 'counting_money') {
    lArmX = -0.9;
    rArmX = -0.9 + Math.sin(t * 11) * 0.12;
    lArmZ = 0.22;
    rArmZ = -0.22;
    headRotX = 0.22;
  } else if (effectivePose === 'handing_item') {
    lArmX = -1.05;
    rArmX = -1.05;
    lArmZ = 0.1;
    rArmZ = -0.1;
    bodyRotX = 0.12;
  } else if (effectivePose === 'talking') {
    headRotY = Math.sin(t * 2.4) * 0.18;
    rArmX = -0.65 + Math.sin(t * 4.5) * 0.22;
    rArmZ = 0.18;
    lArmX = -0.25;
  } else if (effectivePose === 'chatting') {
    // Relaxed, natural coworker conversation gestures with nods and alternating hands
    const g = Math.sin(t * 2.6);
    headRotY = Math.sin(t * 1.5) * 0.2;
    headRotX = Math.max(0, Math.sin(t * 3.4)) * 0.12;
    rArmX = -0.55 + Math.max(0, g) * -0.35;
    lArmX = -0.42 + Math.max(0, -g) * -0.32;
    rArmZ = 0.22 + Math.sin(t * 2.6) * 0.08;
    lArmZ = -0.22 + Math.cos(t * 2.6) * 0.08;
    bodyRotX = Math.sin(t * 1.3) * 0.04;
    rootY = c.baseY + Math.sin(t * 2.1) * 0.015;
  } else if (effectivePose === 'laughing') {
    // Jovial chuckle: head tilted back slightly, shoulders bobbing warmly
    headRotX = -0.16 + Math.sin(t * 11) * 0.08;
    headRotY = Math.sin(t * 2.8) * 0.16;
    bodyRotX = -0.06 + Math.sin(t * 11) * 0.05;
    lArmX = -0.45 + Math.sin(t * 9) * 0.08;
    rArmX = -0.55 + Math.cos(t * 9) * 0.08;
    lArmZ = 0.2;
    rArmZ = -0.2;
    rootY = c.baseY + Math.abs(Math.sin(t * 6.5)) * 0.03;
  } else if (effectivePose === 'waving') {
    rArmX = -2.35;
    rArmZ = 0.45 + Math.sin(t * 8.5) * 0.32;
    lArmX = -0.08;
    headRotY = Math.sin(t * 2.0) * 0.12;
    rootY = c.baseY + Math.sin(t * 2.2) * 0.015;
  } else if (effectivePose === 'drinking') {
    // Periodically raise coffee cup to sip, then lower calmly
    const sipWave = Math.sin(t * 1.45);
    const sip = THREE.MathUtils.clamp((sipWave - 0.15) * 1.6, 0, 1);
    rArmX = THREE.MathUtils.lerp(-0.78, -1.78, sip);
    rArmZ = THREE.MathUtils.lerp(0.14, -0.08, sip);
    lArmX = -0.22;
    headRotX = THREE.MathUtils.lerp(0.06, -0.22, sip);
    headRotY = Math.sin(t * 0.7) * 0.1;
    rootY = c.baseY + Math.sin(t * 1.8) * 0.012;
  } else if (effectivePose === 'stretching') {
    // Overhead arm stretch to relieve fatigue
    const reach = (Math.sin(t * 1.9) + 1) * 0.5;
    lArmX = -2.55 - reach * 0.22;
    rArmX = -2.55 - reach * 0.22;
    lArmZ = -0.22 + Math.sin(t * 1.5) * 0.16;
    rArmZ = 0.22 + Math.sin(t * 1.5) * 0.16;
    bodyRotX = -0.14 * reach;
    headRotX = -0.18 * reach;
    rootY = c.baseY + 0.02 * reach;
  } else if (effectivePose === 'checking_phone') {
    rArmX = -1.18 + Math.sin(t * 6.5) * 0.04;
    rArmZ = -0.12;
    lArmX = -0.95;
    lArmZ = 0.22;
    headRotX = 0.28 + Math.sin(t * 1.5) * 0.04;
    headRotY = Math.sin(t * 0.9) * 0.12;
  } else if (effectivePose === 'wiping') {
    // Wiping desk or counter cleanly side-to-side
    rArmX = -1.02 + Math.sin(t * 5.2) * 0.16;
    rArmZ = Math.cos(t * 5.2) * 0.34;
    lArmX = -0.52;
    bodyRotX = 0.16;
    headRotX = 0.24;
    headRotY = Math.cos(t * 5.2) * 0.14;
  } else if (effectivePose === 'note_taking') {
    // Left arm holds clipboard, right hand writes/checks lines
    lArmX = -1.05;
    lArmZ = 0.22;
    rArmX = -1.1 + Math.sin(t * 9) * 0.09;
    rArmZ = -0.18 + Math.cos(t * 6.5) * 0.08;
    headRotX = 0.24;
    headRotY = -0.1 + Math.sin(t * 1.2) * 0.12;
  } else if (effectivePose === 'giving_catalog') {
    // Staff warmly extends printed catalog booklet clearly toward the customer
    rArmX = -1.32 + Math.sin(t * 2.2) * 0.05;
    rArmZ = -0.16;
    lArmX = -0.42 + Math.sin(t * 2.8) * 0.1;
    lArmZ = 0.16;
    bodyRotX = 0.14;
    headRotX = 0.05;
    headRotY = Math.sin(t * 1.8) * 0.1;
  } else if (effectivePose === 'reading_catalog') {
    // Customer holds open catalog clearly in front of chest and browses with subtle nods
    rArmX = -1.18 + Math.sin(t * 1.6) * 0.04;
    rArmZ = -0.2;
    lArmX = -1.1 + Math.cos(t * 1.4) * 0.04;
    lArmZ = 0.2;
    headRotX = 0.28 + Math.sin(t * 2.2) * 0.05;
    headRotY = Math.sin(t * 1.35) * 0.18;
    rootY = c.baseY + Math.sin(t * 1.8) * 0.012;
  } else if (effectivePose === 'resting') {
    // Seated comfortably on the lounge sofa (hip height ~0.52 -> flush on 0.42 cushion)
    rootY = c.baseY - 0.24;
    lLegX = -1.42;
    rLegX = -1.42;
    lArmX = -0.55;
    rArmX = -0.55 + Math.sin(t * 0.9) * 0.08;
    lArmZ = 0.18;
    rArmZ = -0.18;
    bodyRotX = -0.1;
    headRotY = Math.sin(t * 0.75) * 0.26;
    headRotX = -0.04 + Math.sin(t * 1.3) * 0.05;
  } else if (effectivePose === 'celebration') {
    rootY = c.baseY + Math.abs(Math.sin(t * 8.5)) * 0.22;
    lArmX = -2.45 + Math.sin(t * 12) * 0.2;
    rArmX = -2.45 + Math.cos(t * 12) * 0.2;
    lArmZ = -0.35;
    rArmZ = 0.35;
  } else {
    // idle subtle breathing
    rootY = c.baseY + Math.sin(t * 2.0) * 0.012;
    headRotY = Math.sin(t * 0.6) * 0.14;
  }

  // Keep legs tucked comfortably on the sofa when performing seated activities (drinking, chatting, laughing, checking_phone)
  if (c.isSeated && effectivePose !== 'walking' && effectivePose !== 'stretching') {
    rootY = c.baseY - 0.24;
    lLegX = -1.42;
    rLegX = -1.42;
  }

  // Toggle hand props automatically based on active effective pose
  if (c.coffeeCup) c.coffeeCup.visible = effectivePose === 'drinking';
  if (c.phoneProp) c.phoneProp.visible = effectivePose === 'checking_phone';
  if (c.clipboardProp) c.clipboardProp.visible = effectivePose === 'note_taking';
  if (c.catalogProp) {
    c.catalogProp.visible =
      effectivePose === 'giving_catalog' ||
      effectivePose === 'reading_catalog' ||
      (effectivePose === 'walking' && c.pose === 'giving_catalog');
  }

  c.root.position.y = THREE.MathUtils.lerp(c.root.position.y, rootY, k);
  c.body.rotation.x = THREE.MathUtils.lerp(c.body.rotation.x, bodyRotX, k);
  c.head.rotation.x = THREE.MathUtils.lerp(c.head.rotation.x, headRotX, k);
  c.head.rotation.y = THREE.MathUtils.lerp(c.head.rotation.y, headRotY, k);
  c.leftArm.rotation.x = THREE.MathUtils.lerp(c.leftArm.rotation.x, lArmX, k);
  c.rightArm.rotation.x = THREE.MathUtils.lerp(c.rightArm.rotation.x, rArmX, k);
  c.leftArm.rotation.z = THREE.MathUtils.lerp(c.leftArm.rotation.z, lArmZ, k);
  c.rightArm.rotation.z = THREE.MathUtils.lerp(c.rightArm.rotation.z, rArmZ, k);
  c.leftLeg.rotation.x = THREE.MathUtils.lerp(c.leftLeg.rotation.x, lLegX, k);
  c.rightLeg.rotation.x = THREE.MathUtils.lerp(c.rightLeg.rotation.x, rLegX, k);

  if (c.poseTimer > 0) {
    c.poseTimer = Math.max(0, c.poseTimer - delta);
    if (c.poseTimer === 0 && c.pose !== 'resting') {
      c.pose = 'idle';
    }
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + diff * t;
}

export function disposeCharacter(c: ArticulatedCharacter): void {
  c.root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => {
        if ((m as THREE.MeshBasicMaterial).map) (m as THREE.MeshBasicMaterial).map?.dispose();
        m.dispose();
      });
    } else if (mat) {
      if ((mat as THREE.SpriteMaterial).map) (mat as THREE.SpriteMaterial).map?.dispose();
      mat.dispose();
    }
  });
}
