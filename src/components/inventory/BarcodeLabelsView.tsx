import { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Camera, Printer, RefreshCw } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatIDR } from '../../lib/format';
import { generateBarcodeValue } from '../../lib/inventoryUtils';
import type { Product, UserProfile } from '../../types';
import BarcodeScannerModal from '../BarcodeScannerModal';

interface BarcodeLabelsViewProps {
  profile: UserProfile;
  products: Product[];
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

function SvgBarcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement | null>(null);
  useEffect(() => {
    if (!ref.current || !value) return;
    try {
      JsBarcode(ref.current, value, {
        format: /^\d{13}$/.test(value) ? 'EAN13' : 'CODE128',
        lineColor: '#0f172a',
        width: 1.5,
        height: 36,
        displayValue: true,
        fontSize: 10,
        margin: 2,
      });
    } catch {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        lineColor: '#0f172a',
        width: 1.4,
        height: 36,
        displayValue: true,
        fontSize: 10,
        margin: 2,
      });
    }
  }, [value]);
  return <svg ref={ref} className="max-w-full h-auto mx-auto" />;
}

function QrPreview({ value }: { value: string }) {
  const [dataUrl, setDataUrl] = useState('');
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, { width: 84, margin: 1 })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [value]);
  if (!dataUrl) return null;
  return <img src={dataUrl} alt={`QR ${value}`} className="w-16 h-16 mx-auto" />;
}

export default function BarcodeLabelsView({
  profile,
  products,
  onToast,
}: BarcodeLabelsViewProps) {
  const isOwner = profile.role === 'owner';
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [labelSize, setLabelSize] = useState<'small' | 'medium' | 'large'>('medium');
  const [showQr, setShowQr] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanResult, setScanResult] = useState('');

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);
  const selectedProducts = useMemo(
    () =>
      selectedIds.length > 0
        ? activeProducts.filter((p) => selectedIds.includes(p.id))
        : activeProducts.slice(0, 6),
    [activeProducts, selectedIds],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const assignBarcode = async (p: Product) => {
    if (!isOwner) return;
    const code = generateBarcodeValue(p.sku);
    try {
      await updateDoc(doc(db, 'products', p.id), {
        barcode: code,
        updatedAt: serverTimestamp(),
      });
      onToast(`Barcode ${code} dibuat untuk ${p.name}.`, 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `products/${p.id}`);
    }
  };

  const sizeClass =
    labelSize === 'small' ? 'w-40 p-2' : labelSize === 'large' ? 'w-60 p-3.5' : 'w-48 p-2.5';

  const handleDetected = (code: string) => {
    setScanResult(code);
    const found = activeProducts.find(
      (p) => (p.barcode || '').toLowerCase() === code.toLowerCase() || p.sku.toLowerCase() === code.toLowerCase(),
    );
    if (found) {
      onToast(`Produk ditemukan: ${found.name} (${formatIDR(found.sellPrice)})`, 'success');
    } else {
      onToast(`Kode "${code}" tidak cocok dengan produk mana pun.`, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Barcode, QR Code & Cetak Label</h3>
          <p className="text-[11px] text-slate-500">
            Pilih produk untuk mencetak label satuan/massal, atau uji scanner kamera & USB.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select value={labelSize} onChange={(e) => setLabelSize(e.target.value as typeof labelSize)} className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white">
            <option value="small">Label Kecil (40×30mm)</option>
            <option value="medium">Label Standar (50×30mm)</option>
            <option value="large">Label Besar (60×40mm)</option>
          </select>
          <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={showQr} onChange={(e) => setShowQr(e.target.checked)} />
            QR Code
          </label>
          <button
            onClick={() => setScannerOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 font-medium hover:bg-slate-50 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" /> Tes Scanner
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" /> Cetak Label
          </button>
        </div>
      </div>

      {scanResult && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2 text-xs text-teal-900 no-print">
          Hasil scan terakhir: <span className="font-mono font-bold">{scanResult}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden no-print">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900">Pilih Produk ({selectedIds.length} dipilih)</span>
            <button onClick={() => setSelectedIds([])} className="text-teal-700 font-medium cursor-pointer">
              Reset
            </button>
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
            {activeProducts.map((p) => (
              <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50">
                <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(p.id)}
                    onChange={() => toggleSelect(p.id)}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{p.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {p.barcode || 'Belum ada barcode'} · {p.sku}
                    </div>
                  </div>
                </label>
                {isOwner && !p.barcode && (
                  <button
                    onClick={() => assignBarcode(p)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-200 text-teal-800 text-[10px] font-semibold whitespace-nowrap cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> Generate
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <div id="printable-area" className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-bold text-slate-900 mb-3 no-print">Pratinjau Label Siap Cetak</div>
          <div className="flex flex-wrap gap-3">
            {selectedProducts.map((p) => {
              const code = p.barcode || p.sku;
              return (
                <div key={p.id} className={`${sizeClass} rounded-lg border border-dashed border-slate-400 text-center bg-white space-y-1`}>
                  <div className="text-[11px] font-bold text-slate-900 leading-tight line-clamp-2">
                    {p.name}
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 tabular-nums">
                    {formatIDR(p.sellPrice)}
                  </div>
                  <SvgBarcode value={code} />
                  {showQr && <QrPreview value={code} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <BarcodeScannerModal open={scannerOpen} onDetected={handleDetected} onClose={() => setScannerOpen(false)} />
    </div>
  );
}
