import React from 'react';
import { ItemCodeConfig, LedgerRow } from '../types/ledger';
import {
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
  formatRupiah,
} from '../data/initialData';

interface SummaryStripProps {
  rows: LedgerRow[];
  itemConfigs: ItemCodeConfig[];
}

export const SummaryStrip: React.FC<SummaryStripProps> = ({ rows, itemConfigs }) => {
  let totalAwal = 0;
  let totalAdditions = 0;
  let totalBill = 0;
  let totalPaid = 0;
  let totalCash = 0;
  let totalQris = 0;
  let totalRemaining = 0;
  let totalQty = 0;
  let activeRowCount = 0;

  for (const row of rows) {
    const add = calculateRowAdditions(row, itemConfigs);
    const bill = calculateRowTotal(row, itemConfigs);
    const rem = calculateRowRemaining(row, itemConfigs);
    const rowQty = itemConfigs.reduce((s, cfg) => s + (row.quantities[cfg.code] || 0), 0);

    totalAwal += row.saldoAwal;
    totalAdditions += add;
    totalBill += bill;
    totalPaid += row.bayar;
    if ((row.paymentMethod ?? 'cash') === 'qris') {
      totalQris += row.bayar;
    } else {
      totalCash += row.bayar;
    }
    totalRemaining += rem;
    totalQty += rowQty;

    if (bill > 0 || row.bayar > 0 || rowQty > 0) {
      activeRowCount += 1;
    }
  }

  return (
    <div className="bg-white border border-slate-200 border-t-2 border-t-blue-700 rounded-xl grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-center">
      <div className="p-4 sm:p-5">
        <div className="text-xs font-medium text-slate-500">Sisa</div>
        <div className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
          Rp {formatRupiah(totalAwal)}
        </div>
        <div className="mt-1 text-xs text-slate-500 tabular-nums">
          {activeRowCount} baris aktif dari {rows.length} baris
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <div className="text-xs font-medium text-slate-500">Tambahan Item (S–C)</div>
        <div className="mt-1.5 text-xl font-semibold text-blue-700 font-mono tabular-nums">
          Rp {formatRupiah(totalAdditions)}
        </div>
        <div className="mt-1 text-xs text-slate-500 tabular-nums">
          Total {totalQty} satuan tercatat
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <div className="text-xs font-medium text-slate-500">Total Tagihan</div>
        <div className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
          Rp {formatRupiah(totalBill)}
        </div>
        <div className="mt-1 text-xs text-slate-500">
          Sisa + tambahan item
        </div>
      </div>

      <div className="p-4 sm:p-5">
        <div className="text-xs font-medium text-slate-500">Total Bayar & Sisa Akhir</div>
        <div className="mt-1.5 flex items-baseline justify-center gap-2">
          <span className="text-xl font-semibold text-blue-700 font-mono tabular-nums">
            Rp {formatRupiah(totalPaid)}
          </span>
          <span className="text-xs font-semibold text-red-600 font-mono tabular-nums">
            (Sisa akhir {formatRupiah(totalRemaining)})
          </span>
        </div>
        <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
          Cash {formatRupiah(totalCash)} · QRIS {formatRupiah(totalQris)}
        </div>
      </div>
    </div>
  );
};
