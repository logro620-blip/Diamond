import React, { useState } from 'react';
import { Check, Copy, Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar';
  storeSlug?: string;
  storeName?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'header',
  storeSlug,
  storeName,
}) => {
  const { isInstallable, isInstalled, isInsideMainStandalone, isIOS, install } =
    usePWAInstall({ storeSlug });
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const isIsolatedStore = Boolean(storeSlug && storeSlug.trim().length > 0);
  const appDisplayName = isIsolatedStore ? storeName?.trim() || 'Toko Baru' : 'DIAMOND';

  if (isInstalled) {
    if (variant === 'sidebar') {
      return (
        <div className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg whitespace-nowrap">
          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          Aplikasi Sudah Terinstal
        </div>
      );
    }
    return null;
  }

  const getCleanInstallUrl = (): string => {
    if (typeof window === 'undefined') return '';
    if (isIsolatedStore && storeSlug) {
      return `${window.location.origin}/toko/${encodeURIComponent(storeSlug.trim())}`;
    }
    return window.location.origin;
  };

  const handleCopyInstallUrl = async () => {
    const targetUrl = getCleanInstallUrl();
    if (!targetUrl) return;
    let ok = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(targetUrl);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        const input = document.createElement('input');
        input.value = targetUrl;
        input.setAttribute('readonly', '');
        input.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(input);
        input.select();
        ok = document.execCommand('copy');
        document.body.removeChild(input);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2200);
    }
  };

  const handleClick = async () => {
    if (isInstallable && !isInsideMainStandalone) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuide(true);
  };

  const buttonLabel = isIsolatedStore ? 'Instal Toko' : 'Instal';

  return (
    <>
      {variant === 'sidebar' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          {isIsolatedStore ? `Instal ${appDisplayName}` : 'Download / Instal Aplikasi'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title={`Instal ${appDisplayName} ke layar utama HP`}
          className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          <span className="hidden sm:inline">{buttonLabel}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-red-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  Instal {appDisplayName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                aria-label="Tutup panduan instalasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInsideMainStandalone && isIsolatedStore ? (
              <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-950">
                  Halaman toko ini terbuka <strong>di dalam aplikasi utama DIAMOND</strong>. Agar terinstal sebagai aplikasi toko terpisah dan tidak membuka aplikasi utama:
                </div>
                <ol className="list-decimal list-inside space-y-1.5">
                  <li>
                    Ketuk tombol <strong>Salin Link Toko</strong> di bawah ini.
                  </li>
                  <li>
                    Buka aplikasi browser <strong>Chrome</strong> (Android) atau{' '}
                    <strong>Safari</strong> (iPhone), lalu tempel &amp; buka tautan tersebut.
                  </li>
                  <li>
                    Setelah terbuka di browser, ketuk tombol{' '}
                    <strong>Instal Toko</strong> atau menu{' '}
                    <strong>Tambahkan ke layar utama</strong>.
                  </li>
                </ol>
                <div className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] text-slate-600 break-all select-all">
                  {getCleanInstallUrl()}
                </div>
              </div>
            ) : isIOS ? (
              <div className="space-y-2 text-xs text-slate-700 leading-relaxed">
                <p className="font-medium text-slate-900">
                  Langkah untuk iPhone / iPad (Safari):
                </p>
                <ol className="list-decimal list-inside space-y-1.5">
                  <li>
                    Ketuk ikon <strong>Bagikan (Share)</strong> di bilah bawah Safari.
                  </li>
                  <li>
                    Gulir ke bawah lalu pilih{' '}
                    <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                  </li>
                  <li>
                    Ketuk <strong>Tambah (Add)</strong> untuk menyimpan ikon{' '}
                    <strong>{appDisplayName}</strong>.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-700 leading-relaxed">
                <p className="font-medium text-slate-900">
                  Langkah untuk Android (Chrome):
                </p>
                <ol className="list-decimal list-inside space-y-1.5">
                  <li>
                    Pastikan tautan toko ini dibuka langsung di{' '}
                    <strong>Chrome</strong> (jika masih di WhatsApp / dalam aplikasi lain, ketuk{' '}
                    <strong>⋮ → Buka di Chrome</strong>).
                  </li>
                  <li>
                    Ketuk menu <strong>⋮ (titik tiga)</strong> di pojok kanan atas Chrome.
                  </li>
                  <li>
                    Pilih <strong>Tambahkan ke layar utama</strong> atau{' '}
                    <strong>Instal aplikasi</strong>, lalu ketuk <strong>Instal</strong>.
                  </li>
                </ol>
              </div>
            )}

            <div className="flex items-center gap-2 pt-1">
              {isInsideMainStandalone && isIsolatedStore ? (
                <button
                  type="button"
                  onClick={() => void handleCopyInstallUrl()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  {copiedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Link Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Salin Link Toko
                    </>
                  )}
                </button>
              ) : (
                isInstallable && (
                  <button
                    type="button"
                    onClick={() => void install().then((ok) => ok && setShowGuide(false))}
                    className="flex-1 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                  >
                    Instal Sekarang
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex-1 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
