import React, { useState, useEffect } from 'react';
import { Plus, Check } from 'lucide-react';
import { ItemCodeConfig, LedgerRow, MemberProfile } from '../types/ledger';
import {
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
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
}

interface LedgerGridProps {
  rows: LedgerRow[];
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  monthlyTotals?: MonthlyGridTotals;
  esCreamStock: number;
  totalEsCreamOut: number;
  isAdmin: boolean;
  onUpdateEsCreamStock: (stock: number) => void;
  onUpdateRow: (rowNo: number, updater: (prev: LedgerRow) => LedgerRow) => void;
  onAddRow: () => void;
}

function parseCurrencyInput(raw: string): number {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return 0;

  if (cleaned.endsWith('rb') || cleaned.endsWith('k')) {
    const numPart = cleaned.replace(/(rb|k)$/i, '').replace(/[^\d]/g, '');
    const parsed = parseInt(numPart, 10);
    return isNaN(parsed) ? 0 : parsed * 1000;
  }

  const digits = cleaned.replace(/[^\d]/g, '');
  const parsed = parseInt(digits, 10);
  return isNaN(parsed) ? 0 : parsed;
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

    // Only sum if the entry is purely a numeric/currency expression (e.g. "50000", "50.000", "50rb", "50k")
    if (/^[\d.,\s]+(rb|k)?$/i.test(raw)) {
      numericSum += parseCurrencyInput(raw);
    }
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
              ? 'text-teal-700 font-medium'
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
      className={`w-full bg-transparent text-center font-mono text-[13px] leading-tight tabular-nums px-1.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors placeholder:text-slate-300 ${
        accentTone === 'paid' && value > 0 ? 'text-teal-700 font-medium' : 'text-slate-800'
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
      className={`w-full text-center font-mono text-[13px] leading-tight tabular-nums py-1 px-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors ${
        value > 0 ? 'text-slate-900 font-semibold bg-slate-50/70' : 'text-slate-400 bg-transparent'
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
  onUpdateEsCreamStock,
  onUpdateRow,
  onAddRow,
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
  let countCash = 0;
  let countQris = 0;

  for (const row of rows) {
    for (const cfg of itemConfigs) {
      qtyTotals[cfg.code] += row.quantities[cfg.code] || 0;
    }
    sumSaldoAwal += row.saldoAwal;
    sumTotal += calculateRowTotal(row, itemConfigs);
    sumBayar += row.bayar;
    if (row.bayar > 0) {
      if ((row.paymentMethod ?? 'cash') === 'qris') {
        countQris += 1;
      } else {
        countCash += 1;
      }
    }
    sumSisa += calculateRowRemaining(row, itemConfigs);
  }

  const serviceSummary = summarizeNoteColumn(rows, 'service');
  const belanjaSummary = summarizeNoteColumn(rows, 'belanja');
  const netAfterExpenses =
    sumBayar - belanjaSummary.numericSum - serviceSummary.numericSum;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="overflow-auto max-h-[82vh] print:max-h-none print:overflow-visible">
        <table className="w-full border-collapse text-center min-w-[1370px]">
          <thead className="sticky top-0 z-20 bg-slate-50 shadow-[inset_0_-1px_0_0_#e2e8f0]">
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
              <th
                rowSpan={2}
                className="py-1.5 px-1 w-11 min-w-[44px] max-w-[48px] text-center border-r border-slate-200 sticky left-0 top-0 bg-slate-50 z-30 align-middle"
              >
                No.
              </th>
              {itemConfigs.map((cfg) => (
                <th
                  key={cfg.id}
                  rowSpan={2}
                  title={`${cfg.label} — Rp ${formatRupiah(cfg.price)}`}
                  className="py-1.5 px-1 w-12 min-w-[48px] text-center border-r border-slate-200 bg-slate-50 align-middle"
                >
                  <div className="font-semibold text-slate-900 text-sm leading-tight">{cfg.code}</div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums leading-tight">
                    {cfg.price >= 1000 ? `${Math.round(cfg.price / 1000)}rb` : cfg.price}
                  </div>
                </th>
              ))}
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-slate-50 align-middle"
              >
                Sisa
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-slate-50 align-middle"
              >
                Total Tagihan
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-40 min-w-[135px] text-center border-r border-slate-200 bg-slate-50 align-middle"
              >
                Bayar
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-2 w-28 text-center border-r border-slate-200 bg-slate-50 align-middle"
              >
                Metode
              </th>
              <th
                rowSpan={2}
                className="py-1.5 px-3 w-36 min-w-[125px] text-center border-r border-slate-200 bg-slate-50 align-middle"
              >
                Sisa Akhir
              </th>
              <th
                colSpan={3}
                className="py-1 px-3 text-center border-b border-slate-200 bg-slate-50 font-semibold text-slate-700"
              >
                Catatan
              </th>
            </tr>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-medium text-slate-600">
              <th className="py-1 px-2.5 min-w-[130px] text-center border-r border-slate-200 bg-slate-50">
                Service
              </th>
              <th className="py-1 px-2.5 min-w-[130px] text-center border-r border-slate-200 bg-slate-50">
                Belanja
              </th>
              <th className="py-1 px-2.5 min-w-[140px] text-center bg-slate-50">
                Keterangan
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={itemConfigs.length + 9}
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

                return (
                  <tr
                    key={row.rowNo}
                    className={`group transition-colors hover:bg-slate-50/80 ${
                      isPaidFull ? 'bg-emerald-50/20' : ''
                    }`}
                  >
                    {/* Row number + optional member name */}
                    <td
                      className="py-0.5 px-1 w-11 min-w-[44px] max-w-[48px] border-r border-slate-200 sticky left-0 z-10 bg-white group-hover:bg-slate-50 transition-colors text-center"
                      title={member?.name ? `${row.rowNo} · ${member.name}` : undefined}
                    >
                      <div className="flex flex-col items-center justify-center leading-none min-w-0">
                        <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums shrink-0">
                          {row.rowNo}
                        </span>
                        {member?.name ? (
                          <span className="text-[9px] text-slate-500 truncate max-w-[40px]">
                            {member.name}
                          </span>
                        ) : null}
                      </div>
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
                      <div className="relative flex items-center justify-center">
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
                        {isAdmin && remaining > 0 && (
                          <button
                            type="button"
                            title={`Lunasi Rp ${formatRupiah(total)}`}
                            onClick={() =>
                              onUpdateRow(row.rowNo, (prev) => ({
                                ...prev,
                                bayar: total,
                              }))
                            }
                            className="no-print absolute left-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 focus:opacity-100 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 bg-teal-50/95 border border-teal-200 hover:bg-teal-100 rounded transition-opacity cursor-pointer whitespace-nowrap z-10"
                          >
                            Lunas
                          </button>
                        )}
                      </div>
                    </td>

                    {/* Payment Method: Cash / QRIS */}
                    <td className="px-1.5 py-0.5 text-center border-r border-slate-200">
                      {!isAdmin ? (
                        row.bayar > 0 ? (
                          <span
                            className={`text-[11px] font-medium ${
                              row.paymentMethod === 'qris' ? 'text-teal-700' : 'text-slate-700'
                            }`}
                          >
                            {row.paymentMethod === 'qris' ? 'QRIS' : 'Cash'}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )
                      ) : (
                        <div
                          className={`inline-flex items-center gap-0.5 p-0.5 bg-slate-100 rounded transition-opacity ${
                            row.bayar > 0
                              ? 'opacity-100'
                              : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateRow(row.rowNo, (prev) => ({
                                ...prev,
                                paymentMethod: 'cash',
                              }))
                            }
                            className={`px-1.5 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                              (row.paymentMethod ?? 'cash') === 'cash'
                                ? 'bg-white text-slate-900 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            Cash
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateRow(row.rowNo, (prev) => ({
                                ...prev,
                                paymentMethod: 'qris',
                              }))
                            }
                            className={`px-1.5 py-0.5 text-[11px] font-medium rounded transition-colors cursor-pointer ${
                              row.paymentMethod === 'qris'
                                ? 'bg-white text-teal-700 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            QRIS
                          </button>
                        </div>
                      )}
                    </td>

                    {/* Remaining balance + text status */}
                    <td className="px-3 py-0.5 text-center border-r border-slate-200 font-mono text-[13px] leading-tight tabular-nums">
                      {!hasActivity ? (
                        <span className="text-slate-300">-</span>
                      ) : isPaidFull ? (
                        <span className="inline-flex items-center justify-center gap-1 text-xs font-sans font-semibold text-emerald-700">
                          <Check className="w-3.5 h-3.5" />
                          Lunas
                        </span>
                      ) : remaining < 0 ? (
                        <span className="text-teal-700 font-medium">
                          +{formatRupiah(Math.abs(remaining))}
                        </span>
                      ) : (
                        <span className="text-slate-800 font-medium">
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
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors"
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
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors"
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
                          className="w-full bg-transparent text-center text-[13px] leading-tight text-slate-700 px-2.5 py-1 rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none transition-colors"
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
              <td className="py-2.5 px-1 w-11 min-w-[44px] max-w-[48px] border-r border-slate-200 font-sans text-[11px] text-slate-600 text-center sticky left-0 bg-slate-50">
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
              <td className="py-2.5 px-3 text-center border-r border-slate-200 text-teal-700">
                {formatRupiah(sumBayar)}
              </td>
              <td className="py-2.5 px-2 text-center border-r border-slate-200 font-sans text-[11px] font-normal text-slate-500 whitespace-nowrap">
                {countCash}C / {countQris}Q
              </td>
              <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-800">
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
                  netAfterExpenses < 0 ? 'text-red-600' : 'text-teal-800'
                }`}
              >
                {netAfterExpenses < 0
                  ? `-${formatRupiah(Math.abs(netAfterExpenses))}`
                  : formatRupiah(netAfterExpenses)}
              </td>
            </tr>

            {isAdmin && (
              <tr className="bg-amber-50/60 border-t border-slate-200 font-mono text-[13px] font-semibold text-slate-900 tabular-nums text-center">
              <td
                title="Sisa Es Cream"
                className="py-1.5 px-0.5 w-11 min-w-[44px] max-w-[48px] border-r border-slate-200 font-sans text-[9px] leading-tight font-semibold text-amber-900 text-center sticky left-0 bg-amber-50/90"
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
                          ? 'text-red-600 font-bold'
                          : 'text-amber-900 font-bold'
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
                      className="w-12 py-0.5 px-1 text-center font-mono text-xs font-semibold text-slate-900 bg-white border border-amber-200 rounded focus:border-teal-600 focus:outline-none tabular-nums"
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
                    esCreamStock - totalEsCreamOut < 0 ? 'text-red-600' : 'text-amber-900'
                  }`}
                >
                  {esCreamStock - totalEsCreamOut}
                </span>
              </td>
              <td className="py-2 px-2 text-center border-r border-slate-200 text-slate-300 font-normal">
                -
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
              <td className="py-2 px-3 text-center font-sans text-[11px] font-normal text-amber-800 whitespace-nowrap">
                Stok - Keluar S
              </td>
            </tr>
            )}

            {isAdmin && monthlyTotals && (
              <tr className="bg-teal-50/40 border-t border-slate-200 font-mono text-[13px] font-semibold text-teal-900 tabular-nums text-center">
                <td
                  title="Data bulanan otomatis reset ke 0 setiap tanggal 1"
                  className="py-2.5 px-0.5 w-11 min-w-[44px] max-w-[48px] border-r border-slate-200 font-sans text-[10px] font-semibold text-teal-800 text-center sticky left-0 bg-teal-50/70"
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
                      className="py-2.5 px-1 text-center border-r border-slate-200 text-teal-800"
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
                  className="py-2.5 px-3 text-center border-r border-slate-200 text-teal-700"
                >
                  {formatRupiah(monthlyTotals.totalPaid)}
                </td>
                <td className="py-2.5 px-2 text-center border-r border-slate-200 font-sans text-[11px] font-normal text-slate-600 whitespace-nowrap">
                  {monthlyTotals.sheetCount} hal
                </td>
                <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td className="py-2.5 px-2.5 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td className="py-2.5 px-2.5 text-center border-r border-slate-200 text-slate-400 font-normal">
                  -
                </td>
                <td className="py-2.5 px-3 text-center font-sans text-xs font-medium text-teal-800 whitespace-nowrap">
                  Total {monthlyTotals.monthLabel}
                </td>
              </tr>
            )}
          </tfoot>
        </table>
      </div>

      {isAdmin && (
        <div className="no-print border-t border-slate-200 bg-slate-50/50 px-4 py-2.5 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onAddRow}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-teal-700 py-1 px-2 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Tambah Baris #{rows.length > 0 ? Math.max(...rows.map((r) => r.rowNo)) + 1 : 1}
          </button>
          <div className="text-xs text-slate-500 hidden sm:block">
            Tips: Gunakan tombol panah atas/bawah atau Enter untuk pindah baris cepat. Ketik <span className="font-mono text-slate-700">95rb</span> untuk Rp 95.000.
          </div>
        </div>
      )}
    </div>
  );
};
