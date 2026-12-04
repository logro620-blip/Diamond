import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ConfirmedUserIdentity,
  GpsLocationStatus,
  GpsPresenceRecord,
  GpsTrailPoint,
} from '../types/ledger';
import {
  markRowOfflineInFirestore,
  publishGpsPresenceToFirestore,
  subscribeGpsPresence,
} from '../lib/gpsFirestore';

export const PRESENCE_STALE_MS = 300_000;
const HEARTBEAT_INTERVAL_MS = 20_000;
const POLL_FALLBACK_MS = 15_000;
const MAX_TRAIL_POINTS = 600;
const DEVICE_ID_STORAGE_KEY = 'diamond-gps-device-id-v1';

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return '-';
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export function isPresenceOnline(
  record: GpsPresenceRecord | undefined | null,
  nowMs: number = Date.now()
): boolean {
  if (!record || !record.online) return false;
  return nowMs - record.lastSeenAt <= PRESENCE_STALE_MS;
}

function getLocalDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function downsampleTrail(points: GpsTrailPoint[], maxPoints: number = MAX_TRAIL_POINTS): GpsTrailPoint[] {
  if (points.length <= maxPoints) return points;
  const result: GpsTrailPoint[] = [points[0]];
  const innerCount = maxPoints - 2;
  const step = (points.length - 2) / innerCount;
  for (let i = 0; i < innerCount; i++) {
    const idx = Math.min(points.length - 2, Math.max(1, Math.round(1 + i * step)));
    const pt = points[idx];
    if (pt !== result[result.length - 1]) {
      result.push(pt);
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 4) {
      return existing.trim().slice(0, 64);
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev-${Date.now()}`;
  }
}

function getIdentityStorageKey(ledgerKey: string): string {
  return ledgerKey === 'main'
    ? 'diamond-gps-identity-v1'
    : `diamond-store-${ledgerKey}-gps-identity-v1`;
}

function getTrailStorageKey(ledgerKey: string, rowNo: number): string {
  return `diamond-gps-trail-${ledgerKey}-${rowNo}-v1`;
}

function getAlwaysOnStorageKey(ledgerKey: string): string {
  return `diamond-gps-always-on-${ledgerKey}-v1`;
}

function getWakeLockStorageKey(ledgerKey: string): string {
  return `diamond-gps-wakelock-${ledgerKey}-v1`;
}

function getPendingSyncStorageKey(ledgerKey: string): string {
  return `diamond-gps-pending-${ledgerKey}-v1`;
}

function loadBooleanPref(key: string, defaultValue: boolean): boolean {
  if (typeof window === 'undefined') return defaultValue;
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return raw === '1';
  } catch {
    return defaultValue;
  }
}

function saveBooleanPref(key: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Ignore storage error
  }
}

interface StoredTrailSnapshot {
  dateKey: string;
  distanceMeters: number;
  trail: GpsTrailPoint[];
}

function loadSavedTrail(
  ledgerKey: string,
  rowNo: number
): { distanceMeters: number; trail: GpsTrailPoint[] } {
  if (typeof window === 'undefined') return { distanceMeters: 0, trail: [] };
  try {
    const raw = localStorage.getItem(getTrailStorageKey(ledgerKey, rowNo));
    if (!raw) return { distanceMeters: 0, trail: [] };
    const parsed = JSON.parse(raw) as Partial<StoredTrailSnapshot>;
    if (parsed?.dateKey !== getLocalDateKey()) {
      localStorage.removeItem(getTrailStorageKey(ledgerKey, rowNo));
      return { distanceMeters: 0, trail: [] };
    }
    const cleanTrail: GpsTrailPoint[] = [];
    if (Array.isArray(parsed.trail)) {
      for (const item of parsed.trail.slice(-MAX_TRAIL_POINTS)) {
        const lat = Number(item?.lat);
        const lng = Number(item?.lng);
        const t = Number(item?.t);
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lng) &&
          lat >= -90 &&
          lat <= 90 &&
          lng >= -180 &&
          lng <= 180
        ) {
          cleanTrail.push({
            lat: Number(lat.toFixed(7)),
            lng: Number(lng.toFixed(7)),
            t: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
          });
        }
      }
    }
    const dist = Number(parsed.distanceMeters);
    return {
      distanceMeters:
        Number.isFinite(dist) && dist >= 0 && dist <= 5_000_000
          ? Math.round(dist * 10) / 10
          : 0,
      trail: cleanTrail,
    };
  } catch {
    return { distanceMeters: 0, trail: [] };
  }
}

function saveTrailToStorage(
  ledgerKey: string,
  rowNo: number,
  distanceMeters: number,
  trail: GpsTrailPoint[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: StoredTrailSnapshot = {
      dateKey: getLocalDateKey(),
      distanceMeters: Math.round(distanceMeters * 10) / 10,
      trail: trail.slice(-MAX_TRAIL_POINTS),
    };
    localStorage.setItem(getTrailStorageKey(ledgerKey, rowNo), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function clearSavedTrail(ledgerKey: string, rowNo: number): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(getTrailStorageKey(ledgerKey, rowNo));
  } catch {
    // Ignore storage error
  }
}

function loadSavedIdentity(ledgerKey: string): ConfirmedUserIdentity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getIdentityStorageKey(ledgerKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ConfirmedUserIdentity>;
    const rowNo = Number(parsed?.rowNo);
    const name = typeof parsed?.name === 'string' ? parsed.name.trim() : '';
    if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300 || !name) {
      return null;
    }
    return {
      rowNo,
      name: name.slice(0, 80),
      deviceId:
        typeof parsed.deviceId === 'string' && parsed.deviceId.trim()
          ? parsed.deviceId.trim().slice(0, 64)
          : getOrCreateDeviceId(),
      confirmedAt:
        typeof parsed.confirmedAt === 'string'
          ? parsed.confirmedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function normalizeRemoteRecord(rec: GpsPresenceRecord): GpsPresenceRecord {
  return {
    ...rec,
    distanceMeters:
      typeof rec.distanceMeters === 'number' && Number.isFinite(rec.distanceMeters)
        ? rec.distanceMeters
        : 0,
    trail: Array.isArray(rec.trail) ? rec.trail : [],
  };
}

export interface LocalGpsState {
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  gpsStatus: GpsLocationStatus;
  distanceMeters: number;
  trail: GpsTrailPoint[];
  updatedAt: number;
  errorMessage: string | null;
}

export function useGpsPresence(ledgerKey: string) {
  const safeLedgerKey = useMemo(() => {
    const cleaned = ledgerKey
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .slice(0, 64);
    return cleaned || 'main';
  }, [ledgerKey]);

  const [alwaysOnGps, setAlwaysOnGpsState] = useState<boolean>(() =>
    loadBooleanPref(getAlwaysOnStorageKey(safeLedgerKey), true)
  );
  const [keepScreenAwake, setKeepScreenAwakeState] = useState<boolean>(() =>
    loadBooleanPref(getWakeLockStorageKey(safeLedgerKey), false)
  );
  const [wakeLockActive, setWakeLockActive] = useState<boolean>(false);
  const wakeLockSupported =
    typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  const [identity, setIdentity] = useState<ConfirmedUserIdentity | null>(() =>
    loadSavedIdentity(safeLedgerKey)
  );
  const initialTrail = useMemo(() => {
    const savedId = loadSavedIdentity(safeLedgerKey);
    return savedId
      ? loadSavedTrail(safeLedgerKey, savedId.rowNo)
      : { distanceMeters: 0, trail: [] };
  }, [safeLedgerKey]);

  const [remoteRecords, setRemoteRecords] = useState<Record<number, GpsPresenceRecord>>({});
  const [firestoreRecords, setFirestoreRecords] = useState<Record<number, GpsPresenceRecord>>({});
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState<number>(0);
  const [localGps, setLocalGps] = useState<LocalGpsState>(() => ({
    lat: null,
    lng: null,
    accuracy: null,
    speedKmh: null,
    headingDeg: null,
    gpsStatus: 'acquiring',
    distanceMeters: initialTrail.distanceMeters,
    trail: initialTrail.trail,
    updatedAt: 0,
    errorMessage: null,
  }));

  const identityRef = useRef<ConfirmedUserIdentity | null>(identity);
  identityRef.current = identity;

  const alwaysOnGpsRef = useRef<boolean>(alwaysOnGps);
  alwaysOnGpsRef.current = alwaysOnGps;

  const localGpsRef = useRef<LocalGpsState>(localGps);
  localGpsRef.current = localGps;

  const trailRef = useRef<GpsTrailPoint[]>(initialTrail.trail);
  const distanceMetersRef = useRef<number>(initialTrail.distanceMeters);

  const lastPostAtRef = useRef<number>(0);
  const lastFirestorePostAtRef = useRef<number>(0);
  const lastGpsFixAtRef = useRef<number>(0);
  const clockOffsetRef = useRef<number>(0);
  clockOffsetRef.current = serverClockOffsetMs;

  useEffect(() => {
    const savedAlwaysOn = loadBooleanPref(getAlwaysOnStorageKey(safeLedgerKey), true);
    setAlwaysOnGpsState(savedAlwaysOn);
    alwaysOnGpsRef.current = savedAlwaysOn;

    const savedWakeLock = loadBooleanPref(getWakeLockStorageKey(safeLedgerKey), false);
    setKeepScreenAwakeState(savedWakeLock);
    const savedId = loadSavedIdentity(safeLedgerKey);
    setIdentity(savedId);
    identityRef.current = savedId;

    const restored = savedId
      ? loadSavedTrail(safeLedgerKey, savedId.rowNo)
      : { distanceMeters: 0, trail: [] };
    trailRef.current = restored.trail;
    distanceMetersRef.current = restored.distanceMeters;
    setLocalGps((prev) => {
      const next: LocalGpsState = {
        ...prev,
        distanceMeters: restored.distanceMeters,
        trail: restored.trail,
      };
      localGpsRef.current = next;
      return next;
    });
  }, [safeLedgerKey]);

  const setAlwaysOnGps = useCallback(
    (enabled: boolean) => {
      setAlwaysOnGpsState(enabled);
      alwaysOnGpsRef.current = enabled;
      saveBooleanPref(getAlwaysOnStorageKey(safeLedgerKey), enabled);
    },
    [safeLedgerKey]
  );

  const toggleKeepScreenAwake = useCallback(
    (next?: boolean) => {
      setKeepScreenAwakeState((prev) => {
        const target = typeof next === 'boolean' ? next : !prev;
        saveBooleanPref(getWakeLockStorageKey(safeLedgerKey), target);
        return target;
      });
    },
    [safeLedgerKey]
  );

  const publishPresence = useCallback(
    async (
      targetIdentity: ConfirmedUserIdentity,
      gps: LocalGpsState,
      online: boolean = true,
      resetTrail: boolean = false,
      forceFirestore: boolean = false
    ) => {
      const apiPayload = {
        ledgerKey: safeLedgerKey,
        rowNo: targetIdentity.rowNo,
        name: targetIdentity.name,
        deviceId: targetIdentity.deviceId,
        lat: gps.lat,
        lng: gps.lng,
        accuracy: gps.accuracy,
        speedKmh: gps.speedKmh,
        headingDeg: gps.headingDeg,
        gpsStatus: gps.gpsStatus,
        distanceMeters: gps.distanceMeters,
        trail: resetTrail ? [] : gps.trail,
        resetTrail,
        online,
      };

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          localStorage.setItem(
            getPendingSyncStorageKey(safeLedgerKey),
            JSON.stringify({ targetIdentity, gps, online, resetTrail, savedAt: Date.now() })
          );
        } catch {
          // Ignore storage errors
        }
        return;
      }

      const nowLocal = Date.now();
      const shouldPushFirestore =
        forceFirestore ||
        !online ||
        resetTrail ||
        nowLocal - lastFirestorePostAtRef.current >= 5_000;

      if (shouldPushFirestore) {
        lastFirestorePostAtRef.current = nowLocal;
        void publishGpsPresenceToFirestore({
          ledgerKey: safeLedgerKey,
          rowNo: targetIdentity.rowNo,
          name: targetIdentity.name,
          deviceId: targetIdentity.deviceId,
          online,
          lat: gps.lat,
          lng: gps.lng,
          accuracy: gps.accuracy,
          speedKmh: gps.speedKmh,
          headingDeg: gps.headingDeg,
          gpsStatus: gps.gpsStatus,
          distanceMeters: gps.distanceMeters,
          trail: resetTrail ? [] : gps.trail,
        });
      }

      try {
        const res = await fetch('/api/presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(apiPayload),
        });
        if (!res.ok) return;
        try {
          localStorage.removeItem(getPendingSyncStorageKey(safeLedgerKey));
        } catch {
          // Ignore
        }
        const data = (await res.json()) as {
          record?: GpsPresenceRecord;
          serverTime?: number;
        };
        if (typeof data.serverTime === 'number') {
          setServerClockOffsetMs(data.serverTime - Date.now());
        }
        if (data.record) {
          const normalized = normalizeRemoteRecord(data.record);
          setRemoteRecords((prev) => ({
            ...prev,
            [normalized.rowNo]: normalized,
          }));
        }
      } catch {
        try {
          localStorage.setItem(
            getPendingSyncStorageKey(safeLedgerKey),
            JSON.stringify({ targetIdentity, gps, online, resetTrail, savedAt: Date.now() })
          );
        } catch {
          // Ignore storage errors
        }
      }
    },
    [safeLedgerKey]
  );

  const sendOnlineKeepaliveBeacon = useCallback(
    (targetIdentity: ConfirmedUserIdentity | null, gps: LocalGpsState) => {
      if (!targetIdentity || typeof navigator === 'undefined') return;
      const payload = JSON.stringify({
        ledgerKey: safeLedgerKey,
        rowNo: targetIdentity.rowNo,
        name: targetIdentity.name,
        deviceId: targetIdentity.deviceId,
        lat: gps.lat,
        lng: gps.lng,
        accuracy: gps.accuracy,
        speedKmh: gps.speedKmh,
        headingDeg: gps.headingDeg,
        gpsStatus: gps.gpsStatus,
        distanceMeters: gps.distanceMeters,
        trail: gps.trail.slice(-150),
        resetTrail: false,
        online: true,
      });
      if (typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
          navigator.sendBeacon('/api/presence', blob);
          return;
        } catch {
          // Fallback to keepalive fetch
        }
      }
      try {
        void fetch('/api/presence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        });
      } catch {
        // Ignore
      }
    },
    [safeLedgerKey]
  );

  const notifyOfflineBeacon = useCallback(
    (targetIdentity: ConfirmedUserIdentity | null) => {
      if (!targetIdentity || typeof navigator === 'undefined') return;
      const payload = JSON.stringify({
        ledgerKey: safeLedgerKey,
        rowNo: targetIdentity.rowNo,
        deviceId: targetIdentity.deviceId,
      });
      if (typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob([payload], { type: 'text/plain;charset=UTF-8' });
          navigator.sendBeacon('/api/presence/offline', blob);
          return;
        } catch {
          // Fallback to keepalive fetch
        }
      }
      try {
        void fetch('/api/presence/offline', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        });
      } catch {
        // Ignore on unload
      }
    },
    [safeLedgerKey]
  );

  const handleGeolocationSuccess = useCallback(
    (position: GeolocationPosition) => {
      const { latitude, longitude, accuracy, speed, heading } = position.coords;
      const cleanLat = Number(latitude.toFixed(7));
      const cleanLng = Number(longitude.toFixed(7));
      const cleanAcc = Number.isFinite(accuracy) ? Math.round(accuracy) : null;
      const now = Date.now();

      let nextTrail = trailRef.current;
      let nextDist = distanceMetersRef.current;
      let trailChanged = false;

      if (nextTrail.length === 0) {
        if (cleanAcc === null || cleanAcc <= 150) {
          nextTrail = [{ lat: cleanLat, lng: cleanLng, t: now }];
          trailChanged = true;
        }
      } else {
        const lastPt = nextTrail[nextTrail.length - 1];
        const stepDist = haversineMeters(lastPt.lat, lastPt.lng, cleanLat, cleanLng);
        const dtSec = Math.max(0.5, (now - lastPt.t) / 1000);
        const impliedKmh = (stepDist / dtSec) * 3.6;
        const minStepMeters = Math.max(4, Math.min(15, (cleanAcc ?? 10) * 0.45));
        const isTeleportSpike = stepDist > 150 && impliedKmh > 180;

        if (
          (cleanAcc === null || cleanAcc <= 65) &&
          stepDist >= minStepMeters &&
          !isTeleportSpike
        ) {
          nextTrail = downsampleTrail(
            [...nextTrail, { lat: cleanLat, lng: cleanLng, t: now }],
            MAX_TRAIL_POINTS
          );
          nextDist = Math.round((nextDist + stepDist) * 10) / 10;
          trailChanged = true;
        }
      }

      trailRef.current = nextTrail;
      distanceMetersRef.current = nextDist;

      const activeIdentity = identityRef.current;
      if (activeIdentity && trailChanged) {
        saveTrailToStorage(safeLedgerKey, activeIdentity.rowNo, nextDist, nextTrail);
      }

      const nextGps: LocalGpsState = {
        lat: cleanLat,
        lng: cleanLng,
        accuracy: cleanAcc,
        speedKmh:
          typeof speed === 'number' && Number.isFinite(speed) && speed >= 0
            ? Math.round(speed * 3.6 * 10) / 10
            : 0,
        headingDeg:
          typeof heading === 'number' && Number.isFinite(heading) && heading >= 0
            ? Math.round(heading)
            : null,
        gpsStatus: 'locked',
        distanceMeters: nextDist,
        trail: nextTrail,
        updatedAt: now,
        errorMessage: null,
      };
      const hadFirstFix = localGpsRef.current.lat === null;
      lastGpsFixAtRef.current = now;
      setLocalGps(nextGps);
      localGpsRef.current = nextGps;

      const minPostIntervalMs = trailChanged || hadFirstFix ? 2000 : 4000;
      if (activeIdentity && (hadFirstFix || now - lastPostAtRef.current >= minPostIntervalMs)) {
        lastPostAtRef.current = now;
        void publishPresence(activeIdentity, nextGps, true, false, hadFirstFix);
      }
    },
    [publishPresence, safeLedgerKey]
  );

  const handleGeolocationError = useCallback(
    (err: GeolocationPositionError) => {
      const denied = err.code === err.PERMISSION_DENIED;
      const nextStatus: GpsLocationStatus = denied ? 'denied' : 'acquiring';
      const errorMessage = denied
        ? 'Izin lokasi GPS ditolak browser. Aktifkan izin lokasi agar posisi Anda terlihat.'
        : err.code === err.TIMEOUT
        ? 'Sinyal GPS sedang mencari satelit...'
        : 'Lokasi sementara belum terkunci.';

      const prev = localGpsRef.current;
      const next: LocalGpsState = {
        ...prev,
        gpsStatus: prev.lat !== null && !denied ? prev.gpsStatus : nextStatus,
        errorMessage,
      };
      localGpsRef.current = next;
      setLocalGps(next);

      const activeIdentity = identityRef.current;
      if (activeIdentity && denied) {
        void publishPresence(activeIdentity, next, true, false, true);
      }
    },
    [publishPresence]
  );

  const requestFreshGpsFix = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      const next: LocalGpsState = {
        ...localGpsRef.current,
        gpsStatus: 'unavailable',
        errorMessage: 'Perangkat atau browser ini tidak mendukung GPS.',
      };
      localGpsRef.current = next;
      setLocalGps(next);
      return;
    }

    try {
      navigator.geolocation.getCurrentPosition(
        handleGeolocationSuccess,
        handleGeolocationError,
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5000,
        }
      );
    } catch {
      // Ignore geolocation invocation errors on restricted contexts
    }
  }, [handleGeolocationError, handleGeolocationSuccess]);

  const confirmIdentity = useCallback(
    (rowNoInput: number, nameInput: string) => {
      const rowNo = Math.max(1, Math.min(300, Math.round(Number(rowNoInput) || 1)));
      const cleanName = nameInput.trim().slice(0, 80);
      if (!cleanName) return;

      const prevIdentity = identityRef.current;
      const switchedRow = prevIdentity !== null && prevIdentity.rowNo !== rowNo;
      if (switchedRow && prevIdentity) {
        notifyOfflineBeacon(prevIdentity);
        void markRowOfflineInFirestore(safeLedgerKey, prevIdentity.rowNo);
        const markOffline = (prev: Record<number, GpsPresenceRecord>) => {
          const oldRec = prev[prevIdentity.rowNo];
          if (!oldRec) return prev;
          return {
            ...prev,
            [prevIdentity.rowNo]: {
              ...oldRec,
              online: false,
              lastSeenAt: Date.now() + clockOffsetRef.current,
            },
          };
        };
        setRemoteRecords(markOffline);
        setFirestoreRecords(markOffline);
      }

      const nextIdentity: ConfirmedUserIdentity = {
        rowNo,
        name: cleanName,
        deviceId: prevIdentity?.deviceId || getOrCreateDeviceId(),
        confirmedAt: new Date().toISOString(),
      };

      try {
        localStorage.setItem(
          getIdentityStorageKey(safeLedgerKey),
          JSON.stringify(nextIdentity)
        );
      } catch {
        // Ignore localStorage quota
      }

      let nextTrail = trailRef.current;
      let nextDist = distanceMetersRef.current;
      if (!prevIdentity || switchedRow) {
        const restored = loadSavedTrail(safeLedgerKey, rowNo);
        nextTrail = restored.trail;
        nextDist = restored.distanceMeters;
        if (
          nextTrail.length === 0 &&
          localGpsRef.current.lat !== null &&
          localGpsRef.current.lng !== null &&
          (localGpsRef.current.accuracy === null || localGpsRef.current.accuracy <= 150)
        ) {
          nextTrail = [
            {
              lat: localGpsRef.current.lat,
              lng: localGpsRef.current.lng,
              t: Date.now(),
            },
          ];
          saveTrailToStorage(safeLedgerKey, rowNo, 0, nextTrail);
        }
      }

      trailRef.current = nextTrail;
      distanceMetersRef.current = nextDist;

      const updatedGps: LocalGpsState = {
        ...localGpsRef.current,
        distanceMeters: nextDist,
        trail: nextTrail,
      };
      localGpsRef.current = updatedGps;
      setLocalGps(updatedGps);

      setIdentity(nextIdentity);
      identityRef.current = nextIdentity;
      lastPostAtRef.current = Date.now();
      void publishPresence(nextIdentity, updatedGps, true, false, true);
      requestFreshGpsFix();
    },
    [notifyOfflineBeacon, publishPresence, requestFreshGpsFix, safeLedgerKey]
  );

  const resetMyTrail = useCallback(() => {
    const activeIdentity = identityRef.current;
    if (activeIdentity) {
      clearSavedTrail(safeLedgerKey, activeIdentity.rowNo);
    }

    const prevGps = localGpsRef.current;
    const seededTrail: GpsTrailPoint[] =
      prevGps.lat !== null && prevGps.lng !== null
        ? [{ lat: prevGps.lat, lng: prevGps.lng, t: Date.now() }]
        : [];

    trailRef.current = seededTrail;
    distanceMetersRef.current = 0;

    if (activeIdentity && seededTrail.length > 0) {
      saveTrailToStorage(safeLedgerKey, activeIdentity.rowNo, 0, seededTrail);
    }

    const nextGps: LocalGpsState = {
      ...prevGps,
      distanceMeters: 0,
      trail: seededTrail,
    };
    localGpsRef.current = nextGps;
    setLocalGps(nextGps);

    if (activeIdentity) {
      lastPostAtRef.current = Date.now();
      // Send resetTrail: true first so server resets old trail, or send seeded start cleanly
      void publishPresence(activeIdentity, { ...nextGps, trail: [] }, true, true, true);
    }
  }, [publishPresence, safeLedgerKey]);

  const resetIdentity = useCallback(() => {
    const prev = identityRef.current;
    if (prev) {
      notifyOfflineBeacon(prev);
      void markRowOfflineInFirestore(safeLedgerKey, prev.rowNo);
    }
    try {
      localStorage.removeItem(getIdentityStorageKey(safeLedgerKey));
    } catch {
      // Ignore storage error
    }
    setIdentity(null);
    identityRef.current = null;
  }, [notifyOfflineBeacon, safeLedgerKey]);

  // Automatic GPS watcher + persistent background heartbeat once identity is confirmed
  useEffect(() => {
    if (!identity) return;

    let watchId: number | null = null;
    let permissionStatus: PermissionStatus | null = null;

    const startGeolocationWatch = () => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        const unavailableState: LocalGpsState = {
          ...localGpsRef.current,
          gpsStatus: 'unavailable',
          errorMessage: 'Browser tidak mendukung GPS.',
        };
        setLocalGps(unavailableState);
        localGpsRef.current = unavailableState;
        return;
      }

      if (watchId !== null) {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {
          // Ignore
        }
      }

      navigator.geolocation.getCurrentPosition(
        handleGeolocationSuccess,
        handleGeolocationError,
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 5000,
        }
      );

      watchId = navigator.geolocation.watchPosition(
        handleGeolocationSuccess,
        handleGeolocationError,
        {
          enableHighAccuracy: true,
          timeout: 20000,
          maximumAge: 4000,
        }
      );
    };

    startGeolocationWatch();

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((status) => {
          permissionStatus = status;
          status.onchange = () => {
            if (status.state === 'granted') {
              startGeolocationWatch();
            }
          };
        })
        .catch(() => {
          // Permissions API optional on older iOS Safari
        });
    }

    const flushPendingSync = () => {
      try {
        const raw = localStorage.getItem(getPendingSyncStorageKey(safeLedgerKey));
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          targetIdentity?: ConfirmedUserIdentity;
          gps?: LocalGpsState;
          online?: boolean;
          resetTrail?: boolean;
        };
        if (parsed?.targetIdentity && parsed?.gps) {
          void publishPresence(
            parsed.targetIdentity,
            parsed.gps,
            parsed.online ?? true,
            parsed.resetTrail ?? false,
            true
          );
        }
      } catch {
        // Ignore malformed pending payload
      }
    };

    flushPendingSync();
    lastPostAtRef.current = Date.now();
    void publishPresence(identity, localGpsRef.current, true, false, true);

    const heartbeatTimer = window.setInterval(() => {
      if (!identityRef.current) return;
      flushPendingSync();
      void publishPresence(identityRef.current, localGpsRef.current, true);
      if (Date.now() - lastGpsFixAtRef.current >= 22_000) {
        requestFreshGpsFix();
      }
    }, HEARTBEAT_INTERVAL_MS);

    const handleResumeSync = () => {
      if (!identityRef.current) return;
      flushPendingSync();
      void publishPresence(identityRef.current, localGpsRef.current, true, false, true);
      requestFreshGpsFix();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleResumeSync();
      } else if (alwaysOnGpsRef.current && identityRef.current) {
        sendOnlineKeepaliveBeacon(identityRef.current, localGpsRef.current);
      }
    };

    const handleOnline = () => {
      handleResumeSync();
    };

    const handlePageHide = (ev: PageTransitionEvent) => {
      if (!identityRef.current) return;
      if (alwaysOnGpsRef.current || ev.persisted) {
        sendOnlineKeepaliveBeacon(identityRef.current, localGpsRef.current);
        void publishPresence(identityRef.current, localGpsRef.current, true, false, true);
        return;
      }
      notifyOfflineBeacon(identityRef.current);
      void markRowOfflineInFirestore(safeLedgerKey, identityRef.current.rowNo);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleResumeSync);
    window.addEventListener('pageshow', handleResumeSync);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide as EventListener);

    return () => {
      if (watchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleResumeSync);
      window.removeEventListener('pageshow', handleResumeSync);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide as EventListener);
    };
  }, [
    identity,
    safeLedgerKey,
    handleGeolocationError,
    handleGeolocationSuccess,
    notifyOfflineBeacon,
    sendOnlineKeepaliveBeacon,
    publishPresence,
    requestFreshGpsFix,
  ]);

  // Hold a lightweight Web Lock while Always-On GPS is active to discourage browser background tab suspension
  useEffect(() => {
    if (!identity || !alwaysOnGps) return;
    const navWithLocks = navigator as Navigator & {
      locks?: {
        request: (
          name: string,
          callback: () => Promise<void>
        ) => Promise<void>;
      };
    };
    if (typeof navigator === 'undefined' || !navWithLocks.locks?.request) return;

    let releaseLock: (() => void) | null = null;
    let cancelled = false;

    void navWithLocks.locks
      .request(`diamond-gps-keepalive-${safeLedgerKey}`, () => {
        return new Promise<void>((resolve) => {
          if (cancelled) {
            resolve();
            return;
          }
          releaseLock = resolve;
        });
      })
      .catch(() => {
        // Ignore if locks API restricted in iframe
      });

    return () => {
      cancelled = true;
      releaseLock?.();
    };
  }, [identity, alwaysOnGps, safeLedgerKey]);

  // Optional Screen Wake Lock so the phone stays awake during active GPS tracking
  useEffect(() => {
    if (!identity || !keepScreenAwake || !wakeLockSupported) {
      setWakeLockActive(false);
      return;
    }

    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const acquireWakeLock = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      try {
        const navWake = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> };
        };
        if (!navWake.wakeLock) return;
        const lock = await navWake.wakeLock.request('screen');
        if (disposed) {
          await lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
        setWakeLockActive(true);
        lock.addEventListener('release', () => {
          if (sentinel === lock) {
            sentinel = null;
            setWakeLockActive(false);
          }
        });
      } catch {
        setWakeLockActive(false);
      }
    };

    void acquireWakeLock();
    const onVis = () => {
      if (document.visibilityState === 'visible' && !sentinel) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVis);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
      setWakeLockActive(false);
    };
  }, [identity, keepScreenAwake, wakeLockSupported]);

  // Real-time SSE stream + fallback polling for all members' presence dots
  useEffect(() => {
    let closed = false;
    let eventSource: EventSource | null = null;

    const fetchPresenceSnapshot = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      try {
        const res = await fetch(
          `/api/presence?ledgerKey=${encodeURIComponent(safeLedgerKey)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || closed) return;
        const data = (await res.json()) as {
          records?: GpsPresenceRecord[];
          serverTime?: number;
        };
        if (typeof data.serverTime === 'number') {
          setServerClockOffsetMs(data.serverTime - Date.now());
        }
        if (Array.isArray(data.records)) {
          const map: Record<number, GpsPresenceRecord> = {};
          for (const rec of data.records) {
            const norm = normalizeRemoteRecord(rec);
            map[norm.rowNo] = norm;
          }
          setRemoteRecords(map);
        }
      } catch {
        // Ignore transient poll error
      }
    };

    void fetchPresenceSnapshot();

    if (typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource(
          `/api/presence/stream?ledgerKey=${encodeURIComponent(safeLedgerKey)}`
        );
        eventSource.addEventListener('snapshot', (ev) => {
          if (closed) return;
          try {
            const parsed = JSON.parse((ev as MessageEvent).data) as {
              records?: GpsPresenceRecord[];
              serverTime?: number;
            };
            if (typeof parsed.serverTime === 'number') {
              setServerClockOffsetMs(parsed.serverTime - Date.now());
            }
            if (Array.isArray(parsed.records)) {
              const map: Record<number, GpsPresenceRecord> = {};
              for (const rec of parsed.records) {
                const norm = normalizeRemoteRecord(rec);
                map[norm.rowNo] = norm;
              }
              setRemoteRecords(map);
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
        eventSource.addEventListener('upsert', (ev) => {
          if (closed) return;
          try {
            const rec = JSON.parse((ev as MessageEvent).data) as GpsPresenceRecord;
            if (rec && typeof rec.rowNo === 'number') {
              const norm = normalizeRemoteRecord(rec);
              setRemoteRecords((prev) => ({
                ...prev,
                [norm.rowNo]: norm,
              }));
            }
          } catch {
            // Ignore malformed SSE payload
          }
        });
      } catch {
        // Fallback polling continues below
      }
    }

    const pollTimer = window.setInterval(() => {
      void fetchPresenceSnapshot();
    }, POLL_FALLBACK_MS);

    const tickTimer = window.setInterval(() => {
      setNowTick(Date.now() + clockOffsetRef.current);
    }, 10_000);

    return () => {
      closed = true;
      eventSource?.close();
      window.clearInterval(pollTimer);
      window.clearInterval(tickTimer);
    };
  }, [safeLedgerKey]);

  // Real-time Firestore listener for cross-device / cross-instance GPS presence
  useEffect(() => {
    const unsub = subscribeGpsPresence(safeLedgerKey, (recordsMap, serverDelta) => {
      if (typeof serverDelta === 'number' && Number.isFinite(serverDelta)) {
        setServerClockOffsetMs(serverDelta);
      }
      setFirestoreRecords(recordsMap);
    });
    return () => unsub();
  }, [safeLedgerKey]);

  const presenceByRow = useMemo(() => {
    const merged: Record<number, GpsPresenceRecord> = {};
    const allRowNos = new Set<number>([
      ...Object.keys(remoteRecords).map(Number),
      ...Object.keys(firestoreRecords).map(Number),
    ]);

    for (const rowNo of allRowNos) {
      if (!Number.isInteger(rowNo)) continue;
      const apiRec = remoteRecords[rowNo];
      const fsRec = firestoreRecords[rowNo];
      if (apiRec && !fsRec) {
        merged[rowNo] = apiRec;
      } else if (fsRec && !apiRec) {
        merged[rowNo] = fsRec;
      } else if (apiRec && fsRec) {
        const fsHasMoreTrail = fsRec.trail.length > apiRec.trail.length;
        const newerIsFs =
          fsRec.lastSeenAt > apiRec.lastSeenAt + 1500 ||
          (Math.abs(fsRec.lastSeenAt - apiRec.lastSeenAt) <= 1500 &&
            (fsRec.lat !== null && apiRec.lat === null ? true : fsHasMoreTrail));
        merged[rowNo] = newerIsFs ? fsRec : apiRec;
      }
    }

    if (identity) {
      const remoteSelf = merged[identity.rowNo];
      const serverNow = Date.now() + serverClockOffsetMs;
      merged[identity.rowNo] = {
        rowNo: identity.rowNo,
        name: identity.name,
        deviceId: identity.deviceId,
        online: true,
        lat: localGps.lat ?? remoteSelf?.lat ?? null,
        lng: localGps.lng ?? remoteSelf?.lng ?? null,
        accuracy: localGps.accuracy ?? remoteSelf?.accuracy ?? null,
        speedKmh: localGps.speedKmh ?? remoteSelf?.speedKmh ?? null,
        headingDeg: localGps.headingDeg ?? remoteSelf?.headingDeg ?? null,
        gpsStatus: localGps.gpsStatus,
        distanceMeters: localGps.distanceMeters,
        trail: localGps.trail,
        updatedAt: localGps.updatedAt || remoteSelf?.updatedAt || serverNow,
        lastSeenAt: serverNow,
      };
    }
    return merged;
  }, [identity, localGps, remoteRecords, firestoreRecords, serverClockOffsetMs]);

  return {
    identity,
    needsIdentityConfirmation: identity === null,
    localGps,
    presenceByRow,
    nowMs: nowTick + serverClockOffsetMs,
    alwaysOnGps,
    setAlwaysOnGps,
    keepScreenAwake,
    wakeLockActive,
    wakeLockSupported,
    toggleKeepScreenAwake,
    confirmIdentity,
    resetIdentity,
    resetMyTrail,
    requestFreshGpsFix,
  };
}
