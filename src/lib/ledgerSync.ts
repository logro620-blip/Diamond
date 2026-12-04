import {
  Timestamp,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import {
  CashbookDayEntry,
  CashbookMonth,
  ItemCodeConfig,
  LedgerRow,
  LedgerSheet,
  LedgerState,
  MemberProfile,
  QrisConfig,
} from '../types/ledger';
import {
  DEFAULT_ES_CREAM_STOCK,
  DEFAULT_ITEM_CONFIGS,
  DEFAULT_QRIS_CONFIG,
} from '../data/initialData';
import {
  db,
  handleFirestoreError,
  isOfflineFirestoreError,
  LEDGER_DOC_ID,
  OperationType,
} from './firebase';

export type LedgerRole = 'admin' | 'viewer';

export type CloudSyncStatus =
  | 'offline'
  | 'connecting'
  | 'synced'
  | 'syncing'
  | 'unauthorized'
  | 'unverified'
  | 'error';

export interface LedgerAccessRecord {
  uid: string;
  role: LedgerRole;
  active: boolean;
  displayName?: string;
}

export interface SheetIndexEntry {
  id: string;
  date: string;
  pageNumber: number;
  rev: number;
}

export interface RemoteLedgerConfig {
  id: string;
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  qrisConfig: QrisConfig;
  activeSheetId: string;
  sheetIndex: SheetIndexEntry[];
}

export function sanitizeId(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizeDateStr(raw: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeMonthKey(raw: string): string {
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function sanitizeItemConfigs(configs: ItemCodeConfig[]): ItemCodeConfig[] {
  const source = configs.length > 0 ? configs : DEFAULT_ITEM_CONFIGS;
  return source.slice(0, 30).map((c, idx) => ({
    id: sanitizeId(c.id, `code-${idx + 1}`),
    code: String(c.code || `K${idx + 1}`).trim().slice(0, 12) || `K${idx + 1}`,
    label: String(c.label || c.code || '').trim().slice(0, 40),
    price: Math.max(0, Math.round(Number(c.price) || 0)),
  }));
}

export function sanitizeMembers(members: MemberProfile[]): MemberProfile[] {
  return members.slice(0, 300).map((m, idx) => {
    const clean: MemberProfile = {
      rowNo: Math.max(1, Math.round(Number(m.rowNo) || idx + 1)),
      name: String(m.name || '').slice(0, 80),
    };
    const trimmedNote = typeof m.note === 'string' ? m.note.slice(0, 120) : '';
    if (trimmedNote) {
      clean.note = trimmedNote;
    }
    return clean;
  });
}

export function sanitizeQrisConfig(qris?: QrisConfig): QrisConfig {
  const base = qris ?? DEFAULT_QRIS_CONFIG;
  const clean: QrisConfig = {
    merchantName: String(base.merchantName || 'DIAMOND').slice(0, 120),
    nmid: String(base.nmid || '').slice(0, 80),
  };
  if (
    typeof base.qrImageDataUrl === 'string' &&
    base.qrImageDataUrl.length > 0 &&
    base.qrImageDataUrl.length <= 350000
  ) {
    clean.qrImageDataUrl = base.qrImageDataUrl;
  }
  return clean;
}

export function sanitizeRows(rows: LedgerRow[]): LedgerRow[] {
  return rows.slice(0, 300).map((r, idx) => {
    const cleanQuantities: Record<string, number> = {};
    if (r.quantities && typeof r.quantities === 'object') {
      for (const [k, v] of Object.entries(r.quantities)) {
        const q = Math.max(0, Math.round(Number(v) || 0));
        if (q > 0 && k) {
          cleanQuantities[k.slice(0, 12)] = q;
        }
      }
    }
    return {
      rowNo: Math.max(1, Math.round(Number(r.rowNo) || idx + 1)),
      quantities: cleanQuantities,
      saldoAwal: Math.max(0, Math.round(Number(r.saldoAwal) || 0)),
      bayar: Math.max(0, Math.round(Number(r.bayar) || 0)),
      paymentMethod: r.paymentMethod === 'qris' ? 'qris' : 'cash',
      service: String(r.service ?? '').slice(0, 120),
      belanja: String(r.belanja ?? '').slice(0, 120),
      catatan: String(r.catatan ?? '').slice(0, 200),
    };
  });
}

export function sanitizeSheetPayload(
  sheet: LedgerSheet,
  uid: string,
  rev: number,
  isNew: boolean
) {
  const id = sanitizeId(sheet.id, `sheet-${Date.now()}`);
  const rawPage = Number(sheet.pageNumber);
  const safePage = Number.isFinite(rawPage) ? Math.round(rawPage) : 1;
  const rawEsCream = Number(sheet.esCreamStock ?? DEFAULT_ES_CREAM_STOCK);
  const safeEsCream = Number.isFinite(rawEsCream)
    ? Math.round(rawEsCream)
    : DEFAULT_ES_CREAM_STOCK;
  const rawRev = Number(rev);
  const safeRev = Number.isFinite(rawRev) ? Math.max(1, Math.round(rawRev)) : 1;

  const payload: Record<string, unknown> = {
    id,
    ledgerId: LEDGER_DOC_ID,
    date: sanitizeDateStr(sheet.date),
    pageNumber: Math.max(1, Math.min(100000, safePage)),
    esCreamStock: Math.max(0, Math.min(1000000, safeEsCream)),
    rows: sanitizeRows(sheet.rows ?? []),
    serviceNote: String(sheet.serviceNote ?? '').slice(0, 2000),
    belanjaNote: String(sheet.belanjaNote ?? '').slice(0, 2000),
    pageNote: String(sheet.pageNote ?? '').slice(0, 2000),
    rev: safeRev,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
  if (isNew) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function normalizeRemoteSheet(data: Record<string, unknown>, docId: string): LedgerSheet & { rev: number } {
  const updatedAtRaw = data.updatedAt;
  let updatedAtIso = new Date().toISOString();
  if (updatedAtRaw instanceof Timestamp) {
    updatedAtIso = updatedAtRaw.toDate().toISOString();
  } else if (typeof updatedAtRaw === 'string') {
    updatedAtIso = updatedAtRaw;
  }

  return {
    id: sanitizeId(String(data.id ?? docId), docId),
    date: sanitizeDateStr(String(data.date ?? '')),
    pageNumber: Math.max(1, Math.round(Number(data.pageNumber) || 1)),
    esCreamStock: Math.max(
      0,
      Math.round(Number(data.esCreamStock ?? DEFAULT_ES_CREAM_STOCK))
    ),
    rows: Array.isArray(data.rows) ? sanitizeRows(data.rows as LedgerRow[]) : [],
    serviceNote: typeof data.serviceNote === 'string' ? data.serviceNote : '',
    belanjaNote: typeof data.belanjaNote === 'string' ? data.belanjaNote : '',
    pageNote: typeof data.pageNote === 'string' ? data.pageNote : '',
    updatedAt: updatedAtIso,
    rev: Math.max(1, Math.round(Number(data.rev) || 1)),
  };
}

export function sanitizeCashbookDays(days: CashbookDayEntry[]): CashbookDayEntry[] {
  const byDay = new Map<number, CashbookDayEntry>();
  for (const item of days) {
    const day = Math.round(Number(item.day));
    if (!Number.isFinite(day) || day < 1 || day > 31) continue;
    const entry: CashbookDayEntry = { day };
    if (typeof item.pendapatan === 'string') {
      entry.pendapatan = item.pendapatan.slice(0, 60);
    }
    if (typeof item.blanja === 'string') {
      entry.blanja = item.blanja.slice(0, 120);
    }
    if (typeof item.servis === 'string') {
      entry.servis = item.servis.slice(0, 120);
    }
    if (typeof item.ket === 'string') {
      entry.ket = item.ket.slice(0, 200);
    }
    if (
      entry.pendapatan !== undefined ||
      entry.blanja !== undefined ||
      entry.servis !== undefined ||
      entry.ket !== undefined
    ) {
      byDay.set(day, entry);
    }
  }
  return Array.from(byDay.values())
    .sort((a, b) => a.day - b.day)
    .slice(0, 31);
}

export function sanitizeCashbookPayload(
  cashbook: CashbookMonth,
  uid: string,
  isNew: boolean
) {
  const monthKey = sanitizeMonthKey(cashbook.monthKey);
  const payload: Record<string, unknown> = {
    id: monthKey,
    ledgerId: LEDGER_DOC_ID,
    monthKey,
    nb: Math.max(0, Math.min(100_000_000_000, Math.round(Number(cashbook.nb) || 0))),
    days: sanitizeCashbookDays(cashbook.days ?? []),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
  if (isNew) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

function normalizeRemoteCashbook(data: Record<string, unknown>, docId: string): CashbookMonth {
  const updatedAtRaw = data.updatedAt;
  let updatedAtIso = new Date().toISOString();
  if (updatedAtRaw instanceof Timestamp) {
    updatedAtIso = updatedAtRaw.toDate().toISOString();
  } else if (typeof updatedAtRaw === 'string') {
    updatedAtIso = updatedAtRaw;
  }

  return {
    monthKey: sanitizeMonthKey(String(data.monthKey ?? docId)),
    nb: Math.max(0, Math.round(Number(data.nb) || 0)),
    days: Array.isArray(data.days)
      ? sanitizeCashbookDays(data.days as CashbookDayEntry[])
      : [],
    updatedAt: updatedAtIso,
  };
}

export function subscribeAccessRecord(
  uid: string,
  onData: (record: LedgerAccessRecord | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `ledgerAccess/${uid}`;
  const ref = doc(db, 'ledgerAccess', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const raw = snap.data() as Record<string, unknown>;
      const role: LedgerRole | null =
        raw.role === 'admin' || raw.isAdmin === true || raw.admin === true
          ? 'admin'
          : raw.role === 'viewer'
          ? 'viewer'
          : null;
      if (!role) {
        onData(null);
        return;
      }
      const active = raw.active !== false;
      onData({
        uid: String(raw.uid ?? uid),
        role,
        active,
        displayName: typeof raw.displayName === 'string' ? raw.displayName : undefined,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (structuredErr) {
        onError(structuredErr instanceof Error ? structuredErr : new Error(String(structuredErr)));
      }
    }
  );
}

export function subscribeLedgerConfig(
  onData: (config: RemoteLedgerConfig | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const path = `ledgers/${LEDGER_DOC_ID}`;
  const ref = doc(db, 'ledgers', LEDGER_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites) {
        return;
      }
      if (!snap.exists()) {
        if (snap.metadata.fromCache) {
          return;
        }
        onData(null);
        return;
      }
      const raw = snap.data() as Record<string, unknown>;
      const rawIndex = Array.isArray(raw.sheetIndex) ? raw.sheetIndex : [];
      const sheetIndex: SheetIndexEntry[] = rawIndex
        .map((item) => {
          const obj = item as Record<string, unknown>;
          return {
            id: sanitizeId(String(obj.id ?? ''), ''),
            date: sanitizeDateStr(String(obj.date ?? '')),
            pageNumber: Math.max(1, Math.round(Number(obj.pageNumber) || 1)),
            rev: Math.max(1, Math.round(Number(obj.rev) || 1)),
          };
        })
        .filter((e) => e.id.length > 0);

      onData({
        id: String(raw.id ?? LEDGER_DOC_ID),
        itemConfigs: Array.isArray(raw.itemConfigs)
          ? sanitizeItemConfigs(raw.itemConfigs as ItemCodeConfig[])
          : [],
        members: Array.isArray(raw.members)
          ? sanitizeMembers(raw.members as MemberProfile[])
          : [],
        qrisConfig: sanitizeQrisConfig(raw.qrisConfig as QrisConfig | undefined),
        activeSheetId: sanitizeId(String(raw.activeSheetId ?? ''), sheetIndex[0]?.id ?? ''),
        sheetIndex,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (structuredErr) {
        onError(structuredErr instanceof Error ? structuredErr : new Error(String(structuredErr)));
      }
    }
  );
}

export function subscribeSheet(
  sheetId: string,
  onData: (sheet: (LedgerSheet & { rev: number }) | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const safeId = sanitizeId(sheetId, '');
  const path = `ledgers/${LEDGER_DOC_ID}/sheets/${safeId}`;
  const ref = doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', safeId);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites) {
        return;
      }
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(normalizeRemoteSheet(snap.data() as Record<string, unknown>, snap.id));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (structuredErr) {
        onError(structuredErr instanceof Error ? structuredErr : new Error(String(structuredErr)));
      }
    }
  );
}

export async function fetchSheetOnce(
  sheetId: string
): Promise<(LedgerSheet & { rev: number }) | null> {
  const safeId = sanitizeId(sheetId, '');
  if (!safeId) return null;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  const path = `ledgers/${LEDGER_DOC_ID}/sheets/${safeId}`;
  try {
    const snap = await getDoc(doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', safeId));
    if (!snap.exists()) return null;
    return normalizeRemoteSheet(snap.data() as Record<string, unknown>, snap.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path, { suppressOfflineConsole: true });
  }
}

export async function fetchLedgerConfigOnce(): Promise<RemoteLedgerConfig | null> {
  const path = `ledgers/${LEDGER_DOC_ID}`;
  try {
    const snap = await getDocFromServer(doc(db, 'ledgers', LEDGER_DOC_ID));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    const rawIndex = Array.isArray(raw.sheetIndex) ? raw.sheetIndex : [];
    return {
      id: String(raw.id ?? LEDGER_DOC_ID),
      itemConfigs: Array.isArray(raw.itemConfigs)
        ? sanitizeItemConfigs(raw.itemConfigs as ItemCodeConfig[])
        : [],
      members: Array.isArray(raw.members)
        ? sanitizeMembers(raw.members as MemberProfile[])
        : [],
      qrisConfig: sanitizeQrisConfig(raw.qrisConfig as QrisConfig | undefined),
      activeSheetId: sanitizeId(String(raw.activeSheetId ?? ''), ''),
      sheetIndex: rawIndex
        .map((item) => {
          const obj = item as Record<string, unknown>;
          return {
            id: sanitizeId(String(obj.id ?? ''), ''),
            date: sanitizeDateStr(String(obj.date ?? '')),
            pageNumber: Math.max(1, Math.round(Number(obj.pageNumber) || 1)),
            rev: Math.max(1, Math.round(Number(obj.rev) || 1)),
          };
        })
        .filter((e) => e.id.length > 0),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path, { suppressOfflineConsole: true });
  }
}

export async function migrateLedgerToCloud(
  localState: LedgerState,
  uid: string,
  existingRemote: RemoteLedgerConfig | null
): Promise<{ uploadedSheets: number; mergedConfig: boolean }> {
  const ledgerPath = `ledgers/${LEDGER_DOC_ID}`;
  const cleanSheets = localState.sheets.slice(0, 1500).map((s) => ({
    ...s,
    id: sanitizeId(s.id, `sheet-${Date.now()}`),
  }));

  // Double-check against server before creating ledgers/main so an existing doc is never overwritten
  let resolvedRemote = existingRemote;
  if (!resolvedRemote) {
    resolvedRemote = await fetchLedgerConfigOnce();
  }

  if (!resolvedRemote) {
    const batch = writeBatch(db);
    const ledgerRef = doc(db, 'ledgers', LEDGER_DOC_ID);
    const sheetIndex: SheetIndexEntry[] = cleanSheets.map((s) => ({
      id: s.id,
      date: sanitizeDateStr(s.date),
      pageNumber: Math.max(1, Math.min(100000, Math.round(Number(s.pageNumber) || 1))),
      rev: 1,
    }));
    const activeId = sanitizeId(
      localState.activeSheetId,
      sheetIndex[0]?.id ?? 'sheet-initial'
    );

    batch.set(ledgerRef, {
      id: LEDGER_DOC_ID,
      itemConfigs: sanitizeItemConfigs(localState.itemConfigs),
      members: sanitizeMembers(localState.members),
      qrisConfig: sanitizeQrisConfig(localState.qrisConfig),
      activeSheetId: activeId,
      sheetIndex,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    });

    for (const s of cleanSheets.slice(0, 400)) {
      const sheetRef = doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', s.id);
      batch.set(sheetRef, sanitizeSheetPayload(s, uid, 1, true));
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, ledgerPath);
    }

    // Upload any remaining sheets beyond initial 400 batch limit
    if (cleanSheets.length > 400) {
      for (let i = 400; i < cleanSheets.length; i += 400) {
        const chunk = cleanSheets.slice(i, i + 400);
        const extraBatch = writeBatch(db);
        for (const s of chunk) {
          extraBatch.set(
            doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', s.id),
            sanitizeSheetPayload(s, uid, 1, true)
          );
        }
        try {
          await extraBatch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `${ledgerPath}/sheets`);
        }
      }
    }

    return { uploadedSheets: cleanSheets.length, mergedConfig: true };
  }

  // Remote exists: upload only local sheets whose IDs do not exist in sheetIndex yet
  const remoteIds = new Set(resolvedRemote.sheetIndex.map((e) => e.id));
  const missingLocalSheets = cleanSheets.filter((s) => !remoteIds.has(s.id));

  if (missingLocalSheets.length === 0) {
    return { uploadedSheets: 0, mergedConfig: false };
  }

  const chunk = missingLocalSheets.slice(0, 400);
  const existingChecks = await Promise.all(
    chunk.map(async (s) => {
      const ref = doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', s.id);
      try {
        const snap = await getDocFromServer(ref);
        return { sheet: s, exists: snap.exists(), rev: Number(snap.data()?.rev) || 0 };
      } catch {
        return { sheet: s, exists: false, rev: 0 };
      }
    })
  );

  const nextIndex: SheetIndexEntry[] = [
    ...resolvedRemote.sheetIndex,
    ...existingChecks.map(({ sheet: s, exists, rev }) => ({
      id: s.id,
      date: sanitizeDateStr(s.date),
      pageNumber: Math.max(1, Math.min(100000, Math.round(Number(s.pageNumber) || 1))),
      rev: exists ? Math.max(1, rev + 1) : 1,
    })),
  ].slice(0, 1500);

  const batch = writeBatch(db);
  batch.update(doc(db, 'ledgers', LEDGER_DOC_ID), {
    sheetIndex: nextIndex,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });

  for (const { sheet: s, exists, rev } of existingChecks) {
    const ref = doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', s.id);
    if (exists) {
      const payload = sanitizeSheetPayload(s, uid, Math.max(1, rev + 1), false);
      delete payload.id;
      delete payload.ledgerId;
      batch.update(ref, payload);
    } else {
      batch.set(ref, sanitizeSheetPayload(s, uid, 1, true));
    }
  }

  try {
    await batch.commit();
    return { uploadedSheets: chunk.length, mergedConfig: false };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, ledgerPath);
  }
}

function deduplicateSheetIndex(entries: SheetIndexEntry[]): SheetIndexEntry[] {
  const seen = new Set<string>();
  const clean: SheetIndexEntry[] = [];
  for (const entry of entries) {
    const id = sanitizeId(entry.id, '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawPage = Number(entry.pageNumber);
    const rawRev = Number(entry.rev);
    clean.push({
      id,
      date: sanitizeDateStr(entry.date),
      pageNumber: Number.isFinite(rawPage)
        ? Math.max(1, Math.min(100000, Math.round(rawPage)))
        : 1,
      rev: Number.isFinite(rawRev) ? Math.max(1, Math.round(rawRev)) : 1,
    });
    if (clean.length >= 1500) break;
  }
  return clean;
}

export async function saveConfigToCloud(
  params: {
    itemConfigs: ItemCodeConfig[];
    members: MemberProfile[];
    qrisConfig?: QrisConfig;
    activeSheetId: string;
    sheetIndex: SheetIndexEntry[];
  },
  uid: string
): Promise<void> {
  const path = `ledgers/${LEDGER_DOC_ID}`;
  const cleanIndex = deduplicateSheetIndex(params.sheetIndex);
  try {
    await updateDoc(doc(db, 'ledgers', LEDGER_DOC_ID), {
      itemConfigs: sanitizeItemConfigs(params.itemConfigs),
      members: sanitizeMembers(params.members),
      qrisConfig: sanitizeQrisConfig(params.qrisConfig),
      activeSheetId: sanitizeId(params.activeSheetId, cleanIndex[0]?.id ?? 'sheet-initial'),
      sheetIndex: cleanIndex,
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveSheetToCloud(
  sheet: LedgerSheet,
  uid: string,
  currentIndex: SheetIndexEntry[],
  activeSheetId?: string
): Promise<SheetIndexEntry[]> {
  const safeId = sanitizeId(sheet.id, `sheet-${Date.now()}`);
  const sheetPath = `ledgers/${LEDGER_DOC_ID}/sheets/${safeId}`;
  const sheetRef = doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', safeId);
  const ledgerRef = doc(db, 'ledgers', LEDGER_DOC_ID);

  let existingSnap;
  try {
    existingSnap = await getDocFromServer(sheetRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, sheetPath, { suppressOfflineConsole: true });
  }

  const isNew = !existingSnap.exists();
  const existingEntry = currentIndex.find((e) => e.id === safeId);
  const existingDataRev = existingSnap.exists()
    ? Math.max(0, Math.round(Number(existingSnap.data()?.rev) || 0))
    : 0;
  const nextRev = Math.max(existingEntry?.rev ?? 0, existingDataRev) + 1;

  const rawPage = Number(sheet.pageNumber);
  const safePage = Number.isFinite(rawPage)
    ? Math.max(1, Math.min(100000, Math.round(rawPage)))
    : 1;

  const updatedEntry: SheetIndexEntry = {
    id: safeId,
    date: sanitizeDateStr(sheet.date),
    pageNumber: safePage,
    rev: nextRev,
  };

  const baseIndex = deduplicateSheetIndex(currentIndex);
  const nextIndex = baseIndex.some((e) => e.id === safeId)
    ? baseIndex.map((e) => (e.id === safeId ? updatedEntry : e))
    : [updatedEntry, ...baseIndex].slice(0, 1500);

  const batch = writeBatch(db);

  if (isNew) {
    batch.set(sheetRef, sanitizeSheetPayload({ ...sheet, id: safeId }, uid, nextRev, true));
  } else {
    const payload = sanitizeSheetPayload({ ...sheet, id: safeId }, uid, nextRev, false);
    delete payload.id;
    delete payload.ledgerId;
    batch.update(sheetRef, payload);
  }

  const ledgerUpdate: Record<string, unknown> = {
    sheetIndex: nextIndex,
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  };
  if (activeSheetId) {
    ledgerUpdate.activeSheetId = sanitizeId(activeSheetId, safeId);
  }
  batch.update(ledgerRef, ledgerUpdate);

  try {
    await batch.commit();
    return nextIndex;
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, sheetPath);
  }
}

export async function deleteSheetInCloud(
  sheetId: string,
  uid: string,
  currentIndex: SheetIndexEntry[],
  nextActiveSheetId: string
): Promise<SheetIndexEntry[]> {
  const safeId = sanitizeId(sheetId, '');
  if (!safeId) return currentIndex;
  const path = `ledgers/${LEDGER_DOC_ID}/sheets/${safeId}`;
  const nextIndex = currentIndex.filter((e) => e.id !== safeId);

  const batch = writeBatch(db);
  batch.delete(doc(db, 'ledgers', LEDGER_DOC_ID, 'sheets', safeId));
  batch.update(doc(db, 'ledgers', LEDGER_DOC_ID), {
    sheetIndex: nextIndex,
    activeSheetId: sanitizeId(nextActiveSheetId, nextIndex[0]?.id ?? 'sheet-initial'),
    updatedAt: serverTimestamp(),
    updatedBy: uid,
  });

  try {
    await batch.commit();
    return nextIndex;
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchLedgerAccessByUid(
  targetUid: string
): Promise<LedgerAccessRecord | null> {
  const safeUid = sanitizeId(targetUid, '');
  if (!safeUid) return null;
  const path = `ledgerAccess/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, 'ledgerAccess', safeUid));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    const role: LedgerRole =
      raw.role === 'admin' || raw.isAdmin === true || raw.admin === true
        ? 'admin'
        : 'viewer';
    return {
      uid: safeUid,
      role,
      active: raw.active !== false,
      displayName: typeof raw.displayName === 'string' ? raw.displayName : undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertLedgerAccess(
  params: {
    targetUid: string;
    role: LedgerRole;
    active: boolean;
    displayName?: string;
  },
  actorUid: string
): Promise<void> {
  const safeTarget = sanitizeId(params.targetUid, '');
  if (!safeTarget) throw new Error('UID tidak valid.');
  const path = `ledgerAccess/${safeTarget}`;
  const ref = doc(db, 'ledgerAccess', safeTarget);

  try {
    const existingSnap = await getDocFromServer(ref);
    const payload: Record<string, unknown> = {
      role: params.role,
      active: Boolean(params.active),
      updatedAt: serverTimestamp(),
      updatedBy: actorUid,
    };
    const trimmedName = (params.displayName ?? '').trim().slice(0, 80);
    if (trimmedName) {
      payload.displayName = trimmedName;
    }

    if (existingSnap.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, {
        uid: safeTarget,
        ...payload,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteLedgerAccessByUid(targetUid: string): Promise<void> {
  const safeTarget = sanitizeId(targetUid, '');
  if (!safeTarget) return;
  const path = `ledgerAccess/${safeTarget}`;
  try {
    await deleteDoc(doc(db, 'ledgerAccess', safeTarget));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeCashbook(
  monthKey: string,
  onData: (cashbook: CashbookMonth | null) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const safeMonth = sanitizeMonthKey(monthKey);
  const path = `ledgers/${LEDGER_DOC_ID}/cashbooks/${safeMonth}`;
  const ref = doc(db, 'ledgers', LEDGER_DOC_ID, 'cashbooks', safeMonth);
  return onSnapshot(
    ref,
    (snap) => {
      if (snap.metadata.hasPendingWrites) {
        return;
      }
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(normalizeRemoteCashbook(snap.data() as Record<string, unknown>, snap.id));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path, { suppressOfflineConsole: true });
      } catch (structuredErr) {
        onError(structuredErr instanceof Error ? structuredErr : new Error(String(structuredErr)));
      }
    }
  );
}

export async function fetchCashbookOnce(
  monthKey: string,
  options?: { ignoreOffline?: boolean }
): Promise<CashbookMonth | null> {
  const safeMonth = sanitizeMonthKey(monthKey);
  if (options?.ignoreOffline && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  const path = `ledgers/${LEDGER_DOC_ID}/cashbooks/${safeMonth}`;
  try {
    const snap = await getDoc(doc(db, 'ledgers', LEDGER_DOC_ID, 'cashbooks', safeMonth));
    if (!snap.exists()) return null;
    return normalizeRemoteCashbook(snap.data() as Record<string, unknown>, snap.id);
  } catch (error) {
    if (options?.ignoreOffline && isOfflineFirestoreError(error)) {
      return null;
    }
    handleFirestoreError(error, OperationType.GET, path, { suppressOfflineConsole: true });
  }
}

export async function saveCashbookToCloud(
  cashbook: CashbookMonth,
  uid: string
): Promise<void> {
  const safeMonth = sanitizeMonthKey(cashbook.monthKey);
  const path = `ledgers/${LEDGER_DOC_ID}/cashbooks/${safeMonth}`;
  const ref = doc(db, 'ledgers', LEDGER_DOC_ID, 'cashbooks', safeMonth);
  try {
    const existingSnap = await getDocFromServer(ref);
    if (existingSnap.exists()) {
      const payload = sanitizeCashbookPayload({ ...cashbook, monthKey: safeMonth }, uid, false);
      delete payload.id;
      delete payload.ledgerId;
      delete payload.monthKey;
      await updateDoc(ref, payload);
    } else {
      await setDoc(
        ref,
        sanitizeCashbookPayload({ ...cashbook, monthKey: safeMonth }, uid, true)
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
