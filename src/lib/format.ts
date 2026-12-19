import type { Timestamp } from 'firebase/firestore';

/**
 * Seluruh nilai uang disimpan dan dihitung sebagai integer Rupiah penuh
 * untuk menghindari kesalahan floating-point sesuai aturan PRD §10 & §17.
 */
export function toIntIDR(value: number | string): number {
  const parsed = typeof value === 'string' ? Number(value.replace(/[^\d-]/g, '')) : Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed);
}

export function formatIDR(value: number | undefined | null): string {
  const amount = Math.round(Number(value ?? 0));
  const abs = Math.abs(amount);
  const formatted = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return amount < 0 ? `-Rp ${formatted}` : `Rp ${formatted}`;
}

export function formatCompactIDR(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) return `${sign}Rp ${(abs / 1_000_000_000).toFixed(1)}M`;
  if (abs >= 1_000_000) return `${sign}Rp ${(abs / 1_000_000).toFixed(1)}jt`;
  if (abs >= 1_000) return `${sign}Rp ${Math.round(abs / 1_000)}rb`;
  return `${sign}Rp ${abs}`;
}

export function formatDateTime(ts?: Timestamp | string | Date | null): string {
  if (!ts) return '-';
  let date: Date;
  if (typeof ts === 'string' || ts instanceof Date) {
    date = new Date(ts);
  } else if (typeof (ts as Timestamp).toDate === 'function') {
    date = (ts as Timestamp).toDate();
  } else {
    return '-';
  }
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(ts?: Timestamp | string | Date | null): string {
  if (!ts) return new Date().toISOString().slice(0, 10);
  let date: Date;
  if (typeof ts === 'string' || ts instanceof Date) {
    date = new Date(ts);
  } else if (typeof (ts as Timestamp).toDate === 'function') {
    date = (ts as Timestamp).toDate();
  } else {
    return new Date().toISOString().slice(0, 10);
  }
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return date.toISOString().slice(0, 10);
}

export function generateDocNo(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export function generateIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function exportRowsToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SERVICE_TYPE_LABELS: Record<string, string> = {
  pulsa: 'Pulsa / Paket Data',
  token_listrik: 'Token Listrik PLN',
  tagihan: 'Pembayaran Tagihan',
  transfer: 'Transfer Bank',
  ewallet: 'Top Up E-Wallet',
  tarik_tunai: 'Tarik Tunai Manual',
};

export const STORE_ZONE_LABELS: Record<string, string> = {
  entrance: 'Pintu Masuk',
  cashier: 'Meja Kasir',
  service: 'Konter Layanan',
  rack: 'Rak Aksesori',
  warehouse: 'Gudang Kecil',
  owner: 'Area Owner',
  lounge: 'Area Istirahat',
};
