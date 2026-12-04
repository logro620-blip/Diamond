import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Check,
  Compass,
  Copy,
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  Navigation,
  Radio,
  RefreshCw,
  RotateCcw,
  Route,
  Smartphone,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ConfirmedUserIdentity,
  GpsLocationStatus,
  GpsPresenceRecord,
  GpsTrailPoint,
  MemberProfile,
} from '../types/ledger';
import {
  formatDistanceMeters,
  haversineMeters,
  isPresenceOnline,
} from '../hooks/useGpsPresence';

interface GpsLocationModalProps {
  isOpen: boolean;
  targetRowNo: number | null;
  onSelectTargetRow: (rowNo: number) => void;
  onClose: () => void;
  members: MemberProfile[];
  presenceByRow: Record<number, GpsPresenceRecord>;
  myIdentity: ConfirmedUserIdentity | null;
  myLocalGps: {
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    speedKmh: number | null;
    gpsStatus: GpsLocationStatus;
    distanceMeters: number;
    trail: GpsTrailPoint[];
    updatedAt: number;
    errorMessage: string | null;
  };
  nowMs: number;
  alwaysOnGps: boolean;
  onToggleAlwaysOnGps: (enabled: boolean) => void;
  keepScreenAwake: boolean;
  wakeLockActive: boolean;
  wakeLockSupported: boolean;
  onToggleKeepScreenAwake: () => void;
  onRefreshMyGps: () => void;
  onResetMyTrail?: () => void;
  onOpenIdentityConfirm: () => void;
}

function formatRelativeSeen(timestampMs: number | undefined, nowMs: number): string {
  if (!timestampMs) return 'Belum ada data';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 15) return 'Baru saja';
  if (diffSec < 60) return `${diffSec} dtk lalu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  return new Date(timestampMs).toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export const GpsLocationModal: React.FC<GpsLocationModalProps> = ({
  isOpen,
  targetRowNo,
  onSelectTargetRow,
  onClose,
  members,
  presenceByRow,
  myIdentity,
  myLocalGps,
  nowMs,
  alwaysOnGps,
  onToggleAlwaysOnGps,
  keepScreenAwake,
  wakeLockActive,
  wakeLockSupported,
  onToggleKeepScreenAwake,
  onRefreshMyGps,
  onResetMyTrail,
  onOpenIdentityConfirm,
}) => {
  const [mapLayer, setMapLayer] = useState<'street' | 'satellite'>('street');
  const [copiedCoords, setCopiedCoords] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const lastFittedTargetRef = useRef<string>('');

  const memberNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of members) {
      if (m.name.trim()) map.set(m.rowNo, m.name.trim());
    }
    return map;
  }, [members]);

  const activeTargetNo = targetRowNo ?? myIdentity?.rowNo ?? 1;
  const targetPresence = presenceByRow[activeTargetNo];
  const targetOnline = isPresenceOnline(targetPresence, nowMs);
  const isViewingSelf = myIdentity?.rowNo === activeTargetNo;

  const targetName =
    (targetOnline && targetPresence?.name?.trim()) ||
    memberNameMap.get(activeTargetNo) ||
    targetPresence?.name?.trim() ||
    (isViewingSelf ? myIdentity?.name : '') ||
    `Nomor ${activeTargetNo}`;

  const targetCoords = useMemo(() => {
    if (isViewingSelf && myLocalGps.lat !== null && myLocalGps.lng !== null) {
      return {
        lat: myLocalGps.lat,
        lng: myLocalGps.lng,
        accuracy: myLocalGps.accuracy,
        speedKmh: myLocalGps.speedKmh,
      };
    }
    if (
      targetPresence &&
      targetPresence.lat !== null &&
      targetPresence.lng !== null
    ) {
      return {
        lat: targetPresence.lat,
        lng: targetPresence.lng,
        accuracy: targetPresence.accuracy,
        speedKmh: targetPresence.speedKmh,
      };
    }
    return null;
  }, [isViewingSelf, myLocalGps, targetPresence]);

  const targetDistanceMeters = useMemo(() => {
    if (isViewingSelf) return myLocalGps.distanceMeters ?? 0;
    return targetPresence?.distanceMeters ?? 0;
  }, [isViewingSelf, myLocalGps.distanceMeters, targetPresence?.distanceMeters]);

  const rawTargetTrail = useMemo(() => {
    if (isViewingSelf) return myLocalGps.trail ?? [];
    return Array.isArray(targetPresence?.trail) ? targetPresence.trail : [];
  }, [isViewingSelf, myLocalGps.trail, targetPresence?.trail]);

  const trailLatLngs = useMemo<[number, number][]>(() => {
    const pts: [number, number][] = rawTargetTrail.map((p) => [p.lat, p.lng]);
    if (targetCoords && pts.length >= 1) {
      const last = pts[pts.length - 1];
      if (haversineMeters(last[0], last[1], targetCoords.lat, targetCoords.lng) >= 1) {
        pts.push([targetCoords.lat, targetCoords.lng]);
      }
    }
    return pts;
  }, [rawTargetTrail, targetCoords]);

  const myCoords =
    myLocalGps.lat !== null && myLocalGps.lng !== null
      ? { lat: myLocalGps.lat, lng: myLocalGps.lng, accuracy: myLocalGps.accuracy }
      : null;

  const distanceBetweenMeters = useMemo(() => {
    if (!targetCoords || !myCoords || isViewingSelf) return null;
    return haversineMeters(
      myCoords.lat,
      myCoords.lng,
      targetCoords.lat,
      targetCoords.lng
    );
  }, [isViewingSelf, myCoords, targetCoords]);

  const quickUsersList = useMemo(() => {
    const records = Object.values(presenceByRow) as GpsPresenceRecord[];
    return records
      .filter((r) => isPresenceOnline(r, nowMs) || (r.lat !== null && r.lng !== null))
      .sort((a, b) => {
        const aOn = isPresenceOnline(a, nowMs) ? 1 : 0;
        const bOn = isPresenceOnline(b, nowMs) ? 1 : 0;
        if (aOn !== bOn) return bOn - aOn;
        return a.rowNo - b.rowNo;
      });
  }, [presenceByRow, nowMs]);

  const hasMapSurface = Boolean(targetCoords || trailLatLngs.length > 0);

  // Initialize Leaflet map instance when modal opens and coordinates exist, and ALWAYS tear down on container unmount
  useEffect(() => {
    if (!isOpen || !hasMapSurface) {
      lastFittedTargetRef.current = '';
      return;
    }

    const container = mapContainerRef.current;
    if (!container) return;

    let disposed = false;
    const initialCenter: [number, number] = targetCoords
      ? [targetCoords.lat, targetCoords.lng]
      : trailLatLngs.length > 0
      ? trailLatLngs[trailLatLngs.length - 1]
      : myCoords
      ? [myCoords.lat, myCoords.lng]
      : [-6.2, 106.816666];

    const map = L.map(container, {
      center: initialCenter,
      zoom: 17,
      zoomControl: true,
      attributionControl: true,
    });

    const overlayGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    overlayGroupRef.current = overlayGroup;
    lastFittedTargetRef.current = '';

    const resizeTimer = window.setTimeout(() => {
      if (!disposed && mapInstanceRef.current === map) {
        try {
          map.invalidateSize();
        } catch {
          // Ignore size invalidation on closed modal
        }
      }
    }, 120);

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (!disposed && mapInstanceRef.current === map) {
              try {
                map.invalidateSize();
              } catch {
                // Ignore transient resize error
              }
            }
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      disposed = true;
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      if (tileLayerRef.current) {
        try {
          tileLayerRef.current.remove();
        } catch {
          // Ignore
        }
        tileLayerRef.current = null;
      }
      if (overlayGroupRef.current) {
        try {
          overlayGroupRef.current.clearLayers();
        } catch {
          // Ignore
        }
        overlayGroupRef.current = null;
      }
      if (mapInstanceRef.current === map) {
        mapInstanceRef.current = null;
      }
      try {
        map.remove();
      } catch {
        // Ignore cleanup errors on already-detached nodes
      }
    };
  }, [isOpen, hasMapSurface]);

  // Switch tile layers cleanly between Street and Satellite
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !isOpen || !hasMapSurface) return;

    if (tileLayerRef.current) {
      try {
        tileLayerRef.current.remove();
      } catch {
        // Ignore
      }
      tileLayerRef.current = null;
    }

    const url =
      mapLayer === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      mapLayer === 'satellite'
        ? '&copy; Esri World Imagery'
        : '&copy; OpenStreetMap';

    const layer = L.tileLayer(url, {
      maxZoom: 19,
      attribution,
    }).addTo(map);

    tileLayerRef.current = layer;
  }, [isOpen, hasMapSurface, mapLayer]);

  // Render comparison line, bold red trail line with white casing, start pin, accuracy circle, and live markers
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group || !isOpen || !hasMapSurface) return;

    group.clearLayers();
    const boundsPoints: [number, number][] = [];

    // 1. Blue dashed comparison line between self and target (underneath red trail)
    if (myCoords && !isViewingSelf && targetCoords) {
      L.polyline(
        [
          [myCoords.lat, myCoords.lng],
          [targetCoords.lat, targetCoords.lng],
        ],
        {
          color: '#1d4ed8',
          weight: 2.5,
          dashArray: '6 6',
          opacity: 0.78,
        }
      ).addTo(group);
    }

    // 2. Bold red trail polyline with crisp white casing
    if (trailLatLngs.length >= 2) {
      L.polyline(trailLatLngs, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      L.polyline(trailLatLngs, {
        color: '#dc2626',
        weight: 4.5,
        opacity: 0.96,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(group);

      const startPt = trailLatLngs[0];
      const startIcon = L.divIcon({
        className: 'diamond-gps-trail-start',
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:none;">
            <div style="background:#dc2626;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.28);border:1.5px solid #fff;">
              Mulai
            </div>
            <div style="width:10px;height:10px;border-radius:999px;background:#dc2626;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.35);margin-top:2px;"></div>
          </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      L.marker(startPt, { icon: startIcon }).addTo(group);

      for (const pt of trailLatLngs) {
        boundsPoints.push(pt);
      }
    }

    // 3. Target accuracy circle & live marker
    if (targetCoords) {
      const pinColor = targetOnline ? '#10b981' : '#ef4444';
      const badgeBg = targetOnline ? '#065f46' : '#991b1b';
      const labelHtml = escapeHtml(`No. ${activeTargetNo} · ${targetName}`);

      if (targetCoords.accuracy && targetCoords.accuracy <= 2000) {
        L.circle([targetCoords.lat, targetCoords.lng], {
          radius: targetCoords.accuracy,
          color: pinColor,
          fillColor: pinColor,
          fillOpacity: 0.12,
          weight: 1.5,
        }).addTo(group);
      }

      const targetIcon = L.divIcon({
        className: 'diamond-gps-marker',
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);pointer-events:auto;">
            <div style="background:${badgeBg};color:#fff;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.3);border:1.5px solid #fff;">
              ${labelHtml}
            </div>
            <div style="width:16px;height:16px;border-radius:999px;background:${pinColor};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.4);margin-top:3px;"></div>
          </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([targetCoords.lat, targetCoords.lng], { icon: targetIcon }).addTo(
        group
      );
      boundsPoints.push([targetCoords.lat, targetCoords.lng]);
    }

    // 4. Self marker when viewing someone else
    if (myCoords && !isViewingSelf) {
      const myIcon = L.divIcon({
        className: 'diamond-gps-self-marker',
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
            <div style="background:#1d4ed8;color:#fff;font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.28);border:1.5px solid #fff;">
              Lokasi Saya${myIdentity ? ` (No. ${myIdentity.rowNo})` : ''}
            </div>
            <div style="width:14px;height:14px;border-radius:999px;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 4px rgba(37,99,235,0.25);margin-top:3px;"></div>
          </div>
        `,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      L.marker([myCoords.lat, myCoords.lng], { icon: myIcon }).addTo(group);
      boundsPoints.push([myCoords.lat, myCoords.lng]);
    }

    const fitKey = `${activeTargetNo}-${Boolean(targetCoords)}-${Boolean(myCoords && !isViewingSelf)}-${trailLatLngs.length >= 2 ? 'trail' : 'pt'}`;
    if (boundsPoints.length > 0 && lastFittedTargetRef.current !== fitKey) {
      lastFittedTargetRef.current = fitKey;
      try {
        if (boundsPoints.length === 1) {
          map.setView(boundsPoints[0], 17, { animate: false });
        } else {
          map.fitBounds(L.latLngBounds(boundsPoints), {
            padding: [52, 52],
            maxZoom: 17,
            animate: false,
          });
        }
      } catch {
        // Ignore fit error if map container is not ready
      }
    }
  }, [
    isOpen,
    hasMapSurface,
    activeTargetNo,
    targetName,
    targetOnline,
    targetCoords,
    trailLatLngs,
    myCoords,
    myIdentity,
    isViewingSelf,
  ]);

  if (!isOpen) return null;

  const focusTarget = () => {
    if (!mapInstanceRef.current || !targetCoords) return;
    mapInstanceRef.current.setView([targetCoords.lat, targetCoords.lng], 18, {
      animate: true,
    });
  };

  const focusTrail = () => {
    if (!mapInstanceRef.current || trailLatLngs.length < 2) return;
    mapInstanceRef.current.fitBounds(L.latLngBounds(trailLatLngs), {
      padding: [48, 48],
      maxZoom: 18,
      animate: true,
    });
  };

  const focusSelf = () => {
    if (!mapInstanceRef.current || !myCoords) return;
    mapInstanceRef.current.setView([myCoords.lat, myCoords.lng], 18, {
      animate: true,
    });
  };

  const fitBoth = () => {
    if (!mapInstanceRef.current || !targetCoords || !myCoords) return;
    mapInstanceRef.current.fitBounds(
      L.latLngBounds([
        [myCoords.lat, myCoords.lng],
        [targetCoords.lat, targetCoords.lng],
      ]),
      { padding: [56, 56], maxZoom: 17, animate: true }
    );
  };

  const handleCopyCoords = async () => {
    if (!targetCoords) return;
    const text = `${targetCoords.lat.toFixed(7)}, ${targetCoords.lng.toFixed(7)}`;
    let ok = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        const input = document.createElement('input');
        input.value = text;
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
      setCopiedCoords(true);
      window.setTimeout(() => setCopiedCoords(false), 1800);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[92vh] bg-white border border-slate-200 border-t-4 border-t-blue-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center font-mono font-bold text-sm border shrink-0 ${
                targetOnline
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              #{activeTargetNo}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                  {targetName}
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                    targetOnline
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      targetOnline ? 'bg-emerald-500' : 'bg-red-500'
                    }`}
                  />
                  {targetOnline ? 'Online' : 'Offline'}
                </span>
                {isViewingSelf && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                    Lokasi Saya
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
                <span>
                  Terakhir aktif:{' '}
                  <strong className="text-slate-700">
                    {formatRelativeSeen(targetPresence?.lastSeenAt, nowMs)}
                  </strong>
                </span>
                <span>·</span>
                <span className="text-red-700 font-semibold font-mono">
                  Jarak tempuh: {formatDistanceMeters(targetDistanceMeters)}
                </span>
                {distanceBetweenMeters !== null && (
                  <>
                    <span>·</span>
                    <span className="text-blue-700 font-semibold">
                      Jarak dari saya: {formatDistanceMeters(distanceBetweenMeters)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup peta lokasi GPS"
            className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Map Area */}
          {hasMapSurface ? (
            <div className="relative h-[300px] sm:h-[360px] rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
              <div ref={mapContainerRef} className="w-full h-full z-0" />

              {/* Trail Legend Badge */}
              <div className="absolute top-3 left-12 z-10 pointer-events-none hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/95 border border-slate-200 shadow-sm text-[11px] font-medium text-slate-700">
                <span className="inline-block w-4 h-1 rounded-full bg-red-600 ring-1 ring-white" />
                <span>
                  Jejak merah ·{' '}
                  <strong className="font-mono text-red-700">
                    {formatDistanceMeters(targetDistanceMeters)}
                  </strong>
                </span>
              </div>

              {/* Map Overlay Controls */}
              <div className="absolute top-3 right-3 z-10 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMapLayer((prev) => (prev === 'street' ? 'satellite' : 'street'))
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-white/95 hover:bg-white text-slate-800 border border-slate-200 rounded-lg shadow-sm cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-blue-700" />
                  {mapLayer === 'satellite' ? 'Satelit' : 'Peta Jalan'}
                </button>
              </div>

              <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto">
                  {targetCoords && (
                    <button
                      type="button"
                      onClick={focusTarget}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white/95 hover:bg-white text-slate-800 border border-slate-200 rounded-lg shadow-sm cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                      Fokus No. {activeTargetNo}
                    </button>
                  )}
                  {trailLatLngs.length >= 2 && (
                    <button
                      type="button"
                      onClick={focusTrail}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white border border-red-700 rounded-lg shadow-sm cursor-pointer"
                    >
                      <Route className="w-3.5 h-3.5" />
                      Fokus Jejak
                    </button>
                  )}
                  {myCoords && !isViewingSelf && (
                    <button
                      type="button"
                      onClick={focusSelf}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white/95 hover:bg-white text-blue-800 border border-blue-200 rounded-lg shadow-sm cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5 text-blue-700" />
                      Lokasi Saya
                    </button>
                  )}
                  {targetCoords && myCoords && !isViewingSelf && (
                    <button
                      type="button"
                      onClick={fitBoth}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-blue-700 hover:bg-blue-800 text-white rounded-lg shadow-sm cursor-pointer"
                    >
                      Lihat Keduanya
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onRefreshMyGps}
                  className="pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-white/95 hover:bg-white text-slate-800 border border-slate-200 rounded-lg shadow-sm cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5 text-red-600" />
                  Perbarui GPS Saya
                </button>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-slate-200/80 text-slate-500 flex items-center justify-center mx-auto">
                <MapPin className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-800">
                  Lokasi GPS No. {activeTargetNo} Belum Tersedia
                </div>
                <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
                  {isViewingSelf
                    ? myLocalGps.errorMessage ||
                      'GPS perangkat Anda sedang mencari sinyal lokasi. Pastikan izin lokasi browser aktif.'
                    : `Pengguna No. ${activeTargetNo} belum membuka aplikasi atau belum mengizinkan akses lokasi GPS.`}
                </p>
              </div>
              {isViewingSelf && (
                <button
                  type="button"
                  onClick={onRefreshMyGps}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Aktifkan / Segarkan GPS Saya
                </button>
              )}
            </div>
          )}

          {/* Telemetry & Coordinate Actions */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="col-span-2 sm:col-span-1 p-3 rounded-xl bg-red-50/70 border border-red-200">
              <div className="flex items-center justify-between gap-1 text-[11px] font-semibold text-red-700">
                <span>Jarak Tempuh</span>
                <Route className="w-3.5 h-3.5 text-red-600 shrink-0" />
              </div>
              <div className="font-mono text-sm font-bold text-red-900 tabular-nums mt-0.5">
                {formatDistanceMeters(targetDistanceMeters)}
              </div>
              <div className="text-[10px] text-red-700/80 font-mono tabular-nums">
                {rawTargetTrail.length} titik jejak
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Kecepatan</div>
              <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums mt-0.5">
                {targetCoords?.speedKmh !== null && targetCoords?.speedKmh !== undefined
                  ? `${targetCoords.speedKmh} km/jam`
                  : '0 km/jam'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Akurasi</div>
              <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums mt-0.5">
                {targetCoords?.accuracy !== null && targetCoords?.accuracy !== undefined
                  ? `±${targetCoords.accuracy} m`
                  : '-'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">Koordinat GPS</div>
              <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums mt-0.5 truncate">
                {targetCoords
                  ? `${targetCoords.lat.toFixed(6)}, ${targetCoords.lng.toFixed(6)}`
                  : 'Menunggu sinyal'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-medium text-slate-500">
                {isViewingSelf ? 'Status GPS Anda' : 'Jarak ke Anda'}
              </div>
              <div className="font-mono text-xs font-semibold text-blue-700 tabular-nums mt-0.5">
                {isViewingSelf
                  ? myLocalGps.gpsStatus === 'locked'
                    ? 'Terkunci'
                    : myLocalGps.gpsStatus === 'denied'
                    ? 'Izin Ditolak'
                    : 'Mencari...'
                  : formatDistanceMeters(distanceBetweenMeters)}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          {(targetCoords || (isViewingSelf && (rawTargetTrail.length > 0 || targetDistanceMeters > 0))) && (
            <div className="flex flex-wrap items-center gap-2">
              {targetCoords && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyCoords}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        Koordinat Tersalin
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                        Salin Koordinat
                      </>
                    )}
                  </button>

                  <a
                    href={`https://www.google.com/maps?q=${targetCoords.lat},${targetCoords.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Buka Rute di Google Maps
                  </a>
                </>
              )}

              {isViewingSelf &&
                onResetMyTrail &&
                (rawTargetTrail.length > 1 || targetDistanceMeters > 0) && (
                  <button
                    type="button"
                    onClick={onResetMyTrail}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Jejak
                  </button>
                )}

              {myIdentity && myIdentity.rowNo !== activeTargetNo && (
                <button
                  type="button"
                  onClick={() => onSelectTargetRow(myIdentity.rowNo)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Lihat Lokasi Saya (No. {myIdentity.rowNo})
                </button>
              )}
            </div>
          )}

          {/* Background GPS & Screen Awake Controls */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio
                  className={`w-4 h-4 shrink-0 ${
                    alwaysOnGps ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
                <span className="text-xs font-semibold text-slate-800">
                  Mode GPS Latar Belakang
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onToggleAlwaysOnGps(!alwaysOnGps)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                    alwaysOnGps
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      alwaysOnGps ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  {alwaysOnGps ? 'GPS Selalu Aktif: ON' : 'GPS Selalu Aktif: OFF'}
                </button>

                {wakeLockSupported && (
                  <button
                    type="button"
                    onClick={onToggleKeepScreenAwake}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                      keepScreenAwake
                        ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5 shrink-0" />
                    {keepScreenAwake
                      ? wakeLockActive
                        ? 'Layar Anti-Tidur: Aktif'
                        : 'Layar Anti-Tidur: Siaga'
                      : 'Tahan Layar Aktif'}
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              GPS dan status online tetap aktif saat aplikasi di-minimize atau berpindah ke aplikasi lain. Pada browser/PWA, pastikan aplikasi tetap berjalan di latar belakang (jangan ditutup paksa) dan pilih izin lokasi <strong className="text-slate-700">Selalu Izinkan</strong> di pengaturan HP.
            </p>
          </div>

          {/* Active & Known GPS Members Switcher */}
          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Users className="w-3.5 h-3.5 text-blue-700" />
                <span>Daftar Status Lokasi Anggota</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenIdentityConfirm();
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {myIdentity
                  ? `Saya: No. ${myIdentity.rowNo} (${myIdentity.name}) · Ganti`
                  : 'Konfirmasi Nomor & Nama'}
              </button>
            </div>

            {quickUsersList.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {quickUsersList.map((rec) => {
                  const online = isPresenceOnline(rec, nowMs);
                  const selected = rec.rowNo === activeTargetNo;
                  const label =
                    (online && rec.name?.trim()) ||
                    memberNameMap.get(rec.rowNo) ||
                    rec.name;
                  return (
                    <button
                      key={rec.rowNo}
                      type="button"
                      onClick={() => onSelectTargetRow(rec.rowNo)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          online ? 'bg-emerald-500' : 'bg-red-500'
                        } ${selected ? 'ring-1 ring-white' : ''}`}
                      />
                      <span className="font-mono font-bold">No.{rec.rowNo}</span>
                      <span className="truncate max-w-[110px]">{label}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Belum ada pengguna lain yang membagikan sinyal GPS saat ini.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
