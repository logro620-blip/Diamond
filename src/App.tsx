import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  BookText,
  CalendarPlus,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Link2,
  Lock,
  MapPin,
  Menu,
  Navigation,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Store,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  ActiveTab,
  CashbookMonth,
  GpsPresenceRecord,
  ItemCodeConfig,
  LedgerRow,
  LedgerSheet,
  LedgerState,
  MemberProfile,
  QrisConfig,
  RowFilter,
} from './types/ledger';
import {
  DEFAULT_ES_CREAM_STOCK,
  DEFAULT_QRIS_CONFIG,
  INITIAL_LEDGER_STATE,
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
  createEmptyLedgerState,
  formatDateIndo,
  formatRupiah,
  formatShortDate,
  summarizeSheetNotes,
} from './data/initialData';
import {
  auth,
  formatFirebaseAuthError,
  formatFirestoreErrorMessage,
} from './lib/firebase';
import {
  CloudSyncStatus,
  LedgerAccessRecord,
  LedgerRole,
  RemoteLedgerConfig,
  SheetIndexEntry,
  deleteSheetInCloud,
  fetchCashbookOnce,
  fetchLedgerConfigOnce,
  fetchSheetOnce,
  migrateLedgerToCloud,
  saveCashbookToCloud,
  saveConfigToCloud,
  saveSheetToCloud,
  subscribeAccessRecord,
  subscribeCashbook,
  subscribeLedgerConfig,
  subscribeSheet,
} from './lib/ledgerSync';
import { SummaryStrip } from './components/SummaryStrip';
import { LedgerGrid } from './components/LedgerGrid';
import { NewSheetModal } from './components/NewSheetModal';
import { MembersView } from './components/MembersView';
import { CodeSettingsView } from './components/CodeSettingsView';
import { RecapHistoryView } from './components/RecapHistoryView';
import { PaymentMenuView } from './components/PaymentMenuView';
import { CashbookView } from './components/CashbookView';
import { FirebaseAuthModal } from './components/FirebaseAuthModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { CameraScanModal } from './components/CameraScanModal';
import { IdentityConfirmModal } from './components/IdentityConfirmModal';
import { GpsLocationModal } from './components/GpsLocationModal';
import { formatDistanceMeters, isPresenceOnline, useGpsPresence } from './hooks/useGpsPresence';

const STORAGE_KEY = 'buku-harian-ledger-v1';
const CLOUD_CACHE_KEY = 'buku-harian-cloud-cache-v1';
const PENDING_LOCAL_EDITS_KEY = 'buku-harian-pending-local-v1';
const LOCAL_BACKUP_KEY = 'buku-harian-ledger-local-backup-v1';
const PRICE_MIGRATION_KEY = 'buku-harian-mig-s192-c9';
const LABEL_MIGRATION_KEY = 'buku-harian-mig-labels-v1';
const SDK_MIGRATION_KEY = 'buku-harian-mig-sdk-v1';
const DAILY_ROLLOVER_KEY = 'buku-harian-last-rollover-date';
const MONTHLY_RESET_KEY = 'buku-harian-monthly-reset-v1';
const ADMIN_SESSION_KEY = 'buku-harian-admin-v1';
const ADMIN_ACCESS_CODE = 'mahfudin';
const ISOLATED_ADMIN_ACCESS_CODE = 'diamondfair';
const BOOTSTRAPPED_ADMIN_EMAIL = 'logro620@gmail.com';

interface PendingLocalEditsStore {
  sheets: Record<string, LedgerSheet>;
  dirtySheetIds: string[];
  dirtyConfig: boolean;
  activeSheetId?: string;
  itemConfigs?: ItemCodeConfig[];
  members?: MemberProfile[];
  qrisConfig?: QrisConfig;
  cashbooks?: Record<string, CashbookMonth>;
  dirtyCashbookMonths: string[];
}

function loadPendingLocalEdits(): PendingLocalEditsStore | null {
  if (IS_ISOLATED_STORE || typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(PENDING_LOCAL_EDITS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingLocalEditsStore>;
    if (!parsed || typeof parsed !== 'object') return null;
    const dirtySheetIds = Array.isArray(parsed.dirtySheetIds)
      ? parsed.dirtySheetIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const dirtyCashbookMonths = Array.isArray(parsed.dirtyCashbookMonths)
      ? parsed.dirtyCashbookMonths.filter((m): m is string => typeof m === 'string' && m.length > 0)
      : [];
    const dirtyConfig = Boolean(parsed.dirtyConfig);
    if (dirtySheetIds.length === 0 && dirtyCashbookMonths.length === 0 && !dirtyConfig) {
      return null;
    }
    return {
      sheets: parsed.sheets && typeof parsed.sheets === 'object' ? parsed.sheets : {},
      dirtySheetIds,
      dirtyConfig,
      activeSheetId: typeof parsed.activeSheetId === 'string' ? parsed.activeSheetId : undefined,
      itemConfigs: Array.isArray(parsed.itemConfigs) ? parsed.itemConfigs : undefined,
      members: Array.isArray(parsed.members) ? parsed.members : undefined,
      qrisConfig: parsed.qrisConfig,
      cashbooks: parsed.cashbooks && typeof parsed.cashbooks === 'object' ? parsed.cashbooks : undefined,
      dirtyCashbookMonths,
    };
  } catch {
    return null;
  }
}

function savePendingLocalEdits(store: PendingLocalEditsStore): void {
  if (IS_ISOLATED_STORE || typeof window === 'undefined') return;
  try {
    if (
      store.dirtySheetIds.length === 0 &&
      store.dirtyCashbookMonths.length === 0 &&
      !store.dirtyConfig
    ) {
      localStorage.removeItem(PENDING_LOCAL_EDITS_KEY);
      return;
    }
    localStorage.setItem(PENDING_LOCAL_EDITS_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function getNextDateStr(dateStr: string): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T00:00:00`)
    : new Date();
  base.setDate(base.getDate() + 1);
  const y = base.getFullYear();
  const m = String(base.getMonth() + 1).padStart(2, '0');
  const d = String(base.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sanitizeStoreSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

const RAW_STORE_PARAM = (() => {
  if (typeof window === 'undefined') return '';
  const pathMatch = /^\/toko\/([^/]+)/i.exec(window.location.pathname);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]);
    } catch {
      return pathMatch[1];
    }
  }
  return new URLSearchParams(window.location.search).get('toko') ?? '';
})();
const ISOLATED_STORE_SLUG = sanitizeStoreSlug(RAW_STORE_PARAM);
const IS_ISOLATED_STORE = ISOLATED_STORE_SLUG.length > 0;

const EFFECTIVE_STORAGE_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-v1`
  : STORAGE_KEY;
const EFFECTIVE_ROLLOVER_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-rollover`
  : DAILY_ROLLOVER_KEY;
const EFFECTIVE_MONTHLY_RESET_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-monthly-reset`
  : MONTHLY_RESET_KEY;
const EFFECTIVE_DELETED_TODAY_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-deleted-today`
  : 'buku-harian-deleted-today-v1';
const STORE_NAME_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-name`
  : '';
const EFFECTIVE_ADMIN_SESSION_KEY = IS_ISOLATED_STORE
  ? `buku-harian-store-${ISOLATED_STORE_SLUG}-admin-v1`
  : ADMIN_SESSION_KEY;
const EFFECTIVE_ADMIN_CODE = IS_ISOLATED_STORE
  ? ISOLATED_ADMIN_ACCESS_CODE
  : ADMIN_ACCESS_CODE;

function formatDefaultStoreName(slug: string): string {
  if (!slug || slug === 'baru') return 'Toko Baru';
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function loadInitialStoreName(): string {
  if (!IS_ISOLATED_STORE) return 'DIAMOND';
  try {
    const saved = localStorage.getItem(STORE_NAME_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // Ignore storage errors
  }
  return formatDefaultStoreName(ISOLATED_STORE_SLUG);
}

function getLocalTodayDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function createBlankSheetForDate(dateStr: string, state: LedgerState): LedgerSheet {
  const maxPage =
    state.sheets.length > 0
      ? Math.max(...state.sheets.map((s) => s.pageNumber))
      : 0;

  const previousSheets = [...state.sheets]
    .filter((s) => s.date < dateStr)
    .sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.pageNumber - a.pageNumber;
    });

  const sourceSheet =
    previousSheets[0] ??
    [...state.sheets].sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.pageNumber - a.pageNumber;
    })[0];

  const sourceRowMap = new Map<number, LedgerRow>(
    (sourceSheet?.rows ?? []).map((r) => [r.rowNo, r])
  );

  const maxSourceRow =
    sourceSheet && sourceSheet.rows.length > 0
      ? Math.max(...sourceSheet.rows.map((r) => r.rowNo))
      : 0;
  const maxMemberRow =
    state.members.length > 0
      ? Math.max(...state.members.map((m) => m.rowNo))
      : 27;
  const rowCount = Math.max(1, maxMemberRow, maxSourceRow);

  const esCreamCode =
    state.itemConfigs.find((c) => c.code.toUpperCase() === 'S')?.code ?? 'S';
  const prevEsCreamStock =
    sourceSheet?.esCreamStock ?? (IS_ISOLATED_STORE ? 0 : DEFAULT_ES_CREAM_STOCK);
  const prevEsCreamOut = (sourceSheet?.rows ?? []).reduce(
    (sum, r) => sum + (r.quantities[esCreamCode] || 0),
    0
  );
  const nextEsCreamStock = Math.max(0, prevEsCreamStock - prevEsCreamOut);

  return {
    id: `sheet-${dateStr}-${Date.now()}`,
    date: dateStr,
    pageNumber: maxPage + 1,
    esCreamStock: nextEsCreamStock,
    rows: Array.from({ length: rowCount }, (_, i) => {
      const rowNo = i + 1;
      const prevRow = sourceRowMap.get(rowNo);
      const rem = prevRow ? calculateRowRemaining(prevRow, state.itemConfigs) : 0;
      return {
        rowNo,
        quantities: {},
        saldoAwal: rem > 0 ? rem : 0,
        bayar: 0,
        paymentMethod: 'cash',
        service: '',
        belanja: '',
        catatan: '',
      };
    }),
    serviceNote: '',
    belanjaNote: '',
    pageNote: '',
    updatedAt: new Date().toISOString(),
  };
}

function mergeAutoRowNotes(
  existingText: string,
  rows: LedgerRow[],
  field: 'service' | 'belanja' | 'catatan',
  members: MemberProfile[]
): string {
  const memberMap = new Map<number, string>();
  for (const m of members) {
    const trimmedName = m.name.trim();
    if (trimmedName) memberMap.set(m.rowNo, trimmedName);
  }

  const autoLinePattern = /^No\.\s+\d+(?:\s+\([^)]*\))?:/;
  const nonAutoLines = existingText
    ? existingText.split('\n').filter((line) => !autoLinePattern.test(line.trim()))
    : [];

  while (
    nonAutoLines.length > 0 &&
    nonAutoLines[0].trim() === '' &&
    (nonAutoLines.length > 1 || !existingText.endsWith('\n'))
  ) {
    nonAutoLines.shift();
  }

  const rowLines: string[] = [];
  for (const row of rows) {
    const rawVal = (row[field] ?? '').trim();
    if (!rawVal) continue;
    const memberName = memberMap.get(row.rowNo);
    const prefix = memberName ? `No. ${row.rowNo} (${memberName})` : `No. ${row.rowNo}`;
    rowLines.push(`${prefix}: ${rawVal}`);
  }

  return [...rowLines, ...nonAutoLines].join('\n').slice(0, 2000);
}

interface DailyRolloverResult {
  nextState: LedgerState;
  createdNewSheet: boolean;
  switchedSheet: boolean;
  today: string;
  currentMonthKey: string;
  isFirstOfMonth: boolean;
}

function computeDailyRollover(
  currentState: LedgerState,
  opts: {
    today: string;
    lastRollover: string | null;
    lastMonthlyReset: string | null;
    deletedToday: boolean;
  }
): DailyRolloverResult {
  const { today, lastRollover, lastMonthlyReset, deletedToday } = opts;
  const currentMonthKey = today.slice(0, 7);
  const isFirstOfMonth = today.endsWith('-01');
  const needsMonthlyReset = isFirstOfMonth && lastMonthlyReset !== currentMonthKey;
  const existingTodaySheet = currentState.sheets.find((s) => s.date === today);

  const activeSheetObj = currentState.sheets.find(
    (s) => s.id === currentState.activeSheetId
  );
  const viewingTodayOrFuture = Boolean(activeSheetObj && activeSheetObj.date >= today);

  if (
    (lastRollover === today &&
      (existingTodaySheet || deletedToday) &&
      !needsMonthlyReset) ||
    viewingTodayOrFuture
  ) {
    return {
      nextState: currentState,
      createdNewSheet: false,
      switchedSheet: false,
      today,
      currentMonthKey,
      isFirstOfMonth,
    };
  }

  if (existingTodaySheet) {
    const switchedSheet = currentState.activeSheetId !== existingTodaySheet.id;
    return {
      nextState: switchedSheet
        ? {
            ...currentState,
            activeSheetId: existingTodaySheet.id,
          }
        : currentState,
      createdNewSheet: false,
      switchedSheet,
      today,
      currentMonthKey,
      isFirstOfMonth,
    };
  }

  if (deletedToday) {
    return {
      nextState: currentState,
      createdNewSheet: false,
      switchedSheet: false,
      today,
      currentMonthKey,
      isFirstOfMonth,
    };
  }

  // Create a fresh sheet for the new day/month (carries forward Sisa Akhir -> Sisa & Sisa Es Cream; STMJIC & notes reset to empty)
  const newBlankSheet = createBlankSheetForDate(today, currentState);
  return {
    nextState: {
      ...currentState,
      sheets: [newBlankSheet, ...currentState.sheets],
      activeSheetId: newBlankSheet.id,
    },
    createdNewSheet: true,
    switchedSheet: true,
    today,
    currentMonthKey,
    isFirstOfMonth,
  };
}

function applyDailyRollover(currentState: LedgerState): LedgerState {
  const today = getLocalTodayDate();
  try {
    const lastRollover = localStorage.getItem(EFFECTIVE_ROLLOVER_KEY);
    const lastMonthlyReset = localStorage.getItem(EFFECTIVE_MONTHLY_RESET_KEY);
    const deletedToday = localStorage.getItem(EFFECTIVE_DELETED_TODAY_KEY) === today;
    const result = computeDailyRollover(currentState, {
      today,
      lastRollover,
      lastMonthlyReset,
      deletedToday,
    });
    localStorage.setItem(EFFECTIVE_ROLLOVER_KEY, today);
    if (result.isFirstOfMonth || !lastMonthlyReset) {
      localStorage.setItem(EFFECTIVE_MONTHLY_RESET_KEY, result.currentMonthKey);
    }
    return result.nextState;
  } catch {
    return currentState;
  }
}

function loadInitialState(): LedgerState {
  if (IS_ISOLATED_STORE) {
    const storeName = loadInitialStoreName();
    try {
      const raw = localStorage.getItem(EFFECTIVE_STORAGE_KEY);
      if (!raw) {
        const today = getLocalTodayDate();
        localStorage.setItem(EFFECTIVE_ROLLOVER_KEY, today);
        localStorage.setItem(EFFECTIVE_MONTHLY_RESET_KEY, today.slice(0, 7));
        return createEmptyLedgerState(storeName);
      }
      const parsed = JSON.parse(raw) as LedgerState;
      if (
        parsed &&
        Array.isArray(parsed.sheets) &&
        parsed.sheets.length > 0 &&
        Array.isArray(parsed.itemConfigs)
      ) {
        return applyDailyRollover(parsed);
      }
    } catch {
      // Fallback to fresh isolated blank store
    }
    return createEmptyLedgerState(storeName);
  }

  let baseState: LedgerState = INITIAL_LEDGER_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(PRICE_MIGRATION_KEY, '1');
      localStorage.setItem(LABEL_MIGRATION_KEY, '1');
      localStorage.setItem(SDK_MIGRATION_KEY, '1');
    } else {
      const parsed = JSON.parse(raw) as LedgerState;
      if (
        parsed &&
        Array.isArray(parsed.sheets) &&
        parsed.sheets.length > 0 &&
        Array.isArray(parsed.itemConfigs)
      ) {
        let hydrated = parsed;
        if (!localStorage.getItem(PRICE_MIGRATION_KEY)) {
          const updatedConfigs = hydrated.itemConfigs.map((cfg) => {
            const upper = cfg.code.toUpperCase();
            if (upper === 'S') {
              return { ...cfg, price: 192000 };
            }
            if (upper === 'C') {
              return { ...cfg, price: 9000 };
            }
            return cfg;
          });
          localStorage.setItem(PRICE_MIGRATION_KEY, '1');
          hydrated = { ...hydrated, itemConfigs: updatedConfigs };
        }
        if (!localStorage.getItem(LABEL_MIGRATION_KEY)) {
          const labelMap: Record<string, string> = {
            S: 'Es Cream',
            T: 'Tawar',
            M: 'Manis',
            J: 'Jumbo',
            I: 'Ikan',
            C: 'Cup',
          };
          const updatedConfigs = hydrated.itemConfigs.map((cfg) => {
            const upper = cfg.code.toUpperCase();
            const newLabel = labelMap[upper];
            return newLabel ? { ...cfg, label: newLabel } : cfg;
          });
          localStorage.setItem(LABEL_MIGRATION_KEY, '1');
          hydrated = { ...hydrated, itemConfigs: updatedConfigs };
        }
        if (!localStorage.getItem(SDK_MIGRATION_KEY)) {
          const hasSdk = hydrated.itemConfigs.some(
            (c) => c.code.toUpperCase() === 'SDK'
          );
          if (!hasSdk) {
            hydrated = {
              ...hydrated,
              itemConfigs: [
                ...hydrated.itemConfigs,
                { id: 'code-sdk', code: 'SDK', label: 'SDK', price: 3000 },
              ],
            };
          }
          localStorage.setItem(SDK_MIGRATION_KEY, '1');
        }
        baseState = hydrated;
      }
    }
  } catch {
    baseState = INITIAL_LEDGER_STATE;
  }

  // Re-apply any unsynced local edits saved while offline or before Cloud login
  const pending = loadPendingLocalEdits();
  if (pending) {
    const sheetMap = new Map<string, LedgerSheet>(
      baseState.sheets.map((s) => [s.id, s])
    );
    for (const id of pending.dirtySheetIds) {
      const pendingSheet = pending.sheets[id];
      if (pendingSheet) {
        sheetMap.set(id, pendingSheet);
      }
    }
    const mergedSheets = Array.from(sheetMap.values()).sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.pageNumber - a.pageNumber;
    });
    baseState = {
      itemConfigs:
        pending.dirtyConfig && pending.itemConfigs?.length
          ? pending.itemConfigs
          : baseState.itemConfigs,
      members:
        pending.dirtyConfig && pending.members?.length
          ? pending.members
          : baseState.members,
      qrisConfig:
        pending.dirtyConfig && pending.qrisConfig
          ? pending.qrisConfig
          : baseState.qrisConfig,
      sheets: mergedSheets,
      activeSheetId:
        pending.activeSheetId && mergedSheets.some((s) => s.id === pending.activeSheetId)
          ? pending.activeSheetId
          : baseState.activeSheetId,
      cashbooks: {
        ...(baseState.cashbooks ?? {}),
        ...(pending.cashbooks ?? {}),
      },
    };
  }

  return baseState;
}

export default function App() {
  const [state, setState] = useState<LedgerState>(loadInitialState);
  const [activeTab, setActiveTab] = useState<ActiveTab>('ledger');
  const [searchQuery, setSearchQuery] = useState('');
  const [rowFilter, setRowFilter] = useState<RowFilter>('all');
  const [isNewSheetOpen, setIsNewSheetOpen] = useState(false);
  const [isCameraScanOpen, setIsCameraScanOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [confirmDeleteSheetId, setConfirmDeleteSheetId] = useState<string | null>(null);
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(EFFECTIVE_ADMIN_SESSION_KEY);
      if (IS_ISOLATED_STORE) {
        return saved === null ? true : saved === '1';
      }
      return saved === '1';
    } catch {
      return IS_ISOLATED_STORE;
    }
  });
  const [isAdminModalOpen, setIsAdminModalOpen] = useState(false);
  const [adminCodeInput, setAdminCodeInput] = useState('');
  const [adminCodeError, setAdminCodeError] = useState('');
  const [showAdminCode, setShowAdminCode] = useState(false);

  const gpsLedgerKey = IS_ISOLATED_STORE ? `store-${ISOLATED_STORE_SLUG}` : 'main';
  const {
    identity: gpsIdentity,
    needsIdentityConfirmation,
    localGps,
    presenceByRow,
    nowMs: gpsNowMs,
    alwaysOnGps,
    setAlwaysOnGps,
    keepScreenAwake,
    wakeLockActive,
    wakeLockSupported,
    toggleKeepScreenAwake,
    confirmIdentity,
    resetMyTrail,
    requestFreshGpsFix,
  } = useGpsPresence(gpsLedgerKey);
  const [isIdentityEditOpen, setIsIdentityEditOpen] = useState(false);
  const [isSidebarSettingsOpen, setIsSidebarSettingsOpen] = useState(false);
  const sidebarTouchStartXRef = useRef<number | null>(null);
  const edgeSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const [gpsTargetRowNo, setGpsTargetRowNo] = useState<number | null>(null);

  // Firebase Auth, ledgerAccess, and Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessRecord, setAccessRecord] = useState<LedgerAccessRecord | null>(null);
  const [accessResolved, setAccessResolved] = useState(false);
  const [remoteConfig, setRemoteConfig] = useState<RemoteLedgerConfig | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('offline');
  const [syncError, setSyncError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isCloudModalOpen, setIsCloudModalOpen] = useState(false);
  const [cloudSyncSettled, setCloudSyncSettled] = useState<boolean>(IS_ISOLATED_STORE);
  const [syncRetryNonce, setSyncRetryNonce] = useState(0);
  const [authTick, setAuthTick] = useState(0);
  const [isolatedStoreName, setIsolatedStoreName] = useState<string>(loadInitialStoreName);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [shareStoreSlug, setShareStoreSlug] = useState<string>(() =>
    IS_ISOLATED_STORE ? ISOLATED_STORE_SLUG : 'baru'
  );
  const [shareModalFeedback, setShareModalFeedback] = useState<
    'idle' | 'copied-empty' | 'shared-empty' | 'copied-current' | 'shared-current'
  >('idle');
  const [hasLocalBackup, setHasLocalBackup] = useState<boolean>(() => {
    if (IS_ISOLATED_STORE) return false;
    try {
      return Boolean(localStorage.getItem(LOCAL_BACKUP_KEY) || localStorage.getItem(STORAGE_KEY));
    } catch {
      return false;
    }
  });

  const [selectedCashbookMonth, setSelectedCashbookMonth] = useState<string>(() => {
    const active = state.sheets.find((s) => s.id === state.activeSheetId) ?? state.sheets[0];
    return active?.date.slice(0, 7) ?? getLocalTodayDate().slice(0, 7);
  });

  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'warning';
    text: string;
  } | null>(null);
  const actionNoticeTimerRef = useRef<number | null>(null);

  const showActionNotice = useCallback(
    (text: string, type: 'success' | 'warning' = 'success') => {
      setActionNotice({ type, text });
      if (actionNoticeTimerRef.current !== null) {
        window.clearTimeout(actionNoticeTimerRef.current);
      }
      actionNoticeTimerRef.current = window.setTimeout(() => {
        actionNoticeTimerRef.current = null;
        setActionNotice(null);
      }, 5500);
    },
    []
  );

  const stateRef = useRef<LedgerState>(state);
  stateRef.current = state;
  const syncStatusRef = useRef<CloudSyncStatus>(syncStatus);
  syncStatusRef.current = syncStatus;
  const remoteConfigRef = useRef<RemoteLedgerConfig | null>(remoteConfig);
  remoteConfigRef.current = remoteConfig;
  const dirtySheetIdsRef = useRef<Set<string>>(new Set());
  const dirtyCashbookMonthsRef = useRef<Set<string>>(new Set());
  const dirtyConfigRef = useRef<boolean>(false);
  const sheetMutationSeqRef = useRef<Map<string, number>>(new Map());
  const cashbookMutationSeqRef = useRef<Map<string, number>>(new Map());
  const configMutationSeqRef = useRef<number>(0);
  const pendingBootHydratedRef = useRef<boolean>(false);
  const flushTimerRef = useRef<number | null>(null);
  const pendingImmediateFlushRef = useRef<boolean>(false);
  const isFlushingRef = useRef<boolean>(false);
  const syncedRevsRef = useRef<Map<string, number>>(new Map());
  const configSnapshotSeqRef = useRef<number>(0);
  const initialCloudMigrationAttemptedRef = useRef<boolean>(false);
  const lastRemoteActiveSheetIdRef = useRef<string | null>(null);

  if (!IS_ISOLATED_STORE && !pendingBootHydratedRef.current) {
    pendingBootHydratedRef.current = true;
    const bootPending = loadPendingLocalEdits();
    if (bootPending) {
      for (const id of bootPending.dirtySheetIds) {
        dirtySheetIdsRef.current.add(id);
        sheetMutationSeqRef.current.set(id, 1);
      }
      for (const mk of bootPending.dirtyCashbookMonths) {
        dirtyCashbookMonthsRef.current.add(mk);
        cashbookMutationSeqRef.current.set(mk, 1);
      }
      if (bootPending.dirtyConfig) {
        dirtyConfigRef.current = true;
        configMutationSeqRef.current = 1;
      }
    }
  }

  const persistPendingLocalEdits = useCallback(() => {
    if (IS_ISOLATED_STORE) return;
    const current = stateRef.current;
    const dirtySheetIds = Array.from(dirtySheetIdsRef.current);
    const dirtyCashbookMonths = Array.from(dirtyCashbookMonthsRef.current);
    const dirtyConfig = dirtyConfigRef.current;

    if (
      dirtySheetIds.length === 0 &&
      dirtyCashbookMonths.length === 0 &&
      !dirtyConfig
    ) {
      savePendingLocalEdits({
        sheets: {},
        dirtySheetIds: [],
        dirtyConfig: false,
        dirtyCashbookMonths: [],
      });
      return;
    }

    const sheetsRecord: Record<string, LedgerSheet> = {};
    for (const id of dirtySheetIds) {
      const s = current.sheets.find((item) => item.id === id);
      if (s) sheetsRecord[id] = s;
    }
    const cashbooksRecord: Record<string, CashbookMonth> = {};
    for (const mk of dirtyCashbookMonths) {
      const cb = current.cashbooks?.[mk];
      if (cb) cashbooksRecord[mk] = cb;
    }

    savePendingLocalEdits({
      sheets: sheetsRecord,
      dirtySheetIds: Object.keys(sheetsRecord),
      dirtyConfig,
      activeSheetId: dirtyConfig ? current.activeSheetId : undefined,
      itemConfigs: dirtyConfig ? current.itemConfigs : undefined,
      members: dirtyConfig ? current.members : undefined,
      qrisConfig: dirtyConfig ? current.qrisConfig : undefined,
      cashbooks: cashbooksRecord,
      dirtyCashbookMonths: Object.keys(cashbooksRecord),
    });
  }, []);

  const isEmailVerified = useMemo(() => {
    void authTick;
    return Boolean(firebaseUser?.emailVerified);
  }, [firebaseUser, authTick]);

  const effectiveRole: LedgerRole | null = useMemo(() => {
    if (!firebaseUser) return null;
    if (
      firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL &&
      isEmailVerified
    ) {
      return 'admin';
    }
    if (accessRecord && accessRecord.active) {
      return accessRecord.role;
    }
    return null;
  }, [firebaseUser, accessRecord, isEmailVerified]);

  // When signed into Firebase, admin editing requires ledgerAccess admin role AND mahfudin unlock.
  // In isolated store mode (?toko=...), admin editing is unlocked separately using the 'diamondfair' code.
  const isAdmin = useMemo(() => {
    if (IS_ISOLATED_STORE) return isAdminUnlocked;
    if (!firebaseUser) {
      return isAdminUnlocked;
    }
    return effectiveRole === 'admin' && isAdminUnlocked;
  }, [firebaseUser, effectiveRole, isAdminUnlocked]);

  const canWriteCloud = IS_ISOLATED_STORE
    ? false
    : Boolean(
        firebaseUser &&
          isEmailVerified &&
          effectiveRole === 'admin' &&
          isAdmin
      );
  const canWriteCloudRef = useRef(canWriteCloud);
  canWriteCloudRef.current = canWriteCloud;
  const firebaseUserRef = useRef(firebaseUser);
  firebaseUserRef.current = firebaseUser;

  const ensureLocalBackupSaved = useCallback(() => {
    if (IS_ISOLATED_STORE) return;
    try {
      if (!localStorage.getItem(LOCAL_BACKUP_KEY)) {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          localStorage.setItem(LOCAL_BACKUP_KEY, raw);
          setHasLocalBackup(true);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const flushCloudWrites = useCallback(async () => {
    if (IS_ISOLATED_STORE) return;
    const user = firebaseUserRef.current;
    if (!user || !canWriteCloudRef.current) return;
    if (isFlushingRef.current) return;

    const dirtySheets = Array.from(dirtySheetIdsRef.current);
    const dirtyCashbooks = Array.from(dirtyCashbookMonthsRef.current);
    const configDirty = dirtyConfigRef.current;
    if (dirtySheets.length === 0 && dirtyCashbooks.length === 0 && !configDirty) return;

    isFlushingRef.current = true;
    setSyncStatus('syncing');
    setSyncError(null);

    try {
      const initialSnapshot = stateRef.current;
      let latestIndex: SheetIndexEntry[] =
        remoteConfigRef.current?.sheetIndex ??
        initialSnapshot.sheets.map((s) => ({
          id: s.id,
          date: s.date,
          pageNumber: s.pageNumber,
          rev: 1,
        }));

      if (!remoteConfigRef.current) {
        const fetched = await fetchLedgerConfigOnce();
        if (!fetched) {
          const latestBeforeMigrate = stateRef.current;
          const capturedMigrateSheets = new Map<string, number>();
          for (const s of latestBeforeMigrate.sheets) {
            capturedMigrateSheets.set(s.id, sheetMutationSeqRef.current.get(s.id) ?? 0);
          }
          const capturedConfigSeq = configMutationSeqRef.current;

          const res = await migrateLedgerToCloud(latestBeforeMigrate, user.uid, null);
          if (res.uploadedSheets > 0) {
            for (const s of latestBeforeMigrate.sheets) {
              syncedRevsRef.current.set(s.id, 1);
            }
            const refreshed = await fetchLedgerConfigOnce();
            if (refreshed) {
              remoteConfigRef.current = refreshed;
              setRemoteConfig(refreshed);
              latestIndex = refreshed.sheetIndex;
            }
          }
          for (const [id, seq] of capturedMigrateSheets.entries()) {
            if ((sheetMutationSeqRef.current.get(id) ?? 0) === seq) {
              dirtySheetIdsRef.current.delete(id);
            }
          }
          if (configMutationSeqRef.current === capturedConfigSeq) {
            dirtyConfigRef.current = false;
          }
          persistPendingLocalEdits();
          setSyncStatus('synced');
          setLastSyncedAt(new Date().toISOString());
          return;
        }
        remoteConfigRef.current = fetched;
        setRemoteConfig(fetched);
        latestIndex = fetched.sheetIndex;
      }

      for (const sheetId of dirtySheets) {
        const capturedSeq = sheetMutationSeqRef.current.get(sheetId) ?? 0;
        const latestState = stateRef.current;
        const sheet = latestState.sheets.find((s) => s.id === sheetId);
        if (!sheet) {
          if ((sheetMutationSeqRef.current.get(sheetId) ?? 0) === capturedSeq) {
            dirtySheetIdsRef.current.delete(sheetId);
          }
          continue;
        }
        const targetActiveId =
          latestState.activeSheetId === sheet.id ? sheet.id : undefined;
        latestIndex = await saveSheetToCloud(
          sheet,
          user.uid,
          latestIndex,
          targetActiveId
        );
        const entry = latestIndex.find((e) => e.id === sheet.id);
        if (entry) {
          syncedRevsRef.current.set(sheet.id, entry.rev);
        }
        configSnapshotSeqRef.current += 1;
        if (remoteConfigRef.current) {
          remoteConfigRef.current = {
            ...remoteConfigRef.current,
            sheetIndex: latestIndex,
            activeSheetId:
              targetActiveId ?? remoteConfigRef.current.activeSheetId,
          };
        }
        if ((sheetMutationSeqRef.current.get(sheetId) ?? 0) === capturedSeq) {
          dirtySheetIdsRef.current.delete(sheetId);
        }
      }

      if (configDirty) {
        const capturedConfigSeq = configMutationSeqRef.current;
        const latestState = stateRef.current;
        await saveConfigToCloud(
          {
            itemConfigs: latestState.itemConfigs,
            members: latestState.members,
            qrisConfig: latestState.qrisConfig,
            activeSheetId: latestState.activeSheetId,
            sheetIndex: latestIndex,
          },
          user.uid
        );
        if (configMutationSeqRef.current === capturedConfigSeq) {
          dirtyConfigRef.current = false;
        }
        configSnapshotSeqRef.current += 1;
        if (remoteConfigRef.current) {
          remoteConfigRef.current = {
            ...remoteConfigRef.current,
            activeSheetId: latestState.activeSheetId,
            sheetIndex: latestIndex,
          };
        }
      }

      for (const monthKey of dirtyCashbooks) {
        const capturedCashSeq = cashbookMutationSeqRef.current.get(monthKey) ?? 0;
        const cashbook = stateRef.current.cashbooks?.[monthKey];
        if (!cashbook) {
          if ((cashbookMutationSeqRef.current.get(monthKey) ?? 0) === capturedCashSeq) {
            dirtyCashbookMonthsRef.current.delete(monthKey);
          }
          continue;
        }
        await saveCashbookToCloud(cashbook, user.uid);
        if ((cashbookMutationSeqRef.current.get(monthKey) ?? 0) === capturedCashSeq) {
          dirtyCashbookMonthsRef.current.delete(monthKey);
        }
      }

      persistPendingLocalEdits();
      setSyncStatus('synced');
      setLastSyncedAt(new Date().toISOString());
    } catch (err) {
      persistPendingLocalEdits();
      setSyncStatus('error');
      setSyncError(formatFirestoreErrorMessage(err));
    } finally {
      isFlushingRef.current = false;
      const hasMoreWork =
        dirtySheetIdsRef.current.size > 0 ||
        dirtyCashbookMonthsRef.current.size > 0 ||
        dirtyConfigRef.current;
      if (hasMoreWork && canWriteCloudRef.current) {
        const delayMs = pendingImmediateFlushRef.current ? 80 : 450;
        pendingImmediateFlushRef.current = false;
        if (flushTimerRef.current !== null) {
          window.clearTimeout(flushTimerRef.current);
        }
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          void flushCloudWrites();
        }, delayMs);
      }
    }
  }, [persistPendingLocalEdits]);

  const scheduleCloudSync = useCallback(
    (opts: { sheetId?: string; cashbookMonth?: string; config?: boolean; immediate?: boolean }) => {
      if (IS_ISOLATED_STORE) return;

      // Always track mutation & bump snapshot sequence so local scans / next-day sheets
      // are never overwritten by in-flight Firestore fetches, even before Cloud login.
      if (opts.sheetId) {
        dirtySheetIdsRef.current.add(opts.sheetId);
        sheetMutationSeqRef.current.set(
          opts.sheetId,
          (sheetMutationSeqRef.current.get(opts.sheetId) ?? 0) + 1
        );
      }
      if (opts.cashbookMonth) {
        dirtyCashbookMonthsRef.current.add(opts.cashbookMonth);
        cashbookMutationSeqRef.current.set(
          opts.cashbookMonth,
          (cashbookMutationSeqRef.current.get(opts.cashbookMonth) ?? 0) + 1
        );
      }
      if (opts.config) {
        dirtyConfigRef.current = true;
        configMutationSeqRef.current += 1;
      }
      configSnapshotSeqRef.current += 1;

      if (!canWriteCloudRef.current) {
        // Persist pending edits locally after React commits state
        pendingImmediateFlushRef.current = true;
        return;
      }

      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      setSyncStatus('syncing');
      if (opts.immediate) {
        // Defer until React commits the latest state so flushCloudWrites never reads stale stateRef.current
        pendingImmediateFlushRef.current = true;
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          if (pendingImmediateFlushRef.current) {
            pendingImmediateFlushRef.current = false;
            void flushCloudWrites();
          }
        }, 60);
      } else {
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          void flushCloudWrites();
        }, 450);
      }
    },
    [flushCloudWrites]
  );

  // Persist pending edits & flush immediate cloud writes strictly after React commits updated state
  useEffect(() => {
    stateRef.current = state;
    persistPendingLocalEdits();
    if (pendingImmediateFlushRef.current) {
      if (canWriteCloudRef.current) {
        if (!isFlushingRef.current) {
          pendingImmediateFlushRef.current = false;
          if (flushTimerRef.current !== null) {
            window.clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
          }
          void flushCloudWrites();
        }
      } else {
        pendingImmediateFlushRef.current = false;
      }
    }
  }, [state, flushCloudWrites, persistPendingLocalEdits]);

  // Auto-flush any pending local scans / new-day sheets as soon as Cloud write permission becomes ready
  useEffect(() => {
    if (IS_ISOLATED_STORE || !canWriteCloud) return;
    const hasPending =
      dirtySheetIdsRef.current.size > 0 ||
      dirtyCashbookMonthsRef.current.size > 0 ||
      dirtyConfigRef.current;
    if (hasPending) {
      void flushCloudWrites();
    }
  }, [canWriteCloud, flushCloudWrites]);

  // Firebase Auth listener (disabled in isolated store mode)
  useEffect(() => {
    if (IS_ISOLATED_STORE) {
      setAuthReady(true);
      setSyncStatus('offline');
      return;
    }
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      initialCloudMigrationAttemptedRef.current = false;
      lastRemoteActiveSheetIdRef.current = null;
      syncedRevsRef.current.clear();
      if (!user) {
        setAccessRecord(null);
        setAccessResolved(false);
        setRemoteConfig(null);
        setSyncStatus('offline');
        setSyncError(null);
      } else {
        setAccessResolved(false);
        setSyncStatus('connecting');
        setSyncError(null);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to ledgerAccess/{uid} when logged in
  useEffect(() => {
    if (IS_ISOLATED_STORE || !authReady || !firebaseUser) return;
    const unsub = subscribeAccessRecord(
      firebaseUser.uid,
      (record) => {
        setAccessRecord(record);
        setAccessResolved(true);
      },
      (err) => {
        setAccessResolved(true);
        setSyncStatus('error');
        setSyncError(formatFirestoreErrorMessage(err));
      }
    );
    return () => unsub();
  }, [authReady, firebaseUser, syncRetryNonce]);

  // Enforce viewer role lock when Firebase account is viewer/unauthorized
  useEffect(() => {
    if (IS_ISOLATED_STORE) return;
    if (firebaseUser && accessResolved && effectiveRole !== 'admin') {
      setIsAdminUnlocked(false);
      setActiveTab('ledger');
    }
  }, [firebaseUser, accessResolved, effectiveRole]);

  // Subscribe to /ledgers/main config & sheets (public read-only when signed out, full role-aware sync when signed in)
  useEffect(() => {
    if (IS_ISOLATED_STORE || !authReady) return;
    if (firebaseUser && !accessResolved) return;

    if (firebaseUser && effectiveRole === 'admin' && !firebaseUser.emailVerified) {
      setSyncStatus('unverified');
    } else {
      setSyncStatus('connecting');
    }

    let cancelled = false;
    const unsubConfig = subscribeLedgerConfig(
      async (config) => {
        if (cancelled) return;

        if (!config) {
          setRemoteConfig(null);
          if (
            firebaseUser &&
            effectiveRole === 'admin' &&
            firebaseUser.emailVerified &&
            !initialCloudMigrationAttemptedRef.current
          ) {
            initialCloudMigrationAttemptedRef.current = true;
            try {
              setSyncStatus('syncing');
              ensureLocalBackupSaved();
              const res = await migrateLedgerToCloud(stateRef.current, firebaseUser.uid, null);
              if (res.uploadedSheets > 0) {
                for (const s of stateRef.current.sheets) {
                  syncedRevsRef.current.set(s.id, 1);
                }
              }
              setLastSyncedAt(new Date().toISOString());
              setSyncStatus('synced');
            } catch (err) {
              setSyncStatus('error');
              setSyncError(formatFirestoreErrorMessage(err));
            }
          } else if (firebaseUser && effectiveRole === null) {
            setSyncStatus('unauthorized');
          } else if (
            firebaseUser &&
            effectiveRole === 'admin' &&
            !firebaseUser.emailVerified
          ) {
            setSyncStatus('unverified');
          } else {
            setSyncStatus('offline');
          }
          setCloudSyncSettled(true);
          return;
        }

        ensureLocalBackupSaved();
        const snapshotSeq = ++configSnapshotSeqRef.current;
        remoteConfigRef.current = config;
        setRemoteConfig(config);

        const prevRemoteActiveId = lastRemoteActiveSheetIdRef.current;
        const remoteActiveChanged =
          prevRemoteActiveId !== null && prevRemoteActiveId !== config.activeSheetId;
        const isFirstRemoteSync = prevRemoteActiveId === null;
        lastRemoteActiveSheetIdRef.current = config.activeSheetId;

        // Fetch any sheets from sheetIndex whose revision changed or are missing locally
        const localSheetMap = new Map(stateRef.current.sheets.map((s) => [s.id, s]));
        const toFetch = config.sheetIndex.filter((entry) => {
          if (dirtySheetIdsRef.current.has(entry.id)) return false;
          const knownRev = syncedRevsRef.current.get(entry.id);
          return !localSheetMap.has(entry.id) || knownRev !== entry.rev;
        });

        let fetchedSheets: Array<LedgerSheet & { rev: number }> = [];
        let fetchError: unknown = null;
        if (toFetch.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          const settled = await Promise.allSettled(
            toFetch.map((entry) => fetchSheetOnce(entry.id))
          );
          for (const item of settled) {
            if (item.status === 'fulfilled' && item.value !== null) {
              fetchedSheets.push(item.value);
            } else if (item.status === 'rejected' && !fetchError) {
              fetchError = item.reason;
            }
          }
          if (fetchError && !cancelled) {
            setSyncStatus('error');
            setSyncError(formatFirestoreErrorMessage(fetchError));
          }
        }

        if (cancelled || snapshotSeq !== configSnapshotSeqRef.current) return;

        setState((prev) => {
          const mergedMap = new Map<string, LedgerSheet>();
          for (const entry of config.sheetIndex) {
            const fetched = fetchedSheets.find((f) => f.id === entry.id);
            const existingLocal = prev.sheets.find((s) => s.id === entry.id);
            const knownRev = syncedRevsRef.current.get(entry.id) ?? 0;

            if (fetched && fetched.rev >= knownRev) {
              syncedRevsRef.current.set(entry.id, fetched.rev);
              const { rev: _rev, ...sheetOnly } = fetched;
              mergedMap.set(entry.id, sheetOnly);
            } else if (existingLocal) {
              mergedMap.set(entry.id, existingLocal);
            }
          }

          // Keep any dirty unsaved local sheets so user edits/scans/new-day sheets are never dropped
          for (const dirtyId of dirtySheetIdsRef.current) {
            const dirtyLocal = prev.sheets.find((s) => s.id === dirtyId);
            if (dirtyLocal) {
              mergedMap.set(dirtyId, dirtyLocal);
            }
          }

          const mergedSheets = Array.from(mergedMap.values()).sort((a, b) => {
            if (b.date !== a.date) return b.date.localeCompare(a.date);
            return b.pageNumber - a.pageNumber;
          });

          const resolvedSheets =
            mergedSheets.length > 0 ? mergedSheets : prev.sheets;
          const hasRemoteActive = resolvedSheets.some(
            (s) => s.id === config.activeSheetId
          );
          const keepCurrentActive = resolvedSheets.some(
            (s) => s.id === prev.activeSheetId
          );

          const shouldFollowRemoteActive =
            hasRemoteActive &&
            dirtySheetIdsRef.current.size === 0 &&
            !dirtyConfigRef.current &&
            !isFlushingRef.current &&
            (!keepCurrentActive ||
              (!canWriteCloudRef.current && (isFirstRemoteSync || remoteActiveChanged)));

          const nextActiveId = shouldFollowRemoteActive
            ? config.activeSheetId
            : keepCurrentActive
            ? prev.activeSheetId
            : hasRemoteActive
            ? config.activeSheetId
            : resolvedSheets[0]?.id ?? prev.activeSheetId;

          return {
            itemConfigs:
              !dirtyConfigRef.current && config.itemConfigs.length > 0
                ? config.itemConfigs
                : prev.itemConfigs,
            members:
              !dirtyConfigRef.current && config.members.length > 0
                ? config.members
                : prev.members,
            qrisConfig: !dirtyConfigRef.current
              ? config.qrisConfig
              : prev.qrisConfig,
            sheets: resolvedSheets,
            activeSheetId: nextActiveId,
            cashbooks: prev.cashbooks,
          };
        });

        setLastSyncedAt(new Date().toISOString());
        if (firebaseUser && effectiveRole === 'admin' && !firebaseUser.emailVerified) {
          setSyncStatus('unverified');
        } else if (firebaseUser && effectiveRole === null) {
          setSyncStatus('unauthorized');
        } else if (
          !fetchError &&
          dirtySheetIdsRef.current.size === 0 &&
          !dirtyConfigRef.current
        ) {
          setSyncStatus('synced');
          setSyncError(null);
        }
        setCloudSyncSettled(true);
      },
      (err) => {
        if (cancelled) return;
        setSyncStatus('error');
        setSyncError(formatFirestoreErrorMessage(err));
        setCloudSyncSettled(true);
      }
    );

    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled) setCloudSyncSettled(true);
    }, 4000);

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      unsubConfig();
    };
  }, [authReady, firebaseUser, accessResolved, effectiveRole, syncRetryNonce, ensureLocalBackupSaved]);

  const hasRemoteActiveSheet = useMemo(() => {
    if (!remoteConfig || !state.activeSheetId) return false;
    return remoteConfig.sheetIndex.some((e) => e.id === state.activeSheetId);
  }, [remoteConfig, state.activeSheetId]);

  // Real-time listener for the currently active sheet
  useEffect(() => {
    if (IS_ISOLATED_STORE || !authReady || (firebaseUser && !accessResolved) || !hasRemoteActiveSheet) return;
    const activeId = state.activeSheetId;
    if (!activeId) return;

    const unsub = subscribeSheet(
      activeId,
      (remoteSheet) => {
        if (!remoteSheet) return;
        if (dirtySheetIdsRef.current.has(remoteSheet.id)) return;
        syncedRevsRef.current.set(remoteSheet.id, remoteSheet.rev);
        const { rev: _rev, ...sheetOnly } = remoteSheet;

        setState((prev) => {
          const exists = prev.sheets.some((s) => s.id === sheetOnly.id);
          const nextSheets = exists
            ? prev.sheets.map((s) => (s.id === sheetOnly.id ? sheetOnly : s))
            : [sheetOnly, ...prev.sheets];
          return {
            ...prev,
            sheets: nextSheets,
          };
        });
        setLastSyncedAt(new Date().toISOString());
        if (
          !(firebaseUser && effectiveRole === 'admin' && !firebaseUser.emailVerified) &&
          !(firebaseUser && effectiveRole === null) &&
          dirtySheetIdsRef.current.size === 0 &&
          !dirtyConfigRef.current
        ) {
          setSyncStatus('synced');
          setSyncError(null);
        }
      },
      (err) => {
        setSyncStatus('error');
        setSyncError(formatFirestoreErrorMessage(err));
      }
    );

    return () => unsub();
  }, [
    authReady,
    firebaseUser,
    accessResolved,
    effectiveRole,
    hasRemoteActiveSheet,
    state.activeSheetId,
    syncRetryNonce,
  ]);

  // Real-time listener for the selected monthly cashbook (Buku Kas) & previous month NB lookup
  useEffect(() => {
    if (IS_ISOLATED_STORE || !authReady || (firebaseUser && !accessResolved) || !remoteConfig) return;
    if (!selectedCashbookMonth) return;

    let cancelled = false;
    const unsub = subscribeCashbook(
      selectedCashbookMonth,
      (remoteCashbook) => {
        if (cancelled || !remoteCashbook) return;
        if (dirtyCashbookMonthsRef.current.has(remoteCashbook.monthKey)) return;
        setState((prev) => ({
          ...prev,
          cashbooks: {
            ...(prev.cashbooks ?? {}),
            [remoteCashbook.monthKey]: remoteCashbook,
          },
        }));
      },
      () => {
        // Ignore non-fatal cashbook listener error if month doc does not exist yet
      }
    );

    const [yStr, mStr] = selectedCashbookMonth.split('-');
    const y = parseInt(yStr, 10);
    const m = parseInt(mStr, 10);
    if (!isNaN(y) && !isNaN(m)) {
      const prevDate = new Date(y, m - 2, 1);
      const prevKey = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
      if (!dirtyCashbookMonthsRef.current.has(prevKey)) {
        void fetchCashbookOnce(prevKey, { ignoreOffline: true })
          .then((prevCashbook) => {
            if (cancelled || !prevCashbook || dirtyCashbookMonthsRef.current.has(prevKey)) return;
            setState((prev) => ({
              ...prev,
              cashbooks: {
                ...(prev.cashbooks ?? {}),
                [prevKey]: prevCashbook,
              },
            }));
          })
          .catch(() => {
            // Optional carry-over lookup
          });
      }
    }

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, firebaseUser, accessResolved, remoteConfig, selectedCashbookMonth, syncRetryNonce]);

  const openAdminModal = () => {
    setAdminCodeInput('');
    setAdminCodeError('');
    setShowAdminCode(false);
    setIsAdminModalOpen(true);
  };

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!IS_ISOLATED_STORE && firebaseUser && effectiveRole !== 'admin') {
      setAdminCodeError(
        effectiveRole === 'viewer'
          ? 'Akun Firebase Anda berstatus Viewer di ledgerAccess. Hanya role admin yang dapat mengedit.'
          : 'UID Anda belum terdaftar sebagai admin di koleksi ledgerAccess.'
      );
      return;
    }
    if (adminCodeInput.trim().toLowerCase() === EFFECTIVE_ADMIN_CODE) {
      setIsAdminUnlocked(true);
      try {
        localStorage.setItem(EFFECTIVE_ADMIN_SESSION_KEY, '1');
      } catch {
        // Ignore storage errors
      }
      setIsAdminModalOpen(false);
      setAdminCodeInput('');
      setAdminCodeError('');
    } else {
      setAdminCodeError('Kode akses salah. Masukkan kode admin yang benar.');
    }
  };

  const handleAdminLogout = () => {
    setIsAdminUnlocked(false);
    try {
      if (IS_ISOLATED_STORE) {
        localStorage.setItem(EFFECTIVE_ADMIN_SESSION_KEY, '0');
      } else {
        localStorage.removeItem(EFFECTIVE_ADMIN_SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    setActiveTab('ledger');
    setIsMobileSidebarOpen(false);
    setIsSidebarSettingsOpen(false);
    setIsNewSheetOpen(false);
    setIsShareModalOpen(false);
    setIsCameraScanOpen(false);
    setConfirmDeleteSheetId(null);
  };

  // Preserve old localStorage (STORAGE_KEY) untouched when signed into Firebase or reading remote public cloud data.
  // Isolated stores (?toko=...) always save strictly to their own namespaced key.
  useEffect(() => {
    try {
      if (IS_ISOLATED_STORE) {
        localStorage.setItem(EFFECTIVE_STORAGE_KEY, JSON.stringify(state));
        return;
      }
      const targetKey = firebaseUser || remoteConfig ? CLOUD_CACHE_KEY : STORAGE_KEY;
      localStorage.setItem(targetKey, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state, firebaseUser, remoteConfig]);

  useEffect(() => {
    if (!IS_ISOLATED_STORE || !STORE_NAME_KEY) return;
    try {
      localStorage.setItem(STORE_NAME_KEY, isolatedStoreName);
    } catch {
      // Ignore storage quota errors
    }
    const cleanName = isolatedStoreName.trim() || formatDefaultStoreName(ISOLATED_STORE_SLUG);
    document.title = `${cleanName} — DIAMOND`;
    const appleMeta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleMeta) {
      appleMeta.setAttribute('content', cleanName.slice(0, 12));
    }
    const timer = window.setTimeout(() => {
      const manifestLink = document.getElementById('app-manifest-link') as HTMLLinkElement | null;
      if (manifestLink) {
        const isQueryMode =
          typeof window !== 'undefined' && !window.location.pathname.startsWith('/toko/');
        manifestLink.href = `/api/manifest?toko=${encodeURIComponent(
          ISOLATED_STORE_SLUG
        )}&name=${encodeURIComponent(cleanName)}${isQueryMode ? '&mode=query' : ''}`;
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [isolatedStoreName]);

  // Flush pending cloud writes when app moves to background or network comes back online
  useEffect(() => {
    if (IS_ISOLATED_STORE) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && canWriteCloudRef.current) {
        void flushCloudWrites();
      }
    };
    const handleOnline = () => {
      setSyncError(null);
      setSyncRetryNonce((n) => n + 1);
      if (canWriteCloudRef.current) {
        void flushCloudWrites();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('online', handleOnline);
    };
  }, [flushCloudWrites]);

  const remoteConfigId = remoteConfig?.id ?? null;

  // Automatically open a fresh blank sheet when the calendar day changes
  useEffect(() => {
    if (!cloudSyncSettled) return;

    const checkDayRollover = () => {
      // Wait until initial Firestore config download settles before rolling over
      if (!IS_ISOLATED_STORE && syncStatusRef.current === 'connecting') return;
      // Require admin unlock (or isolated store) before mutating or rolling over
      if (!IS_ISOLATED_STORE && !isAdmin && !canWriteCloudRef.current) return;

      const today = getLocalTodayDate();

      let lastRollover: string | null = null;
      let lastMonthlyReset: string | null = null;
      let deletedToday = false;
      try {
        lastRollover = localStorage.getItem(EFFECTIVE_ROLLOVER_KEY);
        lastMonthlyReset = localStorage.getItem(EFFECTIVE_MONTHLY_RESET_KEY);
        deletedToday = localStorage.getItem(EFFECTIVE_DELETED_TODAY_KEY) === today;
      } catch {
        return;
      }

      const prev = stateRef.current;
      const result = computeDailyRollover(prev, {
        today,
        lastRollover,
        lastMonthlyReset,
        deletedToday,
      });

      try {
        localStorage.setItem(EFFECTIVE_ROLLOVER_KEY, today);
        if (result.isFirstOfMonth || !lastMonthlyReset) {
          localStorage.setItem(EFFECTIVE_MONTHLY_RESET_KEY, result.currentMonthKey);
        }
      } catch {
        // Ignore storage errors
      }

      if (result.nextState === prev) return;

      stateRef.current = result.nextState;
      setState(result.nextState);

      if (result.createdNewSheet && result.nextState.sheets[0]) {
        scheduleCloudSync({
          sheetId: result.nextState.sheets[0].id,
          config: true,
          immediate: true,
        });
      } else if (result.switchedSheet && canWriteCloudRef.current) {
        scheduleCloudSync({
          config: true,
          immediate: true,
        });
      }
    };

    checkDayRollover();
    const intervalId = window.setInterval(checkDayRollover, 60_000);
    window.addEventListener('focus', checkDayRollover);
    document.addEventListener('visibilitychange', checkDayRollover);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', checkDayRollover);
      document.removeEventListener('visibilitychange', checkDayRollover);
    };
  }, [cloudSyncSettled, isAdmin, canWriteCloud, remoteConfigId, scheduleCloudSync]);

  const activeSheet = useMemo(() => {
    return (
      state.sheets.find((s) => s.id === state.activeSheetId) ?? state.sheets[0]
    );
  }, [state.sheets, state.activeSheetId]);

  const activeSheetRowNumbers = useMemo(
    () => (activeSheet?.rows ?? []).map((r) => r.rowNo),
    [activeSheet]
  );

  const sortedSheets = useMemo(() => {
    return [...state.sheets].sort((a, b) => {
      if (b.date !== a.date) return b.date.localeCompare(a.date);
      return b.pageNumber - a.pageNumber;
    });
  }, [state.sheets]);

  const effectiveMembers = useMemo(() => {
    const map = new Map<number, MemberProfile>();
    for (const m of state.members) {
      map.set(m.rowNo, { ...m });
    }
    for (const rec of Object.values(presenceByRow) as GpsPresenceRecord[]) {
      const confirmedName = rec.name?.trim();
      if (!confirmedName) continue;
      const existing = map.get(rec.rowNo);
      const onlineNow = isPresenceOnline(rec, gpsNowMs);
      if (!existing) {
        map.set(rec.rowNo, { rowNo: rec.rowNo, name: confirmedName });
      } else if (onlineNow || !existing.name.trim()) {
        map.set(rec.rowNo, { ...existing, name: confirmedName });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.rowNo - b.rowNo);
  }, [state.members, presenceByRow, gpsNowMs]);

  const memberNameMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of effectiveMembers) {
      if (m.name) map.set(m.rowNo, m.name.toLowerCase());
    }
    return map;
  }, [effectiveMembers]);

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [];
    return activeSheet.rows.filter((row) => {
      const total = calculateRowTotal(row, state.itemConfigs);
      const remaining = calculateRowRemaining(row, state.itemConfigs);

      if (rowFilter === 'active') {
        const hasQty = state.itemConfigs.some(
          (c) => (row.quantities[c.code] || 0) > 0
        );
        if (
          total === 0 &&
          row.bayar === 0 &&
          !hasQty &&
          !(row.service ?? '').trim() &&
          !(row.belanja ?? '').trim() &&
          !row.catatan.trim()
        ) {
          return false;
        }
      } else if (rowFilter === 'paid') {
        if (!(total > 0 && remaining === 0)) return false;
      } else if (rowFilter === 'unpaid') {
        if (remaining <= 0) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const name = memberNameMap.get(row.rowNo) ?? '';
        const matchesNo = String(row.rowNo).includes(q);
        const matchesName = name.includes(q);
        const matchesService = (row.service ?? '').toLowerCase().includes(q);
        const matchesBelanja = (row.belanja ?? '').toLowerCase().includes(q);
        const matchesNote = row.catatan.toLowerCase().includes(q);
        if (!matchesNo && !matchesName && !matchesService && !matchesBelanja && !matchesNote) {
          return false;
        }
      }

      return true;
    });
  }, [activeSheet, state.itemConfigs, rowFilter, searchQuery, memberNameMap]);

  const updateActiveSheet = (
    updater: (sheet: LedgerSheet) => LedgerSheet,
    syncOpts?: { immediate?: boolean; config?: boolean }
  ) => {
    if (!isAdmin) return;
    const targetSheetId = activeSheet.id;
    setState((prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) =>
        s.id === targetSheetId
          ? { ...updater(s), updatedAt: new Date().toISOString() }
          : s
      ),
    }));
    scheduleCloudSync({
      sheetId: targetSheetId,
      config: syncOpts?.config,
      immediate: syncOpts?.immediate,
    });
  };

  const handleUpdateRow = (
    rowNo: number,
    updater: (prevRow: LedgerRow) => LedgerRow
  ) => {
    if (!isAdmin) return;
    const targetSheetId = activeSheet.id;
    setState((prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) => {
        if (s.id !== targetSheetId) return s;
        const nextRows = s.rows.map((r) => (r.rowNo === rowNo ? updater(r) : r));
        const prevRow = s.rows.find((r) => r.rowNo === rowNo);
        const nextRow = nextRows.find((r) => r.rowNo === rowNo);
        const serviceChanged = (prevRow?.service ?? '') !== (nextRow?.service ?? '');
        const belanjaChanged = (prevRow?.belanja ?? '') !== (nextRow?.belanja ?? '');
        const catatanChanged = (prevRow?.catatan ?? '') !== (nextRow?.catatan ?? '');

        return {
          ...s,
          rows: nextRows,
          serviceNote: serviceChanged
            ? mergeAutoRowNotes(s.serviceNote ?? '', nextRows, 'service', prev.members)
            : s.serviceNote,
          belanjaNote: belanjaChanged
            ? mergeAutoRowNotes(s.belanjaNote ?? '', nextRows, 'belanja', prev.members)
            : s.belanjaNote,
          pageNote: catatanChanged
            ? mergeAutoRowNotes(s.pageNote ?? '', nextRows, 'catatan', prev.members)
            : s.pageNote,
          updatedAt: new Date().toISOString(),
        };
      }),
    }));
    scheduleCloudSync({ sheetId: targetSheetId });
  };

  const handleApplyCameraScan = (
    entries: Array<{
      rowNo: number;
      quantities: Record<string, number>;
      bayar?: number;
    }>,
    mode: 'add' | 'replace'
  ) => {
    if (!isAdmin || entries.length === 0) return;
    const targetSheetId = activeSheet.id;
    const entryMap = new Map<
      number,
      { quantities: Record<string, number>; bayar: number }
    >();
    for (const entry of entries) {
      const rowNo = Math.max(1, Math.round(Number(entry.rowNo) || 0));
      if (!rowNo) continue;
      const incomingBayar = Math.max(0, Math.round(Number(entry.bayar) || 0));
      const existing = entryMap.get(rowNo);
      if (!existing) {
        entryMap.set(rowNo, {
          quantities: { ...entry.quantities },
          bayar: incomingBayar,
        });
      } else if (mode === 'replace') {
        entryMap.set(rowNo, {
          quantities: { ...entry.quantities },
          bayar: incomingBayar,
        });
      } else {
        const mergedQuantities: Record<string, number> = { ...existing.quantities };
        for (const [code, qty] of Object.entries(entry.quantities)) {
          const cleanQty = Math.max(0, Math.round(Number(qty) || 0));
          if (cleanQty > 0) {
            mergedQuantities[code] = (mergedQuantities[code] || 0) + cleanQty;
          }
        }
        entryMap.set(rowNo, {
          quantities: mergedQuantities,
          bayar: existing.bayar + incomingBayar,
        });
      }
    }

    if (entryMap.size === 0) return;

    const existingRowNos = new Set(activeSheet.rows.map((r) => r.rowNo));
    const missingRowNos = Array.from(entryMap.keys())
      .filter((no) => !existingRowNos.has(no))
      .sort((a, b) => a - b);

    setState((prev) => {
      const memberNos = new Set(prev.members.map((m) => m.rowNo));
      const nextMembers =
        missingRowNos.some((no) => !memberNos.has(no))
          ? [
              ...prev.members,
              ...missingRowNos
                .filter((no) => !memberNos.has(no))
                .map((rowNo) => ({ rowNo, name: '' })),
            ].sort((a, b) => a.rowNo - b.rowNo)
          : prev.members;

      return {
        ...prev,
        members: nextMembers,
        sheets: prev.sheets.map((sheet) => {
          if (sheet.id !== targetSheetId) return sheet;
          const updatedExistingRows = sheet.rows.map((row) => {
            const scanned = entryMap.get(row.rowNo);
            if (!scanned) return row;

            if (mode === 'replace') {
              const nextQuantities: Record<string, number> = { ...row.quantities };
              for (const cfg of prev.itemConfigs) {
                nextQuantities[cfg.code] = Math.max(
                  0,
                  Math.round(scanned.quantities[cfg.code] || 0)
                );
              }
              return {
                ...row,
                quantities: nextQuantities,
                bayar: scanned.bayar,
              };
            }

            const nextQuantities: Record<string, number> = { ...row.quantities };
            for (const [code, qty] of Object.entries(scanned.quantities)) {
              const cleanQty = Math.max(0, Math.round(Number(qty) || 0));
              if (cleanQty > 0) {
                nextQuantities[code] = (nextQuantities[code] || 0) + cleanQty;
              }
            }
            return {
              ...row,
              quantities: nextQuantities,
              bayar:
                scanned.bayar > 0
                  ? Math.max(0, Math.round((row.bayar || 0) + scanned.bayar))
                  : row.bayar,
            };
          });

          const rowSet = new Set(updatedExistingRows.map((r) => r.rowNo));
          const appendedRows: LedgerRow[] = [];
          for (const [rowNo, scanned] of entryMap.entries()) {
            if (rowSet.has(rowNo)) continue;
            const cleanQuantities: Record<string, number> = {};
            for (const cfg of prev.itemConfigs) {
              const val = Math.max(0, Math.round(scanned.quantities[cfg.code] || 0));
              if (val > 0) cleanQuantities[cfg.code] = val;
            }
            appendedRows.push({
              rowNo,
              quantities: cleanQuantities,
              saldoAwal: 0,
              bayar: scanned.bayar,
              paymentMethod: 'cash',
              service: '',
              belanja: '',
              catatan: '',
            });
          }

          const nextRows =
            appendedRows.length > 0
              ? [...updatedExistingRows, ...appendedRows].sort((a, b) => a.rowNo - b.rowNo)
              : updatedExistingRows;

          return {
            ...sheet,
            rows: nextRows,
            updatedAt: new Date().toISOString(),
          };
        }),
      };
    });

    scheduleCloudSync({
      sheetId: targetSheetId,
      config: missingRowNos.length > 0,
      immediate: true,
    });

    if (IS_ISOLATED_STORE) {
      showActionNotice(
        `Hasil scan (${entryMap.size} nomor) tersimpan di perangkat ini.`
      );
    } else if (canWriteCloudRef.current) {
      showActionNotice(
        `Hasil scan (${entryMap.size} nomor) diterapkan dan disinkronkan ke Cloud.`
      );
    } else {
      showActionNotice(
        `Hasil scan (${entryMap.size} nomor) disimpan sementara di perangkat ini. Masuk Cloud agar tersinkron ke semua perangkat.`,
        'warning'
      );
    }
  };

  const handleAddRow = (afterRowNo?: number) => {
    if (!isAdmin) return;
    if (typeof afterRowNo === 'number') {
      const insertedNo = afterRowNo + 1;
      setState((prev) => ({
        ...prev,
        members: [
          ...prev.members.map((m) =>
            m.rowNo > afterRowNo ? { ...m, rowNo: m.rowNo + 1 } : m
          ),
          { rowNo: insertedNo, name: '' },
        ].sort((a, b) => a.rowNo - b.rowNo),
        sheets: prev.sheets.map((s) =>
          s.id === activeSheet.id
            ? {
                ...s,
                rows: [
                  ...s.rows.map((r) =>
                    r.rowNo > afterRowNo ? { ...r, rowNo: r.rowNo + 1 } : r
                  ),
                  {
                    rowNo: insertedNo,
                    quantities: {},
                    saldoAwal: 0,
                    bayar: 0,
                    paymentMethod: 'cash' as const,
                    service: '',
                    belanja: '',
                    catatan: '',
                  },
                ].sort((a, b) => a.rowNo - b.rowNo),
                updatedAt: new Date().toISOString(),
              }
            : s
        ),
      }));
      scheduleCloudSync({ sheetId: activeSheet.id, config: true });
      return;
    }

    const maxSheetRow =
      activeSheet.rows.length > 0
        ? Math.max(...activeSheet.rows.map((r) => r.rowNo))
        : 0;
    const maxMemberRow =
      state.members.length > 0
        ? Math.max(...state.members.map((m) => m.rowNo))
        : 0;
    const nextNo = Math.max(maxSheetRow, maxMemberRow) + 1;

    setState((prev) => ({
      ...prev,
      members: prev.members.some((m) => m.rowNo === nextNo)
        ? prev.members
        : [...prev.members, { rowNo: nextNo, name: '' }].sort(
            (a, b) => a.rowNo - b.rowNo
          ),
      sheets: prev.sheets.map((s) =>
        s.id === activeSheet.id
          ? {
              ...s,
              rows: [
                ...s.rows,
                {
                  rowNo: nextNo,
                  quantities: {},
                  saldoAwal: 0,
                  bayar: 0,
                  paymentMethod: 'cash' as const,
                  service: '',
                  belanja: '',
                  catatan: '',
                },
              ].sort((a, b) => a.rowNo - b.rowNo),
              updatedAt: new Date().toISOString(),
            }
          : s
      ),
    }));
    scheduleCloudSync({ sheetId: activeSheet.id, config: true });
  };

  const handleRemoveRow = (rowNo: number) => {
    if (!isAdmin) return;
    if (stateRef.current.members.length <= 1) return;

    setState((prev) => ({
      ...prev,
      members: prev.members
        .filter((m) => m.rowNo !== rowNo)
        .map((m) => (m.rowNo > rowNo ? { ...m, rowNo: m.rowNo - 1 } : m))
        .sort((a, b) => a.rowNo - b.rowNo),
      sheets: prev.sheets.map((s) =>
        s.id === activeSheet.id
          ? {
              ...s,
              rows: s.rows
                .filter((r) => r.rowNo !== rowNo)
                .map((r) => (r.rowNo > rowNo ? { ...r, rowNo: r.rowNo - 1 } : r))
                .sort((a, b) => a.rowNo - b.rowNo),
              updatedAt: new Date().toISOString(),
            }
          : s
      ),
    }));
    scheduleCloudSync({ sheetId: activeSheet.id, config: true });
  };

  const handleCreateSheet = (options: {
    date: string;
    pageNumber: number;
    carryForwardBalances: boolean;
    rowCount: number;
    sourceSheet?: LedgerSheet;
  }) => {
    if (!isAdmin) return;
    const baseSheet = options.sourceSheet ?? activeSheet;
    const newId = `sheet-${options.date}-${Date.now()}`;
    let rows: LedgerRow[];

    if (options.carryForwardBalances && baseSheet) {
      rows = baseSheet.rows.map((prevRow) => {
        const rem = calculateRowRemaining(prevRow, state.itemConfigs);
        return {
          rowNo: prevRow.rowNo,
          quantities: {},
          saldoAwal: rem > 0 ? rem : 0,
          bayar: 0,
          paymentMethod: 'cash' as const,
          service: '',
          belanja: '',
          catatan: '',
        };
      });
    } else {
      rows = Array.from({ length: options.rowCount }, (_, i) => ({
        rowNo: i + 1,
        quantities: {},
        saldoAwal: 0,
        bayar: 0,
        paymentMethod: 'cash' as const,
        service: '',
        belanja: '',
        catatan: '',
      }));
    }

    const defaultEsCream = IS_ISOLATED_STORE ? 0 : DEFAULT_ES_CREAM_STOCK;
    const esCreamCode =
      state.itemConfigs.find((c) => c.code.toUpperCase() === 'S')?.code ?? 'S';
    const nextEsCreamStock = baseSheet
      ? Math.max(
          0,
          (baseSheet.esCreamStock ?? defaultEsCream) -
            baseSheet.rows.reduce(
              (sum, r) => sum + (r.quantities[esCreamCode] || 0),
              0
            )
        )
      : defaultEsCream;

    if (options.date === getLocalTodayDate()) {
      try {
        localStorage.removeItem(EFFECTIVE_DELETED_TODAY_KEY);
      } catch {
        // Ignore storage errors
      }
    }

    const newSheet: LedgerSheet = {
      id: newId,
      date: options.date,
      pageNumber: options.pageNumber,
      esCreamStock: nextEsCreamStock,
      rows,
      serviceNote: '',
      belanjaNote: '',
      pageNote: '',
      updatedAt: new Date().toISOString(),
    };

    setState((prev) => ({
      ...prev,
      sheets: [newSheet, ...prev.sheets],
      activeSheetId: newId,
    }));
    setActiveTab('ledger');
    setRowFilter('all');
    setSearchQuery('');
    scheduleCloudSync({ sheetId: newId, config: true, immediate: true });

    if (IS_ISOLATED_STORE) {
      showActionNotice(
        `Lembar baru ${formatDateIndo(options.date)} (Hal. ${options.pageNumber}) dibuat & disimpan.`
      );
    } else if (canWriteCloudRef.current) {
      showActionNotice(
        `Lembar baru ${formatDateIndo(options.date)} (Hal. ${options.pageNumber}) dibuat & disinkronkan ke Cloud.`
      );
    } else {
      showActionNotice(
        `Lembar baru ${formatDateIndo(options.date)} (Hal. ${options.pageNumber}) dibuat di perangkat ini. Masuk Cloud agar tersimpan ke Cloud.`,
        'warning'
      );
    }
  };

  const handleAdvanceNextDay = () => {
    if (!isAdmin) return;
    const latestSheet = sortedSheets[0] ?? activeSheet;
    if (!latestSheet) return;
    const nextDate = getNextDateStr(latestSheet.date);
    handleCreateSheet({
      date: nextDate,
      pageNumber: nextPageNumber,
      carryForwardBalances: true,
      rowCount: Math.max(1, latestSheet.rows.length),
      sourceSheet: latestSheet,
    });
  };

  const handleExportCsv = (sheet: LedgerSheet) => {
    const codeHeaders = state.itemConfigs.map((c) => c.code);
    const header = [
      'No',
      'Nama',
      ...codeHeaders,
      'Sisa',
      'Tambahan',
      'Total Tagihan',
      'Bayar',
      'Metode Bayar',
      'Sisa Akhir',
      'Service',
      'Belanja',
      'Catatan',
    ];

    const memberMap = new Map(state.members.map((m) => [m.rowNo, m.name]));
    const lines = [header.join(',')];

    for (const row of sheet.rows) {
      const additions = calculateRowAdditions(row, state.itemConfigs);
      const total = calculateRowTotal(row, state.itemConfigs);
      const rem = calculateRowRemaining(row, state.itemConfigs);
      const name = memberMap.get(row.rowNo) ?? '';
      const escapedService = `"${(row.service || '').replace(/"/g, '""')}"`;
      const escapedBelanja = `"${(row.belanja || '').replace(/"/g, '""')}"`;
      const escapedNote = `"${(row.catatan || '').replace(/"/g, '""')}"`;
      const escapedName = `"${name.replace(/"/g, '""')}"`;
      const methodLabel =
        row.bayar > 0 ? ((row.paymentMethod ?? 'cash') === 'qris' ? 'QRIS' : 'Cash') : '-';

      lines.push(
        [
          row.rowNo,
          escapedName,
          ...codeHeaders.map((code) => row.quantities[code] || 0),
          row.saldoAwal,
          additions,
          total,
          row.bayar,
          methodLabel,
          rem,
          escapedService,
          escapedBelanja,
          escapedNote,
        ].join(',')
      );
    }

    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const prefix = IS_ISOLATED_STORE ? `toko-${ISOLATED_STORE_SLUG}-` : '';
    a.download = `buku-harian-${prefix}${sheet.date}-hal-${sheet.pageNumber}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleUpdateMember = (rowNo: number, updates: Partial<MemberProfile>) => {
    if (!isAdmin) return;
    setState((prev) => {
      const exists = prev.members.some((m) => m.rowNo === rowNo);
      const nextMembers = exists
        ? prev.members.map((m) => (m.rowNo === rowNo ? { ...m, ...updates } : m))
        : [...prev.members, { rowNo, name: '', ...updates }];
      return { ...prev, members: nextMembers };
    });
    scheduleCloudSync({ config: true });
  };

  const handleUpdateConfig = (id: string, updates: Partial<ItemCodeConfig>) => {
    if (!isAdmin) return;
    setState((prev) => ({
      ...prev,
      itemConfigs: prev.itemConfigs.map((c) =>
        c.id === id ? { ...c, ...updates } : c
      ),
    }));
    scheduleCloudSync({ config: true });
  };

  const handleAddConfig = (code: string, label: string, price: number) => {
    if (!isAdmin) return;
    setState((prev) => ({
      ...prev,
      itemConfigs: [
        ...prev.itemConfigs,
        { id: `code-${code.toLowerCase()}-${Date.now()}`, code, label, price },
      ],
    }));
    scheduleCloudSync({ config: true, immediate: true });
  };

  const handleRemoveConfig = (id: string) => {
    if (!isAdmin) return;
    setState((prev) => ({
      ...prev,
      itemConfigs: prev.itemConfigs.filter((c) => c.id !== id),
    }));
    scheduleCloudSync({ config: true, immediate: true });
  };

  const handleDeleteSheet = (sheetId: string) => {
    if (!isAdmin) return;
    const targetSheet = stateRef.current.sheets.find((s) => s.id === sheetId);
    const remaining = stateRef.current.sheets.filter((s) => s.id !== sheetId);
    if (remaining.length === 0) return;
    const today = getLocalTodayDate();
    if (targetSheet?.date === today && !remaining.some((s) => s.date === today)) {
      try {
        localStorage.setItem(EFFECTIVE_DELETED_TODAY_KEY, today);
      } catch {
        // Ignore storage errors
      }
    }
    const nextActiveId =
      stateRef.current.activeSheetId === sheetId
        ? remaining[0].id
        : stateRef.current.activeSheetId;

    setState((prev) => ({
      ...prev,
      sheets: prev.sheets.filter((s) => s.id !== sheetId),
      activeSheetId: nextActiveId,
    }));
    syncedRevsRef.current.delete(sheetId);
    dirtySheetIdsRef.current.delete(sheetId);
    sheetMutationSeqRef.current.delete(sheetId);

    const activeRemote = remoteConfigRef.current;
    if (canWriteCloudRef.current && firebaseUserRef.current && activeRemote) {
      const optimisticNextIndex = activeRemote.sheetIndex.filter((e) => e.id !== sheetId);
      remoteConfigRef.current = {
        ...activeRemote,
        sheetIndex: optimisticNextIndex,
        activeSheetId: nextActiveId,
      };
      setSyncStatus('syncing');
      void deleteSheetInCloud(
        sheetId,
        firebaseUserRef.current.uid,
        activeRemote.sheetIndex,
        nextActiveId
      )
        .then((nextIndex) => {
          if (remoteConfigRef.current) {
            const updatedConfig = {
              ...remoteConfigRef.current,
              sheetIndex: nextIndex,
              activeSheetId: nextActiveId,
            };
            remoteConfigRef.current = updatedConfig;
            setRemoteConfig(updatedConfig);
          }
          setSyncStatus('synced');
          setLastSyncedAt(new Date().toISOString());
        })
        .catch((err) => {
          setSyncStatus('error');
          setSyncError(formatFirestoreErrorMessage(err));
        });
    }
  };

  // Breakdown by item code for active sheet
  const codeBreakdown = useMemo(() => {
    return state.itemConfigs.map((cfg) => {
      const totalQty = activeSheet.rows.reduce(
        (sum, r) => sum + (r.quantities[cfg.code] || 0),
        0
      );
      return {
        ...cfg,
        totalQty,
        subtotal: totalQty * cfg.price,
      };
    });
  }, [state.itemConfigs, activeSheet]);

  const grandCodeSubtotal = codeBreakdown.reduce((s, c) => s + c.subtotal, 0);

  // Monthly totals for the active sheet's YYYY-MM month
  const activeMonthTotals = useMemo(() => {
    const monthKey = activeSheet.date.slice(0, 7); // YYYY-MM
    let sheetCount = 0;
    let totalAdditions = 0;
    let totalPaid = 0;
    let totalCash = 0;
    let totalQris = 0;
    let totalService = 0;
    let totalBelanja = 0;
    const qtyByCode: Record<string, number> = {};
    const salesByCode: Record<string, number> = {};
    for (const cfg of state.itemConfigs) {
      qtyByCode[cfg.code] = 0;
      salesByCode[cfg.code] = 0;
    }

    for (const sheet of state.sheets) {
      if (sheet.date.slice(0, 7) !== monthKey) continue;
      sheetCount += 1;
      const noteSummary = summarizeSheetNotes(sheet, state.members);
      totalService += noteSummary.serviceTotal;
      totalBelanja += noteSummary.belanjaTotal;
      for (const row of sheet.rows) {
        totalAdditions += calculateRowAdditions(row, state.itemConfigs);
        totalPaid += row.bayar;
        if ((row.paymentMethod ?? 'cash') === 'qris') {
          totalQris += row.bayar;
        } else {
          totalCash += row.bayar;
        }
        for (const cfg of state.itemConfigs) {
          const qty = row.quantities[cfg.code] || 0;
          if (qty > 0) {
            qtyByCode[cfg.code] += qty;
            salesByCode[cfg.code] += qty * cfg.price;
          }
        }
      }
    }

    const parts = monthKey.split('-').map(Number);
    const bulanList = [
      'Januari',
      'Februari',
      'Maret',
      'April',
      'Mei',
      'Juni',
      'Juli',
      'Agustus',
      'September',
      'Oktober',
      'November',
      'Desember',
    ];
    const monthLabel =
      parts.length === 2 && !parts.some(isNaN)
        ? `${bulanList[parts[1] - 1] ?? ''} ${parts[0]}`
        : monthKey;

    const netIncome = totalPaid - totalService - totalBelanja;

    return {
      monthLabel,
      sheetCount,
      qtyByCode,
      salesByCode,
      totalAdditions,
      totalPaid,
      totalCash,
      totalQris,
      totalService,
      totalBelanja,
      netIncome,
    };
  }, [state.sheets, state.itemConfigs, state.members, activeSheet.date]);

  const nextPageNumber =
    state.sheets.length > 0
      ? Math.max(...state.sheets.map((s) => s.pageNumber)) + 1
      : 1;

  const handleUpdateQrisConfig = (updates: Partial<QrisConfig>) => {
    if (!isAdmin) return;
    setState((prev) => ({
      ...prev,
      qrisConfig: {
        ...(prev.qrisConfig ?? DEFAULT_QRIS_CONFIG),
        ...updates,
      },
    }));
    scheduleCloudSync({ config: true });
  };

  const handleUpdateCashbookMonth = (
    monthKey: string,
    updater: (prev: CashbookMonth) => CashbookMonth
  ) => {
    if (!isAdmin) return;
    setState((prev) => {
      const existing: CashbookMonth = prev.cashbooks?.[monthKey] ?? {
        monthKey,
        nb: 0,
        days: [],
        updatedAt: new Date().toISOString(),
      };
      return {
        ...prev,
        cashbooks: {
          ...(prev.cashbooks ?? {}),
          [monthKey]: updater(existing),
        },
      };
    });
    scheduleCloudSync({ cashbookMonth: monthKey });
  };

  // Detect whether localStorage backup or pre-sync STORAGE_KEY contains sheets not yet in Firestore
  const hasLocalOnlySheets = useMemo(() => {
    if (!remoteConfig) return false;
    const remoteIds = new Set(remoteConfig.sheetIndex.map((e) => e.id));
    if (state.sheets.some((s) => !remoteIds.has(s.id))) return true;
    for (const key of [LOCAL_BACKUP_KEY, STORAGE_KEY]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as LedgerState;
        if (
          Array.isArray(parsed?.sheets) &&
          parsed.sheets.some((s) => !remoteIds.has(s.id))
        ) {
          return true;
        }
      } catch {
        // Ignore parse error
      }
    }
    return false;
  }, [remoteConfig, state.sheets]);

  const handleFirebaseSignIn = async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    }
  };

  const handleFirebaseRegister = async (email: string, password: string) => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await sendEmailVerification(cred.user);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    }
  };

  const handleFirebaseResetPassword = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    }
  };

  const handleSendVerification = async () => {
    if (!auth.currentUser) return;
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (err) {
      throw new Error(formatFirebaseAuthError(err));
    }
  };

  const handleRefreshUser = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    initialCloudMigrationAttemptedRef.current = false;
    setAuthTick((t) => t + 1);
    setSyncRetryNonce((n) => n + 1);
  };

  const handleFirebaseSignOut = async () => {
    await signOut(auth);
  };

  const handleRetrySync = async () => {
    setSyncError(null);
    initialCloudMigrationAttemptedRef.current = false;
    syncedRevsRef.current.clear();
    setSyncRetryNonce((n) => n + 1);
    if (canWriteCloudRef.current) {
      await flushCloudWrites();
    }
  };

  const handleMigrateLocalToCloud = async (): Promise<{ uploadedSheets: number }> => {
    if (!firebaseUser) {
      throw new Error('Silakan masuk dengan akun Firebase terlebih dahulu.');
    }
    if (!isEmailVerified || effectiveRole !== 'admin') {
      throw new Error('Hanya akun admin terverifikasi yang dapat memigrasikan data ke Firestore.');
    }
    ensureLocalBackupSaved();

    // Combine current state sheets + backup + preserved STORAGE_KEY sheets so nothing is missed
    let combinedState: LedgerState = stateRef.current;
    const map = new Map(combinedState.sheets.map((s) => [s.id, s]));
    for (const key of [LOCAL_BACKUP_KEY, STORAGE_KEY]) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as LedgerState;
        if (parsed && Array.isArray(parsed.sheets)) {
          for (const bs of parsed.sheets) {
            if (!map.has(bs.id)) {
              map.set(bs.id, bs);
            }
          }
        }
      } catch {
        // Proceed with collected sheets
      }
    }
    combinedState = {
      ...combinedState,
      sheets: Array.from(map.values()),
    };

    setSyncStatus('syncing');
    const latestRemote = await fetchLedgerConfigOnce();
    const res = await migrateLedgerToCloud(
      combinedState,
      firebaseUser.uid,
      latestRemote
    );
    if (res.uploadedSheets > 0) {
      const existingIds = new Set(latestRemote?.sheetIndex.map((e) => e.id) ?? []);
      for (const s of combinedState.sheets) {
        if (!existingIds.has(s.id)) {
          syncedRevsRef.current.set(s.id, 1);
        }
      }
    }
    setSyncStatus('synced');
    setLastSyncedAt(new Date().toISOString());
    return { uploadedSheets: res.uploadedSheets };
  };

  const handleRestoreLocalBackup = () => {
    for (const key of [LOCAL_BACKUP_KEY, STORAGE_KEY]) {
      try {
        const rawBackup = localStorage.getItem(key);
        if (!rawBackup) continue;
        const parsed = JSON.parse(rawBackup) as LedgerState;
        if (parsed && Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
          setState((prev) => {
            const mergedMap = new Map(prev.sheets.map((s) => [s.id, s]));
            for (const s of parsed.sheets) {
              mergedMap.set(s.id, s);
            }
            return {
              ...prev,
              sheets: Array.from(mergedMap.values()).sort((a, b) => {
                if (b.date !== a.date) return b.date.localeCompare(a.date);
                return b.pageNumber - a.pageNumber;
              }),
            };
          });
          for (const s of parsed.sheets) {
            dirtySheetIdsRef.current.add(s.id);
          }
          if (canWriteCloudRef.current) {
            scheduleCloudSync({ config: true, immediate: true });
          }
          return;
        }
      } catch {
        // Ignore parse errors
      }
    }
  };

  const buildEmptyStoreUrl = (slugInput: string): string => {
    const cleanSlug = sanitizeStoreSlug(slugInput) || 'baru';
    if (typeof window === 'undefined') return `/toko/${cleanSlug}`;
    return `${window.location.origin}/toko/${encodeURIComponent(cleanSlug)}`;
  };

  const buildCurrentStoreUrl = (): string => {
    if (typeof window === 'undefined') return '';
    if (IS_ISOLATED_STORE) {
      return `${window.location.origin}/toko/${encodeURIComponent(ISOLATED_STORE_SLUG)}`;
    }
    return `${window.location.origin}/`;
  };

  const handleShareOrCopyUrl = async (
    targetUrl: string,
    title: string,
    text: string,
    kind: 'empty' | 'current',
    copyOnly = false
  ) => {
    if (!copyOnly && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title,
          text,
          url: targetUrl,
        });
        setShareModalFeedback(kind === 'empty' ? 'shared-empty' : 'shared-current');
        window.setTimeout(() => setShareModalFeedback('idle'), 2200);
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(targetUrl);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      try {
        const input = document.createElement('input');
        input.value = targetUrl;
        input.setAttribute('readonly', '');
        input.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(input);
        input.select();
        copied = document.execCommand('copy');
        document.body.removeChild(input);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setShareModalFeedback(kind === 'empty' ? 'copied-empty' : 'copied-current');
      window.setTimeout(() => setShareModalFeedback('idle'), 2200);
    }
  };

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = isAdmin
    ? [
        { id: 'ledger', label: 'Buku Kas Harian', icon: BookOpen },
        { id: 'cashbook', label: 'Buku Kas Bulanan', icon: BookText },
        { id: 'payment', label: 'Pembayaran QRIS / Cash', icon: QrCode },
        { id: 'members', label: 'Daftar Nomor', icon: Users },
        { id: 'codes', label: 'Kode & Harga', icon: SlidersHorizontal },
        { id: 'recap', label: 'Rekap Bulanan', icon: History },
      ]
    : [
        { id: 'ledger', label: 'Buku Kas Harian', icon: BookOpen },
        { id: 'members', label: 'Daftar Nomor & GPS', icon: Users },
      ];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 border-t-2 border-t-blue-700 shrink-0 bg-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <img
            src="/assets/aistudio/images_a0da85b8.jpg"
            alt="Logo DIAMOND"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover shrink-0 border border-blue-200"
          />
          <span className="font-display text-base font-bold tracking-tight text-blue-900 whitespace-nowrap">
            DIAMOND
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMobileSidebarOpen(false)}
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
          aria-label="Tutup menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain">
        {IS_ISOLATED_STORE && (
          <div className="px-3 py-2.5 bg-blue-50/70 border-b border-blue-100 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-800">
              <Store className="w-3.5 h-3.5 shrink-0" />
              <span>Mode Toko Terpisah (Lokal)</span>
            </div>
            <input
              type="text"
              value={isolatedStoreName}
              onChange={(e) => {
                const nextName = e.target.value;
                setIsolatedStoreName(nextName);
                setState((prev) => ({
                  ...prev,
                  qrisConfig: {
                    ...(prev.qrisConfig ?? DEFAULT_QRIS_CONFIG),
                    merchantName: nextName.trim() || 'Toko Baru',
                  },
                }));
              }}
              placeholder="Nama toko Anda..."
              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-blue-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>
        )}

        <nav className="p-3 space-y-1 border-b border-slate-200">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setIsMobileSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800 border-l-2 border-l-red-600'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {isAdmin && (
          <div className="p-3 space-y-2 border-b border-slate-200">
            <div className="flex items-center justify-between px-2 pt-1">
            <span className="text-xs font-medium text-slate-500">Halaman Tersimpan</span>
            <button
              type="button"
              onClick={() => {
                setIsNewSheetOpen(true);
                setIsMobileSidebarOpen(false);
              }}
              className="text-xs font-semibold text-red-600 hover:text-red-700 cursor-pointer"
            >
              + Baru
            </button>
          </div>

          <div className="space-y-1">
            {sortedSheets.map((sheet) => {
              const isSelected = sheet.id === activeSheet.id && activeTab === 'ledger';
              const isConfirmingDelete = confirmDeleteSheetId === sheet.id;
              return (
                <div
                  key={sheet.id}
                  className={`w-full rounded-lg border transition-colors ${
                    isSelected
                      ? 'bg-white border-blue-200 border-l-2 border-l-blue-700 text-blue-950 shadow-2xs'
                      : 'border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-1 pr-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setState((prev) => ({ ...prev, activeSheetId: sheet.id }));
                        setActiveTab('ledger');
                        setIsMobileSidebarOpen(false);
                        setConfirmDeleteSheetId(null);
                        if (canWriteCloudRef.current) {
                          scheduleCloudSync({ config: true });
                        }
                      }}
                      className="flex-1 min-w-0 text-left px-3 py-2 cursor-pointer"
                    >
                      <div className="text-sm font-medium truncate">
                        {formatDateIndo(sheet.date)}
                      </div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                        Hal. {sheet.pageNumber} · {formatShortDate(sheet.date)}
                      </div>
                    </button>

                    {sortedSheets.length > 1 && !isConfirmingDelete && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteSheetId(sheet.id);
                        }}
                        title={`Hapus Hal. ${sheet.pageNumber}`}
                        aria-label={`Hapus Hal. ${sheet.pageNumber}`}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {sortedSheets.length > 1 && isConfirmingDelete && (
                    <div className="px-2.5 pb-2 pt-1 flex items-center gap-1.5 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => {
                          handleDeleteSheet(sheet.id);
                          setConfirmDeleteSheetId(null);
                        }}
                        className="flex-1 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer"
                      >
                        Hapus Hal. {sheet.pageNumber}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSheetId(null)}
                        className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          </div>
        )}

        <div className="p-3">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              aria-expanded={isSidebarSettingsOpen}
              onClick={(e) => {
                const cardEl = e.currentTarget.parentElement;
                setIsSidebarSettingsOpen((prev) => {
                  const next = !prev;
                  if (next && cardEl) {
                    requestAnimationFrame(() => {
                      cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    });
                  }
                  return next;
                });
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Settings className="w-4 h-4 text-blue-700 shrink-0" />
                <span>Pengaturan</span>
                <span
                  title={
                    gpsIdentity && isPresenceOnline(presenceByRow[gpsIdentity.rowNo], gpsNowMs)
                      ? 'GPS Online'
                      : 'GPS Offline'
                  }
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    gpsIdentity && isPresenceOnline(presenceByRow[gpsIdentity.rowNo], gpsNowMs)
                      ? 'bg-emerald-500 ring-2 ring-emerald-200'
                      : 'bg-red-500'
                  }`}
                />
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  isSidebarSettingsOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {isSidebarSettingsOpen && (
              <div className="p-2.5 border-t border-slate-100 bg-slate-50/70 space-y-2">
                {/* GPS Sub-card */}
                <div className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-2 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-800 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          gpsIdentity && isPresenceOnline(presenceByRow[gpsIdentity.rowNo], gpsNowMs)
                            ? 'bg-emerald-500 ring-2 ring-emerald-200'
                            : 'bg-red-500'
                        }`}
                      />
                      <span className="truncate">
                        {gpsIdentity ? `GPS · No. ${gpsIdentity.rowNo}` : 'Pelacak GPS'}
                      </span>
                    </span>
                    {gpsIdentity && (
                      <span className="font-mono text-[11px] font-bold text-red-700 shrink-0">
                        {formatDistanceMeters(localGps.distanceMeters)}
                      </span>
                    )}
                  </div>

                  {gpsIdentity ? (
                    <div className="text-slate-600 space-y-0.5">
                      <div className="truncate font-medium text-slate-800">{gpsIdentity.name}</div>
                      <div>
                        {localGps.gpsStatus === 'locked'
                          ? `GPS Aktif${localGps.accuracy !== null ? ` (±${localGps.accuracy} m)` : ''}`
                          : localGps.gpsStatus === 'denied'
                          ? 'Izin GPS Ditolak'
                          : 'Mengaktifkan GPS...'}
                      </div>
                    </div>
                  ) : (
                    <div className="text-slate-600">
                      Konfirmasi nomor &amp; nama untuk mengaktifkan GPS.
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    {gpsIdentity && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileSidebarOpen(false);
                          setGpsTargetRowNo(gpsIdentity.rowNo);
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <MapPin className="w-3 h-3 shrink-0" />
                        Lokasi Saya
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileSidebarOpen(false);
                        setIsIdentityEditOpen(true);
                      }}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <Navigation className="w-3 h-3 text-slate-500 shrink-0" />
                      {gpsIdentity ? 'Ganti' : 'Konfirmasi'}
                    </button>
                  </div>

                  <div className="pt-1.5 border-t border-slate-100 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => setAlwaysOnGps(!alwaysOnGps)}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                        alwaysOnGps
                          ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'
                          : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <span className="truncate">GPS Latar Belakang</span>
                      <span className="font-semibold shrink-0">
                        {alwaysOnGps ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </button>

                    {wakeLockSupported && (
                      <button
                        type="button"
                        onClick={() => toggleKeepScreenAwake()}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                          keepScreenAwake
                            ? 'bg-blue-50/80 border-blue-200 text-blue-800 hover:bg-blue-100/70'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <span className="truncate">Tahan Layar Aktif</span>
                        <span className="font-semibold shrink-0">
                          {keepScreenAwake
                            ? wakeLockActive
                              ? 'Aktif'
                              : 'Siaga'
                            : 'Off'}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Kunci / Masuk Mode Admin */}
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={handleAdminLogout}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50/80 border border-red-200/80 hover:bg-red-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    Kunci Mode Admin
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileSidebarOpen(false);
                      openAdminModal();
                    }}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 bg-red-50/80 border border-red-200/80 hover:bg-red-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    Masuk Mode Admin
                  </button>
                )}

                {/* Bagikan / Tautan Toko */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMobileSidebarOpen(false);
                    setIsShareModalOpen(true);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                  Bagikan / Tautan Toko
                </button>

                {/* Download / Instal Aplikasi */}
                <PWAInstallButton
                  variant="sidebar"
                  storeSlug={IS_ISOLATED_STORE ? ISOLATED_STORE_SLUG : undefined}
                  storeName={IS_ISOLATED_STORE ? isolatedStoreName : undefined}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  const effectiveTab: ActiveTab = isAdmin
    ? activeTab
    : activeTab === 'members'
    ? 'members'
    : 'ledger';

  return (
    <div
      className="min-h-screen flex bg-slate-50 text-slate-900"
      onTouchStart={(e) => {
        if (isMobileSidebarOpen) return;
        const touch = e.touches[0];
        if (touch && touch.clientX <= 28) {
          edgeSwipeStartRef.current = { x: touch.clientX, y: touch.clientY };
        } else {
          edgeSwipeStartRef.current = null;
        }
      }}
      onTouchEnd={(e) => {
        const start = edgeSwipeStartRef.current;
        edgeSwipeStartRef.current = null;
        if (!start) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - start.x;
        const dy = Math.abs(touch.clientY - start.y);
        if (dx > 48 && dx > dy * 1.4) {
          setIsMobileSidebarOpen(true);
        }
      }}
    >
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block w-64 shrink-0 bg-slate-50 border-r border-slate-200">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Sidebar Slide Drawer */}
      <div
        className={`no-print fixed inset-0 z-40 lg:hidden flex transition-opacity duration-200 ${
          isMobileSidebarOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!isMobileSidebarOpen}
      >
        <div
          className="fixed inset-0 bg-slate-900/40"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
        <aside
          onTouchStart={(e) => {
            sidebarTouchStartXRef.current = e.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(e) => {
            const startX = sidebarTouchStartXRef.current;
            const endX = e.changedTouches[0]?.clientX ?? null;
            sidebarTouchStartXRef.current = null;
            if (startX !== null && endX !== null && startX - endX > 48) {
              setIsMobileSidebarOpen(false);
            }
          }}
          className={`relative z-10 w-64 max-w-[80vw] bg-slate-50 border-r border-slate-200 h-full transition-transform duration-200 ease-out ${
            isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebarContent()}
        </aside>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="no-print h-14 bg-white border-b border-slate-200 border-t-2 border-t-red-600 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(true)}
              className="lg:hidden inline-flex items-center gap-1.5 p-1 pr-2 -ml-1.5 rounded-lg hover:bg-blue-50 active:scale-95 transition-all cursor-pointer shrink-0 border border-transparent hover:border-blue-100"
              aria-label="Buka menu dan pengaturan"
              title="Buka menu & pengaturan"
            >
              <Menu className="w-4 h-4 text-slate-600 shrink-0" />
              <img
                src="/assets/aistudio/images_a0da85b8.jpg"
                alt="Menu DIAMOND"
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-cover border border-blue-200"
              />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="font-bold tracking-tight text-blue-900 whitespace-nowrap">
                DIAMOND
              </span>
              {IS_ISOLATED_STORE && (
                <>
                  <span className="text-slate-300">/</span>
                  <span className="font-semibold text-blue-700 truncate">
                    {isolatedStoreName}
                  </span>
                </>
              )}
              {effectiveTab !== 'ledger' && (
                <>
                  <span className="text-slate-300">/</span>
                  <span className="font-semibold text-slate-900 truncate">
                    {effectiveTab === 'cashbook' && 'Buku Kas Bulanan'}
                    {effectiveTab === 'payment' && 'Pembayaran QRIS / Cash'}
                    {effectiveTab === 'members' && 'Daftar Nomor'}
                    {effectiveTab === 'codes' && 'Kode & Harga'}
                    {effectiveTab === 'recap' && 'Rekap Bulanan'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton
              variant="header"
              storeSlug={IS_ISOLATED_STORE ? ISOLATED_STORE_SLUG : undefined}
              storeName={IS_ISOLATED_STORE ? isolatedStoreName : undefined}
            />
            {!IS_ISOLATED_STORE && (
              <button
                type="button"
                onClick={() => setIsCloudModalOpen(true)}
                title="Status Sinkronisasi & Login Firebase"
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  syncStatus === 'synced'
                    ? 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
                    : syncStatus === 'syncing' || syncStatus === 'connecting'
                    ? 'bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100'
                    : syncStatus === 'error' ||
                      syncStatus === 'unauthorized' ||
                      syncStatus === 'unverified'
                    ? 'bg-red-50 border-red-200 text-red-800 hover:bg-red-100'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {syncStatus === 'synced' && (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    <span className="hidden md:inline">
                      {firebaseUser ? 'Cloud Tersinkron' : 'Live Publik'}
                    </span>
                  </>
                )}
                {(syncStatus === 'syncing' || syncStatus === 'connecting') && (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" />
                    <span className="hidden md:inline">
                      {syncStatus === 'connecting' ? 'Menghubungkan...' : 'Menyinkronkan...'}
                    </span>
                  </>
                )}
                {syncStatus === 'unverified' && (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span className="hidden md:inline">Verifikasi Email</span>
                  </>
                )}
                {syncStatus === 'unauthorized' && (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span className="hidden md:inline">Izin Terbatas</span>
                  </>
                )}
                {syncStatus === 'error' && (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                    <span className="hidden md:inline">Gagal Sinkron</span>
                  </>
                )}
                {syncStatus === 'offline' && (
                  <>
                    <CloudOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="hidden sm:inline">Login Cloud</span>
                  </>
                )}
              </button>
            )}

            {isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={handleAdminLogout}
                  title="Keluar dari mode admin (ubah ke mode lihat saja)"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5 text-red-600" />
                  <span className="hidden sm:inline">Mode Admin</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsNewSheetOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Lembar Baru
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={openAdminModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Akses Admin
              </button>
            )}
          </div>
        </header>

        <main className="print-full flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto space-y-5">
          {!IS_ISOLATED_STORE && isAdmin && !firebaseUser && remoteConfig && (
            <div className="no-print px-4 py-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <strong>Mode Edit Lokal (Belum Login Cloud):</strong> Perubahan scan kamera &amp; lembar hari baru tersimpan di perangkat ini, namun belum tersinkron ke Cloud / perangkat lain. Masuk dengan akun Cloud agar tersimpan permanen.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCloudModalOpen(true)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg self-start sm:self-auto whitespace-nowrap cursor-pointer"
              >
                Login Cloud Sekarang
              </button>
            </div>
          )}

          {!IS_ISOLATED_STORE && firebaseUser &&
            (syncStatus === 'unverified' ||
              syncStatus === 'unauthorized' ||
              syncStatus === 'error') && (
              <div className="no-print px-4 py-3 bg-red-50 border border-red-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-900">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <div>
                    {syncStatus === 'unverified' && (
                      <span>
                        <strong>Email belum terverifikasi:</strong> Verifikasi email Anda agar perubahan dapat disimpan &amp; disinkronkan ke Firestore.
                      </span>
                    )}
                    {syncStatus === 'unauthorized' && (
                      <span>
                        <strong>UID belum terdaftar di ledgerAccess:</strong> Salin UID akun Anda lalu daftarkan pada koleksi <code className="font-mono">ledgerAccess</code> agar sinkronisasi aktif.
                      </span>
                    )}
                    {syncStatus === 'error' && (
                      <span>
                        <strong>Gangguan Sinkronisasi:</strong> {syncError || 'Gagal terhubung ke Firestore. Data lokal tetap aman.'}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCloudModalOpen(true)}
                  className="px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-300 hover:bg-red-100 rounded-lg self-start sm:self-auto whitespace-nowrap cursor-pointer"
                >
                  Buka Pengaturan Cloud
                </button>
              </div>
            )}

          {actionNotice && (
            <div
              className={`no-print px-4 py-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                actionNotice.type === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <div className="flex items-center gap-2">
                {actionNotice.type === 'warning' ? (
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                )}
                <span className="font-medium">{actionNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setActionNotice(null)}
                aria-label="Tutup pemberitahuan"
                className="p-1 rounded hover:bg-black/5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {effectiveTab === 'ledger' && (
            <>
              {/* Print-only header */}
              <div className="hidden print:flex items-center justify-between border-b border-slate-300 pb-3 mb-4">
                <div className="flex items-center gap-3">
                  <img
                    src="/assets/aistudio/images_a0da85b8.jpg"
                    alt="Logo DIAMOND"
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-lg object-cover shrink-0"
                  />
                  <div>
                    <h1 className="text-lg font-bold text-slate-900">
                      {IS_ISOLATED_STORE ? `DIAMOND — ${isolatedStoreName}` : 'DIAMOND'}
                    </h1>
                    <div className="text-sm text-slate-600">
                      Tanggal: {formatDateIndo(activeSheet.date)}
                    </div>
                  </div>
                </div>
                <div className="text-sm font-mono font-semibold text-slate-700">
                  Halaman {activeSheet.pageNumber}
                </div>
              </div>

              {/* Workspace Toolbar */}
              <div className="no-print flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {isAdmin ? (
                    <>
                      <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm">
                        <span className="text-xs font-medium text-slate-500">Tanggal</span>
                        <input
                          type="date"
                          value={activeSheet.date}
                          onChange={(e) =>
                            updateActiveSheet((s) => ({ ...s, date: e.target.value }))
                          }
                          className="font-mono text-xs sm:text-sm text-center text-slate-900 focus:outline-none bg-transparent"
                        />
                      </label>

                      <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm">
                        <span className="text-xs font-medium text-slate-500">Hal.</span>
                        <input
                          type="number"
                          min={1}
                          value={activeSheet.pageNumber}
                          onChange={(e) =>
                            updateActiveSheet((s) => ({
                              ...s,
                              pageNumber: parseInt(e.target.value, 10) || 1,
                            }))
                          }
                          className="w-12 font-mono text-xs sm:text-sm text-center text-slate-900 tabular-nums focus:outline-none bg-transparent"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={handleAdvanceNextDay}
                        title={`Buat & pindah ke hari berikutnya (${formatDateIndo(
                          getNextDateStr((sortedSheets[0] ?? activeSheet).date)
                        )}) dengan menarik Sisa Akhir`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <CalendarPlus className="w-3.5 h-3.5 text-blue-700" />
                        Hari Selanjutnya
                      </button>
                    </>
                  ) : sortedSheets.length > 1 ? (
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm">
                      <span className="text-xs font-medium text-slate-500">Halaman</span>
                      <select
                        value={activeSheet.id}
                        onChange={(e) =>
                          setState((prev) => ({
                            ...prev,
                            activeSheetId: e.target.value,
                          }))
                        }
                        className="font-mono text-xs sm:text-sm text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                      >
                        {sortedSheets.map((s) => (
                          <option key={s.id} value={s.id}>
                            {formatShortDate(s.date)} · Hal. {s.pageNumber}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs sm:text-sm text-slate-700 font-medium">
                      <span>{formatDateIndo(activeSheet.date)}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums">Hal. {activeSheet.pageNumber}</span>
                    </div>
                  )}

                  <div className="inline-flex items-center gap-1 p-1 bg-blue-50/80 border border-blue-100 rounded-lg">
                    {(
                      [
                        { id: 'all', label: 'Semua' },
                        { id: 'active', label: 'Aktif' },
                        { id: 'unpaid', label: 'Belum Lunas' },
                        { id: 'paid', label: 'Lunas' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setRowFilter(tab.id)}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          rowFilter === tab.id
                            ? tab.id === 'unpaid'
                              ? 'bg-red-600 text-white shadow-2xs'
                              : 'bg-blue-700 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 sm:flex-initial">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari no, nama, catatan..."
                      className="px-9 py-1.5 text-sm text-center bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 w-full sm:w-52"
                    />
                  </div>

                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => setIsCameraScanOpen(true)}
                        title="Foto catatan atau tabel untuk mengisi data STMJIC otomatis"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Camera className="w-4 h-4 shrink-0" />
                        Scan Kamera
                      </button>

                      <button
                        type="button"
                        onClick={() => handleExportCsv(activeSheet)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-4 h-4 text-slate-500" />
                        Ekspor CSV
                      </button>

                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Printer className="w-4 h-4 text-slate-500" />
                        Cetak
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Main Spreadsheet Ledger Grid */}
              <LedgerGrid
                rows={filteredRows}
                itemConfigs={state.itemConfigs}
                members={effectiveMembers}
                monthlyTotals={activeMonthTotals}
                esCreamStock={activeSheet.esCreamStock ?? (IS_ISOLATED_STORE ? 0 : DEFAULT_ES_CREAM_STOCK)}
                totalEsCreamOut={activeSheet.rows.reduce((sum, r) => {
                  const sCode =
                    state.itemConfigs.find((c) => c.code.toUpperCase() === 'S')?.code ??
                    'S';
                  return sum + (r.quantities[sCode] || 0);
                }, 0)}
                isAdmin={isAdmin}
                presenceByRow={presenceByRow}
                myRowNo={gpsIdentity?.rowNo ?? null}
                nowMs={gpsNowMs}
                onSelectRowGps={(rowNo) => setGpsTargetRowNo(rowNo)}
                onUpdateEsCreamStock={(stock) =>
                  updateActiveSheet((s) => ({ ...s, esCreamStock: stock }))
                }
                onUpdateRow={handleUpdateRow}
              />

              {/* Bottom Breakdown & Page Notes (Admin only) */}
              {isAdmin && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
                  <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-slate-900">
                          Rincian Kode Item
                        </h3>
                        <button
                          type="button"
                          onClick={() => setActiveTab('codes')}
                          className="no-print text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          Ubah Harga
                        </button>
                      </div>
                      <div className="divide-y divide-slate-100 text-sm">
                        {codeBreakdown.map((item) => (
                          <div
                            key={item.id}
                            className="py-2 flex items-center justify-between gap-4"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="font-mono font-semibold text-slate-900 w-6">
                                {item.code}
                              </span>
                              <span className="text-slate-600 truncate">
                                {item.label}
                              </span>
                              <span className="text-xs text-slate-400 font-mono tabular-nums">
                                @{formatRupiah(item.price)}
                              </span>
                            </div>
                            <div className="flex items-center gap-4 font-mono text-[13px] tabular-nums shrink-0">
                              <span className="text-slate-500">
                                {item.totalQty}x
                              </span>
                              <span className="font-medium text-slate-900 w-24 text-right">
                                Rp {formatRupiah(item.subtotal)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-slate-200 flex items-center justify-between text-sm font-semibold text-slate-900">
                      <span>Total Tambahan Item</span>
                      <span className="font-mono tabular-nums">
                        Rp {formatRupiah(grandCodeSubtotal)}
                      </span>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-3">
                    <div className="text-center space-y-0.5">
                      <div className="text-sm font-semibold text-slate-900">
                        Catatan Halaman (Hal. {activeSheet.pageNumber})
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Otomatis terisi dari kolom Service, Belanja &amp; Keterangan pada tabel
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="flex flex-col">
                        <label
                          htmlFor="page-service-note"
                          className="text-xs font-semibold text-slate-700 mb-1.5 text-center"
                        >
                          Service
                        </label>
                        <textarea
                          id="page-service-note"
                          value={mergeAutoRowNotes(
                            activeSheet.serviceNote ?? '',
                            activeSheet.rows,
                            'service',
                            state.members
                          )}
                          onChange={(e) =>
                            updateActiveSheet((s) => ({
                              ...s,
                              serviceNote: e.target.value,
                            }))
                          }
                          placeholder="Catatan service harian..."
                          className="min-h-[96px] w-full p-2.5 text-sm text-center font-mono text-slate-700 bg-slate-50/70 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none resize-y"
                        />
                      </div>

                      <div className="flex flex-col">
                        <label
                          htmlFor="page-belanja-note"
                          className="text-xs font-semibold text-slate-700 mb-1.5 text-center"
                        >
                          Belanja
                        </label>
                        <textarea
                          id="page-belanja-note"
                          value={mergeAutoRowNotes(
                            activeSheet.belanjaNote ?? '',
                            activeSheet.rows,
                            'belanja',
                            state.members
                          )}
                          onChange={(e) =>
                            updateActiveSheet((s) => ({
                              ...s,
                              belanjaNote: e.target.value,
                            }))
                          }
                          placeholder="Catatan belanja harian..."
                          className="min-h-[96px] w-full p-2.5 text-sm text-center font-mono text-slate-700 bg-slate-50/70 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none resize-y"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col flex-1">
                      <label
                        htmlFor="page-note"
                        className="text-xs font-semibold text-slate-700 mb-1.5 text-center"
                      >
                        Keterangan
                      </label>
                      <textarea
                        id="page-note"
                        value={mergeAutoRowNotes(
                          activeSheet.pageNote ?? '',
                          activeSheet.rows,
                          'catatan',
                          state.members
                        )}
                        onChange={(e) =>
                          updateActiveSheet((s) => ({ ...s, pageNote: e.target.value }))
                        }
                        placeholder="Tulis catatan tambahan halaman, token, konfirmasi, atau rekap manual..."
                        className="flex-1 min-h-[76px] w-full p-2.5 text-sm text-center font-mono text-slate-700 bg-slate-50/70 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none resize-y"
                      />
                    </div>
                  </div>
                </div>
              )}

              {isAdmin && (
                <>
                  {/* 4-column Summary Strip */}
                  <SummaryStrip rows={activeSheet.rows} itemConfigs={state.itemConfigs} />

                  {/* Live Monthly Total Bar for Active Month */}
                  <div className="no-print bg-white border border-slate-200 border-l-4 border-l-red-600 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2 text-xs sm:text-sm">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="font-semibold text-slate-900">
                        Total Bulan {activeMonthTotals.monthLabel}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 font-mono tabular-nums">
                        {activeMonthTotals.sheetCount} lembar
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-700 font-mono tabular-nums">
                        Total Pendapatan:{' '}
                        <strong
                          className={
                            activeMonthTotals.netIncome < 0 ? 'text-red-600' : 'text-blue-700'
                          }
                        >
                          {activeMonthTotals.netIncome < 0
                            ? `-Rp ${formatRupiah(Math.abs(activeMonthTotals.netIncome))}`
                            : `Rp ${formatRupiah(activeMonthTotals.netIncome)}`}
                        </strong>{' '}
                        <span className="text-xs text-slate-500">
                          (Cash {formatRupiah(activeMonthTotals.totalCash)} · QRIS{' '}
                          {formatRupiah(activeMonthTotals.totalQris)}
                          {(activeMonthTotals.totalService > 0 ||
                            activeMonthTotals.totalBelanja > 0) && (
                            <>
                              {' '}
                              · <span className="text-red-600">
                                -Service {formatRupiah(activeMonthTotals.totalService)} &amp; Belanja{' '}
                                {formatRupiah(activeMonthTotals.totalBelanja)}
                              </span>
                            </>
                          )}
                          )
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('recap')}
                      className="text-xs font-medium text-red-600 hover:underline self-start lg:self-auto whitespace-nowrap cursor-pointer"
                    >
                      Lihat Rekap 12 Bulan →
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {isAdmin && effectiveTab === 'cashbook' && (
            <CashbookView
              sheets={state.sheets}
              members={effectiveMembers}
              cashbooks={state.cashbooks ?? {}}
              selectedMonthKey={selectedCashbookMonth}
              onChangeMonthKey={setSelectedCashbookMonth}
              onUpdateCashbookMonth={handleUpdateCashbookMonth}
              onSelectSheet={(id) => {
                setState((prev) => ({ ...prev, activeSheetId: id }));
                setActiveTab('ledger');
              }}
            />
          )}

          {isAdmin && effectiveTab === 'payment' && (
            <PaymentMenuView
              activeSheet={activeSheet}
              itemConfigs={state.itemConfigs}
              members={effectiveMembers}
              qrisConfig={state.qrisConfig ?? DEFAULT_QRIS_CONFIG}
              onUpdateRow={handleUpdateRow}
              onUpdateQrisConfig={handleUpdateQrisConfig}
            />
          )}

          {effectiveTab === 'members' && (
            <MembersView
              members={effectiveMembers}
              activeSheet={activeSheet}
              itemConfigs={state.itemConfigs}
              presenceByRow={presenceByRow}
              nowMs={gpsNowMs}
              readOnly={!isAdmin}
              onSelectRowGps={(rowNo) => setGpsTargetRowNo(rowNo)}
              onUpdateMember={handleUpdateMember}
              onAddMemberRow={handleAddRow}
              onRemoveMemberRow={handleRemoveRow}
            />
          )}

          {isAdmin && effectiveTab === 'codes' && (
            <CodeSettingsView
              itemConfigs={state.itemConfigs}
              onUpdateConfig={handleUpdateConfig}
              onAddConfig={handleAddConfig}
              onRemoveConfig={handleRemoveConfig}
            />
          )}

          {isAdmin && effectiveTab === 'recap' && (
            <RecapHistoryView
              state={state}
              onSelectSheet={(id) => {
                setState((prev) => ({ ...prev, activeSheetId: id }));
                setActiveTab('ledger');
              }}
              onDeleteSheet={handleDeleteSheet}
              onImportState={(nextState) => {
                if (!isAdmin) return;
                const normalizedSheets = nextState.sheets;
                const validActiveId = normalizedSheets.some(
                  (s) => s.id === nextState.activeSheetId
                )
                  ? nextState.activeSheetId
                  : normalizedSheets[0]?.id ?? '';
                const normalizedState: LedgerState = {
                  itemConfigs: nextState.itemConfigs,
                  members: Array.isArray(nextState.members) ? nextState.members : [],
                  qrisConfig: nextState.qrisConfig ?? DEFAULT_QRIS_CONFIG,
                  sheets: normalizedSheets,
                  activeSheetId: validActiveId,
                  cashbooks: nextState.cashbooks ?? {},
                };
                setState(normalizedState);
                for (const s of normalizedState.sheets) {
                  dirtySheetIdsRef.current.add(s.id);
                }
                for (const mk of Object.keys(normalizedState.cashbooks ?? {})) {
                  dirtyCashbookMonthsRef.current.add(mk);
                }
                scheduleCloudSync({ config: true, immediate: true });
              }}
              onExportCsv={handleExportCsv}
            />
          )}
        </main>
      </div>

      {isAdmin && isNewSheetOpen && (
        <NewSheetModal
          isOpen={isNewSheetOpen}
          onClose={() => setIsNewSheetOpen(false)}
          previousSheet={activeSheet}
          latestSheetDate={sortedSheets[0]?.date}
          existingDates={state.sheets.map((s) => s.date)}
          nextPageNumber={nextPageNumber}
          onCreateSheet={handleCreateSheet}
        />
      )}

      {isAdminModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setIsAdminModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-red-600" />
                <h2 className="text-base font-semibold text-slate-900">
                  Akses Admin
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsAdminModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Masukkan kode akses admin untuk mengedit data buku harian dan membuka seluruh menu pengelolaan.
              {IS_ISOLATED_STORE && (
                <span className="block mt-1.5 text-[11px] text-blue-700 bg-blue-50 border border-blue-100 rounded-md px-2 py-1">
                  Kode default Toko Baru: <code className="font-mono font-semibold">{EFFECTIVE_ADMIN_CODE}</code>
                </span>
              )}
            </p>

            <form onSubmit={handleAdminLogin} className="space-y-3">
              <div className="relative">
                <input
                  type={showAdminCode ? 'text' : 'password'}
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={adminCodeInput}
                  onChange={(e) => {
                    setAdminCodeInput(e.target.value);
                    if (adminCodeError) setAdminCodeError('');
                  }}
                  placeholder="Masukkan kode akses admin..."
                  className="w-full px-9 py-2 text-sm text-center font-mono bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowAdminCode((prev) => !prev)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label={showAdminCode ? 'Sembunyikan kode' : 'Lihat kode'}
                >
                  {showAdminCode ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              {adminCodeError && (
                <div className="text-xs text-red-600 text-center font-medium">
                  {adminCodeError}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsAdminModalOpen(false)}
                  className="flex-1 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  Masuk Admin
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isShareModalOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setIsShareModalOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-blue-700" />
                <h2 className="text-base font-semibold text-slate-900">
                  Bagikan Aplikasi DIAMOND
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsShareModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                aria-label="Tutup modal bagikan"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Option 1: Empty Store Link */}
            <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-3">
              <div className="flex items-start gap-2.5">
                <Store className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-semibold text-blue-950">
                    Tautan Versi Kosong (Untuk Toko / Orang Lain)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Mulai dari halaman 1 kosong (saldo 0, tanpa data contoh). Data tersimpan terpisah di perangkat penerima dan tidak terhubung ke data utama Anda.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="share-store-slug"
                  className="block text-xs font-medium text-slate-700"
                >
                  Kode Tautan Toko (opsional)
                </label>
                <input
                  id="share-store-slug"
                  type="text"
                  value={shareStoreSlug}
                  onChange={(e) => setShareStoreSlug(e.target.value)}
                  placeholder="misal: baru, cabang-2, toko-budi"
                  className="w-full px-3 py-1.5 text-xs font-mono text-slate-900 bg-white border border-blue-200 rounded-lg focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="px-2.5 py-2 bg-white border border-blue-100 rounded-lg font-mono text-[11px] text-slate-700 break-all select-all">
                {buildEmptyStoreUrl(shareStoreSlug)}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = buildEmptyStoreUrl(shareStoreSlug);
                    void handleShareOrCopyUrl(
                      url,
                      'DIAMOND — Buku Kas Toko Baru',
                      'Gunakan tautan khusus ini untuk membuka buku kas kosong baru untuk toko Anda:',
                      'empty'
                    );
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {shareModalFeedback === 'shared-empty' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Dibagikan
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      Bagikan Link Kosong
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const url = buildEmptyStoreUrl(shareStoreSlug);
                    void handleShareOrCopyUrl(
                      url,
                      'DIAMOND — Buku Kas Toko Baru',
                      'Tautan buku kas kosong baru:',
                      'empty',
                      true
                    );
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-800 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {shareModalFeedback === 'copied-empty' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-blue-600" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Salin Link
                    </>
                  )}
                </button>
              </div>

              <a
                href={buildEmptyStoreUrl(shareStoreSlug)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setIsShareModalOpen(false)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5 text-slate-500" />
                Buka Mode Toko Kosong Sekarang
              </a>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Untuk menginstal sebagai aplikasi toko terpisah di HP, salin link di atas lalu buka langsung di browser Chrome/Safari dan ketuk <strong>Instal Toko</strong>.
              </p>
            </div>

            {/* Option 2: Current Store Link */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-slate-600 shrink-0" />
                <div className="text-xs font-semibold text-slate-800">
                  {IS_ISOLATED_STORE
                    ? `Tautan Toko Ini (${isolatedStoreName})`
                    : 'Tautan Toko Utama'}
                </div>
              </div>
              <div className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono text-[11px] text-slate-600 break-all select-all">
                {buildCurrentStoreUrl()}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const url = buildCurrentStoreUrl();
                    void handleShareOrCopyUrl(
                      url,
                      IS_ISOLATED_STORE ? `DIAMOND — ${isolatedStoreName}` : 'DIAMOND — Buku Harian',
                      `Buku Harian Kas (${formatDateIndo(activeSheet.date)} · Hal. ${activeSheet.pageNumber})`,
                      'current'
                    );
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {shareModalFeedback === 'shared-current' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-blue-600" />
                      Dibagikan
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5 text-slate-600" />
                      Bagikan
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const url = buildCurrentStoreUrl();
                    void handleShareOrCopyUrl(
                      url,
                      IS_ISOLATED_STORE ? `DIAMOND — ${isolatedStoreName}` : 'DIAMOND — Buku Harian',
                      'Tautan aplikasi DIAMOND',
                      'current',
                      true
                    );
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {shareModalFeedback === 'copied-current' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-blue-600" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      Salin Link
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {!IS_ISOLATED_STORE && (
        <FirebaseAuthModal
          isOpen={isCloudModalOpen}
          onClose={() => setIsCloudModalOpen(false)}
          user={firebaseUser}
          accessRecord={accessRecord}
          effectiveRole={effectiveRole}
          syncStatus={syncStatus}
          syncError={syncError}
          lastSyncedAt={lastSyncedAt}
          localSheetCount={state.sheets.length}
          cloudSheetCount={remoteConfig?.sheetIndex.length ?? 0}
          hasLocalOnlySheets={hasLocalOnlySheets}
          hasLocalBackup={hasLocalBackup}
          onSignIn={handleFirebaseSignIn}
          onRegister={handleFirebaseRegister}
          onResetPassword={handleFirebaseResetPassword}
          onSendVerification={handleSendVerification}
          onRefreshUser={handleRefreshUser}
          onSignOut={handleFirebaseSignOut}
          onRetrySync={handleRetrySync}
          onMigrateLocalToCloud={handleMigrateLocalToCloud}
          onRestoreLocalBackup={handleRestoreLocalBackup}
        />
      )}
      {isAdmin && activeSheet && (
        <CameraScanModal
          isOpen={isCameraScanOpen}
          onClose={() => setIsCameraScanOpen(false)}
          itemConfigs={state.itemConfigs}
          members={effectiveMembers}
          sheetRows={activeSheet.rows}
          cloudSyncNotice={
            !IS_ISOLATED_STORE && !canWriteCloud && remoteConfig
              ? 'Belum Login Cloud: hasil scan akan disimpan di perangkat ini sampai Anda masuk akun Cloud.'
              : null
          }
          onApply={handleApplyCameraScan}
        />
      )}

      <IdentityConfirmModal
        isOpen={needsIdentityConfirmation || isIdentityEditOpen}
        members={effectiveMembers}
        rowNumbers={activeSheetRowNumbers}
        currentIdentity={gpsIdentity}
        presenceByRow={presenceByRow}
        nowMs={gpsNowMs}
        allowCancel={!needsIdentityConfirmation}
        onConfirm={(rowNo, name) => {
          confirmIdentity(rowNo, name);
          setIsIdentityEditOpen(false);
          showActionNotice(`Identitas No. ${rowNo} (${name}) dikonfirmasi. GPS otomatis aktif.`);
        }}
        onClose={() => setIsIdentityEditOpen(false)}
      />

      <GpsLocationModal
        isOpen={gpsTargetRowNo !== null}
        targetRowNo={gpsTargetRowNo}
        onSelectTargetRow={(rowNo) => setGpsTargetRowNo(rowNo)}
        onClose={() => setGpsTargetRowNo(null)}
        members={effectiveMembers}
        presenceByRow={presenceByRow}
        myIdentity={gpsIdentity}
        myLocalGps={localGps}
        nowMs={gpsNowMs}
        alwaysOnGps={alwaysOnGps}
        onToggleAlwaysOnGps={setAlwaysOnGps}
        keepScreenAwake={keepScreenAwake}
        wakeLockActive={wakeLockActive}
        wakeLockSupported={wakeLockSupported}
        onToggleKeepScreenAwake={() => toggleKeepScreenAwake()}
        onRefreshMyGps={requestFreshGpsFix}
        onResetMyTrail={resetMyTrail}
        onOpenIdentityConfirm={() => setIsIdentityEditOpen(true)}
      />
    </div>
  );
}
