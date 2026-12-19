export type PrinterPaperWidth = '58mm' | '80mm' | 'a4';
export type PrinterFontSize = 'sm' | 'md' | 'lg';
export type PrinterConnectionType = 'system' | 'bluetooth';

export interface PrinterSettings {
  printerName: string;
  connectionType: PrinterConnectionType;
  bluetoothDeviceName: string;
  paperWidth: PrinterPaperWidth;
  autoPrint: boolean;
  copies: 1 | 2;
  fontSize: PrinterFontSize;
  showCashierName: boolean;
  showCustomerName: boolean;
  autoCut: boolean;
  openDrawer: boolean;
}

const STORAGE_KEY = 'vs3d_printer_settings_v1';
const CHANGE_EVENT = 'vs3d-printer-settings-changed';

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  printerName: 'Thermal POS Printer',
  connectionType: 'system',
  bluetoothDeviceName: '',
  paperWidth: '80mm',
  autoPrint: true,
  copies: 1,
  fontSize: 'md',
  showCashierName: true,
  showCustomerName: true,
  autoCut: true,
  openDrawer: false,
};

export function loadPrinterSettings(): PrinterSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PRINTER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PrinterSettings>;
    return {
      printerName:
        typeof parsed.printerName === 'string' && parsed.printerName.trim()
          ? parsed.printerName.trim().slice(0, 60)
          : DEFAULT_PRINTER_SETTINGS.printerName,
      connectionType: parsed.connectionType === 'bluetooth' ? 'bluetooth' : 'system',
      bluetoothDeviceName:
        typeof parsed.bluetoothDeviceName === 'string'
          ? parsed.bluetoothDeviceName.trim().slice(0, 60)
          : '',
      paperWidth:
        parsed.paperWidth === '58mm' || parsed.paperWidth === '80mm' || parsed.paperWidth === 'a4'
          ? parsed.paperWidth
          : DEFAULT_PRINTER_SETTINGS.paperWidth,
      autoPrint: typeof parsed.autoPrint === 'boolean' ? parsed.autoPrint : true,
      copies: parsed.copies === 2 ? 2 : 1,
      fontSize:
        parsed.fontSize === 'sm' || parsed.fontSize === 'md' || parsed.fontSize === 'lg'
          ? parsed.fontSize
          : DEFAULT_PRINTER_SETTINGS.fontSize,
      showCashierName:
        typeof parsed.showCashierName === 'boolean' ? parsed.showCashierName : true,
      showCustomerName:
        typeof parsed.showCustomerName === 'boolean' ? parsed.showCustomerName : true,
      autoCut: typeof parsed.autoCut === 'boolean' ? parsed.autoCut : true,
      openDrawer: typeof parsed.openDrawer === 'boolean' ? parsed.openDrawer : false,
    };
  } catch {
    return DEFAULT_PRINTER_SETTINGS;
  }
}

export function savePrinterSettings(next: PrinterSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Ignore storage quota / privacy mode failures cleanly
  }
}

export function subscribePrinterSettings(listener: (next: PrinterSettings) => void): () => void {
  const handler = () => listener(loadPrinterSettings());
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
