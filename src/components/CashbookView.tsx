import React, { useEffect, useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  CashbookMonth,
  LedgerSheet,
  MemberProfile,
} from '../types/ledger';
import {
  formatNominalInput,
  formatRupiah,
  summarizeSheetNotes,
} from '../data/initialData';

interface CashbookViewProps {
  sheets: LedgerSheet[];
  members: MemberProfile[];
  cashbooks: Record<string, CashbookMonth>;
  selectedMonthKey: string;
  onChangeMonthKey: (monthKey: string) => void;
  onUpdateCashbookMonth: (
    monthKey: string,
    updater: (prev: CashbookMonth) => CashbookMonth
  ) => void;
  onSelectSheet?: (sheetId: string) => void;
}

const MONTH_NAMES = [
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

function getDaysInMonth(monthKey: string): number {
  const [yStr, mStr] = monthKey.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  if (isNaN(year) || isNaN(month) || month < 1 || month > 12) return 30;
  return new Date(year, month, 0).getDate();
}

function formatMonthLabel(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const monthIdx = parseInt(mStr, 10) - 1;
  const name = MONTH_NAMES[monthIdx] ?? mStr;
  return `${name} ${yStr}`;
}

function getPreviousMonthKey(monthKey: string): string {
  const [yStr, mStr] = monthKey.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  if (isNaN(year) || isNaN(month)) return monthKey;
  const prev = new Date(year, month - 2, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

interface DailyLedgerRollup {
  paid: number;
  belanjaTotal: number;
  serviceTotal: number;
  ketText: string;
  sheetIds: Array<{ id: string; pageNumber: number }>;
}

const AUTO_LINE_PREFIX = /^No\.\s+\d+(?:\s+\([^)]*\))?:\s*/;

function buildDailyRollupsForMonth(
  monthKey: string,
  sheets: LedgerSheet[],
  members: MemberProfile[]
): Map<number, DailyLedgerRollup> {
  const map = new Map<number, DailyLedgerRollup>();

  const orderedSheets = [...sheets]
    .filter((s) => s.date.startsWith(monthKey))
    .sort((a, b) => a.pageNumber - b.pageNumber);

  for (const sheet of orderedSheets) {
    const dayNum = parseInt(sheet.date.slice(8, 10), 10);
    if (isNaN(dayNum) || dayNum < 1 || dayNum > 31) continue;

    const existing = map.get(dayNum) ?? {
      paid: 0,
      belanjaTotal: 0,
      serviceTotal: 0,
      ketText: '',
      sheetIds: [],
    };

    const sheetPaid = sheet.rows.reduce((sum, r) => sum + (r.bayar || 0), 0);
    const notes = summarizeSheetNotes(sheet, members);
    const ketParts = notes.keteranganNotes
      .map((line) => line.replace(AUTO_LINE_PREFIX, '').trim())
      .filter(Boolean);

    const combinedKet = [existing.ketText, ...ketParts].filter(Boolean).join(' · ');

    existing.paid += sheetPaid;
    existing.belanjaTotal += notes.belanjaTotal;
    existing.serviceTotal += notes.serviceTotal;
    existing.ketText = combinedKet;
    existing.sheetIds.push({ id: sheet.id, pageNumber: sheet.pageNumber });

    map.set(dayNum, existing);
  }

  return map;
}

interface ComputedDayRow {
  day: number;
  pendapatanVal: number;
  blanjaVal: number;
  servisVal: number;
  ketStr: string;
  hasActivity: boolean;
  total: number | null;
  saldo: number | null;
  linkedSheets: Array<{ id: string; pageNumber: number }>;
}

function computeMonthRows(
  monthKey: string,
  monthData: CashbookMonth | undefined,
  sheets: LedgerSheet[],
  members: MemberProfile[]
): {
  rows: ComputedDayRow[];
  nb: number;
  totalPendapatan: number;
  totalBlanja: number;
  totalServis: number;
  endingSaldo: number;
  hasAnyActivity: boolean;
} {
  const daysCount = getDaysInMonth(monthKey);
  const nb = monthData?.nb ?? 0;
  const rollups = buildDailyRollupsForMonth(monthKey, sheets, members);

  let runningSaldo = nb;
  let totalPendapatan = 0;
  let totalBlanja = 0;
  let totalServis = 0;
  let hasAnyActivity = false;

  const rows: ComputedDayRow[] = [];

  for (let day = 1; day <= daysCount; day++) {
    const auto = rollups.get(day);

    const pendapatanVal = auto?.paid ?? 0;
    const blanjaVal = auto?.belanjaTotal ?? 0;
    const servisVal = auto?.serviceTotal ?? 0;
    const ketStr = auto?.ketText ?? '';

    const hasActivity =
      Boolean(auto) &&
      (pendapatanVal > 0 ||
        blanjaVal > 0 ||
        servisVal > 0 ||
        ketStr.trim() !== '');

    let total: number | null = null;
    let saldo: number | null = null;

    if (hasActivity) {
      hasAnyActivity = true;
      total = runningSaldo + pendapatanVal;
      saldo = total - blanjaVal - servisVal;
      runningSaldo = saldo;
      totalPendapatan += pendapatanVal;
      totalBlanja += blanjaVal;
      totalServis += servisVal;
    }

    rows.push({
      day,
      pendapatanVal,
      blanjaVal,
      servisVal,
      ketStr,
      hasActivity,
      total,
      saldo,
      linkedSheets: auto?.sheetIds ?? [],
    });
  }

  return {
    rows,
    nb,
    totalPendapatan,
    totalBlanja,
    totalServis,
    endingSaldo: runningSaldo,
    hasAnyActivity,
  };
}

interface NbInputProps {
  value: number;
  onChange: (val: number) => void;
}

const NbInput: React.FC<NbInputProps> = ({ value, onChange }) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!focused) {
      setDraft(value > 0 ? formatRupiah(value) : '');
    }
  }, [value, focused]);

  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label="NB (Saldo Awal Bulan)"
      value={focused ? draft : value > 0 ? formatRupiah(value) : ''}
      placeholder="0"
      onFocus={(e) => {
        setFocused(true);
        setDraft(value > 0 ? formatRupiah(value) : '');
        requestAnimationFrame(() => e.target.select());
      }}
      onChange={(e) => {
        const { formatted, value: parsed } = formatNominalInput(e.target.value);
        setDraft(formatted);
        if (parsed !== value) {
          onChange(parsed);
        }
      }}
      onBlur={() => {
        setFocused(false);
        const { value: parsed } = formatNominalInput(draft);
        if (parsed !== value) {
          onChange(parsed);
        }
        setDraft(parsed > 0 ? formatRupiah(parsed) : '');
      }}
      className="w-36 sm:w-44 px-2.5 py-1 text-center font-mono text-sm sm:text-base font-bold text-blue-800 bg-blue-50/60 border border-blue-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none tabular-nums"
    />
  );
};

export const CashbookView: React.FC<CashbookViewProps> = ({
  sheets,
  members,
  cashbooks,
  selectedMonthKey,
  onChangeMonthKey,
  onUpdateCashbookMonth,
  onSelectSheet,
}) => {
  const monthData = cashbooks[selectedMonthKey];
  const prevMonthKey = getPreviousMonthKey(selectedMonthKey);
  const prevMonthSummary = useMemo(
    () =>
      computeMonthRows(prevMonthKey, cashbooks[prevMonthKey], sheets, members),
    [prevMonthKey, cashbooks, sheets, members]
  );

  const computed = useMemo(
    () => computeMonthRows(selectedMonthKey, monthData, sheets, members),
    [selectedMonthKey, monthData, sheets, members]
  );

  const [yStr, mStr] = selectedMonthKey.split('-');
  const selectedYear = parseInt(yStr, 10) || new Date().getFullYear();
  const selectedMonthNum = parseInt(mStr, 10) || new Date().getMonth() + 1;

  const availableYears = useMemo(() => {
    const years = new Set<number>([new Date().getFullYear(), selectedYear]);
    for (const s of sheets) {
      const y = parseInt(s.date.slice(0, 4), 10);
      if (!isNaN(y)) years.add(y);
    }
    for (const k of Object.keys(cashbooks)) {
      const y = parseInt(k.slice(0, 4), 10);
      if (!isNaN(y)) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [sheets, cashbooks, selectedYear]);

  const handleUpdateNb = (nextNb: number) => {
    onUpdateCashbookMonth(selectedMonthKey, (prev) => ({
      ...prev,
      monthKey: selectedMonthKey,
      nb: nextNb,
      days: [],
      updatedAt: new Date().toISOString(),
    }));
  };

  const handleExportCsv = () => {
    const csvEscape = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const header = ['TGL', 'Pendapatan', 'Total', 'Blanja', 'Servis', 'Saldo', 'Keterangan'];
    const lines = [
      `NB,${computed.nb},,,,,`,
      `Periode,${formatMonthLabel(selectedMonthKey)},,,,,`,
      header.join(','),
    ];

    for (const row of computed.rows) {
      lines.push(
        [
          row.day,
          row.pendapatanVal || '',
          row.total !== null ? row.total : '',
          row.blanjaVal || '',
          row.servisVal || '',
          row.saldo !== null ? row.saldo : '',
          csvEscape(row.ketStr),
        ].join(',')
      );
    }

    lines.push(
      [
        'Total',
        computed.totalPendapatan,
        '',
        computed.totalBlanja,
        computed.totalServis,
        computed.endingSaldo,
        '',
      ].join(',')
    );

    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buku-kas-bulanan-${selectedMonthKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const canCarryPrevSaldo =
    prevMonthSummary.hasAnyActivity &&
    prevMonthSummary.endingSaldo > 0 &&
    prevMonthSummary.endingSaldo !== computed.nb;

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Buku Kas Bulanan
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Otomatis sinkron dari Buku Kas Harian. Hanya saldo awal (NB) yang dapat diubah pada halaman ini.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4 text-slate-500" />
            Ekspor CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4 text-slate-500" />
            Cetak
          </button>
        </div>
      </div>

      {/* Notebook Top Header: Date & NB */}
      <div className="bg-white border border-slate-200 border-t-2 border-t-blue-700 rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            Date:
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Pilih Bulan"
              value={selectedMonthNum}
              onChange={(e) => {
                const nextM = String(e.target.value).padStart(2, '0');
                onChangeMonthKey(`${selectedYear}-${nextM}`);
              }}
              className="px-3 py-1.5 text-sm font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none cursor-pointer"
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="Pilih Tahun"
              value={selectedYear}
              onChange={(e) => {
                const nextY = e.target.value;
                onChangeMonthKey(`${nextY}-${String(selectedMonthNum).padStart(2, '0')}`);
              }}
              className="px-3 py-1.5 text-sm font-mono font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none cursor-pointer"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-sm sm:text-base font-bold text-slate-900">
              NB =
            </span>
            <NbInput value={computed.nb} onChange={handleUpdateNb} />
          </div>
          {canCarryPrevSaldo && (
            <button
              type="button"
              onClick={() => handleUpdateNb(prevMonthSummary.endingSaldo)}
              className="no-print text-xs font-medium text-blue-700 hover:text-blue-800 hover:underline text-left sm:text-right cursor-pointer"
            >
              Ambil Saldo {formatMonthLabel(prevMonthKey)} (Rp{' '}
              {formatRupiah(prevMonthSummary.endingSaldo)})
            </button>
          )}
        </div>
      </div>

      {/* 4-column Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-200 text-center">
        <div className="p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">NB (Saldo Awal)</div>
          <div className="mt-1 text-lg sm:text-xl font-semibold text-slate-900 font-mono tabular-nums">
            Rp {formatRupiah(computed.nb)}
          </div>
        </div>
        <div className="p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Total Pendapatan</div>
          <div className="mt-1 text-lg sm:text-xl font-semibold text-blue-700 font-mono tabular-nums">
            Rp {formatRupiah(computed.totalPendapatan)}
          </div>
        </div>
        <div className="p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Blanja &amp; Servis</div>
          <div className="mt-1 text-lg sm:text-xl font-semibold text-red-600 font-mono tabular-nums">
            -Rp {formatRupiah(computed.totalBlanja + computed.totalServis)}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500">
            Blj {formatRupiah(computed.totalBlanja)} · Svc {formatRupiah(computed.totalServis)}
          </div>
        </div>
        <div className="p-3.5 sm:p-4">
          <div className="text-xs font-medium text-slate-500">Saldo Akhir</div>
          <div
            className={`mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums ${
              computed.endingSaldo < 0 ? 'text-red-600' : 'text-blue-800'
            }`}
          >
            {computed.endingSaldo < 0
              ? `-Rp ${formatRupiah(Math.abs(computed.endingSaldo))}`
              : `Rp ${formatRupiah(computed.endingSaldo)}`}
          </div>
        </div>
      </div>

      {/* Main 7-Column Read-Only Synced Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center min-w-[780px]">
            <thead>
              <tr className="bg-blue-50/80 border-b-2 border-slate-300 text-xs sm:text-[13px] font-bold text-slate-900">
                <th className="py-2.5 px-2 w-14 text-center border-r border-slate-300 sticky left-0 bg-blue-50 z-10">
                  TGL
                </th>
                <th className="py-2.5 px-3 w-36 text-center border-r border-slate-300 text-blue-900">
                  Pendapatan
                </th>
                <th className="py-2.5 px-3 w-36 text-center border-r border-slate-300">
                  Total
                </th>
                <th className="py-2.5 px-3 w-36 text-center border-r border-slate-300 text-red-700">
                  Blanja
                </th>
                <th className="py-2.5 px-3 w-36 text-center border-r border-slate-300 text-red-700">
                  Servis
                </th>
                <th className="py-2.5 px-3 w-40 text-center border-r border-slate-300 text-blue-900">
                  Saldo
                </th>
                <th className="py-2.5 px-3 min-w-[200px] text-center">
                  Keterangan
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {computed.rows.map((row) => {
                const firstLinkedSheet = row.linkedSheets[0];
                return (
                  <tr
                    key={row.day}
                    className={`transition-colors hover:bg-blue-50/30 ${
                      row.hasActivity ? 'bg-white' : 'bg-slate-50/30'
                    }`}
                  >
                    <td className="py-2 px-2 text-center border-r border-slate-300 sticky left-0 bg-inherit z-10">
                      {firstLinkedSheet && onSelectSheet ? (
                        <button
                          type="button"
                          onClick={() => onSelectSheet(firstLinkedSheet.id)}
                          title={`Buka Buku Kas Harian Hal. ${firstLinkedSheet.pageNumber}`}
                          className="font-mono text-sm font-bold text-blue-800 hover:text-red-600 hover:underline tabular-nums cursor-pointer"
                        >
                          {row.day}
                        </button>
                      ) : (
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {row.day}
                        </span>
                      )}
                    </td>

                    <td className="py-2 px-3 text-center font-mono text-[13px] font-medium text-blue-800 tabular-nums border-r border-slate-200 select-none">
                      {row.pendapatanVal > 0 ? formatRupiah(row.pendapatanVal) : ''}
                    </td>

                    <td className="py-2 px-3 text-center font-mono text-[13px] font-medium text-slate-900 tabular-nums border-r border-slate-200 select-none">
                      {row.total !== null ? (
                        row.total < 0 ? (
                          <span className="text-red-600">
                            -{formatRupiah(Math.abs(row.total))}
                          </span>
                        ) : (
                          formatRupiah(row.total)
                        )
                      ) : (
                        ''
                      )}
                    </td>

                    <td className="py-2 px-3 text-center font-mono text-[13px] font-medium text-red-600 tabular-nums border-r border-slate-200 select-none">
                      {row.blanjaVal > 0 ? formatRupiah(row.blanjaVal) : ''}
                    </td>

                    <td className="py-2 px-3 text-center font-mono text-[13px] font-medium text-red-600 tabular-nums border-r border-slate-200 select-none">
                      {row.servisVal > 0 ? formatRupiah(row.servisVal) : ''}
                    </td>

                    <td
                      className={`py-2 px-3 text-center font-mono text-[13px] font-bold tabular-nums border-r border-slate-200 select-none ${
                        row.saldo !== null && row.saldo < 0
                          ? 'text-red-600'
                          : 'text-blue-900'
                      }`}
                    >
                      {row.saldo !== null
                        ? row.saldo < 0
                          ? `-${formatRupiah(Math.abs(row.saldo))}`
                          : formatRupiah(row.saldo)
                        : ''}
                    </td>

                    <td className="py-2 px-3 text-center text-xs sm:text-[13px] text-slate-700 select-none">
                      {row.ketStr}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-blue-50/70 border-t-2 border-slate-300 font-mono text-[13px] font-bold text-slate-900 tabular-nums text-center">
                <td className="py-2.5 px-2 text-center border-r border-slate-300 font-sans text-xs text-slate-800 sticky left-0 bg-blue-50">
                  Total
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-blue-800">
                  {formatRupiah(computed.totalPendapatan)}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-400">
                  -
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                  {computed.totalBlanja > 0
                    ? `-${formatRupiah(computed.totalBlanja)}`
                    : '0'}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                  {computed.totalServis > 0
                    ? `-${formatRupiah(computed.totalServis)}`
                    : '0'}
                </td>
                <td
                  className={`py-2.5 px-3 text-center border-r border-slate-200 ${
                    computed.endingSaldo < 0 ? 'text-red-600' : 'text-blue-900'
                  }`}
                >
                  {computed.endingSaldo < 0
                    ? `-${formatRupiah(Math.abs(computed.endingSaldo))}`
                    : formatRupiah(computed.endingSaldo)}
                </td>
                <td className="py-2.5 px-3 text-center font-sans text-xs font-medium text-slate-600">
                  {formatMonthLabel(selectedMonthKey)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};
