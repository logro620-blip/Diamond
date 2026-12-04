/**
 * Phase 0 Security Rules Verification Specification
 * Covers the "Dirty Dozen" adversarial payloads against firestore.rules.
 * Compatible with @firebase/rules-unit-testing when run against Firestore Emulator.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: {
    uid: string;
    email?: string;
    email_verified?: boolean;
  } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated write attempt on ledgers/main',
    operation: 'update',
    path: '/ledgers/main',
    auth: null,
    payload: {
      activeSheetId: 'hacked',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unauthenticated read of private ledgerAccess document',
    operation: 'get',
    path: '/ledgerAccess/admin-uid-1',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Unauthorized user attempts to read non-main ledger',
    operation: 'get',
    path: '/ledgers/other-ledger',
    auth: { uid: 'stranger-uid-1', email: 'stranger@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Viewer attempts self-promotion in ledgerAccess',
    operation: 'update',
    path: '/ledgerAccess/viewer-uid-1',
    auth: { uid: 'viewer-uid-1', email: 'viewer@example.com', email_verified: true },
    payload: {
      uid: 'viewer-uid-1',
      role: 'admin',
      active: true,
      updatedBy: 'viewer-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Viewer attempts to modify ledger sheet rows',
    operation: 'update',
    path: '/ledgers/main/sheets/sheet-2026-11-27',
    auth: { uid: 'viewer-uid-1', email: 'viewer@example.com', email_verified: true },
    payload: {
      pageNote: 'Tampered by viewer',
      rev: 99,
      updatedBy: 'viewer-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Spoofed unverified bootstrapped admin email attempts write',
    operation: 'update',
    path: '/ledgers/main',
    auth: { uid: 'spoof-uid', email: 'logro620@gmail.com', email_verified: false },
    payload: {
      activeSheetId: 'spoofed',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Admin in ledgerAccess with email_verified: false attempts write',
    operation: 'update',
    path: '/ledgers/main/sheets/sheet-2026-11-27',
    auth: { uid: 'unverified-admin-uid', email: 'admin@example.com', email_verified: false },
    payload: {
      pageNote: 'Unverified write',
      rev: 2,
      updatedBy: 'unverified-admin-uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Shadow / Ghost field injection on sheet update',
    operation: 'update',
    path: '/ledgers/main/sheets/sheet-2026-11-27',
    auth: { uid: 'admin-uid-1', email: 'logro620@gmail.com', email_verified: true },
    payload: {
      pageNote: 'Valid note',
      ghostAdminFlag: true,
      rev: 2,
      updatedBy: 'admin-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Path variable ID poisoning with invalid characters',
    operation: 'create',
    path: '/ledgers/main/sheets/bad$sheet!id',
    auth: { uid: 'admin-uid-1', email: 'logro620@gmail.com', email_verified: true },
    payload: {
      id: 'bad$sheet!id',
      ledgerId: 'main',
      date: '2026-11-28',
      pageNumber: 49,
      esCreamStock: 39,
      rows: [],
      serviceNote: '',
      belanjaNote: '',
      pageNote: '',
      rev: 1,
      updatedBy: 'admin-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Identity spoofing in updatedBy field',
    operation: 'create',
    path: '/ledgers/main/sheets/sheet-2026-11-28',
    auth: { uid: 'admin-uid-1', email: 'logro620@gmail.com', email_verified: true },
    payload: {
      id: 'sheet-2026-11-28',
      ledgerId: 'main',
      date: '2026-11-28',
      pageNumber: 49,
      esCreamStock: 39,
      rows: [],
      serviceNote: '',
      belanjaNote: '',
      pageNote: '',
      rev: 1,
      updatedBy: 'someone-else-uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Tampering with immutable ledgerId on sheet update',
    operation: 'update',
    path: '/ledgers/main/sheets/sheet-2026-11-27',
    auth: { uid: 'admin-uid-1', email: 'logro620@gmail.com', email_verified: true },
    payload: {
      ledgerId: 'other-ledger',
      rev: 2,
      updatedBy: 'admin-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Orphaned sheet creation without existing parent ledger',
    operation: 'create',
    path: '/ledgers/ghost-ledger/sheets/sheet-orphan-1',
    auth: { uid: 'admin-uid-1', email: 'logro620@gmail.com', email_verified: true },
    payload: {
      id: 'sheet-orphan-1',
      ledgerId: 'ghost-ledger',
      date: '2026-11-28',
      pageNumber: 1,
      esCreamStock: 0,
      rows: [],
      serviceNote: '',
      belanjaNote: '',
      pageNote: '',
      rev: 1,
      updatedBy: 'admin-uid-1',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Shadow field or out-of-range latitude on gpsPresence write',
    operation: 'create',
    path: '/gpsPresence/main__row-1',
    auth: null,
    payload: {
      id: 'main__row-1',
      ledgerKey: 'main',
      rowNo: 1,
      name: 'User 1',
      deviceId: 'dev-1',
      online: true,
      lat: 999,
      lng: 106.8,
      gpsStatus: 'locked',
      distanceMeters: 0,
      trail: [],
      lastSeenMs: 1700000000000,
      ghostField: true,
    },
    expected: 'PERMISSION_DENIED',
  },
];
