export type PaymentMethod = 'cash' | 'qris';

export interface ItemCodeConfig {
  id: string;
  code: string;
  label: string;
  price: number;
}

export interface MemberProfile {
  rowNo: number;
  name: string;
  note?: string;
}

export interface LedgerRow {
  rowNo: number;
  quantities: Record<string, number>;
  saldoAwal: number;
  bayar: number;
  paymentMethod?: PaymentMethod;
  service?: string;
  belanja?: string;
  catatan: string;
}

export interface LedgerSheet {
  id: string;
  date: string; // YYYY-MM-DD
  pageNumber: number;
  rows: LedgerRow[];
  esCreamStock?: number;
  serviceNote?: string;
  belanjaNote?: string;
  pageNote: string;
  updatedAt: string;
}

export interface QrisConfig {
  merchantName: string;
  nmid: string;
  qrImageDataUrl?: string;
}

export interface CashbookDayEntry {
  day: number; // 1..31
  pendapatan?: string;
  blanja?: string;
  servis?: string;
  ket?: string;
}

export interface CashbookMonth {
  monthKey: string; // YYYY-MM
  nb: number;
  days: CashbookDayEntry[];
  updatedAt: string;
}

export interface LedgerState {
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  sheets: LedgerSheet[];
  activeSheetId: string;
  qrisConfig?: QrisConfig;
  cashbooks?: Record<string, CashbookMonth>;
}

export type ActiveTab = 'ledger' | 'cashbook' | 'payment' | 'members' | 'codes' | 'recap';
export type RowFilter = 'all' | 'active' | 'paid' | 'unpaid';

export type GpsLocationStatus = 'locked' | 'acquiring' | 'denied' | 'unavailable';

export interface ConfirmedUserIdentity {
  rowNo: number;
  name: string;
  deviceId: string;
  confirmedAt: string;
}

export interface GpsTrailPoint {
  lat: number;
  lng: number;
  t: number;
}

export interface GpsPresenceRecord {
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
  updatedAt: number;
  lastSeenAt: number;
}

