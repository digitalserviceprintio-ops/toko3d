import type { Product, StockLocation } from '../types';
import { toIntIDR } from './format';

export const DEFAULT_STOCK_LOCATIONS: Omit<StockLocation, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'loc-rak-aksesori',
    code: 'RAK-01',
    name: 'Rak Aksesori',
    description: 'Rak display kabel data, case, tempered glass, dan aksesori HP',
    locationType: 'rack',
    zone: 'rack',
    active: true,
  },
  {
    id: 'loc-etalase-depan',
    code: 'ETL-01',
    name: 'Etalase Depan',
    description: 'Etalase kaca depan untuk charger, audio, dan produk unggulan',
    locationType: 'display',
    zone: 'rack',
    active: true,
  },
  {
    id: 'loc-meja-kasir',
    code: 'KSR-01',
    name: 'Meja Kasir',
    description: 'Area kasir untuk kartu perdana, voucher fisik, dan produk cepat laku',
    locationType: 'cashier',
    zone: 'cashier',
    active: true,
  },
  {
    id: 'loc-gudang',
    code: 'GDG-01',
    name: 'Gudang Kecil',
    description: 'Area penyimpanan cadangan dan penerimaan stok masuk',
    locationType: 'warehouse',
    zone: 'warehouse',
    active: true,
  },
];

export type StockHealthStatus = 'safe' | 'low' | 'out';

export function getStockStatus(product: Pick<Product, 'stockQty' | 'minStock' | 'isPhysical'>): StockHealthStatus {
  if (product.isPhysical === false) return 'safe';
  if (product.stockQty <= 0) return 'out';
  if (product.stockQty <= product.minStock) return 'low';
  return 'safe';
}

export function getStockStatusLabel(status: StockHealthStatus): string {
  if (status === 'out') return 'Habis';
  if (status === 'low') return 'Menipis';
  return 'Aman';
}

export function calcMargin(sellPrice: number, avgCost: number): { amount: number; percent: number } {
  const sell = toIntIDR(sellPrice);
  const cost = toIntIDR(avgCost);
  const amount = sell - cost;
  const percent = sell > 0 ? Math.round((amount / sell) * 1000) / 10 : 0;
  return { amount, percent };
}

export function calcRestockQty(stockQty: number, minStock: number): number {
  const target = Math.max(minStock * 2, minStock + 5, 10);
  return Math.max(0, target - Math.max(0, Math.round(stockQty)));
}

export function calcPurchaseTotals(params: {
  items: { qty: number; unitCost: number }[];
  discount: number;
  taxAmount: number;
  additionalCost: number;
}): { subtotal: number; discount: number; taxAmount: number; additionalCost: number; total: number } {
  const subtotal = params.items.reduce(
    (sum, item) => sum + Math.max(0, Math.round(item.qty)) * Math.max(0, toIntIDR(item.unitCost)),
    0,
  );
  const discount = Math.min(subtotal, Math.max(0, toIntIDR(params.discount)));
  const taxAmount = Math.max(0, toIntIDR(params.taxAmount));
  const additionalCost = Math.max(0, toIntIDR(params.additionalCost));
  const total = Math.max(0, subtotal - discount + taxAmount + additionalCost);
  return { subtotal, discount, taxAmount, additionalCost, total };
}

export function calcOpnameDiff(systemQty: number, physicalQty: number, unitCost: number): {
  diffQty: number;
  diffValue: number;
} {
  const diffQty = Math.round(physicalQty) - Math.round(systemQty);
  const diffValue = diffQty * toIntIDR(unitCost);
  return { diffQty, diffValue };
}

export function validateProductInput(
  input: {
    sku: string;
    barcode?: string;
    name: string;
    categoryId: string;
    unit: string;
    sellPrice: number;
    avgCost: number;
    minStock: number;
  },
  existingProducts: Product[],
  editingId?: string,
): { valid: boolean; error?: string } {
  const cleanSku = input.sku.trim();
  if (!cleanSku) return { valid: false, error: 'SKU wajib diisi.' };
  if (!/^[A-Za-z0-9_-]+$/.test(cleanSku)) {
    return { valid: false, error: 'SKU hanya boleh berisi huruf, angka, tanda hubung (-), atau garis bawah (_).' };
  }
  const dupSku = existingProducts.find(
    (p) => p.id !== editingId && p.sku.toLowerCase() === cleanSku.toLowerCase(),
  );
  if (dupSku) {
    return { valid: false, error: `SKU "${cleanSku}" sudah digunakan oleh produk "${dupSku.name}".` };
  }

  const cleanBarcode = (input.barcode || '').trim();
  if (cleanBarcode) {
    const dupBarcode = existingProducts.find(
      (p) => p.id !== editingId && (p.barcode || '').trim().toLowerCase() === cleanBarcode.toLowerCase(),
    );
    if (dupBarcode) {
      return { valid: false, error: `Barcode "${cleanBarcode}" sudah digunakan oleh produk "${dupBarcode.name}".` };
    }
  }

  if (!input.name.trim()) return { valid: false, error: 'Nama produk wajib diisi.' };
  if (!input.categoryId) return { valid: false, error: 'Kategori produk wajib dipilih.' };
  if (!input.unit.trim()) return { valid: false, error: 'Satuan produk wajib diisi.' };
  if (toIntIDR(input.avgCost) < 0) return { valid: false, error: 'Harga beli / HPP tidak boleh negatif.' };
  if (toIntIDR(input.sellPrice) <= 0) return { valid: false, error: 'Harga jual harus lebih dari Rp 0.' };
  if (Math.round(input.minStock) < 0) return { valid: false, error: 'Stok minimum tidak boleh negatif.' };

  return { valid: true };
}

export function generateBarcodeValue(sku: string): string {
  const digitsOnly = sku.replace(/\D/g, '');
  const seed = `${Date.now().toString().slice(-6)}${digitsOnly.padStart(4, '0').slice(-4)}`;
  const base12 = `899${seed.slice(0, 9)}`.padEnd(12, '0');
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const num = Number(base12[i]);
    sum += i % 2 === 0 ? num : num * 3;
  }
  const check = (10 - (sum % 10)) % 10;
  return `${base12}${check}`;
}

export function getLocationQty(product: Product, locationId: string): number {
  if (product.locationStocks && typeof product.locationStocks[locationId] === 'number') {
    return product.locationStocks[locationId];
  }
  if (product.locationId === locationId) {
    return product.stockQty;
  }
  if (!product.locationId && !product.locationStocks && locationId === 'loc-gudang') {
    return product.stockQty;
  }
  return 0;
}

export function buildLocationStocksAfterDelta(
  product: Product,
  locationId: string,
  delta: number,
  defaultLocId = 'loc-gudang',
): Record<string, number> {
  const base: Record<string, number> = product.locationStocks
    ? { ...product.locationStocks }
    : { [product.locationId || defaultLocId]: product.stockQty };
  const current = base[locationId] ?? 0;
  base[locationId] = Math.max(0, current + delta);
  return base;
}

export function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Kompres foto produk ke Data URL JPEG kecil (<= ~50 KB) agar aman disimpan
 * tanpa memerlukan bucket Storage eksternal.
 */
export async function compressImageToDataUrl(file: File, maxDim = 320, quality = 0.72): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak valid.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length > 90000) {
          reject(new Error('Ukuran foto terlalu besar setelah kompresi. Gunakan foto lebih kecil.'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
