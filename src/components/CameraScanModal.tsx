import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Plus,
  RefreshCw,
  ScanLine,
  Smartphone,
  Sparkles,
  Trash2,
  VideoOff,
  X,
  Zap,
} from 'lucide-react';
import { ItemCodeConfig, LedgerRow, MemberProfile } from '../types/ledger';
import { formatRupiah } from '../data/initialData';

export interface ScannedRowDraft {
  id: string;
  rowNo: number;
  quantities: Record<string, number>;
  bayar: number;
}

export type ScanSpeedMode = 'fast' | 'accurate';

interface ApiScanResponse {
  summaryNote?: string;
  elapsedMs?: number;
  rows?: Array<{
    rowNo: number;
    matchedName?: string;
    quantities: Array<{ code: string; qty: number }>;
    bayar?: number;
  }>;
  error?: string;
}

interface CameraScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  sheetRows: LedgerRow[];
  cloudSyncNotice?: string | null;
  onApply: (
    entries: Array<{
      rowNo: number;
      quantities: Record<string, number>;
      bayar?: number;
    }>,
    mode: 'add' | 'replace'
  ) => void;
}

function getCompressionPreset(mode: ScanSpeedMode): {
  maxDimension: number;
  quality: number;
} {
  return mode === 'fast'
    ? { maxDimension: 1600, quality: 0.84 }
    : { maxDimension: 2048, quality: 0.9 };
}

function compressImageElementToJpeg(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  mode: ScanSpeedMode
): { dataUrl: string; base64: string; mimeType: 'image/jpeg' } {
  const { maxDimension, quality } = getCompressionPreset(mode);
  const longest = Math.max(srcWidth, srcHeight, 1);
  const scale = longest > maxDimension ? maxDimension / longest : 1;
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Perangkat tidak mendukung pemrosesan gambar.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  if (!base64 || base64.length < 32) {
    throw new Error('Hasil kompresi gambar kosong. Coba ambil ulang foto.');
  }
  return { dataUrl, base64, mimeType: 'image/jpeg' };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal mendekode gambar.'));
    img.src = src;
  });
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Gagal membaca file gambar.'));
      }
    };
    reader.onerror = () => reject(new Error('File foto tidak dapat dibaca.'));
    reader.readAsDataURL(file);
  });
}

async function readFileAsCompressedJpeg(
  file: File,
  mode: ScanSpeedMode
): Promise<{ dataUrl: string; base64: string; mimeType: 'image/jpeg' }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        return compressImageElementToJpeg(
          bitmap,
          bitmap.width,
          bitmap.height,
          mode
        );
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    return compressImageElementToJpeg(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      mode
    );
  } catch {
    const dataUrl = await readBlobAsDataUrl(file);
    const img = await loadImageElement(dataUrl);
    return compressImageElementToJpeg(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      mode
    );
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const CameraScanModal: React.FC<CameraScanModalProps> = ({
  isOpen,
  onClose,
  itemConfigs,
  members,
  sheetRows,
  cloudSyncNotice,
  onApply,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [capturedImage, setCapturedImage] = useState<{
    dataUrl: string;
    base64: string;
    mimeType: 'image/jpeg';
  } | null>(null);

  const [scanSpeedMode, setScanSpeedMode] = useState<ScanSpeedMode>('fast');
  const [autoScanEnabled, setAutoScanEnabled] = useState<boolean>(true);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [summaryNote, setSummaryNote] = useState<string | null>(null);
  const [lastElapsedMs, setLastElapsedMs] = useState<number | null>(null);
  const [draftRows, setDraftRows] = useState<ScannedRowDraft[]>([]);
  const [hasScannedOnce, setHasScannedOnce] = useState(false);
  const [applyMode, setApplyMode] = useState<'add' | 'replace'>('add');

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setIsStartingCamera(false);
  }, []);

  const resetModalState = useCallback(() => {
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
      scanAbortRef.current = null;
    }
    stopCameraStream();
    setCameraError(null);
    setCapturedImage(null);
    setIsScanning(false);
    setScanError(null);
    setSummaryNote(null);
    setLastElapsedMs(null);
    setDraftRows([]);
    setHasScannedOnce(false);
    setApplyMode('add');
  }, [stopCameraStream]);

  useEffect(() => {
    if (!isOpen) {
      resetModalState();
    }
    return () => {
      if (scanAbortRef.current) {
        scanAbortRef.current.abort();
        scanAbortRef.current = null;
      }
      stopCameraStream();
    };
  }, [isOpen, resetModalState, stopCameraStream]);

  useEffect(() => {
    if (isCameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {
        // Auto-play may require muted/playsInline (already set)
      });
    }
  }, [isCameraActive]);

  const memberNameByRow = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of members) {
      map.set(m.rowNo, m.name);
    }
    return map;
  }, [members]);

  const availableRowNos = useMemo(() => {
    const set = new Set<number>();
    for (const r of sheetRows) set.add(r.rowNo);
    for (const m of members) set.add(m.rowNo);
    for (const d of draftRows) {
      if (Number.isFinite(d.rowNo) && d.rowNo >= 1) {
        set.add(Math.round(d.rowNo));
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [sheetRows, members, draftRows]);

  if (!isOpen) return null;

  const handleStartLiveCamera = async () => {
    setCameraError(null);
    setScanError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Kamera langsung tidak tersedia di browser ini. Gunakan tombol "Kamera HP" atau "Pilih Galeri".'
      );
      return;
    }

    setIsStartingCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCapturedImage(null);
      setIsCameraActive(true);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Izin kamera ditolak. Aktifkan izin kamera atau gunakan tombol "Kamera HP" / "Pilih Galeri".'
          : 'Kamera tidak dapat dibuka langsung. Gunakan tombol "Kamera HP" atau "Pilih Galeri".';
      setCameraError(msg);
      stopCameraStream();
    } finally {
      setIsStartingCamera(false);
    }
  };

  const scanImagePayload = async (
    imagePayload: { base64: string; mimeType: 'image/jpeg' },
    mode: ScanSpeedMode
  ) => {
    if (scanAbortRef.current) {
      scanAbortRef.current.abort();
    }
    const controller = new AbortController();
    scanAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 55000);

    setIsScanning(true);
    setScanError(null);
    const clientStart = performance.now();

    try {
      const res = await fetch('/api/scan-stmjic', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          scanMode: mode,
          itemCodes: itemConfigs.map((c) => ({ code: c.code, label: c.label })),
          members: availableRowNos.map((rowNo) => ({
            rowNo,
            name: memberNameByRow.get(rowNo) ?? '',
          })),
        }),
      });

      const rawText = await res.text();
      let data: ApiScanResponse = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText) as ApiScanResponse;
        } catch {
          data = {};
        }
      }

      if (!res.ok) {
        if (data.error) {
          throw new Error(data.error);
        }
        if (res.status === 404) {
          throw new Error(
            'Server scan AI (/api/scan-stmjic) tidak ditemukan (404). Jika Anda membuka dari tautan Share / aplikasi terpasang (PWA), silakan muat ulang atau publish/deploy ulang aplikasi agar server backend aktif.'
          );
        }
        if (res.status === 413) {
          throw new Error('Ukuran foto terlalu besar. Gunakan foto yang lebih dekat/kecil.');
        }
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          throw new Error(
            `Server AI sedang sibuk atau lambat (kode ${res.status}). Silakan coba lagi.`
          );
        }
        throw new Error(`Gagal membaca foto (kode ${res.status}).`);
      }

      if (!Array.isArray(data.rows)) {
        throw new Error(
          'Respons server bukan format JSON scan yang valid. Pastikan server berjalan normal lalu coba lagi.'
        );
      }

      const nextDrafts: ScannedRowDraft[] = data.rows.map((r, idx) => {
        const qtyRecord: Record<string, number> = {};
        for (const q of r.quantities ?? []) {
          if (q.qty > 0) {
            qtyRecord[q.code] = (qtyRecord[q.code] || 0) + q.qty;
          }
        }
        return {
          id: `scan-${Date.now()}-${idx}`,
          rowNo: r.rowNo,
          quantities: qtyRecord,
          bayar: Math.max(0, Math.round(Number(r.bayar) || 0)),
        };
      });

      setSummaryNote(data.summaryNote ?? null);
      setLastElapsedMs(
        typeof data.elapsedMs === 'number'
          ? data.elapsedMs
          : Math.round(performance.now() - clientStart)
      );
      setDraftRows(nextDrafts);
      setHasScannedOnce(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (timedOut) {
          setScanError(
            'Waktu pembacaan foto habis (timeout). Coba ulangi dengan mode AI Cepat.'
          );
        }
        return;
      }
      setScanError(
        err instanceof Error
          ? err.message
          : 'Gagal terhubung ke server untuk membaca foto.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setIsScanning(false);
      }
    }
  };

  const handleCaptureFromVideo = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setCameraError('Tunggu hingga tampilan kamera siap sebelum mengambil foto.');
      return;
    }
    try {
      const compressed = compressImageElementToJpeg(
        video,
        video.videoWidth,
        video.videoHeight,
        scanSpeedMode
      );
      setCapturedImage(compressed);
      setScanError(null);
      setSummaryNote(null);
      setLastElapsedMs(null);
      setDraftRows([]);
      setHasScannedOnce(false);
      stopCameraStream();
      if (autoScanEnabled) {
        void scanImagePayload(compressed, scanSpeedMode);
      }
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Gagal mengambil gambar dari kamera.'
      );
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    stopCameraStream();
    setCameraError(null);
    setScanError(null);
    try {
      const compressed = await readFileAsCompressedJpeg(file, scanSpeedMode);
      setCapturedImage(compressed);
      setSummaryNote(null);
      setLastElapsedMs(null);
      setDraftRows([]);
      setHasScannedOnce(false);
      if (autoScanEnabled) {
        void scanImagePayload(compressed, scanSpeedMode);
      }
    } catch (err) {
      setCameraError(
        err instanceof Error ? err.message : 'Gagal membaca file foto.'
      );
    }
  };

  const handleScanImage = async () => {
    if (!capturedImage) return;
    await scanImagePayload(capturedImage, scanSpeedMode);
  };

  const handleUpdateDraftRowNo = (id: string, nextRowNo: number) => {
    setDraftRows((prev) =>
      prev.map((d) => (d.id === id ? { ...d, rowNo: nextRowNo } : d))
    );
  };

  const handleUpdateDraftQty = (id: string, code: string, value: string) => {
    const parsed = Math.max(0, Math.min(9999, parseInt(value, 10) || 0));
    setDraftRows((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              quantities: {
                ...d.quantities,
                [code]: parsed,
              },
            }
          : d
      )
    );
  };

  const handleUpdateDraftBayar = (id: string, value: string) => {
    const digits = value.replace(/\D/g, '');
    const parsed = digits
      ? Math.max(0, Math.min(100_000_000, parseInt(digits, 10) || 0))
      : 0;
    setDraftRows((prev) =>
      prev.map((d) => (d.id === id ? { ...d, bayar: parsed } : d))
    );
  };

  const handleRemoveDraftRow = (id: string) => {
    setDraftRows((prev) => prev.filter((d) => d.id !== id));
  };

  const handleAddManualDraftRow = () => {
    const used = new Set(draftRows.map((d) => d.rowNo));
    const candidate =
      availableRowNos.find((n) => !used.has(n)) ?? availableRowNos[0] ?? 1;
    setDraftRows((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        rowNo: candidate,
        quantities: {},
        bayar: 0,
      },
    ]);
    setHasScannedOnce(true);
  };

  const totalDetectedUnits = draftRows.reduce(
    (sum, d) =>
      sum +
      itemConfigs.reduce((rowSum, c) => rowSum + (d.quantities[c.code] || 0), 0),
    0
  );

  const totalDetectedBayar = draftRows.reduce(
    (sum, d) => sum + (d.bayar || 0),
    0
  );

  const handleApplyToSheet = () => {
    const validEntries = draftRows
      .map((d) => {
        const cleaned: Record<string, number> = {};
        for (const c of itemConfigs) {
          const val = Math.max(0, Math.round(d.quantities[c.code] || 0));
          if (val > 0 || applyMode === 'replace') {
            cleaned[c.code] = val;
          }
        }
        const cleanedBayar = Math.max(0, Math.round(d.bayar || 0));
        return {
          rowNo: d.rowNo,
          quantities: cleaned,
          bayar: cleanedBayar,
        };
      })
      .filter((entry) =>
        applyMode === 'replace'
          ? true
          : Object.values(entry.quantities).some((v) => v > 0) ||
            entry.bayar > 0
      );

    if (validEntries.length === 0) {
      setScanError(
        'Tidak ada item STMJIC atau nominal Bayar yang siap diterapkan.'
      );
      return;
    }

    onApply(validEntries, applyMode);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 truncate">
                Scan Kamera ke STMJIC &amp; Bayar
              </h3>
              <p className="text-xs text-slate-500 truncate">
                Foto buku catatan atau tabel aplikasi untuk mengisi kolom S, T, M, J, I, C dan Bayar (kolom ke-3 kanan) otomatis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer shrink-0"
            aria-label="Tutup modal kamera"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Hidden file inputs for native phone camera & gallery */}
          <input
            ref={nativeCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleFileChange}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Capture action controls + AI speed bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleStartLiveCamera}
                disabled={isStartingCamera || isScanning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isStartingCamera ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                {isCameraActive ? 'Kamera Aktif' : 'Buka Kamera'}
              </button>

              <button
                type="button"
                onClick={() => nativeCameraInputRef.current?.click()}
                disabled={isScanning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Smartphone className="w-4 h-4 text-blue-700" />
                Kamera HP
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                disabled={isScanning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ImagePlus className="w-4 h-4 text-slate-500" />
                Pilih Gambar
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setScanSpeedMode('fast')}
                  disabled={isScanning}
                  title="AI Mode Cepat (respons lebih kilat)"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    scanSpeedMode === 'fast'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  AI Cepat
                </button>
                <button
                  type="button"
                  onClick={() => setScanSpeedMode('accurate')}
                  disabled={isScanning}
                  title="AI Mode Teliti (untuk tulisan tangan tipis/ramai)"
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    scanSpeedMode === 'accurate'
                      ? 'bg-red-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Teliti
                </button>
              </div>

              <label
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer select-none whitespace-nowrap"
                title="Langsung scan otomatis begitu foto diambil atau dipilih"
              >
                <input
                  type="checkbox"
                  checked={autoScanEnabled}
                  onChange={(e) => setAutoScanEnabled(e.target.checked)}
                  className="accent-blue-700 rounded cursor-pointer"
                />
                Scan Otomatis
              </label>

              {isCameraActive && (
                <button
                  type="button"
                  onClick={stopCameraStream}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <VideoOff className="w-3.5 h-3.5" />
                  Matikan
                </button>
              )}
            </div>
          </div>

          {cameraError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{cameraError}</span>
            </div>
          )}

          {/* Live camera preview */}
          {isCameraActive && (
            <div className="bg-slate-950 rounded-xl overflow-hidden border border-slate-800 flex flex-col items-center">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full max-h-[340px] object-contain bg-black"
              />
              <div className="w-full p-3 bg-slate-900 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleCaptureFromVideo}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  {autoScanEnabled ? 'Jepret & Scan AI' : 'Jepret Foto'}
                </button>
              </div>
            </div>
          )}

          {/* Captured photo preview + Scan trigger */}
          {!isCameraActive && capturedImage && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">
                  {isScanning
                    ? `AI (${scanSpeedMode === 'fast' ? 'Mode Cepat' : 'Mode Teliti'}) sedang membaca angka STMJIC & Bayar...`
                    : 'Foto siap dipindai ke kolom STMJIC & Bayar'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (scanAbortRef.current) {
                        scanAbortRef.current.abort();
                        scanAbortRef.current = null;
                      }
                      setIsScanning(false);
                      setCapturedImage(null);
                      setDraftRows([]);
                      setHasScannedOnce(false);
                      setSummaryNote(null);
                      setLastElapsedMs(null);
                      setScanError(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Ganti Foto
                  </button>
                  <button
                    type="button"
                    onClick={handleScanImage}
                    disabled={isScanning}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isScanning ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Membaca AI...
                      </>
                    ) : (
                      <>
                        <ScanLine className="w-4 h-4" />
                        {hasScannedOnce ? 'Scan Ulang' : 'Baca Data STMJIC'}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="bg-slate-900 rounded-lg overflow-hidden flex items-center justify-center max-h-64">
                <img
                  src={capturedImage.dataUrl}
                  alt="Preview foto catatan STMJIC"
                  className="max-h-64 w-auto object-contain"
                />
              </div>
            </div>
          )}

          {/* Empty state guidance before photo captured */}
          {!isCameraActive && !capturedImage && (
            <div className="border-2 border-dashed border-slate-200 rounded-xl p-6 text-center bg-slate-50/70 space-y-2">
              <Camera className="w-8 h-8 text-blue-700 mx-auto" />
              <div className="text-sm font-medium text-slate-800">
                Ambil atau pilih foto daftar pengambilan es krim / catatan STMJIC &amp; Bayar
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                AI Cepat membaca otomatis begitu foto diambil atau dipilih. Pastikan nomor urut, angka STMJIC, dan kolom Bayar (kolom ke-3 sebelah kanan STMJIC) terlihat jelas.
              </p>
            </div>
          )}

          {scanError && (
            <div className="px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{scanError}</span>
            </div>
          )}

          {/* Review & Editable Preview Section */}
          {hasScannedOnce && (
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900">
                    Hasil Pembacaan ({draftRows.length} nomor · {totalDetectedUnits} item
                    {totalDetectedBayar > 0 ? ` · Bayar Rp ${formatRupiah(totalDetectedBayar)}` : ''}
                    {lastElapsedMs !== null ? ` · ${(lastElapsedMs / 1000).toFixed(1)} dtk` : ''})
                  </div>
                  {summaryNote && (
                    <div className="text-xs text-slate-600">{summaryNote}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center p-0.5 bg-white border border-slate-200 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => setApplyMode('add')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        applyMode === 'add'
                          ? 'bg-blue-700 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tambahkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setApplyMode('replace')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        applyMode === 'replace'
                          ? 'bg-red-600 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Timpa / Ganti
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleAddManualDraftRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Baris
                  </button>
                </div>
              </div>

              {draftRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Belum ada baris angka yang terbaca. Coba foto ulang dengan posisi lebih dekat atau klik &quot;Tambah Baris&quot; untuk mengisi manual.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-2.5 text-left font-semibold whitespace-nowrap">
                          No. &amp; Nama
                        </th>
                        {itemConfigs.map((cfg) => (
                          <th
                            key={cfg.id}
                            title={cfg.label}
                            className="py-2 px-1.5 text-center font-mono font-semibold whitespace-nowrap"
                          >
                            {cfg.code}
                          </th>
                        ))}
                        <th className="py-2 px-2 text-right font-semibold whitespace-nowrap">
                          Bayar
                        </th>
                        <th className="py-2 px-2 text-center font-semibold w-10">
                          Hapus
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {draftRows.map((draft) => (
                        <tr key={draft.id} className="hover:bg-slate-50/70">
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            <select
                              value={draft.rowNo}
                              onChange={(e) =>
                                handleUpdateDraftRowNo(
                                  draft.id,
                                  parseInt(e.target.value, 10) || 1
                                )
                              }
                              className="px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 max-w-[170px]"
                            >
                              {availableRowNos.map((no) => {
                                const name = memberNameByRow.get(no);
                                return (
                                  <option key={no} value={no}>
                                    No. {no}
                                    {name ? ` — ${name}` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </td>
                          {itemConfigs.map((cfg) => {
                            const val = draft.quantities[cfg.code] || 0;
                            return (
                              <td key={cfg.id} className="py-1.5 px-1 text-center">
                                <input
                                  type="number"
                                  min={0}
                                  max={9999}
                                  value={val === 0 ? '' : val}
                                  placeholder="0"
                                  onChange={(e) =>
                                    handleUpdateDraftQty(
                                      draft.id,
                                      cfg.code,
                                      e.target.value
                                    )
                                  }
                                  className="w-12 py-1 px-1 text-center font-mono text-xs tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                                />
                              </td>
                            );
                          })}
                          <td className="py-1.5 px-1.5 text-right whitespace-nowrap">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={
                                draft.bayar > 0 ? formatRupiah(draft.bayar) : ''
                              }
                              placeholder="0"
                              onChange={(e) =>
                                handleUpdateDraftBayar(draft.id, e.target.value)
                              }
                              aria-label={`Nominal Bayar nomor ${draft.rowNo}`}
                              className="w-24 py-1 px-2 text-right font-mono text-xs tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="py-1.5 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveDraftRow(draft.id)}
                              title="Hapus baris ini dari hasil scan"
                              className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="px-4 py-2.5 bg-blue-50/60 border-t border-slate-200 text-[11px] text-slate-600">
                {applyMode === 'add'
                  ? 'Mode Tambahkan: jumlah hasil scan akan ditambahkan ke angka STMJIC dan nominal Bayar yang sudah ada di lembar aktif.'
                  : 'Mode Timpa / Ganti: kolom STMJIC dan Bayar pada nomor yang terpilih akan diganti persis sesuai angka di tabel hasil ini.'}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {cloudSyncNotice && (
          <div className="px-5 py-2 bg-amber-50 border-t border-amber-200 text-xs text-amber-900 flex items-center gap-2 shrink-0">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{cloudSyncNotice}</span>
          </div>
        )}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleApplyToSheet}
            disabled={draftRows.length === 0 || isScanning}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            Terapkan ke Tabel
          </button>
        </div>
      </div>
    </div>
  );
};
