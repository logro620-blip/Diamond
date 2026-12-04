import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' &&
    fs.existsSync(path.join(DIST_DIR, 'index.html')));

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = 8 * 1024 * 1024;
const PRIMARY_TIMEOUT_MS = 22000;
const FALLBACK_TIMEOUT_MS = 25000;
const PRESENCE_STALE_MS = 300_000;
const PRESENCE_PERSIST_PATH = path.join(os.tmpdir(), 'diamond-gps-presence-v1.json');

let cachedAiClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedAiClient && cachedAiClient.apiKey === apiKey) {
    return cachedAiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAiClient = { apiKey, client };
  return client;
}

interface ScanItemCodeInput {
  code: string;
  label: string;
}

interface ScanMemberInput {
  rowNo: number;
  name: string;
}

interface ScanResponseQuantity {
  code: string;
  qty: number;
}

interface ScanResponseRow {
  rowNo: number;
  matchedName?: string;
  quantities: ScanResponseQuantity[];
  bayar?: number;
}

function normalizeBayarValue(raw: unknown): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(100_000_000, num);
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function parseJsonLenient(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const candidates = [trimmed];
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fencedMatch?.[1]) {
    candidates.push(fencedMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function extractErrStatus(err: unknown): number {
  if (
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
  ) {
    return (err as { status: number }).status;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match = /\b(400|401|403|404|408|429|500|502|503|504)\b/.exec(msg);
  return match ? parseInt(match[1], 10) : 500;
}

function extractErrMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err ?? '');
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`${label} timeout setelah ${ms}ms`);
          (timeoutErr as Error & { status?: number }).status = 408;
          reject(timeoutErr);
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function parseColumnCText(raw: string): { c: number; sdk: number } | null {
  const text = raw.trim().toLowerCase();
  if (!text || text === '-' || text === '0') return null;

  const hasCup = /(?:\b|\d)(?:cup|cap)\b/.test(text);
  const hasSdk = /(?:\b|\d)(?:sdk|sendok)\b/.test(text);

  if (hasCup && hasSdk) {
    const cupMatch =
      /(\d+)\s*(?:cup|cap)\b/.exec(text) || /\b(?:cup|cap)\s*(\d+)/.exec(text);
    const sdkMatch =
      /(\d+)\s*(?:sdk|sendok)\b/.exec(text) ||
      /(?:\b|\d)(?:sdk|sendok)\s*(\d+)/.exec(text);
    const cQty = cupMatch
      ? Math.min(9999, Math.max(0, parseInt(cupMatch[1], 10) || 0))
      : 1;
    const sdkQty = sdkMatch
      ? Math.min(9999, Math.max(0, parseInt(sdkMatch[1], 10) || 0))
      : 1;
    return { c: cQty, sdk: sdkQty };
  }

  if (hasCup) {
    const numMatch = /(\d+)/.exec(text);
    const cQty = numMatch
      ? Math.min(9999, Math.max(0, parseInt(numMatch[1], 10) || 0))
      : 1;
    return { c: cQty, sdk: 0 };
  }

  if (hasSdk) {
    const numMatch = /(\d+)/.exec(text);
    const sdkQty = numMatch
      ? Math.min(9999, Math.max(0, parseInt(numMatch[1], 10) || 0))
      : 1;
    return { c: 0, sdk: sdkQty };
  }

  if (/^\d+$/.test(text)) {
    const qty = Math.min(9999, Math.max(0, parseInt(text, 10) || 0));
    if (qty > 0) {
      return { c: qty, sdk: qty };
    }
  }

  return null;
}

function sanitizeItemCodes(raw: unknown): ScanItemCodeInput[] {
  const fallback: ScanItemCodeInput[] = [
    { code: 'S', label: 'Es Cream' },
    { code: 'T', label: 'Toping' },
    { code: 'M', label: 'Misis' },
    { code: 'J', label: 'Jelly' },
    { code: 'I', label: 'Cup Kertas' },
    { code: 'C', label: 'Coklat' },
    { code: 'SDK', label: 'Sendok' },
  ];

  if (!Array.isArray(raw)) return fallback;

  const cleaned: ScanItemCodeInput[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 30)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const code = sanitizeText(obj.code, 20);
    if (!code) continue;
    const upper = code.toUpperCase();
    if (seen.has(upper)) continue;
    seen.add(upper);
    const label = sanitizeText(obj.label, 40) || code;
    cleaned.push({ code, label });
  }

  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeMembers(raw: unknown): ScanMemberInput[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ScanMemberInput[] = [];
  const seen = new Set<number>();

  for (const entry of raw.slice(0, 300)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rowNo = Number(obj.rowNo);
    if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;
    if (seen.has(rowNo)) continue;
    seen.add(rowNo);
    cleaned.push({
      rowNo,
      name: sanitizeText(obj.name, 80),
    });
  }

  return cleaned.sort((a, b) => a.rowNo - b.rowNo);
}

function sanitizeManifestSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function formatManifestStoreName(slug: string): string {
  if (!slug || slug === 'baru') return 'Toko Baru';
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function buildDynamicManifest(slugInput: string, nameInput: string, modeInput: string) {
  const slug = sanitizeManifestSlug(slugInput);
  const icons = [
    {
      src: '/pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ];

  if (!slug) {
    return {
      id: '/',
      name: 'DIAMOND',
      short_name: 'DIAMOND',
      description:
        'Aplikasi pembukuan harian untuk mencatat kode S-T-M-J-I-C, saldo awal, total tagihan, pembayaran, dan sisa piutang secara otomatis.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#1d4ed8',
      background_color: '#ffffff',
      icons,
    };
  }

  const cleanName = sanitizeText(nameInput, 40) || formatManifestStoreName(slug);
  const isQueryMode = modeInput === 'query';
  const storeBase = isQueryMode
    ? `/?toko=${encodeURIComponent(slug)}`
    : `/toko/${encodeURIComponent(slug)}`;
  const startUrl = isQueryMode
    ? `/?toko=${encodeURIComponent(slug)}&pwa=1`
    : `/toko/${encodeURIComponent(slug)}?pwa=1`;
  const scope = isQueryMode ? '/' : `/toko/${encodeURIComponent(slug)}`;

  return {
    id: storeBase,
    name: `DIAMOND — ${cleanName}`,
    short_name: cleanName.slice(0, 12),
    description: `Buku kas harian terpisah untuk ${cleanName}. Data tersimpan khusus untuk toko ini.`,
    start_url: startUrl,
    scope,
    display: 'standalone',
    theme_color: '#1d4ed8',
    background_color: '#ffffff',
    icons,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/manifest', (req: Request, res: Response) => {
    const rawToko = typeof req.query.toko === 'string' ? req.query.toko : '';
    const rawName = typeof req.query.name === 'string' ? req.query.name : '';
    const rawMode = typeof req.query.mode === 'string' ? req.query.mode : '';
    const manifest = buildDynamicManifest(rawToko, rawName, rawMode);
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(JSON.stringify(manifest, null, 2));
  });

  app.use('/api', express.json({ limit: '10mb' }));
  app.use('/api/presence', express.text({ type: 'text/plain', limit: '32kb' }));

  interface ServerTrailPoint {
    lat: number;
    lng: number;
    t: number;
  }

  interface ServerPresenceRecord {
    rowNo: number;
    name: string;
    deviceId: string;
    online: boolean;
    lat: number | null;
    lng: number | null;
    accuracy: number | null;
    speedKmh: number | null;
    headingDeg: number | null;
    gpsStatus: 'locked' | 'acquiring' | 'denied' | 'unavailable';
    distanceMeters: number;
    trail: ServerTrailPoint[];
    updatedAt: number;
    lastSeenAt: number;
  }

  const sanitizeTrailList = (raw: unknown): ServerTrailPoint[] => {
    if (!Array.isArray(raw)) return [];
    const cleaned: ServerTrailPoint[] = [];
    for (const item of raw.slice(-600)) {
      if (!item || typeof item !== 'object') continue;
      const pt = item as Record<string, unknown>;
      const lat = Number(pt.lat);
      const lng = Number(pt.lng);
      const t = Number(pt.t);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        continue;
      }
      cleaned.push({
        lat: Number(lat.toFixed(7)),
        lng: Number(lng.toFixed(7)),
        t: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
      });
    }
    return cleaned;
  };

  const serverHaversineMeters = (
    lat1: number,
    lng1: number,
    lat2: number,
    lng2: number
  ): number => {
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
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  const presenceByLedger = new Map<string, Map<number, ServerPresenceRecord>>();
  const presenceSseClients = new Map<string, Set<Response>>();
  let presencePersistTimer: ReturnType<typeof setTimeout> | null = null;

  const sanitizeLedgerKey = (raw: unknown): string => {
    const cleaned =
      typeof raw === 'string'
        ? raw
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .slice(0, 64)
        : '';
    return cleaned || 'main';
  };

  const normalizePresenceBody = (req: Request): Record<string, unknown> => {
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
      return req.body as Record<string, unknown>;
    }
    if (typeof req.body === 'string' && req.body.trim()) {
      try {
        const parsed = JSON.parse(req.body) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Ignore malformed beacon JSON
      }
    }
    return {};
  };

  const loadPersistedPresence = () => {
    try {
      if (!fs.existsSync(PRESENCE_PERSIST_PATH)) return;
      const raw = fs.readFileSync(PRESENCE_PERSIST_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, ServerPresenceRecord[]>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [ledgerKey, list] of Object.entries(parsed)) {
        if (!Array.isArray(list)) continue;
        const safeKey = sanitizeLedgerKey(ledgerKey);
        const rowMap = new Map<number, ServerPresenceRecord>();
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rowNo = Number(item.rowNo);
          if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;
          rowMap.set(rowNo, {
            rowNo,
            name: sanitizeText(item.name, 80),
            deviceId: sanitizeText(item.deviceId, 80) || 'restored',
            online:
              item.online === true &&
              Date.now() - (Number(item.lastSeenAt) || 0) <= PRESENCE_STALE_MS,
            lat: typeof item.lat === 'number' && Number.isFinite(item.lat) ? item.lat : null,
            lng: typeof item.lng === 'number' && Number.isFinite(item.lng) ? item.lng : null,
            accuracy:
              typeof item.accuracy === 'number' && Number.isFinite(item.accuracy)
                ? item.accuracy
                : null,
            speedKmh:
              typeof item.speedKmh === 'number' && Number.isFinite(item.speedKmh)
                ? item.speedKmh
                : null,
            headingDeg:
              typeof item.headingDeg === 'number' && Number.isFinite(item.headingDeg)
                ? item.headingDeg
                : null,
            gpsStatus:
              item.gpsStatus === 'locked' ||
              item.gpsStatus === 'denied' ||
              item.gpsStatus === 'unavailable'
                ? item.gpsStatus
                : 'acquiring',
            distanceMeters:
              typeof item.distanceMeters === 'number' &&
              Number.isFinite(item.distanceMeters) &&
              item.distanceMeters >= 0
                ? Math.min(5_000_000, Math.round(item.distanceMeters * 10) / 10)
                : 0,
            trail: sanitizeTrailList(item.trail),
            updatedAt: Number(item.updatedAt) || Date.now(),
            lastSeenAt: Number(item.lastSeenAt) || Date.now(),
          });
        }
        if (rowMap.size > 0) {
          presenceByLedger.set(safeKey, rowMap);
        }
      }
    } catch {
      // Ignore corrupt tmp cache
    }
  };

  const schedulePersistPresence = () => {
    if (presencePersistTimer) return;
    presencePersistTimer = setTimeout(() => {
      presencePersistTimer = null;
      try {
        const snapshot: Record<string, ServerPresenceRecord[]> = {};
        for (const [key, rowMap] of presenceByLedger.entries()) {
          snapshot[key] = Array.from(rowMap.values());
        }
        fs.writeFileSync(PRESENCE_PERSIST_PATH, JSON.stringify(snapshot), 'utf8');
      } catch {
        // Ignore tmp write errors
      }
    }, 1500);
  };

  const getLedgerPresenceList = (ledgerKey: string): ServerPresenceRecord[] => {
    const now = Date.now();
    const rowMap = presenceByLedger.get(ledgerKey);
    if (!rowMap) return [];
    const list: ServerPresenceRecord[] = [];
    for (const rec of rowMap.values()) {
      const isFreshOnline = rec.online && now - rec.lastSeenAt <= PRESENCE_STALE_MS;
      if (rec.online && !isFreshOnline) {
        rec.online = false;
      }
      list.push({ ...rec, online: isFreshOnline });
    }
    return list.sort((a, b) => a.rowNo - b.rowNo);
  };

  const broadcastPresenceEvent = (
    ledgerKey: string,
    eventName: string,
    payload: unknown
  ) => {
    const clients = presenceSseClients.get(ledgerKey);
    if (!clients || clients.size === 0) return;
    const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const clientRes of clients) {
      try {
        clientRes.write(message);
      } catch {
        clients.delete(clientRes);
      }
    }
  };

  loadPersistedPresence();

  app.get('/api/presence', (req: Request, res: Response) => {
    const ledgerKey = sanitizeLedgerKey(req.query.ledgerKey);
    const records = getLedgerPresenceList(ledgerKey);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      serverTime: Date.now(),
      staleMs: PRESENCE_STALE_MS,
      records,
    });
  });

  app.get('/api/presence/stream', (req: Request, res: Response) => {
    const ledgerKey = sanitizeLedgerKey(req.query.ledgerKey);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let clients = presenceSseClients.get(ledgerKey);
    if (!clients) {
      clients = new Set<Response>();
      presenceSseClients.set(ledgerKey, clients);
    }
    clients.add(res);

    const initialRecords = getLedgerPresenceList(ledgerKey);
    res.write(
      `event: snapshot\ndata: ${JSON.stringify({
        serverTime: Date.now(),
        staleMs: PRESENCE_STALE_MS,
        records: initialRecords,
      })}\n\n`
    );

    const keepaliveTimer = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepaliveTimer);
        clients?.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepaliveTimer);
      clients?.delete(res);
      if (clients && clients.size === 0) {
        presenceSseClients.delete(ledgerKey);
      }
    });
  });

  app.post('/api/presence', (req: Request, res: Response) => {
    const body = normalizePresenceBody(req);
    const ledgerKey = sanitizeLedgerKey(body.ledgerKey);
    const rowNo = Number(body.rowNo);
    if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) {
      res.status(400).json({ error: 'Nomor urut harus antara 1 sampai 300.' });
      return;
    }

    const name = sanitizeText(body.name, 80);
    if (!name) {
      res.status(400).json({ error: 'Nama wajib diisi.' });
      return;
    }

    const deviceId = sanitizeText(body.deviceId, 80) || `dev-${rowNo}`;
    const now = Date.now();
    const rawLat = body.lat === null || body.lat === undefined ? null : Number(body.lat);
    const rawLng = body.lng === null || body.lng === undefined ? null : Number(body.lng);
    const hasValidCoords =
      rawLat !== null &&
      rawLng !== null &&
      Number.isFinite(rawLat) &&
      Number.isFinite(rawLng) &&
      rawLat >= -90 &&
      rawLat <= 90 &&
      rawLng >= -180 &&
      rawLng <= 180;

    let rowMap = presenceByLedger.get(ledgerKey);
    if (!rowMap) {
      rowMap = new Map<number, ServerPresenceRecord>();
      presenceByLedger.set(ledgerKey, rowMap);
    }

    const prev = rowMap.get(rowNo);
    const rawAccuracy = Number(body.accuracy);
    const accuracy =
      Number.isFinite(rawAccuracy) && rawAccuracy >= 0
        ? Math.min(100_000, Math.round(rawAccuracy))
        : hasValidCoords
        ? null
        : prev?.accuracy ?? null;
    const rawSpeed = Number(body.speedKmh);
    const speedKmh =
      Number.isFinite(rawSpeed) && rawSpeed >= 0 && rawSpeed <= 400
        ? Math.round(rawSpeed * 10) / 10
        : hasValidCoords
        ? 0
        : prev?.speedKmh ?? null;
    const rawHeading = Number(body.headingDeg);
    const headingDeg =
      Number.isFinite(rawHeading) && rawHeading >= 0 && rawHeading <= 360
        ? Math.round(rawHeading)
        : prev?.headingDeg ?? null;

    const rawGpsStatus = body.gpsStatus;
    const gpsStatus: ServerPresenceRecord['gpsStatus'] =
      rawGpsStatus === 'locked' ||
      rawGpsStatus === 'acquiring' ||
      rawGpsStatus === 'denied' ||
      rawGpsStatus === 'unavailable'
        ? rawGpsStatus
        : hasValidCoords
        ? 'locked'
        : 'acquiring';

    const online = body.online !== false;
    const resetTrail = body.resetTrail === true;
    const sameDevice = prev?.deviceId === deviceId;

    let nextTrail: ServerTrailPoint[] = [];
    let nextDistanceMeters = 0;

    if (!resetTrail) {
      const clientTrail = Array.isArray(body.trail) ? sanitizeTrailList(body.trail) : null;
      const rawClientDist = Number(body.distanceMeters);
      const hasClientDist =
        Number.isFinite(rawClientDist) && rawClientDist >= 0 && rawClientDist <= 5_000_000;

      if (clientTrail && clientTrail.length > 0) {
        nextTrail = clientTrail;
        nextDistanceMeters = hasClientDist
          ? Math.round(rawClientDist * 10) / 10
          : sameDevice && prev
          ? prev.distanceMeters
          : 0;
      } else if (sameDevice && prev) {
        nextTrail = [...prev.trail];
        nextDistanceMeters = prev.distanceMeters;
        if (hasValidCoords) {
          const cleanLat = Number(rawLat.toFixed(7));
          const cleanLng = Number(rawLng.toFixed(7));
          const lastPt = nextTrail[nextTrail.length - 1];
          if (!lastPt) {
            nextTrail.push({ lat: cleanLat, lng: cleanLng, t: now });
          } else {
            const stepDist = serverHaversineMeters(
              lastPt.lat,
              lastPt.lng,
              cleanLat,
              cleanLng
            );
            if (stepDist >= 4 && stepDist <= 2000 && (accuracy === null || accuracy <= 65)) {
              nextTrail.push({ lat: cleanLat, lng: cleanLng, t: now });
              if (nextTrail.length > 600) {
                nextTrail = nextTrail.slice(-600);
              }
              nextDistanceMeters = Math.round((nextDistanceMeters + stepDist) * 10) / 10;
            }
          }
        }
        if (hasClientDist && rawClientDist > nextDistanceMeters) {
          nextDistanceMeters = Math.round(rawClientDist * 10) / 10;
        }
      } else if (hasValidCoords) {
        nextTrail = [{ lat: Number(rawLat.toFixed(7)), lng: Number(rawLng.toFixed(7)), t: now }];
        nextDistanceMeters = hasClientDist ? Math.round(rawClientDist * 10) / 10 : 0;
      }
    }

    const nextRecord: ServerPresenceRecord = {
      rowNo,
      name,
      deviceId,
      online,
      lat: hasValidCoords ? Number(rawLat.toFixed(7)) : prev?.lat ?? null,
      lng: hasValidCoords ? Number(rawLng.toFixed(7)) : prev?.lng ?? null,
      accuracy,
      speedKmh,
      headingDeg,
      gpsStatus,
      distanceMeters: nextDistanceMeters,
      trail: nextTrail,
      updatedAt: hasValidCoords ? now : prev?.updatedAt ?? now,
      lastSeenAt: now,
    };

    rowMap.set(rowNo, nextRecord);
    schedulePersistPresence();
    broadcastPresenceEvent(ledgerKey, 'upsert', nextRecord);

    res.json({ ok: true, record: nextRecord, serverTime: now });
  });

  app.post('/api/presence/offline', (req: Request, res: Response) => {
    const body = normalizePresenceBody(req);
    const ledgerKey = sanitizeLedgerKey(body.ledgerKey);
    const rowNo = Number(body.rowNo);
    if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) {
      res.status(400).json({ error: 'Nomor urut tidak valid.' });
      return;
    }

    const deviceId = sanitizeText(body.deviceId, 80);
    const rowMap = presenceByLedger.get(ledgerKey);
    const existing = rowMap?.get(rowNo);
    if (existing) {
      if (!deviceId || existing.deviceId === deviceId) {
        const updated: ServerPresenceRecord = {
          ...existing,
          online: false,
          lastSeenAt: Date.now(),
        };
        rowMap?.set(rowNo, updated);
        schedulePersistPresence();
        broadcastPresenceEvent(ledgerKey, 'upsert', updated);
      }
    }
    res.json({ ok: true });
  });

  app.post('/api/scan-stmjic', async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(500).json({
          error:
            'Layanan pembacaan kamera AI belum aktif karena GEMINI_API_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      let rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (rawMime === 'image/jpg') {
        rawMime = 'image/jpeg';
      }
      if (!ALLOWED_MIME_TYPES.has(rawMime)) {
        res.status(400).json({
          error: 'Format gambar tidak didukung. Gunakan foto JPG, PNG, atau WebP.',
        });
        return;
      }

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'Data gambar tidak ditemukan.' });
        return;
      }

      let cleanBase64 = body.imageBase64.trim();
      const dataUrlMatch = /^data:image\/(?:jpeg|jpg|png|webp);base64,(.+)$/i.exec(cleanBase64);
      if (dataUrlMatch) {
        cleanBase64 = dataUrlMatch[1];
      }
      cleanBase64 = cleanBase64.replace(/\s+/g, '');

      if (
        cleanBase64.length === 0 ||
        cleanBase64.length > MAX_BASE64_CHARS ||
        !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)
      ) {
        res.status(400).json({
          error: 'Ukuran atau format data foto tidak valid (maksimal ~6 MB).',
        });
        return;
      }

      const startedAt = Date.now();
      const itemCodes = sanitizeItemCodes(body.itemCodes);
      const members = sanitizeMembers(body.members);
      const scanMode = body.scanMode === 'accurate' ? 'accurate' : 'fast';

      const codeMap = new Map<string, string>();
      for (const cfg of itemCodes) {
        codeMap.set(cfg.code.toUpperCase(), cfg.code);
      }

      const validRowNos =
        members.length > 0 ? new Set(members.map((m) => m.rowNo)) : null;
      const maxRowNo =
        members.length > 0 ? members[members.length - 1].rowNo : 60;

      const standardSlotCodes = new Set(['S', 'T', 'M', 'J', 'I', 'C', 'SDK']);
      const extraItemCodes = itemCodes.filter(
        (c) => !standardSlotCodes.has(c.code.toUpperCase())
      );

      const codeLegend = itemCodes
        .map((c) => `${c.code}=${c.label}`)
        .join(', ');

      const namedMembers = members.filter((m) => m.name.trim().length > 0);
      const memberLegend =
        namedMembers.length > 0
          ? namedMembers.map((m) => `${m.rowNo}:${m.name}`).join(', ')
          : `Nomor baris valid: 1-${maxRowNo}`;

      const extraCodeRule =
        extraItemCodes.length > 0
          ? `Untuk kode tambahan di luar STMJIC/SDK (${extraItemCodes.map((c) => c.code).join(', ')}), masukkan ke "otherQuantities".`
          : 'Biarkan "otherQuantities" kosong [].';

      const prompt = [
        'Baca foto buku kotak catatan penjualan harian "DIAMOND" (atau tangkapan layar tabel aplikasi) dan salin isi setiap baris sesuai garis kolom dari kiri ke kanan.',
        `Daftar kode item: ${codeLegend}.`,
        `Rentang nomor valid: 1-${maxRowNo}. Daftar nama: ${memberLegend}.`,
        '',
        'URUTAN KOLOM PADA BUKU KOTAK (DARI KIRI KE KANAN, TOTAL 10 KOLOM):',
        '- Kolom 1: Nomor urut (rowNo = 1, 2, 3, dst).',
        '- Kolom 2: colS (S) — kotak pertama tepat di kanan garis nomor urut.',
        '- Kolom 3: colT (T) — kotak ke-3.',
        '- Kolom 4: colM (M) — kotak ke-4.',
        '- Kolom 5: colJ (J) — kotak ke-5.',
        '- Kolom 6: colI (I) — kotak ke-6.',
        '- Kolom 7: colC (C) — kotak sempit ke-7 tepat di sebelah KIRI garis batas kolom uang pertama (Sisa).',
        '- Kolom 8: Sisa (kolom uang nominal ke-1 di kanan C — JANGAN masukkan ke bayar).',
        '- Kolom 9: Total (kolom uang nominal ke-2 — JANGAN masukkan ke bayar).',
        '- Kolom 10: bayar (Bayar — kolom uang nominal ke-3 PALING KANAN, atau kolom "Bayar" di aplikasi).',
        '',
        'ATURAN KETAT PENEMPATAN KOLOM (ANTI GESER):',
        '1. CEK DARI KIRI (S vs T): Banyak baris Kolom 2 (S) kosong dan angka baru mulai di Kolom 3 (T) atau Kolom 4 (M). Jangan geser angka dari T ke S! Jika kotak di bawah S kosong, wajib isi colS="".',
        '2. CEK DARI KANAN (I vs C): Selalu lihat garis vertikal batas antara Kolom 7 (C) dan Kolom 8 (Sisa).',
        '   - Jika kotak ke-7 persis di kiri garis batas Sisa KOSONG (ada celah 1 kotak kosong sebelum angka Sisa), maka angka di sebelah kirinya berada di colI (Kolom 6) dan colC wajib ""! Jangan pernah menggeser angka di Kolom I ke Kolom C.',
        '   - Jika deretan angka mengisi berturut-turut sampai menempel ke garis Sisa (mis. 4 kotak M, J, I, C terisi berurutan), pastikan angka terakhir di kotak ke-7 ikut terbaca ke colC walau tipis.',
        '3. ATURAN KHUSUS KOLOM C (colC):',
        '   - Jika di Kolom 7 (C) HANYA tertulis angka polos (mis. "1" atau "2") tanpa tulisan huruf di sampingnya, salin angkanya persis ("1" atau "2") -> otomatis mengisi C dan SDK.',
        '   - Jika di Kolom 7 (C) tertulis kata "cup" atau "cap" (baik berdiri sendiri maupun bersama angka seperti "1 cup", "1 cap", atau coretan huruf sambung di sebelah angka yang sedikit menyentuh/melewati garis kanan), WAJIB tulis kata "cup" atau "cap" (mis. "cup", "cap", "1 cup", "1 cap") dan JANGAN membuang hurufnya -> hanya mengisi kolom C/Cup saja, SDK=0.',
        '   - Jika di Kolom 7 (C) tertulis kata "sdk" (mis. "sdk", "1 sdk", "2 sdk"), tulis "sdk" (atau angkanya + " sdk") -> hanya mengisi kolom SDK saja, C=0.',
        '   - Jika foto berasal dari layar aplikasi yang sudah memiliki kolom SDK terpisah dari C, set hasSeparateSdkColumn=true dan isi colSdk sesuai sel SDK.',
        '4. TULISAN TANGAN: angka "1" sering berupa garis miring tipis (/ atau |); angka "2" sering mirip z/2 miring; bedakan "3" dan "4"; jika di bagian bawah tabel tertulis baris jumlah per kolom (S..C), gunakan untuk mengecek ulang agar tidak ada angka di S..C yang terlewat atau tertukar kolom.',
        '5. KOLOM BAYAR (Kolom 10): ambil HANYA angka dari kolom uang ke-3 paling kanan (setelah kolom Sisa dan Total) sebagai Rupiah penuh (mis. "21.000"->21000, "265-000"->265000, "40.00"->40000). Jika kolom ke-3 paling kanan kosong, isi bayar=0 (jangan ambil dari kolom Total atau Sisa!).',
        '6. ANTI-KARANG: Jika gambar kosong, polos, gelap, atau tidak memuat tabel angka, set hasReadableTable=false dan rows=[].',
        `7. ${extraCodeRule}`,
      ].join('\n');

      const ai = getGeminiClient(apiKey);
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          hasReadableTable: {
            type: Type.BOOLEAN,
            description:
              'true hanya jika gambar benar-benar memperlihatkan tulisan atau tabel angka STMJIC/Bayar yang terbaca; false jika gambar kosong, polos, gelap, atau buram.',
          },
          summaryNote: {
            type: Type.STRING,
            description:
              'Ringkasan singkat 1 kalimat dalam bahasa Indonesia tentang apa yang benar-benar terlihat di foto.',
          },
          hasSeparateSdkColumn: {
            type: Type.BOOLEAN,
            description:
              'true jika di foto terlihat kolom SDK yang terpisah dari kolom C, false jika hanya ada kolom C (mis. buku kotak S T M J I C).',
          },
          rows: {
            type: Type.ARRAY,
            description:
              'Daftar baris yang memiliki minimal satu angka STMJIC atau Bayar di foto (kosong [] jika hasReadableTable false).',
            items: {
              type: Type.OBJECT,
              properties: {
                rowNo: {
                  type: Type.INTEGER,
                  description: 'Kolom 1: Nomor urut baris (No.) pada tabel.',
                },
                matchedName: {
                  type: Type.STRING,
                  description: 'Nama yang terbaca di foto jika ada, atau "".',
                },
                colS: {
                  type: Type.STRING,
                  description: 'Kolom 2: Isi sel S, "" jika kosong.',
                },
                colT: {
                  type: Type.STRING,
                  description: 'Kolom 3: Isi sel T, "" jika kosong.',
                },
                colM: {
                  type: Type.STRING,
                  description: 'Kolom 4: Isi sel M, "" jika kosong.',
                },
                colJ: {
                  type: Type.STRING,
                  description: 'Kolom 5: Isi sel J, "" jika kosong.',
                },
                colI: {
                  type: Type.STRING,
                  description: 'Kolom 6: Isi sel I, "" jika kosong.',
                },
                colC: {
                  type: Type.STRING,
                  description:
                    'Kolom 7: Isi sel C tepat di kiri kolom uang Sisa (mis. "1", "cup", "cap", "1 cup", "sdk", atau "" jika kosong).',
                },
                colSdk: {
                  type: Type.STRING,
                  description:
                    'Khusus tabel aplikasi yang punya kolom SDK terpisah; untuk buku kotak S T M J I C isi "".',
                },
                bayar: {
                  type: Type.INTEGER,
                  description:
                    'Kolom 10: Nominal Rupiah penuh dari kolom uang ke-3 paling kanan sebelah STMJIC (atau kolom Bayar di aplikasi), atau 0 jika kosong.',
                },
                otherQuantities: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      code: { type: Type.STRING },
                      qty: { type: Type.INTEGER },
                    },
                    required: ['code', 'qty'],
                  },
                },
              },
              required: [
                'rowNo',
                'colS',
                'colT',
                'colM',
                'colJ',
                'colI',
                'colC',
                'colSdk',
                'bayar',
              ],
            },
          },
        },
        required: ['hasReadableTable', 'hasSeparateSdkColumn', 'rows'],
      };

      const attempts: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        timeoutMs: number;
      }> =
        scanMode === 'accurate'
          ? [
              {
                model: 'gemini-3.1-flash-lite',
                thinkingLevel: ThinkingLevel.HIGH,
                timeoutMs: PRIMARY_TIMEOUT_MS,
              },
              {
                model: 'gemini-4-hydrogen',
                thinkingLevel: ThinkingLevel.LOW,
                timeoutMs: FALLBACK_TIMEOUT_MS,
              },
            ]
          : [
              {
                model: 'gemini-3.1-flash-lite',
                thinkingLevel: ThinkingLevel.MEDIUM,
                timeoutMs: PRIMARY_TIMEOUT_MS,
              },
              {
                model: 'gemini-4-hydrogen',
                thinkingLevel: ThinkingLevel.LOW,
                timeoutMs: FALLBACK_TIMEOUT_MS,
              },
            ];

      let parsed: Record<string, unknown> | null = null;
      let usedModel = attempts[0].model;
      let lastError: unknown = null;

      for (const attempt of attempts) {
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model: attempt.model,
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      inlineData: {
                        mimeType: rawMime,
                        data: cleanBase64,
                      },
                    },
                    {
                      text: prompt,
                    },
                  ],
                },
              ],
              config: {
                systemInstruction:
                  'Kamu pembaca OCR tabel pembukuan DIAMOND berpresisi tinggi. Baca setiap sel kolom sesuai garis vertikalnya (No | S | T | M | J | I | C | Sisa | Total | Bayar) tanpa menggeser angka yang kolom kirinya kosong. Jika gambar kosong/polos atau tidak memuat angka tabel, wajib set hasReadableTable=false dan rows=[].',
                thinkingConfig: {
                  thinkingLevel: attempt.thinkingLevel,
                },
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            attempt.timeoutMs,
            attempt.model
          );

          const rawText = response.text?.trim() ?? '';
          const jsonObj = parseJsonLenient(rawText);
          if (!jsonObj) {
            throw new Error(`Respons JSON kosong/tidak valid dari ${attempt.model}`);
          }
          parsed = jsonObj;
          usedModel = attempt.model;
          break;
        } catch (attemptErr) {
          lastError = attemptErr;
          const status = extractErrStatus(attemptErr);
          console.error(
            `[scan-stmjic] attempt ${attempt.model} failed (status ${status}):`,
            extractErrMessage(attemptErr)
          );
          if (status === 400 || status === 401 || status === 403) {
            break;
          }
        }
      }

      if (!parsed) {
        const status = extractErrStatus(lastError);
        const msg = extractErrMessage(lastError);
        if (status === 429) {
          res.status(429).json({
            error: 'Kuota/layanan pembacaan foto AI sedang penuh. Tunggu sebentar lalu coba lagi.',
          });
          return;
        }
        if (status === 401 || status === 403) {
          res.status(500).json({
            error: 'Akses API AI ditolak atau API key belum valid di Settings > Secrets.',
          });
          return;
        }
        if (status === 408) {
          res.status(500).json({
            error: 'Proses pembacaan foto terlalu lama (timeout). Coba mode AI Cepat atau foto yang lebih dekat/terang.',
          });
          return;
        }
        res.status(500).json({
          error:
            msg.includes('JSON')
              ? 'Hasil pembacaan AI belum terbaca rapi. Coba foto ulang dengan cahaya lebih jelas.'
              : 'Layanan AI sedang sibuk atau foto gagal diproses. Silakan coba lagi beberapa detik lagi.',
        });
        return;
      }

      const hasReadableTable = parsed.hasReadableTable !== false;
      const hasSeparateSdkColumn = parsed.hasSeparateSdkColumn === true;
      const cCode = codeMap.get('C');
      const sdkCode = codeMap.get('SDK');

      const parsePlainCellInt = (rawCell: unknown): number => {
        const txt = sanitizeText(rawCell, 20);
        if (!txt || txt === '-' || txt === '0') return 0;
        const m = /(\d+)/.exec(txt);
        if (!m) return 0;
        return Math.min(9999, Math.max(0, parseInt(m[1], 10) || 0));
      };

      const mergedByRow = new Map<
        number,
        {
          rowNo: number;
          matchedName?: string;
          quantities: Record<string, number>;
          bayar: number;
        }
      >();

      const rawRows =
        hasReadableTable && Array.isArray(parsed.rows) ? parsed.rows : [];
      for (const item of rawRows) {
        if (!item || typeof item !== 'object') continue;
        const rowObj = item as Record<string, unknown>;
        const rowNo = Number(rowObj.rowNo);
        if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;
        if (validRowNos && !validRowNos.has(rowNo)) continue;

        const existing = mergedByRow.get(rowNo) ?? {
          rowNo,
          matchedName: sanitizeText(rowObj.matchedName, 80) || undefined,
          quantities: {},
          bayar: 0,
        };

        const parsedBayar = normalizeBayarValue(rowObj.bayar);
        if (parsedBayar > 0 && existing.bayar === 0) {
          existing.bayar = parsedBayar;
        }

        const fixedCols: Array<[string, unknown]> = [
          ['S', rowObj.colS],
          ['T', rowObj.colT],
          ['M', rowObj.colM],
          ['J', rowObj.colJ],
          ['I', rowObj.colI],
        ];
        for (const [upperCode, cellVal] of fixedCols) {
          const canonical = codeMap.get(upperCode);
          if (!canonical) continue;
          const qty = parsePlainCellInt(cellVal);
          if (qty > 0) {
            existing.quantities[canonical] =
              (existing.quantities[canonical] || 0) + qty;
          }
        }

        const colCText = sanitizeText(rowObj.colC, 40);
        const colSdkText = sanitizeText(rowObj.colSdk, 40);
        const colSdkQty = parsePlainCellInt(colSdkText);

        if (colCText && (cCode || sdkCode)) {
          const hasExplicitKeyword = /(?:\b|\d)(?:cup|cap|sdk|sendok)\b/i.test(colCText);
          if (!hasSeparateSdkColumn || hasExplicitKeyword) {
            const parsedColC = parseColumnCText(colCText);
            if (parsedColC) {
              if (cCode && parsedColC.c > 0) {
                existing.quantities[cCode] = parsedColC.c;
              }
              if (sdkCode) {
                if (parsedColC.sdk > 0) {
                  existing.quantities[sdkCode] = parsedColC.sdk;
                } else if (hasSeparateSdkColumn && colSdkQty > 0) {
                  existing.quantities[sdkCode] = colSdkQty;
                }
              }
            }
          } else {
            const cQty = parsePlainCellInt(colCText);
            if (cCode && cQty > 0) existing.quantities[cCode] = cQty;
            if (sdkCode && colSdkQty > 0) existing.quantities[sdkCode] = colSdkQty;
          }
        } else if (hasSeparateSdkColumn && sdkCode && colSdkQty > 0) {
          existing.quantities[sdkCode] = colSdkQty;
        }

        const rawOtherQtys = Array.isArray(rowObj.otherQuantities)
          ? rowObj.otherQuantities
          : [];
        for (const qItem of rawOtherQtys) {
          if (!qItem || typeof qItem !== 'object') continue;
          const qObj = qItem as Record<string, unknown>;
          const rawCode = sanitizeText(qObj.code, 20).toUpperCase();
          if (standardSlotCodes.has(rawCode)) continue;
          const canonicalCode = codeMap.get(rawCode);
          if (!canonicalCode) continue;
          const qtyNum = Math.round(Number(qObj.qty));
          if (!Number.isFinite(qtyNum) || qtyNum <= 0) continue;
          const clampedQty = Math.min(9999, qtyNum);
          existing.quantities[canonicalCode] =
            (existing.quantities[canonicalCode] || 0) + clampedQty;
        }

        if (Object.keys(existing.quantities).length > 0 || existing.bayar > 0) {
          mergedByRow.set(rowNo, existing);
        }
      }

      const rows = Array.from(mergedByRow.values())
        .sort((a, b) => a.rowNo - b.rowNo)
        .map(
          (r): ScanResponseRow => ({
            rowNo: r.rowNo,
            matchedName: r.matchedName,
            quantities: Object.entries(r.quantities).map(([code, qty]) => ({
              code,
              qty,
            })),
            ...(r.bayar > 0 ? { bayar: r.bayar } : {}),
          })
        );

      const summaryNote =
        sanitizeText(parsed.summaryNote, 240) ||
        (rows.length > 0
          ? `Berhasil membaca ${rows.length} nomor dari foto.`
          : 'Tidak ada data angka STMJIC yang terbaca pada foto.');

      res.json({
        summaryNote,
        model: usedModel,
        elapsedMs: Date.now() - startedAt,
        rows,
      });
    } catch (err) {
      console.error('[scan-stmjic] error:', err);
      const status = extractErrStatus(err);
      const clientMessage =
        status === 429
          ? 'Layanan pembacaan foto sedang sibuk. Tunggu sebentar lalu coba lagi.'
          : 'Terjadi kesalahan saat memproses foto di server. Silakan coba lagi.';
      res.status(status === 429 || status === 400 ? status : 500).json({
        error: clientMessage,
      });
    }
  });

  // Always return JSON for unknown /api routes instead of falling through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // JSON parse error handler for /api
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 400;
      res.status(status).json({
        error: 'Permintaan tidak valid atau ukuran foto melebihi batas.',
      });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(hmrDisabled ? { ws: false, hmr: false } : {}),
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      const noopViteClient = [
        'const sheetsMap = new Map();',
        'export function updateStyle(id, content) {',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        '    style = document.createElement("style");',
        '    style.setAttribute("type", "text/css");',
        '    style.setAttribute("data-vite-dev-id", id);',
        '    style.textContent = content;',
        '    document.head.appendChild(style);',
        '    sheetsMap.set(id, style);',
        '  } else {',
        '    style.textContent = content;',
        '  }',
        '}',
        'export function removeStyle(id) {',
        '  const style = sheetsMap.get(id);',
        '  if (style) {',
        '    document.head.removeChild(style);',
        '    sheetsMap.delete(id);',
        '  }',
        '}',
        'export function createHotContext() {',
        '  return {',
        '    data: {},',
        '    accept() {},',
        '    acceptExports() {},',
        '    dispose() {},',
        '    prune() {},',
        '    invalidate() {},',
        '    decline() {},',
        '    on() {},',
        '    off() {},',
        '    send() {},',
        '  };',
        '}',
        'export function injectQuery(url) { return url; }',
        'export class ErrorOverlay { constructor() {} close() {} }',
      ].join('\n');
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.type('application/javascript').send(noopViteClient);
      });
    }
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR, { index: false }));
    app.get('*', (req: Request, res: Response) => {
      const pathMatch = /^\/toko\/([^/]+)/i.exec(req.path);
      const rawToko =
        (pathMatch?.[1] ? decodeURIComponent(pathMatch[1]) : '') ||
        (typeof req.query.toko === 'string' ? req.query.toko : '');
      const slug = sanitizeManifestSlug(rawToko);
      if (slug) {
        try {
          const indexPath = path.join(DIST_DIR, 'index.html');
          let html = fs.readFileSync(indexPath, 'utf8');
          const storeTitle = formatManifestStoreName(slug);
          html = html
            .replace(/<title>.*?<\/title>/i, `<title>${storeTitle} — DIAMOND</title>`)
            .replace(
              /<meta name="apple-mobile-web-app-title" content=".*?" \/>/i,
              `<meta name="apple-mobile-web-app-title" content="${storeTitle.slice(0, 12)}" />`
            );
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(html);
          return;
        } catch {
          // Fallback to sendFile below
        }
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DIAMOND server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
