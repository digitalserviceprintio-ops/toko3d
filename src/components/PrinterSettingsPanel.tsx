import { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import {
  loadPrinterSettings,
  savePrinterSettings,
  subscribePrinterSettings,
  type PrinterFontSize,
  type PrinterPaperWidth,
  type PrinterSettings,
} from '../lib/printerSettings';

interface PrinterSettingsPanelProps {
  compact?: boolean;
  onTestPrint?: () => void;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
}

export default function PrinterSettingsPanel({
  compact = false,
  onTestPrint,
  onToast,
}: PrinterSettingsPanelProps) {
  const [settings, setSettings] = useState<PrinterSettings>(() => loadPrinterSettings());

  useEffect(() => subscribePrinterSettings(setSettings), []);

  const update = (patch: Partial<PrinterSettings>) => {
    const next: PrinterSettings = { ...settings, ...patch };
    setSettings(next);
    savePrinterSettings(next);
  };

  return (
    <div className={compact ? 'space-y-3 text-xs' : 'space-y-4 text-xs'}>
      <div className={compact ? 'grid grid-cols-1 gap-2.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
        <div>
          <label className="block text-[11px] font-medium text-slate-600 mb-1">
            Nama Printer / Perangkat
          </label>
          <input
            value={settings.printerName}
            onChange={(e) => update({ printerName: e.target.value })}
            placeholder="Mis. Epson TM-T82, Thermal 58mm..."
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

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-[11px] text-slate-500">
          Tersimpan otomatis di perangkat kasir ini.
        </span>
        {onTestPrint && (
          <button
            type="button"
            onClick={onTestPrint}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-teal-700" />
            Tes Cetak
          </button>
        )}
      </div>
    </div>
  );
}
