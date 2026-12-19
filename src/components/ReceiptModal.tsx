import { useEffect, useRef, useState } from 'react';
import { Bluetooth, BluetoothConnected, Printer, Settings2, X } from 'lucide-react';
import type { Sale, ServiceTransaction, StoreSettings } from '../types';
import { formatDateTime, formatIDR, SERVICE_TYPE_LABELS } from '../lib/format';
import {
  loadPrinterSettings,
  savePrinterSettings,
  subscribePrinterSettings,
  type PrinterSettings,
} from '../lib/printerSettings';
import {
  getBluetoothPrinterState,
  printReceiptBluetooth,
  subscribeBluetoothPrinterState,
  type BluetoothPrinterState,
} from '../lib/bluetoothPrinter';
import PrinterSettingsPanel from './PrinterSettingsPanel';

interface ReceiptModalProps {
  settings: StoreSettings;
  sale?: Sale | null;
  service?: ServiceTransaction | null;
  autoPrintOnOpen?: boolean;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
  onClose: () => void;
}

export default function ReceiptModal({
  settings,
  sale,
  service,
  autoPrintOnOpen = false,
  onToast,
  onClose,
}: ReceiptModalProps) {
  const [printer, setPrinter] = useState<PrinterSettings>(() => loadPrinterSettings());
  const [btState, setBtState] = useState<BluetoothPrinterState>(() => getBluetoothPrinterState());
  const [btBusy, setBtBusy] = useState(false);
  const [showPrinterSettings, setShowPrinterSettings] = useState(false);
  const [autoPrintPending, setAutoPrintPending] = useState(false);
  const autoPrintedKeyRef = useRef<string | null>(null);
  const printTimerRef = useRef<number | null>(null);

  useEffect(() => subscribePrinterSettings(setPrinter), []);
  useEffect(() => subscribeBluetoothPrinterState(setBtState), []);

  const receiptKey = sale?.id || service?.id || null;

  const handlePrintBluetooth = async () => {
    if (!sale && !service) return;
    setBtBusy(true);
    try {
      await printReceiptBluetooth({ settings, printer, sale, service });
      const latestBt = getBluetoothPrinterState();
      if (latestBt.deviceName && latestBt.deviceName !== printer.bluetoothDeviceName) {
        const next: PrinterSettings = {
          ...printer,
          connectionType: 'bluetooth',
          bluetoothDeviceName: latestBt.deviceName,
          printerName: latestBt.deviceName,
        };
        setPrinter(next);
        savePrinterSettings(next);
      }
      onToast?.(
        `Struk berhasil dicetak ke printer Bluetooth${latestBt.deviceName ? ` (${latestBt.deviceName})` : ''}.`,
        'success',
      );
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Gagal mencetak struk via Bluetooth.',
        'error',
      );
    } finally {
      setBtBusy(false);
    }
  };

  useEffect(() => {
    if (!receiptKey) {
      autoPrintedKeyRef.current = null;
      setAutoPrintPending(false);
      setShowPrinterSettings(false);
      if (printTimerRef.current) {
        window.clearTimeout(printTimerRef.current);
        printTimerRef.current = null;
      }
      return;
    }

    if (
      autoPrintOnOpen &&
      printer.autoPrint &&
      autoPrintedKeyRef.current !== receiptKey
    ) {
      autoPrintedKeyRef.current = receiptKey;
      setAutoPrintPending(true);
      printTimerRef.current = window.setTimeout(() => {
        setAutoPrintPending(false);
        printTimerRef.current = null;
        if (printer.connectionType === 'bluetooth') {
          if (getBluetoothPrinterState().connected) {
            void printReceiptBluetooth({ settings, printer, sale, service })
              .then(() => {
                onToast?.('Struk otomatis dicetak ke printer Bluetooth.', 'success');
              })
              .catch((err) => {
                onToast?.(
                  err instanceof Error ? err.message : 'Gagal cetak otomatis Bluetooth.',
                  'error',
                );
              });
          } else {
            onToast?.(
              'Printer Bluetooth belum terhubung. Klik "Cetak BT" untuk menghubungkan & mencetak.',
              'error',
            );
          }
        } else {
          window.print();
        }
      }, 650);
    }

    return () => {
      if (printTimerRef.current) {
        window.clearTimeout(printTimerRef.current);
        printTimerRef.current = null;
      }
    };
  }, [receiptKey, autoPrintOnOpen, printer.autoPrint, printer.connectionType]);

  const cancelAutoPrint = () => {
    if (printTimerRef.current) {
      window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    setAutoPrintPending(false);
  };

  if (!sale && !service) return null;

  const widthPrintClass =
    printer.paperWidth === '58mm'
      ? 'print-58mm'
      : printer.paperWidth === 'a4'
        ? 'print-a4'
        : 'print-80mm';

  const previewFontClass =
    printer.fontSize === 'sm'
      ? 'text-[10px]'
      : printer.fontSize === 'lg'
        ? 'text-[12px]'
        : 'text-[11px]';

  const copiesList = printer.copies === 2 ? [1, 2] : [1];

  const renderReceiptBody = (copyNo: number) => (
    <div
      key={copyNo}
      className={copyNo === 1 && printer.copies === 2 ? 'print-copy-break pb-5 mb-5 border-b-2 border-dashed border-slate-300' : ''}
    >
      {printer.copies === 2 && (
        <div className="text-center text-[9px] font-bold tracking-widest uppercase text-slate-500 mb-2">
          {copyNo === 1 ? 'Salinan 1 · Konsumen' : 'Salinan 2 · Arsip Toko'}
        </div>
      )}

      <div className="text-center border-b border-dashed border-slate-400 pb-3 mb-3">
        <div className="text-sm font-bold tracking-tight">{settings.storeName}</div>
        <div className="text-[10px] text-slate-600 mt-0.5">{settings.address}</div>
        <div className="text-[10px] text-slate-600">Telp: {settings.phone}</div>
      </div>

      {sale && (
        <>
          <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-2 mb-2 text-[10px]">
            <div className="flex justify-between"><span>No. Nota</span><span>{sale.invoiceNo}</span></div>
            <div className="flex justify-between"><span>Waktu</span><span>{formatDateTime(sale.createdAt || new Date())}</span></div>
            {printer.showCashierName && (
              <div className="flex justify-between"><span>Kasir</span><span>{sale.cashierName}</span></div>
            )}
            {printer.showCustomerName && (
              <div className="flex justify-between"><span>Pelanggan</span><span>{sale.customerName}</span></div>
            )}
          </div>

          <div className="space-y-1.5 border-b border-dashed border-slate-400 pb-2 mb-2">
            {sale.items.map((item, idx) => (
              <div key={idx}>
                <div className="font-semibold">{item.name}</div>
                <div className="flex justify-between text-[10px] tabular-nums">
                  <span>{item.qty} x {formatIDR(item.unitPrice)}</span>
                  <span>{formatIDR(item.subtotal)}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-1 border-b border-dashed border-slate-400 pb-2 mb-2 tabular-nums">
            <div className="flex justify-between"><span>Subtotal</span><span>{formatIDR(sale.subtotal)}</span></div>
            {sale.discount > 0 && (
              <div className="flex justify-between"><span>Diskon</span><span>-{formatIDR(sale.discount)}</span></div>
            )}
            <div className="flex justify-between font-bold text-xs pt-1">
              <span>TOTAL</span><span>{formatIDR(sale.total)}</span>
            </div>
          </div>

          <div className="space-y-0.5 text-[10px] tabular-nums">
            {sale.payments.map((p, idx) => (
              <div key={idx} className="flex justify-between">
                <span className="uppercase">{p.method}</span>
                <span>{formatIDR(p.amount)}</span>
              </div>
            ))}
            {sale.cashReceived > 0 && (
              <>
                <div className="flex justify-between pt-1"><span>Diterima Tunai</span><span>{formatIDR(sale.cashReceived)}</span></div>
                <div className="flex justify-between font-bold"><span>Kembalian</span><span>{formatIDR(sale.changeAmount)}</span></div>
              </>
            )}
          </div>
        </>
      )}

      {service && (
        <>
          <div className="space-y-0.5 border-b border-dashed border-slate-400 pb-2 mb-2 text-[10px]">
            <div className="flex justify-between"><span>No. Transaksi</span><span>{service.trxNo}</span></div>
            <div className="flex justify-between"><span>Mode</span><span>MANUAL</span></div>
            <div className="flex justify-between"><span>Waktu</span><span>{formatDateTime(service.createdAt || new Date())}</span></div>
            {printer.showCashierName && (
              <div className="flex justify-between"><span>Kasir</span><span>{service.cashierName}</span></div>
            )}
            <div className="flex justify-between"><span>Status</span><span className="uppercase font-semibold">{service.status}</span></div>
          </div>

          <div className="space-y-1 border-b border-dashed border-slate-400 pb-2 mb-2">
            <div className="font-semibold">{SERVICE_TYPE_LABELS[service.serviceType]}</div>
            <div className="flex justify-between text-[10px]"><span>Provider / Bank</span><span>{service.provider}</span></div>
            <div className="flex justify-between text-[10px]"><span>Tujuan / ID</span><span>{service.destination}</span></div>
            <div className="flex justify-between text-[10px]"><span>No. Referensi</span><span>{service.referenceNo}</span></div>
          </div>

          <div className="space-y-1 tabular-nums">
            <div className="flex justify-between">
              <span>{service.serviceType === 'tarik_tunai' ? 'Nominal Pokok' : 'Nominal'}</span>
              <span>{formatIDR(service.principalAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span>Biaya Layanan</span>
              <span>{formatIDR(service.serviceFee)}</span>
            </div>
            <div className="flex justify-between font-bold text-xs border-t border-dashed border-slate-400 pt-1.5 mt-1">
              <span>{service.serviceType === 'tarik_tunai' ? 'TOTAL TRANSFER' : 'TOTAL BAYAR'}</span>
              <span>{formatIDR(service.totalCustomerPay)}</span>
            </div>
            {service.serviceType === 'tarik_tunai' && (
              <div className="text-[10px] text-slate-600 pt-1">
                Tunai diserahkan ke pelanggan: {formatIDR(service.principalAmount)}
              </div>
            )}
          </div>
        </>
      )}

      <div className="text-center border-t border-dashed border-slate-400 pt-3 mt-4 text-[10px] text-slate-600">
        {settings.receiptFooter}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 no-print shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {sale ? `Nota ${sale.invoiceNo}` : `Bukti Layanan ${service?.trxNo}`}
            </h3>
            <p className="text-[10px] text-slate-500 truncate">
              {printer.connectionType === 'bluetooth'
                ? btState.connected
                  ? `BT: ${btState.deviceName}`
                  : 'BT: Belum terhubung'
                : printer.printerName}{' '}
              · {printer.paperWidth === 'a4' ? 'A4' : printer.paperWidth} · {printer.copies} lbr
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowPrinterSettings((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                showPrinterSettings
                  ? 'border-teal-700 bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Setting Printer</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              aria-label="Tutup"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {autoPrintPending && (
          <div className="px-4 py-2 bg-teal-50 border-b border-teal-200 flex items-center justify-between gap-2 text-xs text-teal-900 no-print shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Printer className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="truncate font-medium">
                Mencetak struk otomatis ke {printer.printerName}...
              </span>
            </div>
            <button
              type="button"
              onClick={cancelAutoPrint}
              className="px-2 py-1 rounded border border-teal-300 bg-white text-[11px] font-semibold text-teal-800 hover:bg-teal-100 shrink-0 cursor-pointer"
            >
              Batalkan Cetak
            </button>
          </div>
        )}

        {showPrinterSettings && (
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 max-h-[48vh] overflow-y-auto no-print shrink-0">
            <PrinterSettingsPanel
              compact
              storeName={settings.storeName}
              onTestPrint={() => window.print()}
              onToast={onToast}
            />
          </div>
        )}

        <div
          id="printable-area"
          className={`print-receipt ${widthPrintClass} ${previewFontClass} p-5 font-mono leading-relaxed text-slate-900 bg-white flex-1 overflow-y-auto`}
        >
          {copiesList.map((copyNo) => renderReceiptBody(copyNo))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 bg-slate-50 no-print shrink-0">
          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
            {btState.connected ? (
              <>
                <BluetoothConnected className="w-3.5 h-3.5 text-teal-700" />
                <span className="text-teal-800 font-semibold truncate max-w-[140px]">
                  {btState.deviceName}
                </span>
              </>
            ) : (
              <span>{printer.autoPrint ? 'Otomatis: Aktif' : 'Otomatis: Manual'}</span>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={btBusy}
              onClick={handlePrintBluetooth}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer disabled:opacity-55 whitespace-nowrap ${
                printer.connectionType === 'bluetooth'
                  ? 'bg-teal-700 border-teal-700 text-white hover:bg-teal-800'
                  : 'bg-white border-teal-200 text-teal-800 hover:bg-teal-50'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5" />
              <span>{btBusy ? 'Mencetak...' : 'Cetak BT'}</span>
            </button>
            <button
              onClick={() => window.print()}
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap ${
                printer.connectionType === 'bluetooth'
                  ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  : 'bg-teal-700 text-white hover:bg-teal-800'
              }`}
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Cetak / PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
