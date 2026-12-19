import * as THREE from 'three';

function applySharpness(tex: THREE.CanvasTexture, renderer: THREE.WebGLRenderer, isColor = true) {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

export function createTileFloorTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e8edf2';
  ctx.fillRect(0, 0, size, size);

  const tiles = 4;
  const step = size / tiles;
  for (let x = 0; x < tiles; x++) {
    for (let y = 0; y < tiles; y++) {
      const shade = (x + y) % 2 === 0 ? '#edf1f5' : '#e4eaf0';
      ctx.fillStyle = shade;
      ctx.fillRect(x * step + 2, y * step + 2, step - 4, step - 4);

      // Subtle stone flecks
      for (let i = 0; i < 18; i++) {
        const fx = x * step + 6 + Math.random() * (step - 12);
        const fy = y * step + 6 + Math.random() * (step - 12);
        ctx.fillStyle = i % 2 === 0 ? 'rgba(148,163,184,0.16)' : 'rgba(255,255,255,0.45)';
        ctx.fillRect(fx, fy, 3, 2);
      }
    }
  }

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  for (let i = 0; i <= tiles; i++) {
    ctx.beginPath();
    ctx.moveTo(i * step, 0);
    ctx.lineTo(i * step, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * step);
    ctx.lineTo(size, i * step);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  return applySharpness(tex, renderer, true);
}

export function createWoodSlatTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3e2d20';
  ctx.fillRect(0, 0, 512, 256);

  const slatCount = 16;
  const slatW = 512 / slatCount;
  for (let i = 0; i < slatCount; i++) {
    const x = i * slatW;
    const tone = i % 3 === 0 ? '#b7885a' : i % 3 === 1 ? '#c49567' : '#a87a4e';
    ctx.fillStyle = tone;
    ctx.fillRect(x + 3, 0, slatW - 6, 256);
    ctx.fillStyle = 'rgba(60,35,18,0.12)';
    ctx.fillRect(x + 3 + (slatW - 6) * 0.45, 0, 2, 256);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return applySharpness(tex, renderer, true);
}

export function createSignTexture(
  renderer: THREE.WebGLRenderer,
  title: string,
  subtitle: string,
  bgColor = '#0f172a',
  accent = '#14b8a6',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, 1024, 256);

  ctx.fillStyle = accent;
  ctx.fillRect(0, 232, 1024, 24);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 72px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 512, 102);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 32px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(subtitle, 512, 178);

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createQrisStandeeTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 320);
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, 256, 56);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('QRIS', 128, 38);

  // Clean QR-like grid
  ctx.fillStyle = '#0f172a';
  const startX = 48;
  const startY = 84;
  const cell = 10;
  for (let r = 0; r < 16; r++) {
    for (let c = 0; c < 16; c++) {
      const corner = (r < 5 && c < 5) || (r < 5 && c > 10) || (r > 10 && c < 5);
      const pattern = (r * 7 + c * 13) % 3 === 0;
      if (corner || pattern) {
        ctx.fillRect(startX + c * cell, startY + r * cell, cell - 1, cell - 1);
      }
    }
  }
  ctx.fillStyle = '#475569';
  ctx.font = '600 18px sans-serif';
  ctx.fillText('SCAN BAYAR', 128, 286);

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createZoneLabelTexture(
  renderer: THREE.WebGLRenderer,
  label: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.beginPath();
  ctx.roundRect(16, 16, 480, 96, 16);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = '600 36px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66);

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createProductLabelTexture(
  renderer: THREE.WebGLRenderer,
  name: string,
  priceText: string,
  stockText: string,
  status: 'safe' | 'low' | 'out',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  // Clean white shelf tag background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 128);

  // Colored top status bar
  const barColor = status === 'out' ? '#dc2626' : status === 'low' ? '#d97706' : '#0f766e';
  ctx.fillStyle = barColor;
  ctx.fillRect(0, 0, 256, 16);

  // Outer crisp border
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 124);

  // Product name
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const shortName = name.length > 16 ? `${name.slice(0, 15)}…` : name;
  ctx.fillText(shortName, 12, 26);

  // Price
  ctx.fillStyle = '#0f766e';
  ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(priceText, 12, 60);

  // Stock badge text
  ctx.fillStyle = status === 'out' ? '#b91c1c' : status === 'low' ? '#b45309' : '#475569';
  ctx.font = '600 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(stockText, 12, 94);

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createCharacterLabelTexture(
  renderer: THREE.WebGLRenderer,
  name: string,
  roleSubtitle: string,
  accentColor = '#14b8a6',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 144;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Dark rounded pill card with subtle border
  ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
  ctx.beginPath();
  ctx.roundRect(14, 14, 484, 108, 22);
  ctx.fill();

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(14, 14, 484, 108, 22);
  ctx.stroke();

  // Small downward pointer triangle
  ctx.fillStyle = accentColor;
  ctx.beginPath();
  ctx.moveTo(242, 122);
  ctx.lineTo(270, 122);
  ctx.lineTo(256, 140);
  ctx.closePath();
  ctx.fill();

  // Name text
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 42px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const shortName = name.length > 18 ? `${name.slice(0, 17)}…` : name;
  ctx.fillText(shortName, 256, 54);

  // Role subtitle
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 24px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(roleSubtitle.toUpperCase(), 256, 94);

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createScreenTexture(
  renderer: THREE.WebGLRenderer,
  mode: 'pos' | 'service' | 'dashboard',
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 256, 160);

  if (mode === 'pos') {
    ctx.fillStyle = '#0d9488';
    ctx.fillRect(10, 10, 236, 22);
    ctx.fillStyle = '#1e293b';
    for (let i = 0; i < 6; i++) {
      const gx = 10 + (i % 3) * 52;
      const gy = 40 + Math.floor(i / 3) * 48;
      ctx.fillRect(gx, gy, 46, 40);
    }
    ctx.fillStyle = '#334155';
    ctx.fillRect(168, 40, 78, 108);
    ctx.fillStyle = '#14b8a6';
    ctx.fillRect(174, 124, 66, 18);
  } else if (mode === 'service') {
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(10, 10, 236, 22);
    ctx.fillStyle = '#1e293b';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(10, 40 + i * 27, 236, 20);
    }
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(18, 46, 90, 8);
    ctx.fillRect(18, 73, 120, 8);
    ctx.fillRect(18, 100, 70, 8);
    ctx.fillRect(18, 127, 100, 8);
  } else {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(10, 10, 72, 34);
    ctx.fillRect(92, 10, 72, 34);
    ctx.fillRect(174, 10, 72, 34);
    ctx.fillStyle = '#14b8a6';
    const bars = [42, 62, 50, 82, 74, 96, 88];
    bars.forEach((h, i) => {
      ctx.fillRect(18 + i * 32, 148 - h, 20, h);
    });
  }

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

export function createCatalogCoverTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext('2d')!;

  // Teal hardcover background
  ctx.fillStyle = '#0f766e';
  ctx.fillRect(0, 0, 256, 320);

  // Subtle top border & amber banner
  ctx.fillStyle = '#115e59';
  ctx.fillRect(0, 0, 256, 36);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 98, 256, 48);

  // Bold title
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 36px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KATALOG', 128, 70);

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('PRODUK TOKO', 128, 122);

  // Miniature bright product grid cards so it clearly reads as a catalog
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      const gx = 28 + c * 106;
      const gy = 166 + r * 66;
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(gx, gy, 94, 54);
      ctx.fillStyle = r === 0 && c === 0 ? '#14b8a6' : r === 0 ? '#38bdf8' : c === 0 ? '#f59e0b' : '#94a3b8';
      ctx.fillRect(gx + 8, gy + 8, 30, 38);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(gx + 46, gy + 12, 38, 8);
      ctx.fillRect(gx + 46, gy + 26, 28, 6);
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(gx + 46, gy + 38, 32, 6);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  return applySharpness(tex, renderer, true);
}

