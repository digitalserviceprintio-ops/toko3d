import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, Keyboard, X } from 'lucide-react';

interface BarcodeScannerModalProps {
  open: boolean;
  onDetected: (code: string) => void;
  onClose: () => void;
}

export default function BarcodeScannerModal({ open, onDetected, onClose }: BarcodeScannerModalProps) {
  const [mode, setMode] = useState<'camera' | 'usb'>('camera');
  const [manualCode, setManualCode] = useState('');
  const [camError, setCamError] = useState('');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  onDetectedRef.current = onDetected;
  onCloseRef.current = onClose;
  const regionId = 'vs3d-barcode-reader';

  useEffect(() => {
    if (!open || mode !== 'camera') return;
    setCamError('');
    const scanner = new Html5Qrcode(regionId);
    scannerRef.current = scanner;
    let cancelled = false;
    let isStarted = false;

    const safeStopAndClear = () => {
      try {
        if (scanner.isScanning) {
          Promise.resolve(scanner.stop())
            .then(() => {
              try {
                scanner.clear();
              } catch {
                // ignore clear error
              }
            })
            .catch(() => {
              // ignore async stop error
            });
        } else {
          try {
            scanner.clear();
          } catch {
            // ignore clear error
          }
        }
      } catch {
        // ignore synchronous stop error when scanner is not running or paused
      }
    };

    scanner
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 140 } },
        (decodedText) => {
          if (cancelled) return;
          const clean = decodedText.trim();
          if (clean) {
            cancelled = true;
            safeStopAndClear();
            onDetectedRef.current(clean);
            onCloseRef.current();
          }
        },
        () => {
          // ignore per-frame miss
        },
      )
      .then(() => {
        isStarted = true;
        if (cancelled) {
          safeStopAndClear();
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setCamError(
            err instanceof Error
              ? `Kamera tidak dapat dibuka: ${err.message}. Gunakan tab Scanner USB / Input Manual.`
              : 'Kamera tidak tersedia pada perangkat ini.',
          );
        }
      });

    return () => {
      cancelled = true;
      if (isStarted || scanner.isScanning) {
        safeStopAndClear();
      } else {
        try {
          scanner.clear();
        } catch {
          // ignore if DOM already detached
        }
      }
      scannerRef.current = null;
    };
  }, [open, mode]);

  useEffect(() => {
    if (open && mode === 'usb') {
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open, mode]);

  if (!open) return null;

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = manualCode.trim();
    if (!clean) return;
    onDetected(clean);
    setManualCode('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xl">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Scan Barcode / QR Produk</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex gap-2 text-xs">
            <button
              onClick={() => setMode('camera')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-medium cursor-pointer ${
                mode === 'camera' ? 'bg-teal-700 text-white' : 'border border-slate-200 text-slate-700'
              }`}
            >
              <Camera className="w-3.5 h-3.5" /> Kamera
            </button>
            <button
              onClick={() => setMode('usb')}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg font-medium cursor-pointer ${
                mode === 'usb' ? 'bg-teal-700 text-white' : 'border border-slate-200 text-slate-700'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" /> Scanner USB / Manual
            </button>
          </div>

          {mode === 'camera' ? (
            <div className="space-y-2">
              <div id={regionId} className="w-full min-h-[240px] rounded-xl overflow-hidden bg-slate-900" />
              {camError && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  {camError}
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleManualSubmit} className="space-y-3">
              <p className="text-xs text-slate-600">
                Arahkan kursor ke kolom di bawah lalu tembak barcode dengan scanner USB, atau ketik kode SKU/barcode manual.
              </p>
              <input
                ref={inputRef}
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Scan atau ketik kode..."
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-teal-600/30"
              />
              <button
                type="submit"
                className="w-full py-2.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
              >
                Cari Produk
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
