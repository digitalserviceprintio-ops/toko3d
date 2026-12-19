import { useEffect, useState } from 'react';
import { Bluetooth, BluetoothConnected, BluetoothOff, Printer } from 'lucide-react';
import {
  loadPrinterSettings,
  savePrinterSettings,
  subscribePrinterSettings,
  type PrinterConnectionType,
  type PrinterFontSize,
  type PrinterPaperWidth,
  type PrinterSettings,
} from '../lib/printerSettings';
import {
  connectBluetoothPrinter,
  disconnectBluetoothPrinter,
  getBluetoothPrinterState,
  isWebBluetoothSupported,
  printTestBluetooth,
  subscribeBluetoothPrinterState,
  type BluetoothPrinterState,
} from '../lib/bluetoothPrinter';

interface PrinterSettingsPanelProps {
  compact?: boolean;
  storeName?: string;
  onTestPrint?: () => void;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
}

export default function PrinterSettingsPanel({
  compact = false,
  storeName,
  onTestPrint,
  onToast,
}: PrinterSettingsPanelProps) {
  const [settings, setSettings] = useState<PrinterSettings>(() => loadPrinterSettings());
  const [btState, setBtState] = useState<BluetoothPrinterState>(() => getBluetoothPrinterState());
  const [btTestBusy, setBtTestBusy] = useState(false);

  const btSupported = isWebBluetoothSupported();

  useEffect(() => subscribePrinterSettings(setSettings), []);
  useEffect(() => subscribeBluetoothPrinterState(setBtState), []);

  const update = (patch: Partial<PrinterSettings>) => {
    const next: PrinterSettings = { ...settings, ...patch };
    setSettings(next);
    savePrinterSettings(next);
  };

  const handleConnectBt = async () => {
    try {
      const state = await connectBluetoothPrinter();
      update({
        connectionType: 'bluetooth',
        bluetoothDeviceName: state.deviceName,
        printerName: state.deviceName || settings.printerName,
      });
      onToast?.(`Terhubung ke printer Bluetooth: ${state.deviceName}`, 'success');
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Gagal menghubungkan printer Bluetooth.',
        'error',
      );
    }
  };

  const handleDisconnectBt = () => {
    disconnectBluetoothPrinter();
    onToast?.('Koneksi printer Bluetooth diputuskan.', 'success');
  };

  const handleTestBt = async () => {
    setBtTestBusy(true);
    try {
      await printTestBluetooth(settings, storeName);
      onToast?.('Tes cetak Bluetooth berhasil dikirim ke printer.', 'success');
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Gagal mencetak tes ke printer Bluetooth.',
        'error',
      );
    } finally {
      setBtTestBusy(false);
    }
  };

  return (
    <div className={compact ? 'space-y-3 text-xs' : 'space-y-4 text-xs'}>
      {/* Connection Method */}
      <div>
        <label className="block text-[11px] font-medium text-slate-600 mb-1">
          Metode Koneksi Printer
        </label>
        <div className="grid grid-cols-2 gap-1.5">
          {([
            { id: 'system', label: 'Printer Sistem / PDF', icon: Printer },
            { id: 'bluetooth', label: 'Bluetooth Thermal', icon: Bluetooth },
          ] as { id: PrinterConnectionType; label: string; icon: typeof Printer }[]).map((opt) => {
            const Icon = opt.icon;
            const active = settings.connectionType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => update({ connectionType: opt.id })}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bluetooth Pairing Card */}
      {settings.connectionType === 'bluetooth' && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {btState.connected ? (
                <BluetoothConnected className="w-4 h-4 text-teal-700 shrink-0" />
              ) : (
                <BluetoothOff className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate">
                  {btState.connected
                    ? `Terhubung: ${btState.deviceName}`
                    : btState.connecting
                      ? 'Menghubungkan ke printer...'
                      : 'Belum terhubung'}
                </div>
                <div className="text-[10px] text-slate-600 truncate">
                  {btState.connected
                    ? 'Siap mencetak struk thermal ESC/POS'
                    : settings.bluetoothDeviceName
                      ? `Terakhir: ${settings.bluetoothDeviceName}`
                      : 'Pilih printer thermal BLE 58mm / 80mm'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {btState.connected ? (
                <>
                  <button
                    type="button"
                    disabled={btTestBusy}
                    onClick={handleTestBt}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 disabled:opacity-55 cursor-pointer"
                  >
                    <Printer className="w-3 h-3" />
                    {btTestBusy ? 'Mencetak...' : 'Tes BT'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectBt}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Putuskan
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={btState.connecting}
                  onClick={handleConnectBt}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 disabled:opacity-55 cursor-pointer"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  {btState.connecting ? 'Memindai...' : 'Hubungkan Printer BT'}
                </button>
              )}
            </div>
          </div>

          {!btSupported && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
              Browser ini tidak mendukung Web Bluetooth. Gunakan <strong>Chrome / Edge</strong> di
              Android atau Desktop (HTTPS), atau beralih ke <strong>Printer Sistem / PDF</strong>.
            </p>
          )}

          {btState.error && (
            <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 leading-relaxed">
              {btState.error}
            </p>
          )}

          <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1 border-t border-teal-200/70">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoCut}
                onChange={(e) => update({ autoCut: e.target.checked })}
                className="rounded border-slate-300 text-teal-700"
              />
              <span className="text-[11px] text-slate-700">Potong kertas otomatis (auto-cut)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.openDrawer}
                onChange={(e) => update({ openDrawer: e.target.checked })}
                className="rounded border-slate-300 text-teal-700"
              />
              <span className="text-[11px] text-slate-700">Buka laci kasir otomatis</span>
            </label>
          </div>
        </div>
      )}

      <div className={compact ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Nama Printer / Perangkat
          </label>
          <input
            value={settings.printerName}
            onChange={(e) => update({ printerName: e.target.value })}
            placeholder="Mis. RPP02N, Eppos 58mm, Epson TM-T82..."
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Ukuran Kertas Struk
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {(['58mm', '80mm', 'a4'] as PrinterPaperWidth[]).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => update({ paperWidth: w })}
                className={`py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                  settings.paperWidth === w
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {w === 'a4' ? 'A4' : w}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Jumlah Salinan Cetak
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {([1, 2] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => update({ copies: c })}
                className={`py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  settings.copies === c
                    ? 'border-teal-700 bg-teal-50 text-teal-800 font-semibold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {c === 1 ? '1 Lembar (Konsumen)' : '2 Lembar (+Arsip)'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Ukuran Teks Struk
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {([
              { id: 'sm', label: 'Kecil' },
              { id: 'md', label: 'Normal' },
              { id: 'lg', label: 'Besar' },
            ] as { id: PrinterFontSize; label: string }[]).map((fs) => (
              <button
                key={fs.id}
                type="button"
                onClick={() => update({ fontSize: fs.id })}
                className={`py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  settings.fontSize === fs.id
                    ? 'border-teal-700 bg-teal-50 text-teal-800 font-semibold'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {fs.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-2 pt-2 border-t border-slate-100">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={settings.autoPrint}
            onChange={(e) => {
              update({ autoPrint: e.target.checked });
              onToast?.(
                e.target.checked
                  ? 'Cetak struk otomatis diaktifkan.'
                  : 'Cetak struk otomatis dinonaktifkan.',
                'success',
              );
            }}
            className="rounded border-slate-300 text-teal-700"
          />
          <span className="font-medium text-slate-800">
            Cetak struk otomatis setelah pembayaran selesai
          </span>
        </label>

        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.showCashierName}
              onChange={(e) => update({ showCashierName: e.target.checked })}
              className="rounded border-slate-300 text-teal-700"
            />
            <span className="text-slate-700">Tampilkan nama kasir</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.showCustomerName}
              onChange={(e) => update({ showCustomerName: e.target.checked })}
              className="rounded border-slate-300 text-teal-700"
            />
            <span className="text-slate-700">Tampilkan nama konsumen</span>
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-slate-500">
          Tersimpan otomatis di perangkat kasir ini.
        </span>
        {onTestPrint && (
          <button
            type="button"
            onClick={settings.connectionType === 'bluetooth' ? handleTestBt : onTestPrint}
            disabled={settings.connectionType === 'bluetooth' && btTestBusy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-55 cursor-pointer"
          >
            {settings.connectionType === 'bluetooth' ? (
              <Bluetooth className="w-3.5 h-3.5 text-teal-700" />
            ) : (
              <Printer className="w-3.5 h-3.5 text-teal-700" />
            )}
            {settings.connectionType === 'bluetooth'
              ? btTestBusy
                ? 'Mencetak...'
                : 'Tes Cetak Bluetooth'
              : 'Tes Cetak'}
          </button>
        )}
      </div>
    </div>
  );
}
