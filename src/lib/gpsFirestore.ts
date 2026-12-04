import {
  collection,
  doc,
  getDocFromServer,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  isOfflineFirestoreError,
  OperationType,
} from './firebase';
import {
  GpsLocationStatus,
  GpsPresenceRecord,
  GpsTrailPoint,
} from '../types/ledger';

const GPS_PRESENCE_COLLECTION = 'gpsPresence';
const MAX_FIRESTORE_TRAIL_POINTS = 150;

const knownCreatedAtMap = new Map<string, Timestamp>();
const activeWrites = new Map<string, Promise<void>>();
const queuedPayloads = new Map<string, PublishGpsPresenceInput>();

export function sanitizeGpsLedgerKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'main';
}

function sanitizeDeviceId(raw: string, rowNo: number): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || `dev-${rowNo}`;
}

export function getGpsPresenceDocId(ledgerKey: string, rowNo: number): string {
  const safeKey = sanitizeGpsLedgerKey(ledgerKey).slice(0, 56);
  const cleanRow = Math.max(1, Math.min(300, Math.round(Number(rowNo) || 1)));
  return `${safeKey}__row-${cleanRow}`;
}

function downsampleTrailForFirestore(
  points: GpsTrailPoint[],
  maxPoints: number = MAX_FIRESTORE_TRAIL_POINTS
): GpsTrailPoint[] {
  const valid: GpsTrailPoint[] = [];
  for (const item of points) {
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
      valid.push({
        lat: Number(lat.toFixed(7)),
        lng: Number(lng.toFixed(7)),
        t: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
      });
    }
  }
  if (valid.length <= maxPoints) return valid;
  const result: GpsTrailPoint[] = [valid[0]];
  const innerCount = maxPoints - 2;
  const step = (valid.length - 2) / innerCount;
  for (let i = 0; i < innerCount; i++) {
    const idx = Math.min(valid.length - 2, Math.max(1, Math.round(1 + i * step)));
    const pt = valid[idx];
    if (pt !== result[result.length - 1]) {
      result.push(pt);
    }
  }
  result.push(valid[valid.length - 1]);
  return result;
}

function normalizeFiniteOrNull(
  raw: unknown,
  min: number,
  max: number,
  decimals: number | null = null
): number | null {
  if (raw === null || raw === undefined) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  if (decimals === null) return Math.round(num);
  const factor = Math.pow(10, decimals);
  return Math.round(num * factor) / factor;
}

function normalizeGpsStatus(raw: unknown): GpsLocationStatus {
  if (
    raw === 'locked' ||
    raw === 'acquiring' ||
    raw === 'denied' ||
    raw === 'unavailable'
  ) {
    return raw;
  }
  return 'acquiring';
}

export function subscribeGpsPresence(
  ledgerKey: string,
  onData: (records: Record<number, GpsPresenceRecord>, serverClockDeltaMs: number | null) => void
): () => void {
  const safeKey = sanitizeGpsLedgerKey(ledgerKey);
  const q = query(
    collection(db, GPS_PRESENCE_COLLECTION),
    where('ledgerKey', '==', safeKey)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const map: Record<number, GpsPresenceRecord> = {};
      let latestDelta: number | null = null;
      const nowLocal = Date.now();

      for (const docSnap of snapshot.docs) {
        const data = docSnap.data() as Record<string, unknown>;
        const rowNo = Number(data.rowNo);
        if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;

        if (data.createdAt instanceof Timestamp) {
          knownCreatedAtMap.set(docSnap.id, data.createdAt);
        }

        const updatedAtTs = data.updatedAt instanceof Timestamp ? data.updatedAt : null;
        const lastSeenMs =
          typeof data.lastSeenMs === 'number' && Number.isFinite(data.lastSeenMs) && data.lastSeenMs > 0
            ? Math.round(data.lastSeenMs)
            : nowLocal;
        const serverMs = updatedAtTs ? updatedAtTs.toMillis() : lastSeenMs;

        if (updatedAtTs && !snapshot.metadata.fromCache) {
          latestDelta = serverMs - nowLocal;
        }

        const cleanName =
          typeof data.name === 'string' && data.name.trim()
            ? data.name.trim().slice(0, 80)
            : `Nomor ${rowNo}`;
        const rawDist = Number(data.distanceMeters);
        const distanceMeters =
          Number.isFinite(rawDist) && rawDist >= 0 && rawDist <= 5_000_000
            ? Math.round(rawDist * 10) / 10
            : 0;

        map[rowNo] = {
          rowNo,
          name: cleanName,
          deviceId:
            typeof data.deviceId === 'string' && data.deviceId.trim()
              ? data.deviceId.trim().slice(0, 80)
              : `dev-${rowNo}`,
          online: data.online === true,
          lat: normalizeFiniteOrNull(data.lat, -90, 90, 7),
          lng: normalizeFiniteOrNull(data.lng, -180, 180, 7),
          accuracy: normalizeFiniteOrNull(data.accuracy, 0, 100000, null),
          speedKmh: normalizeFiniteOrNull(data.speedKmh, 0, 400, 1),
          headingDeg: normalizeFiniteOrNull(data.headingDeg, 0, 360, null),
          gpsStatus: normalizeGpsStatus(data.gpsStatus),
          distanceMeters,
          trail: Array.isArray(data.trail)
            ? downsampleTrailForFirestore(data.trail as GpsTrailPoint[])
            : [],
          updatedAt: serverMs,
          lastSeenAt: serverMs,
        };
      }

      onData(map, latestDelta);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, GPS_PRESENCE_COLLECTION, {
          suppressOfflineConsole: true,
        });
      } catch {
        // Non-fatal fallback; /api/presence SSE continues
      }
    }
  );
}

export interface PublishGpsPresenceInput {
  ledgerKey: string;
  rowNo: number;
  name: string;
  deviceId: string;
  online: boolean;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
  speedKmh: number | null;
  headingDeg: number | null;
  gpsStatus: GpsLocationStatus;
  distanceMeters: number;
  trail: GpsTrailPoint[];
}

async function writeGpsPresenceNow(input: PublishGpsPresenceInput): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  const safeKey = sanitizeGpsLedgerKey(input.ledgerKey);
  const rowNo = Math.max(1, Math.min(300, Math.round(Number(input.rowNo) || 1)));
  const docId = getGpsPresenceDocId(safeKey, rowNo);
  const docRef = doc(db, GPS_PRESENCE_COLLECTION, docId);
  const cleanName = (input.name.trim() || `Nomor ${rowNo}`).slice(0, 80);
  const cleanDeviceId = sanitizeDeviceId(input.deviceId, rowNo);
  const cleanDist =
    Number.isFinite(input.distanceMeters) && input.distanceMeters >= 0
      ? Math.min(5_000_000, Math.round(input.distanceMeters * 10) / 10)
      : 0;
  const cleanTrail = downsampleTrailForFirestore(input.trail, MAX_FIRESTORE_TRAIL_POINTS);

  const mutableFields = {
    name: cleanName,
    deviceId: cleanDeviceId,
    online: Boolean(input.online),
    lat: normalizeFiniteOrNull(input.lat, -90, 90, 7),
    lng: normalizeFiniteOrNull(input.lng, -180, 180, 7),
    accuracy: normalizeFiniteOrNull(input.accuracy, 0, 100000, null),
    speedKmh: normalizeFiniteOrNull(input.speedKmh, 0, 400, 1),
    headingDeg: normalizeFiniteOrNull(input.headingDeg, 0, 360, null),
    gpsStatus: normalizeGpsStatus(input.gpsStatus),
    distanceMeters: cleanDist,
    trail: cleanTrail,
    lastSeenMs: Math.max(1, Math.round(Date.now())),
    updatedAt: serverTimestamp(),
  };

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      if (snap.exists()) {
        const snapData = snap.data() as Record<string, unknown>;
        if (snapData.createdAt instanceof Timestamp) {
          knownCreatedAtMap.set(docId, snapData.createdAt);
        }
        tx.update(docRef, mutableFields);
      } else {
        tx.set(docRef, {
          id: docId,
          ledgerKey: safeKey,
          rowNo,
          ...mutableFields,
          createdAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      return;
    }
    try {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `${GPS_PRESENCE_COLLECTION}/${docId}`,
        { suppressOfflineConsole: true }
      );
    } catch {
      // Non-fatal fallback; /api/presence SSE continues
    }
  }
}

export async function publishGpsPresenceToFirestore(
  input: PublishGpsPresenceInput
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  const safeKey = sanitizeGpsLedgerKey(input.ledgerKey);
  const rowNo = Math.max(1, Math.min(300, Math.round(Number(input.rowNo) || 1)));
  const docId = getGpsPresenceDocId(safeKey, rowNo);

  const existingPromise = activeWrites.get(docId);
  if (existingPromise) {
    queuedPayloads.set(docId, input);
    await existingPromise;
    return;
  }

  const runLoop = (async () => {
    let nextInput: PublishGpsPresenceInput | undefined = input;
    while (nextInput) {
      await writeGpsPresenceNow(nextInput);
      nextInput = queuedPayloads.get(docId);
      if (nextInput) {
        queuedPayloads.delete(docId);
      }
    }
  })().finally(() => {
    activeWrites.delete(docId);
  });

  activeWrites.set(docId, runLoop);
  await runLoop;
}

export async function markRowOfflineInFirestore(
  ledgerKey: string,
  rowNo: number
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }

  const safeKey = sanitizeGpsLedgerKey(ledgerKey);
  const cleanRow = Math.max(1, Math.min(300, Math.round(Number(rowNo) || 1)));
  const docId = getGpsPresenceDocId(safeKey, cleanRow);
  const docRef = doc(db, GPS_PRESENCE_COLLECTION, docId);

  try {
    if (!knownCreatedAtMap.has(docId)) {
      const snap = await getDocFromServer(docRef);
      if (!snap.exists()) return;
      const snapData = snap.data() as Record<string, unknown>;
      if (snapData.createdAt instanceof Timestamp) {
        knownCreatedAtMap.set(docId, snapData.createdAt);
      }
    }
    await updateDoc(docRef, {
      online: false,
      lastSeenMs: Math.max(1, Math.round(Date.now())),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient offline/not-found errors on unload or row switch
  }
}
