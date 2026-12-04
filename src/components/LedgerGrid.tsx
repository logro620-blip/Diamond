import React, { useState, useEffect } from 'react';
import { Check } from 'lucide-react';
import {
  GpsPresenceRecord,
  ItemCodeConfig,
  LedgerRow,
  MemberProfile,
} from '../types/ledger';
import { isPresenceOnline } from '../hooks/useGpsPresence';
import {
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
  extractNoteNominal,
  formatNominalInput,
  formatRupiah,
} from '../data/initialData';

export interface MonthlyGridTotals {
  monthLabel: string;
  sheetCount: number;
  qtyByCode: Record<string, number>;
  salesByCode: Record<string, number>;
  totalAdditions: number;
  totalPaid: number;
  totalService: number;
  totalBelanja: number;
  netIncome: number;
}

interface LedgerGridProps {
  rows: LedgerRow[];
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  monthlyTotals?: MonthlyGridTotals;
  esCreamStock: number;
  totalEsCreamOut: number;
  isAdmin: boolean;
  presenceByRow?: Record<number, GpsPresenceRecord>;
  myRowNo?: number | null;
  nowMs?: number;
  onSelectRowGps?: (rowNo: number) => void;
  onUpdateEsCreamStock: (stock: number) => void;
  onUpdateRow: (rowNo: number, updater: (prev: LedgerRow) => LedgerRow) => void;
}

function summarizeNoteColumn(
  rows: LedgerRow[],
  field: 'service' | 'belanja'
): { numericSum: number; filledCount: number } {
  let numericSum = 0;
  let filledCount = 0;

  for (const row of rows) {
    const raw = (row[field] ?? '').trim();
    if (!raw) continue;
    filledCount += 1;
    numericSum += extractNoteNominal(raw);
  }

  return { numericSum, filledCount };
}

interface CurrencyCellProps {
  value: number;
  rowNo: number;
  colKey: string;
  placeholder?: string;
  readOnly?: boolean;
  onChange: (val: number) => void;
  onNavigate: (rowNo: number, colKey: string, dir: 'up' | 'down') => void;
  accentTone?: 'default' | 'paid';
}

const CurrencyCell: React.FC<CurrencyCellProps> = ({
  value,
  rowNo,
  colKey,
  placeholder = '-',
  readOnly = false,
  onChange,
  onNavigate,
  accentTone = 'default',
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!focused) {
      setDraft(value > 0 ? formatRupiah(value) : '');
    }
  }, [value, focused]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    setDraft(value > 0 ? formatRupiah(value) : '');
    requestAnimationFrame(() => e.target.select());
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { formatted, value: parsed } = formatNominalInput(e.target.value);
    setDraft(formatted);
    if (parsed !== value) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    setFocused(false);
    const { value: parsed } = formatNominalInput(draft);
    if (parsed !== value) {
      onChange(parsed);
    }
    setDraft(parsed > 0 ? formatRupiah(parsed) : '');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      onNavigate(rowNo, colKey, 'down');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      onNavigate(rowNo, colKey, 'up');
    }
  };

  if (readOnly) {
    return (
      <div
        className={`w-full text-center font-mono text-[13px] leading-tight tabular-nums px-1.5 py-1 ${
          value > 0
            ? accentTone === 'paid'
              ? 'text-blue-700 font-medium'
              : 'text-slate-800'
            : 'text-slate-300'
        }`}
      >
        {value > 0 ? formatRupiah(value) : placeholder}
      </div>
    );
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      data-cell={`${rowNo}-${colKey}`}
      value={focused ? draft : value > 0 ? formatRupiah(value) : ''}
      placeholder={placeholder}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={handleChange}
      onKeyDown={handleKeyDown}
      className={`w-full bg-transparent text-center font-mono text-[13px] leading-tight tabular-nums px-1.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors placeholder:text-slate-300 ${
        accentTone === 'paid' && value > 0 ? 'text-blue-700 font-medium' : 'text-slate-800'
      }`}
    />
  );
};

interface QtyCellProps {
  value: number;
  rowNo: number;
  colKey: string;
  readOnly?: boolean;
  onChange: (val: number) => void;
  onNavigate: (rowNo: number, colKey: string, dir: 'up' | 'down') => void;
}

const QtyCell: React.FC<QtyCellProps> = ({
  value,
  rowNo,
  colKey,
  readOnly = false,
  onChange,
  onNavigate,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      onNavigate(rowNo, colKey, 'down');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onNavigate(rowNo, colKey, 'up');
    }
  };

  if (readOnly) {
    return (
      <div
        className={`w-full text-center font-mono text-[13px] leading-tight tabular-nums py-1 px-1 rounded ${
          value > 0 ? 'text-slate-900 font-semibold bg-slate-50/70' : 'text-slate-300'
        }`}
      >
        {value > 0 ? value : ''}
      </div>
    );
  }

  return (
    <input
      type="number"
      min={0}
      step={1}
      data-cell={`${rowNo}-${colKey}`}
      value={value > 0 ? value : ''}
      placeholder=""
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const parsed = parseInt(e.target.value, 10);
        onChange(isNaN(parsed) || parsed < 0 ? 0 : parsed);
      }}
      onKeyDown={handleKeyDown}
      aria-label={`Baris ${rowNo} kode ${colKey}`}
      className={`w-full text-center font-mono text-[13px] leading-tight tabular-nums py-1 px-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors ${
        value > 0 ? 'text-blue-900 font-semibold bg-blue-50/50' : 'text-slate-400 bg-transparent'
      }`}
    />
  );
};

export const LedgerGrid: React.FC<LedgerGridProps> = ({
  rows,
  itemConfigs,
  members,
  monthlyTotals,
  esCreamStock,
  totalEsCreamOut,
  isAdmin,
  presenceByRow,
  myRowNo,
  nowMs,
  onSelectRowGps,
  onUpdateEsCreamStock,
  onUpdateRow,
}) => {
  const memberMap = new Map<number, MemberProfile>();
  for (const m of members) {
    memberMap.set(m.rowNo, m);
  }

  const handleNavigate = (currentRowNo: number, colKey: string, dir: 'up' | 'down') => {
    const idx = rows.findIndex((r) => r.rowNo === currentRowNo);
    if (idx === -1) return;
    const nextIdx = dir === 'down' ? idx + 1 : idx - 1;
    if (nextIdx < 0 || nextIdx >= rows.length) return;
    const targetRowNo = rows[nextIdx].rowNo;
    const el = document.querySelector<HTMLInputElement>(
      `[data-cell="${targetRowNo}-${colKey}"]`
    );
    if (el) {
      el.focus();
    }
  };

  // Compute footer totals across displayed rows
  const qtyTotals: Record<string, number> = {};
  for (const cfg of itemConfigs) {
    qtyTotals[cfg.code] = 0;
  }
  let sumSaldoAwal = 0;
  let sumTotal = 0;
  let sumBayar = 0;
  let sumSisa = 0;

  for (const row of rows) {
    for (const cfg of itemConfigs) {
      qtyTotals[cfg.code] += row.quantities[cfg.code] || 0;
    }
    sumSaldoAwal += row.saldoAwal;
    sumTotal += calculateRowTotal(row, itemConfigs);
    sumBayar += row.bayar;
    sumSisa += calculateRowRemaining(row, itemConfigs);
  }

  const serviceSummary = summarizeNoteColumn(rows, 'service');
  const belanjaSummary = summarizeNoteColumn(rows, 'belanja');
  const netAfterExpenses =
    sumBayar - belanjaSummary.numericSum - serviceSummary.numericSum;

  return (
    <div className="bg-white border border-slate-200 border-t-2 border-t-blue-700 rounded-xl overflow-hidden">
      <div className="overflow-auto max-h-[82vh] print:max-h-none print:overflow-visible">
        <table className="w-full border-collapse text-center min-w-[1260px]">
          <thead className="sticky top-0 z-20 bg-blue-50/70 shadow-[inset_0_-1px_0_0_#bfdbfe]">
            <tr className="bg-blue-50/70 border-b border-blue-200/80 text-xs font-medium text-blue-900">
              <th
                rowSpan={2}
                title="Klik nomor urut untuk melihat posisi GPS"
                className="py-1.5 px-1 w-14 min-w-[52px] max-w-[60px] text-center font-bold border-r border-slate-200 sticky left-0 top-0 bg-blue-50/90 z-30 align-middle"
              >
                No.
              </th>
              {itemConfigs.map((cfg) => (
                <th
                  key={cfg.id}
                  rowSpan={2}
                  title={`${cfg.label} — Rp ${formatRupiah(cfg.price)}`}
                  className="py-1.5 px-1 w-12 min-w-[48px] text-center border-r border-slate-200 bg-blue-50/70 align-middle"
                >
                  <div className="font-semibold text-blue-950 text-sm leading-tight">{cfg.code}</div>
                  <div className="text-[10px] font-mono text-blue-700/70 tabular-nums leading-tight">
                    {cfg.price >= 1000 ? `${Math.round(cfg.price / 1000)}rb` : cfg.price}
                  </div>
                </th>
              ))}
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-blue-50/70 align-middle"
              >
                Sisa
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-blue-50/70 align-middle"
              >
                Total Tagihan
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-40 min-w-[135px] text-center border-r border-slate-200 bg-blue-50/70 align-middle"
              >
                Bayar
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-blue-50/70 align-middle text-red-700"
              >
                Sisa Akhir
              </th>
              <th
                colSpan={3}
                className="py-1 px-3 text-center border-b border-red-200/80 bg-red-50/70 font-semibold text-red-800"
              >
                Catatan
              </th>
            </tr>
            <tr className="bg-red-50/60 border-b border-slate-200 text-[11px] font-medium text-red-800">
              <th className="py-1 px-2.5 min-w-[130px] text-center border-r border-slate-200 bg-red-50/60">
                Service
              </th>
              <th className="py-1 px-2.5 min-w-[130px] text-center border-r border-slate-200 bg-red-50/60">
                Belanja
              </th>
              <th className="py-1 px-2.5 min-w-[140px] text-center bg-red-50/60">
                Keterangan
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={itemConfigs.length + 8}
                  className="py-12 text-center text-sm text-slate-500"
                >
                  Tidak ada baris yang cocok dengan filter pencarian.
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const member = memberMap.get(row.rowNo);
                const additions = calculateRowAdditions(row, itemConfigs);
                const total = calculateRowTotal(row, itemConfigs);
                const remaining = calculateRowRemaining(row, itemConfigs);
                const isPaidFull = total > 0 && remaining === 0;
                const hasActivity =
                  total > 0 ||
                  row.bayar > 0 ||
                  (row.service ?? '').trim().length > 0 ||
                  (row.belanja ?? '').trim().length > 0 ||
                  row.catatan.trim().length > 0;

                const presence = presenceByRow?.[row.rowNo];
                const isOnline = isPresenceOnline(presence, nowMs ?? Date.now());
                const isSelf = myRowNo === row.rowNo;
                const displayName =
                  (isOnline && presence?.name?.trim()) ||
                  member?.name?.trim() ||
                  presence?.name?.trim() ||
                  '';

                return (
                  <tr
                    key={row.rowNo}
                    className={`group transition-colors hover:bg-blue-50/35 ${
                      isPaidFull ? 'bg-blue-50/25' : ''
                    }`}
                  >
                    {/* Row number + online/offline dot + click to view GPS */}
                    <td
                      className={`py-0.5 px-1 w-14 min-w-[52px] max-w-[60px] border-r border-slate-200 sticky left-0 z-10 transition-colors text-center ${
                        isSelf
                          ? 'bg-blue-50/95 group-hover:bg-blue-100/80'
                          : 'bg-white group-hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectRowGps?.(row.rowNo)}
                        aria-label={`No. ${row.rowNo}${displayName ? ` ${displayName}` : ''} — Status ${
                          isOnline ? 'Online' : 'Offline'
                        } — Klik untuk buka lokasi GPS`}
                        title={`No. ${row.rowNo}${displayName ? ` · ${displayName}` : ''} (${
                          isOnline ? 'Online' : 'Offline'
                        }) — Klik untuk buka lokasi GPS`}
                        className="w-full py-0.5 px-0.5 rounded-md hover:bg-blue-100/70 active:scale-95 transition-all flex flex-col items-center justify-center leading-none min-w-0 cursor-pointer"
                      >
                        <div className="inline-flex items-center justify-center gap-1">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isOnline
                                ? 'bg-emerald-500 ring-2 ring-emerald-200/80'
                                : 'bg-red-500'
                            }`}
                          />
                          <span
                            className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                              isSelf ? 'text-blue-800' : 'text-slate-900'
                            }`}
                          >
                            {row.rowNo}
                          </span>
                        </div>
                        {displayName ? (
                          <span className="text-[9px] text-slate-500 truncate max-w-[46px] mt-0.5">
                            {displayName}
                          </span>
                        ) : null}
                      </button>
                    </td>

                    {/* S, T, M, J, I, C quantity columns */}
                    {itemConfigs.map((cfg) => (
                      <td
                        key={cfg.id}
                        className="py-0 px-0.5 border-r border-slate-100"
                      >
                        <QtyCell
                          value={row.quantities[cfg.code] || 0}
                          rowNo={row.rowNo}
                          colKey={`qty-${cfg.code}`}
                          readOnly={!isAdmin}
                          onNavigate={handleNavigate}
                          onChange={(val) =>
                            onUpdateRow(row.rowNo, (prev) => ({
                              ...prev,
                              quantities: {
                                ...prev.quantities,
                                [cfg.code]: val,
                              },
                            }))
                          }
                        />
                      </td>
                    ))}

                    {/* Col 1: Saldo Awal */}
                    <td className="py-0 px-0.5 border-r border-slate-200">
                      <CurrencyCell
                        value={row.saldoAwal}
                        rowNo={row.rowNo}
                        colKey="saldoAwal"
                        readOnly={!isAdmin}
                        onNavigate={handleNavigate}
                        onChange={(val) =>
                          onUpdateRow(row.rowNo, (prev) => ({
                            ...prev,
                            saldoAwal: val,
                          }))
                        }
                      />
                    </td>

                    {/* Col 2: Total Tagihan (Auto-calculated) */}
                    <td className="px-2 py-0.5 text-center border-r border-slate-200 font-mono text-[13px] tabular-nums">
                      {total > 0 ? (
                        <div className="flex flex-col items-center leading-none">
                          <span
                            className={
                              additions > 0
                                ? 'font-semibold text-slate-900'
                                : 'text-slate-600'
                            }
                          >
                            {formatRupiah(total)}
                          </span>
                          {additions > 0 && (
                            <span className="text-[9px] text-slate-400 mt-0.5">
                              +{formatRupiah(additions)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>

                    {/* Col 3: Bayar */}
                    <td className="py-0 px-0.5 border-r border-slate-200 min-w-[135px]">
                      <CurrencyCell
                        value={row.bayar}
                        rowNo={row.rowNo}
                        colKey="bayar"
                        accentTone="paid"
                        readOnly={!isAdmin}
                        onNavigate={handleNavigate}
                        onChange={(val) =>
                          onUpdateRow(row.rowNo, (prev) => ({
                            ...prev,
                            bayar: val,
                          }))
                        }
                      />
                    </td>

                    {/* Remaining balance + text status */}
                    <td className="px-3 py-0.5 text-center border-r border-slate-200 font-mono text-[13px] leading-tight tabular-nums">
                      {!hasActivity ? (
                        <span className="text-slate-300">-</span>
                      ) : isPaidFull ? (
                        <span className="inline-flex items-center justify-center gap-1 text-xs font-sans font-semibold text-blue-700">
                          <Check className="w-3.5 h-3.5" />
                          Lunas
                        </span>
                      ) : remaining < 0 ? (
                        <span className="text-blue-700 font-medium">
                          +{formatRupiah(Math.abs(remaining))}
                        </span>
                      ) : (
                        <span className="text-red-600 font-medium">
                          {formatRupiah(remaining)}
                        </span>
                      )}
                    </td>

                    {/* Notes: Service, Belanja, Lainnya */}
                    <td className="py-0 px-0.5 border-r border-slate-200">
                      {!isAdmin ? (
                        <div className="w-full text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 min-h-[26px]">
                          {row.service || ''}
                        </div>
                      ) : (
                        <input
                          type="text"
                          data-cell={`${row.rowNo}-service`}
                          value={row.service ?? ''}
                          placeholder=""
                          onChange={(e) => {
                            const raw = e.target.value;
                            const trimmed = raw.trim();
                            const nextVal =
                              /^[1-9][\d.]*(rb|k)?$/i.test(trimmed)
                                ? formatNominalInput(trimmed).formatted
                                : raw;
                            onUpdateRow(row.rowNo, (prev) => ({
                              ...prev,
                              service: nextVal,
                            }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' || e.key === 'Enter') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'service', 'down');
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'service', 'up');
                            }
                          }}
                          aria-label={`Catatan service baris ${row.rowNo}`}
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                        />
                      )}
                    </td>

                    <td className="py-0 px-0.5 border-r border-slate-200">
                      {!isAdmin ? (
                        <div className="w-full text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 min-h-[26px]">
                          {row.belanja || ''}
                        </div>
                      ) : (
                        <input
                          type="text"
                          data-cell={`${row.rowNo}-belanja`}
                          value={row.belanja ?? ''}
                          placeholder=""
                          onChange={(e) => {
                            const raw = e.target.value;
                            const trimmed = raw.trim();
                            const nextVal =
                              /^[1-9][\d.]*(rb|k)?$/i.test(trimmed)
                                ? formatNominalInput(trimmed).formatted
                                : raw;
                            onUpdateRow(row.rowNo, (prev) => ({
                              ...prev,
                              belanja: nextVal,
                            }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' || e.key === 'Enter') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'belanja', 'down');
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'belanja', 'up');
                            }
                          }}
                          aria-label={`Catatan belanja baris ${row.rowNo}`}
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                        />
                      )}
                    </td>

                    <td className="py-0 px-0.5">
                      {!isAdmin ? (
                        <div className="w-full text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 min-h-[26px]">
                          {row.catatan || ''}
                        </div>
                      ) : (
                        <input
                          type="text"
                          data-cell={`${row.rowNo}-catatan`}
                          value={row.catatan}
                          placeholder=""
                          onChange={(e) =>
                            onUpdateRow(row.rowNo, (prev) => ({
                              ...prev,
                              catatan: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' || e.key === 'Enter') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'catatan', 'down');
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              handleNavigate(row.rowNo, 'catatan', 'up');
                            }
                          }}
                          aria-label={`Keterangan baris ${row.rowNo}`}
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none transition-colors"
                        />
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>

          <tfoot>
            <tr className="bg-slate-50 border-t-2 border-slate-200 font-mono text-[13px] font-semibold text-slate-900 tabular-nums text-center">
              <td className="py-2.5 px-1 w-14 min-w-[52px] max-w-[60px] border-r border-slate-200 font-sans text-[11px] text-slate-600 text-center sticky left-0 bg-slate-50">
                Total
              </td>
              {itemConfigs.map((cfg) => (
                <td
                  key={cfg.id}
                  className="py-2.5 px-1 text-center border-r border-slate-200"
                >
                  {qtyTotals[cfg.code] > 0 ? qtyTotals[cfg.code] : '0'}
                </td>
              ))}
              <td className="py-2.5 px-3 text-center border-r border-slate-200">
                {formatRupiah(sumSaldoAwal)}
              </td>
              <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-900">
                {formatRupiah(sumTotal)}
              </td>
              <td className="py-2.5 px-3 text-center border-r border-slate-200 text-blue-700">
                {formatRupiah(sumBayar)}
              </td>
              <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                {formatRupiah(sumSisa)}
              </td>
              <td className="py-2.5 px-2.5 text-center border-r border-slate-200 font-sans text-xs font-normal text-slate-600">
                {serviceSummary.numericSum > 0 ? (
                  <span className="font-mono font-semibold text-slate-800 tabular-nums">
                    {formatRupiah(serviceSummary.numericSum)}
                  </span>
                ) : serviceSummary.filledCount > 0 ? (
                  `${serviceSummary.filledCount} isi`
                ) : (
                  <span className="text-slate-400">-</span>
                )}
              </td>
              <td className="py-2.5 px-2.5 text-center border-r border-slate-200 font-sans text-xs font-normal text-slate-600">
                {belanjaSummary.numericSum > 0 ? (
                  <span className="font-mono font-semibold text-slate-800 tabular-nums">
                    {formatRupiah(belanjaSummary.numericSum)}
                  </span>
                ) : belanjaSummary.filledCount > 0 ? (
                  `${belanjaSummary.filledCount} isi`
                ) : (
                  <span className="text-slate-400">-</span>
                )}
              </td>
              <td
                title={`Total Bayar (${formatRupiah(sumBayar)}) - Service (${formatRupiah(serviceSummary.numericSum)}) - Belanja (${formatRupiah(belanjaSummary.numericSum)})`}
                className={`py-2.5 px-3 text-center font-mono text-[13px] font-semibold tabular-nums ${
                  netAfterExpenses < 0 ? 'text-red-600' : 'text-blue-800'
                }`}
              >
                {netAfterExpenses < 0
                  ? `-${formatRupiah(Math.abs(netAfterExpenses))}`
                  : formatRupiah(netAfterExpenses)}
              </td>
            </tr>

            {isAdmin && (
              <tr className="bg-red-50/60 border-t border-slate-200 font-mono text-[13px] font-semibold text-slate-900 tabular-nums text-center">
              <td
                title="Sisa Es Cream"
                className="py-1.5 px-0.5 w-14 min-w-[52px] max-w-[60px] border-r border-slate-200 font-sans text-[9px] leading-tight font-semibold text-red-800 text-center sticky left-0 bg-red-50/90"
              >
                Sisa
                <br />
                Es Cream
              </td>
              {itemConfigs.map((cfg) => {
                const isEsCream = cfg.code.toUpperCase() === 'S';
                const remainingEsCream = esCreamStock - totalEsCreamOut;
                return (
                  <td
                    key={`sisa-escream-${cfg.id}`}
                    title={
                      isEsCream
                        ? `Stok ${esCreamStock} - Keluar ${cfg.code} (${totalEsCreamOut}) = ${remainingEsCream}`
                        : undefined
                    }
                    className={`py-2 px-1 text-center border-r border-slate-200 ${
                      isEsCream
                        ? remainingEsCream < 0
                          ? 'text-red-700 font-bold'
                          : 'text-red-800 font-bold'
                        : 'text-slate-300 font-normal'
                    }`}
                  >
                    {isEsCream ? remainingEsCream : '-'}
                  </td>
                );
              })}
              <td className="py-1.5 px-2 text-center border-r border-slate-200 font-sans text-xs font-normal text-slate-600">
                <div className="inline-flex items-center justify-center gap-1">
                  <span className="text-[11px] text-slate-500">Stok</span>
                  {isAdmin ? (
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={esCreamStock}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        onUpdateEsCreamStock(isNaN(val) || val < 0 ? 0 : val);
                      }}
                      aria-label="Stok awal es cream"
                      className="w-12 py-0.5 px-1 text-center font-mono text-xs font-semibold text-slate-900 bg-white border border-red-200 rounded focus:border-blue-600 focus:outline-none tabular-nums"
                    />
                  ) : (
                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {esCreamStock}
                    </span>
                  )}
                </div>
              </td>
              <td className="py-2 px-3 text-center border-r border-slate-200 font-sans text-xs font-normal text-slate-600">
                Keluar S:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  -{totalEsCreamOut}
                </span>
              </td>
              <td className="py-2 px-3 text-center border-r border-slate-200 font-sans text-xs font-normal text-slate-600">
                Sisa:{' '}
                <span
                  className={`font-mono font-bold ${
                    esCreamStock - totalEsCreamOut < 0 ? 'text-red-700' : 'text-red-800'
                  }`}
                >
                  {esCreamStock - totalEsCreamOut}
                </span>
              </td>
              <td className="py-2 px-3 text-center border-r border-slate-200 text-slate-300 font-normal">
                -
              </td>
              <td className="py-2 px-2.5 text-center border-r border-slate-200 text-slate-300 font-normal">
                -
              </td>
              <td className="py-2 px-2.5 text-center border-r border-slate-200 text-slate-300 font-normal">
                -
              </td>
              <td className="py-2 px-3 text-center font-sans text-[11px] font-normal text-red-700 whitespace-nowrap">
                Stok - Keluar S
              </td>
            </tr>
            )}

            {isAdmin && monthlyTotals && (
              <tr className="bg-blue-50/50 border-t border-slate-200 font-mono text-[13px] font-semibold text-blue-900 tabular-nums text-center">
                <td
                  title="Data bulanan otomatis reset ke 0 setiap tanggal 1"
                  className="py-2.5 px-0.5 w-14 min-w-[52px] max-w-[60px] border-r border-slate-200 font-sans text-[10px] font-semibold text-blue-800 text-center sticky left-0 bg-blue-50/80"
                >
                  Bulanan
                </td>
                {itemConfigs.map((cfg) => {
                  const mQty = monthlyTotals.qtyByCode[cfg.code] || 0;
                  const mSales = monthlyTotals.salesByCode[cfg.code] || 0;
                  return (
                    <td
                      key={`monthly-${cfg.id}`}
                      title={`Total ${cfg.code} (${monthlyTotals.monthLabel}): ${mQty}x · Rp ${formatRupiah(mSales)}`}
                      className="py-2.5 px-1 text-center border-r border-slate-200 text-blue-800"
                    >
                      {mQty}
                    </td>
                  );
                })}
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td
                  title={`Total pembayaran masuk bulan ${monthlyTotals.monthLabel}`}
                  className="py-2.5 px-3 text-center border-r border-slate-200 text-blue-700"
                >
                  {formatRupiah(monthlyTotals.totalPaid)}
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td
                  title={`Total service bulan ${monthlyTotals.monthLabel}`}
                  className={`py-2.5 px-2.5 text-center border-r border-slate-200 font-mono text-xs ${
                    monthlyTotals.totalService > 0 ? 'text-red-600 font-semibold' : 'text-slate-400 font-normal'
                  }`}
                >
                  {monthlyTotals.totalService > 0 ? `-${formatRupiah(monthlyTotals.totalService)}` : '-'}
                </td>
                <td
                  title={`Total belanja bulan ${monthlyTotals.monthLabel}`}
                  className={`py-2.5 px-2.5 text-center border-r border-slate-200 font-mono text-xs ${
                    monthlyTotals.totalBelanja > 0 ? 'text-red-600 font-semibold' : 'text-slate-400 font-normal'
                  }`}
                >
                  {monthlyTotals.totalBelanja > 0 ? `-${formatRupiah(monthlyTotals.totalBelanja)}` : '-'}
                </td>
                <td
                  title={`Total Pendapatan (${formatRupiah(monthlyTotals.totalPaid)}) - Service (${formatRupiah(monthlyTotals.totalService)}) - Belanja (${formatRupiah(monthlyTotals.totalBelanja)})`}
                  className="py-2.5 px-3 text-center font-sans text-xs font-medium whitespace-nowrap"
                >
                  <div className="flex flex-col items-center leading-tight">
                    <span
                      className={`font-mono font-semibold ${
                        monthlyTotals.netIncome < 0 ? 'text-red-600' : 'text-blue-800'
                      }`}
                    >
                      {monthlyTotals.netIncome < 0
                        ? `-${formatRupiah(Math.abs(monthlyTotals.netIncome))}`
                        : formatRupiah(monthlyTotals.netIncome)}
                    </span>
                    <span className="text-[10px] text-blue-700/80">
                      {monthlyTotals.monthLabel} ({monthlyTotals.sheetCount} hal)
                    </span>
                  </div>
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>

      {isAdmin && (
        <div className="no-print border-t border-slate-200 bg-slate-50/50 px-4 py-2.5 hidden sm:flex items-center justify-end">
          <div className="text-xs text-slate-500">
            Tips: Gunakan tombol panah atas/bawah atau Enter untuk pindah baris cepat. Ketik <span className="font-mono text-slate-700">95rb</span> untuk Rp 95.000.
          </div>
        </div>
      )}
    </div>
  );
};
