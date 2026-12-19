import type { Sale, ServiceTransaction, StoreSettings } from '../types';
import { formatDateTime, formatIDR, SERVICE_TYPE_LABELS } from './format';
import type { PrinterSettings } from './printerSettings';

// Minimal Web Bluetooth API typings (avoids requiring extra @types/web-bluetooth package)
interface BtCharacteristic {
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValue?: (data: BufferSource) => Promise<void>;
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
}

interface BtService {
  getCharacteristics: () => Promise<BtCharacteristic[]>;
}

interface BtServer {
  connected: boolean;
  connect: () => Promise<BtServer>;
  disconnect: () => void;
  getPrimaryService: (service: string) => Promise<BtService>;
  getPrimaryServices?: () => Promise<BtService[]>;
}

interface BtDevice {
  id: string;
  name?: string;
  gatt?: BtServer;
  addEventListener: (event: string, cb: () => void) => void;
  removeEventListener: (event: string, cb: () => void) => void;
}

interface BtNavigator {
  bluetooth?: {
    requestDevice: (options: {
      acceptAllDevices?: boolean;
      optionalServices?: string[];
    }) => Promise<BtDevice>;
  };
}

// Common GATT service UUIDs used by 58mm/80mm BLE thermal receipt printers
// (Eppos, Panda, RPP02N, PT-210, Xprinter, Goojprt, Zywell, Iware, VSC, Epson BT, etc.)
const PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
];

export interface BluetoothPrinterState {
  connected: boolean;
  connecting: boolean;
  deviceName: string;
  error: string;
}

let activeDevice: BtDevice | null = null;
let activeChar: BtCharacteristic | null = null;
let btState: BluetoothPrinterState = {
  connected: false,
  connecting: false,
  deviceName: '',
  error: '',
};

const listeners = new Set<(state: BluetoothPrinterState) => void>();

function notifyListeners() {
  const snapshot = { ...btState };
  listeners.forEach((cb) => cb(snapshot));
}

function handleDisconnected() {
  activeChar = null;
  btState = {
    connected: false,
    connecting: false,
    deviceName: activeDevice?.name || btState.deviceName,
    error: '',
  };
  notifyListeners();
}

export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as unknown as BtNavigator).bluetooth);
}

export function getBluetoothPrinterState(): BluetoothPrinterState {
  return { ...btState };
}

export function subscribeBluetoothPrinterState(
  listener: (state: BluetoothPrinterState) => void,
): () => void {
  listeners.add(listener);
  listener({ ...btState });
  return () => {
    listeners.delete(listener);
  };
}

async function resolveWritableCharacteristic(server: BtServer): Promise<BtCharacteristic> {
  for (const uuid of PRINTER_SERVICE_UUIDS) {
    try {
      const svc = await server.getPrimaryService(uuid);
      const chars = await svc.getCharacteristics();
      const writable = chars.find(
        (c) => c.properties?.write || c.properties?.writeWithoutResponse,
      );
      if (writable) return writable;
    } catch {
      // Service not present on this printer, try next UUID
    }
  }

  if (server.getPrimaryServices) {
    try {
      const allServices = await server.getPrimaryServices();
      for (const svc of allServices) {
        try {
          const chars = await svc.getCharacteristics();
          const writable = chars.find(
            (c) => c.properties?.write || c.properties?.writeWithoutResponse,
          );
          if (writable) return writable;
        } catch {
          // Skip unreadable service
        }
      }
    } catch {
      // Fall through to error
    }
  }

  throw new Error(
    'Printer Bluetooth ditemukan, tetapi saluran cetak (BLE characteristic) tidak didukung. Pastikan printer mendukung Bluetooth BLE (ESC/POS).',
  );
}

export async function connectBluetoothPrinter(): Promise<BluetoothPrinterState> {
  if (!isWebBluetoothSupported()) {
    const msg =
      'Browser ini belum mendukung Web Bluetooth. Gunakan Chrome atau Edge di Android / Desktop (HTTPS), atau gunakan tombol Cetak / PDF.';
    btState = { connected: false, connecting: false, deviceName: '', error: msg };
    notifyListeners();
    throw new Error(msg);
  }

  const bt = (navigator as unknown as BtNavigator).bluetooth!;
  btState = { ...btState, connecting: true, error: '' };
  notifyListeners();

  try {
    if (activeDevice) {
      activeDevice.removeEventListener('gattserverdisconnected', handleDisconnected);
      try {
        activeDevice.gatt?.disconnect();
      } catch {
        // ignore
      }
    }

    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICE_UUIDS,
    });

    if (!device.gatt) {
      throw new Error('Perangkat Bluetooth ini tidak mendukung koneksi GATT.');
    }

    device.addEventListener('gattserverdisconnected', handleDisconnected);
    const server = await device.gatt.connect();
    const characteristic = await resolveWritableCharacteristic(server);

    activeDevice = device;
    activeChar = characteristic;
    btState = {
      connected: true,
      connecting: false,
      deviceName: device.name || 'Printer Thermal BT',
      error: '',
    };
    notifyListeners();
    return { ...btState };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err ?? '');
    const isCancelled =
      rawMsg.toLowerCase().includes('cancelled') ||
      rawMsg.toLowerCase().includes('canceled') ||
      rawMsg.toLowerCase().includes('user cancelled');
    const msg = isCancelled
      ? 'Pemilihan printer Bluetooth dibatalkan.'
      : rawMsg || 'Gagal menghubungkan ke printer Bluetooth.';
    btState = {
      connected: false,
      connecting: false,
      deviceName: '',
      error: isCancelled ? '' : msg,
    };
    notifyListeners();
    throw new Error(msg);
  }
}

export function disconnectBluetoothPrinter(): void {
  if (activeDevice) {
    activeDevice.removeEventListener('gattserverdisconnected', handleDisconnected);
    try {
      activeDevice.gatt?.disconnect();
    } catch {
      // ignore
    }
  }
  activeDevice = null;
  activeChar = null;
  btState = {
    connected: false,
    connecting: false,
    deviceName: '',
    error: '',
  };
  notifyListeners();
}

async function ensureConnectedCharacteristic(): Promise<BtCharacteristic> {
  if (activeChar && activeDevice?.gatt?.connected) {
    return activeChar;
  }
  if (activeDevice?.gatt) {
    try {
      const server = await activeDevice.gatt.connect();
      const ch = await resolveWritableCharacteristic(server);
      activeChar = ch;
      btState = {
        connected: true,
        connecting: false,
        deviceName: activeDevice.name || 'Printer Thermal BT',
        error: '',
      };
      notifyListeners();
      return ch;
    } catch {
      // Fall through to full requestDevice
    }
  }
  await connectBluetoothPrinter();
  if (!activeChar) {
    throw new Error('Printer Bluetooth belum terhubung.');
  }
  return activeChar;
}

const delay = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

async function sendEscPosBytes(bytes: Uint8Array): Promise<void> {
  const ch = await ensureConnectedCharacteristic();
  const chunkSize = 100;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.slice(offset, offset + chunkSize);
    if (ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse) {
      await ch.writeValueWithoutResponse(chunk);
    } else if (ch.properties?.write && ch.writeValueWithResponse) {
      await ch.writeValueWithResponse(chunk);
    } else if (ch.writeValue) {
      await ch.writeValue(chunk);
    } else {
      throw new Error('Karakteristik Bluetooth tidak dapat ditulis.');
    }
    if (offset + chunkSize < bytes.length) {
      await delay(20);
    }
  }
}

// --- ESC/POS Encoding Helpers ---

function sanitizeAscii(input: string): string {
  return String(input ?? '')
    .replace(/[·•]/g, '-')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(text: string, width: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [''];
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (word.length > width) {
      if (line) {
        lines.push(line);
        line = '';
      }
      for (let i = 0; i < word.length; i += width) {
        lines.push(word.slice(i, i + width));
      }
      continue;
    }
    if (!line) {
      line = word;
    } else if (line.length + 1 + word.length <= width) {
      line += ' ' + word;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function pairLine(left: string, right: string, width: number): string {
  const l = sanitizeAscii(left);
  const r = sanitizeAscii(right);
  const maxLeft = Math.max(4, width - r.length - 1);
  const lTrim = l.length > maxLeft ? l.slice(0, maxLeft) : l;
  const spaces = Math.max(1, width - lTrim.length - r.length);
  return lTrim + ' '.repeat(spaces) + r;
}

class EscPosBuilder {
  private bytes: number[] = [];
  private encoder = new TextEncoder();

  init(): this {
    this.bytes.push(0x1b, 0x40); // ESC @
    return this;
  }

  align(mode: 'left' | 'center' | 'right'): this {
    const n = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
    this.bytes.push(0x1b, 0x61, n); // ESC a n
    return this;
  }

  bold(on: boolean): this {
    this.bytes.push(0x1b, 0x45, on ? 1 : 0); // ESC E n
    return this;
  }

  size(double: boolean): this {
    this.bytes.push(0x1d, 0x21, double ? 0x11 : 0x00); // GS ! n
    return this;
  }

  line(text = ''): this {
    const encoded = this.encoder.encode(sanitizeAscii(text) + '\n');
    for (let i = 0; i < encoded.length; i++) this.bytes.push(encoded[i]);
    return this;
  }

  rawLine(text: string): this {
    const encoded = this.encoder.encode(text + '\n');
    for (let i = 0; i < encoded.length; i++) this.bytes.push(encoded[i]);
    return this;
  }

  wrapped(text: string, width: number): this {
    for (const l of wrapText(text, width)) {
      this.rawLine(l);
    }
    return this;
  }

  hr(width: number, char = '-'): this {
    return this.rawLine(char.repeat(width));
  }

  feed(lines = 3): this {
    this.bytes.push(0x1b, 0x64, Math.max(0, Math.min(10, lines))); // ESC d n
    return this;
  }

  cut(): this {
    this.bytes.push(0x1d, 0x56, 0x42, 0x00); // GS V 66 0 (partial cut with feed)
    return this;
  }

  openCashDrawer(): this {
    this.bytes.push(0x1b, 0x70, 0x00, 0x19, 0xfa); // ESC p 0 25 250
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

function getLineWidth(paperWidth: PrinterSettings['paperWidth']): number {
  return paperWidth === '58mm' ? 32 : 48;
}

export function buildReceiptEscPosBytes(params: {
  settings: StoreSettings;
  printer: PrinterSettings;
  sale?: Sale | null;
  service?: ServiceTransaction | null;
}): Uint8Array {
  const { settings, printer, sale, service } = params;
  const width = getLineWidth(printer.paperWidth);
  const copiesList = printer.copies === 2 ? [1, 2] : [1];
  const b = new EscPosBuilder();

  b.init();
  if (printer.openDrawer) {
    b.openCashDrawer();
  }

  copiesList.forEach((copyNo, copyIdx) => {
    if (printer.copies === 2) {
      b.align('center').bold(true);
      b.line(copyNo === 1 ? 'SALINAN 1 - KONSUMEN' : 'SALINAN 2 - ARSIP TOKO');
      b.bold(false);
    }

    // Header
    b.align('center').bold(true).size(printer.paperWidth !== '58mm');
    b.wrapped(settings.storeName, printer.paperWidth !== '58mm' ? Math.floor(width / 2) : width);
    b.size(false).bold(false);
    if (settings.address) b.wrapped(settings.address, width);
    if (settings.phone) b.line(`Telp: ${settings.phone}`);
    b.align('left').hr(width);

    if (sale) {
      b.rawLine(pairLine('No. Nota', sale.invoiceNo, width));
      b.rawLine(pairLine('Waktu', formatDateTime(sale.createdAt || new Date()), width));
      if (printer.showCashierName) {
        b.rawLine(pairLine('Kasir', sale.cashierName || '-', width));
      }
      if (printer.showCustomerName) {
        b.rawLine(pairLine('Pelanggan', sale.customerName || 'Umum', width));
      }
      b.hr(width);

      for (const item of sale.items) {
        b.bold(true).wrapped(item.name, width).bold(false);
        b.rawLine(
          pairLine(`${item.qty} x ${formatIDR(item.unitPrice)}`, formatIDR(item.subtotal), width),
        );
      }

      b.hr(width);
      b.rawLine(pairLine('Subtotal', formatIDR(sale.subtotal), width));
      if (sale.discount > 0) {
        b.rawLine(pairLine('Diskon', `-${formatIDR(sale.discount)}`, width));
      }
      b.bold(true).rawLine(pairLine('TOTAL', formatIDR(sale.total), width)).bold(false);
      b.hr(width);

      for (const p of sale.payments) {
        b.rawLine(pairLine(p.method.toUpperCase(), formatIDR(p.amount), width));
      }
      if (sale.cashReceived > 0) {
        b.rawLine(pairLine('Diterima Tunai', formatIDR(sale.cashReceived), width));
        b.bold(true).rawLine(pairLine('Kembalian', formatIDR(sale.changeAmount), width)).bold(false);
      }
    }

    if (service) {
      b.rawLine(pairLine('No. Trx', service.trxNo, width));
      b.rawLine(pairLine('Waktu', formatDateTime(service.createdAt || new Date()), width));
      if (printer.showCashierName) {
        b.rawLine(pairLine('Kasir', service.cashierName || '-', width));
      }
      b.rawLine(pairLine('Status', service.status.toUpperCase(), width));
      b.hr(width);

      b.bold(true).wrapped(SERVICE_TYPE_LABELS[service.serviceType], width).bold(false);
      b.rawLine(pairLine('Provider', service.provider, width));
      b.rawLine(pairLine('Tujuan/ID', service.destination, width));
      b.rawLine(pairLine('Ref', service.referenceNo, width));
      b.hr(width);

      b.rawLine(
        pairLine(
          service.serviceType === 'tarik_tunai' ? 'Nominal Pokok' : 'Nominal',
          formatIDR(service.principalAmount),
          width,
        ),
      );
      b.rawLine(pairLine('Biaya Layanan', formatIDR(service.serviceFee), width));
      b.hr(width);
      b.bold(true)
        .rawLine(
          pairLine(
            service.serviceType === 'tarik_tunai' ? 'TOTAL TRANSFER' : 'TOTAL BAYAR',
            formatIDR(service.totalCustomerPay),
            width,
          ),
        )
        .bold(false);
      if (service.serviceType === 'tarik_tunai') {
        b.wrapped(`Tunai diserahkan: ${formatIDR(service.principalAmount)}`, width);
      }
    }

    b.hr(width).align('center');
    if (settings.receiptFooter) {
      b.wrapped(settings.receiptFooter, width);
    }
    b.feed(copyIdx < copiesList.length - 1 ? 4 : 3);
    if (printer.autoCut) {
      b.cut();
    }
  });

  return b.build();
}

export function buildTestEscPosBytes(printer: PrinterSettings, storeName?: string): Uint8Array {
  const width = getLineWidth(printer.paperWidth);
  const b = new EscPosBuilder();
  b.init()
    .align('center')
    .bold(true)
    .wrapped(storeName || 'Konter SmartCell 3D', width)
    .bold(false)
    .line('TES CETAK PRINTER BLUETOOTH')
    .hr(width, '=')
    .align('left')
    .rawLine(pairLine('Printer', btState.deviceName || printer.printerName, width))
    .rawLine(pairLine('Kertas', printer.paperWidth === 'a4' ? '80mm' : printer.paperWidth, width))
    .rawLine(pairLine('Lebar Baris', `${width} karakter`, width))
    .rawLine(pairLine('Auto-Cut', printer.autoCut ? 'Aktif' : 'Nonaktif', width))
    .rawLine(pairLine('Waktu', formatDateTime(new Date()), width))
    .hr(width)
    .align('center')
    .line('Koneksi Bluetooth BERHASIL!')
    .line('Printer siap mencetak struk.')
    .feed(3);

  if (printer.autoCut) {
    b.cut();
  }
  return b.build();
}

export async function printReceiptBluetooth(params: {
  settings: StoreSettings;
  printer: PrinterSettings;
  sale?: Sale | null;
  service?: ServiceTransaction | null;
}): Promise<void> {
  const bytes = buildReceiptEscPosBytes(params);
  await sendEscPosBytes(bytes);
}

export async function printTestBluetooth(
  printer: PrinterSettings,
  storeName?: string,
): Promise<void> {
  const bytes = buildTestEscPosBytes(printer, storeName);
  await sendEscPosBytes(bytes);
}
