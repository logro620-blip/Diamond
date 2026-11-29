import { ItemCodeConfig, LedgerRow, LedgerSheet, LedgerState, MemberProfile, QrisConfig } from '../types/ledger';

export const DEFAULT_QRIS_CONFIG: QrisConfig = {
  merchantName: 'Buku Harian',
  nmid: '',
};

export const DEFAULT_ITEM_CONFIGS: ItemCodeConfig[] = [
  { id: 'code-s', code: 'S', label: 'Es Cream', price: 192000 },
  { id: 'code-t', code: 'T', label: 'Tawar', price: 3000 },
  { id: 'code-m', code: 'M', label: 'Manis', price: 3000 },
  { id: 'code-j', code: 'J', label: 'Jumbo', price: 3000 },
  { id: 'code-i', code: 'I', label: 'Ikan', price: 3000 },
  { id: 'code-c', code: 'C', label: 'Cup', price: 9000 },
  { id: 'code-sdk', code: 'SDK', label: 'SDK', price: 3000 },
];

export const DEFAULT_MEMBERS: MemberProfile[] = Array.from({ length: 27 }, (_, idx) => ({
  rowNo: idx + 1,
  name: '',
}));

const INITIAL_ROWS_DATA: Array<{
  rowNo: number;
  q?: Record<string, number>;
  saldoAwal?: number;
  bayar?: number;
  catatan?: string;
}> = [
  { rowNo: 1 },
  { rowNo: 2, q: { M: 2, J: 1, I: 1 }, saldoAwal: 95000, bayar: 107000 },
  { rowNo: 3, q: { T: 2, M: 1, J: 1, I: 1 }, saldoAwal: 119000 },
  { rowNo: 4, q: { T: 2, M: 1, J: 1, I: 1 }, saldoAwal: 196000 },
  { rowNo: 5 },
  { rowNo: 6, q: { M: 1, I: 1 }, saldoAwal: 209000, bayar: 110000 },
  { rowNo: 7, saldoAwal: 206000 },
  { rowNo: 8, q: { S: 1, T: 2, M: 2, J: 2, I: 1 }, saldoAwal: 169000, bayar: 160000 },
  { rowNo: 9, q: { T: 2, J: 1, I: 1 }, saldoAwal: 267000, bayar: 160000 },
  { rowNo: 10, q: { S: 1 }, saldoAwal: 609000, catatan: 'Kon S. 16' },
  { rowNo: 11, q: { M: 2, I: 1 }, saldoAwal: 365000, bayar: 160000, catatan: '" T. 19' },
  { rowNo: 12, catatan: '" J. 2' },
  { rowNo: 13, q: { S: 1, T: 2, M: 2, J: 2 }, saldoAwal: 386000, bayar: 150000, catatan: '" M. 2' },
  { rowNo: 14, catatan: '3.247.000' },
  { rowNo: 15, saldoAwal: 449000 },
  { rowNo: 16, q: { S: 1, T: 2, M: 1, J: 3, I: 1 }, saldoAwal: 54000, bayar: 160000, catatan: 'Token . 1003' },
  { rowNo: 17, q: { S: 1, T: 4, M: 1, J: 1 }, saldoAwal: 34000, bayar: 50000 },
  { rowNo: 18 },
  { rowNo: 19, q: { M: 1 }, saldoAwal: 365000 },
  { rowNo: 20, q: { I: 2 }, saldoAwal: 219000 },
  { rowNo: 21, q: { S: 1, T: 2, M: 1, J: 1, I: 1 }, saldoAwal: 152000 },
  { rowNo: 22 },
  { rowNo: 23, q: { T: 2, J: 3 }, saldoAwal: 387000 },
  { rowNo: 24 },
  { rowNo: 25, saldoAwal: 124000, bayar: 124000 },
  { rowNo: 26, q: { T: 2, M: 2, J: 3, I: 1 }, saldoAwal: 265000 },
  { rowNo: 27, q: { T: 2, J: 2, I: 1 }, saldoAwal: 359000 },
];

export const DEFAULT_ES_CREAM_STOCK = 39;

export const INITIAL_SHEET: LedgerSheet = {
  id: 'sheet-2026-11-27',
  date: '2026-11-27',
  pageNumber: 48,
  esCreamStock: DEFAULT_ES_CREAM_STOCK,
  rows: INITIAL_ROWS_DATA.map((item) => ({
    rowNo: item.rowNo,
    quantities: item.q ? { ...item.q } : {},
    saldoAwal: item.saldoAwal ?? 0,
    bayar: item.bayar ?? 0,
    paymentMethod: 'cash',
    catatan: item.catatan ?? '',
  })),
  pageNote: 'Kon S. 16 · T. 19 · J. 2 · M. 2 (3.247.000)\nToken . 1003',
  updatedAt: '2026-11-27T18:22:00.000Z',
};

export const INITIAL_LEDGER_STATE: LedgerState = {
  itemConfigs: DEFAULT_ITEM_CONFIGS,
  members: DEFAULT_MEMBERS,
  sheets: [INITIAL_SHEET],
  activeSheetId: INITIAL_SHEET.id,
  qrisConfig: DEFAULT_QRIS_CONFIG,
};

export function calculateRowAdditions(row: LedgerRow, itemConfigs: ItemCodeConfig[]): number {
  return itemConfigs.reduce((sum, cfg) => {
    const qty = row.quantities[cfg.code] || 0;
    return sum + qty * cfg.price;
  }, 0);
}

export function calculateRowTotal(row: LedgerRow, itemConfigs: ItemCodeConfig[]): number {
  return row.saldoAwal + calculateRowAdditions(row, itemConfigs);
}

export function calculateRowRemaining(row: LedgerRow, itemConfigs: ItemCodeConfig[]): number {
  return calculateRowTotal(row, itemConfigs) - row.bayar;
}

export function formatRupiah(amount: number, withPrefix = false): string {
  const formatted = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0,
  }).format(amount);
  return withPrefix ? `Rp ${formatted}` : formatted;
}

export function formatNominalInput(raw: string): { formatted: string; value: number } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { formatted: '', value: 0 };
  }

  if (/^\d[\d.]*(rb|k)$/.test(trimmed)) {
    const digits = trimmed.replace(/(rb|k)$/i, '').replace(/[^\d]/g, '');
    const parsed = parseInt(digits, 10);
    if (isNaN(parsed)) return { formatted: '', value: 0 };
    const value = parsed * 1000;
    return { formatted: value > 0 ? formatRupiah(value) : '0', value };
  }

  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) {
    return { formatted: '', value: 0 };
  }

  const value = parseInt(digits, 10);
  if (isNaN(value)) {
    return { formatted: '', value: 0 };
  }

  return {
    formatted: value > 0 ? formatRupiah(value) : '0',
    value,
  };
}

const HARI_INDO = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', "Jum'at", 'Sabtu'];
const BULAN_INDO = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function formatDateIndo(isoDate: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const [year, month, day] = parts;
  const dateObj = new Date(year, month - 1, day);
  const hari = HARI_INDO[dateObj.getDay()];
  const bulan = BULAN_INDO[month - 1] ?? '';
  return `${hari}, ${day} ${bulan} ${year}`;
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '-';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return isoDate;
  const [year, month, day] = parts;
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  const yy = String(year).slice(-2);
  return `${dd}/${mm}/${yy}`;
}
