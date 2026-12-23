import { useState } from 'react';
import { Download, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
  compact?: boolean;
  onToast?: (msg: string, type?: 'success' | 'error') => void;
}

export default function PWAInstallButton({
  variant = 'header',
  compact = false,
  onToast,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);

  // Suppress completely when already running as an installed standalone PWA
  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        onToast?.('Aplikasi berhasil dipasang ke perangkat Anda.', 'success');
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={handleClick}
          title="Instal Aplikasi (PWA)"
          aria-label="Instal Aplikasi (PWA)"
          className={`w-full flex items-center justify-center rounded-lg border border-teal-200 bg-white text-xs font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer ${
            compact ? 'p-2' : 'gap-2 px-3 py-1.5'
          }`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          {!compact && <span className="truncate">Instal Aplikasi (PWA)</span>}
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          className="inline-flex h-8 items-center justify-center gap-1.5 px-2.5 rounded-full border border-white/75 bg-white/75 text-xs font-semibold text-slate-700 hover:bg-white hover:shadow-xs whitespace-nowrap transition-all cursor-pointer"
          aria-label="Instal aplikasi ke perangkat"
          title="Instal aplikasi (Web / Android / iOS)"
        >
          <Download className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          <span className="sm:hidden">Instal</span>
          <span className="hidden xl:inline">Instal App</span>
        </button>
      )}

      {guideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGuideOpen(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 id="pwa-guide-title" className="text-sm font-bold text-slate-900 truncate">
                    Instal Aplikasi SmartCell 3D
                  </h2>
                  <p className="text-[11px] text-slate-500 truncate">
                    Pasang di layar utama Web, Android, atau iOS
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer shrink-0"
                aria-label="Tutup panduan instalasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700">
              {isIOS ? (
                <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-teal-900">
                    <Share className="w-4 h-4 shrink-0" />
                    <span>iPhone / iPad (Safari)</span>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-teal-900/90 leading-relaxed">
                    <li>Ketuk ikon <strong>Bagikan (Share)</strong> di bilah bawah Safari.</li>
                    <li>Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama</strong>.</li>
                    <li>Ketuk <strong>Tambah</strong> untuk selesai memasang.</li>
                  </ol>
                </div>
              ) : (
                <>
                  <div
                    className={`rounded-xl border p-3.5 space-y-1.5 ${
                      isAndroid
                        ? 'border-teal-200 bg-teal-50/70 text-teal-950'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <Smartphone className="w-4 h-4 text-teal-700 shrink-0" />
                      <span>Android (Chrome / Edge)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                      <li>Ketuk ikon menu <strong>⋮</strong> di pojok kanan atas browser.</li>
                      <li>
                        Pilih <strong>Instal aplikasi</strong> atau{' '}
                        <strong>Tambahkan ke layar utama</strong>.
                      </li>
                      <li>Konfirmasi <strong>Instal</strong> agar ikon muncul di home screen.</li>
                    </ol>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                    <div className="flex items-center gap-2 font-bold text-slate-900">
                      <Monitor className="w-4 h-4 text-teal-700 shrink-0" />
                      <span>Desktop (Chrome / Edge)</span>
                    </div>
                    <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                      <li>
                        Klik ikon <strong>Instal (komputer dengan panah)</strong> di sisi kanan
                        bilah alamat URL.
                      </li>
                      <li>
                        Atau buka menu <strong>⋮</strong> → <strong>Simpan dan bagikan</strong> →{' '}
                        <strong>Instal halaman sebagai aplikasi</strong>.
                      </li>
                    </ol>
                  </div>
                </>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Kalau halaman ini dibuka dari jendela pratinjau, buka alamat aplikasinya di tab baru Chrome atau Edge supaya tombol instal muncul.
              </p>

              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="w-full py-2.5 px-4 rounded-xl bg-teal-700 text-white text-xs font-bold hover:bg-teal-800 cursor-pointer"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
