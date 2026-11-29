import React, { useMemo, useRef, useState } from 'react';
import { Download, Upload, Trash2 } from 'lucide-react';
import { ItemCodeConfig, LedgerSheet, LedgerState } from '../types/ledger';
import {
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
  formatDateIndo,
  formatRupiah,
} from '../data/initialData';
import { MonthlySalesChart } from './MonthlySalesChart';

interface RecapHistoryViewProps {
  state: LedgerState;
  onSelectSheet: (sheetId: string) => void;
  onDeleteSheet: (sheetId: string) => void;
  onImportState: (nextState: LedgerState) => void;
  onExportCsv: (sheet: LedgerSheet) => void;
}

export const RecapHistoryView: React.FC<RecapHistoryViewProps> = ({
  state,
  onSelectSheet,
  onDeleteSheet,
  onImportState,
  onExportCsv,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [pivotMetric, setPivotMetric] = useState<'sales' | 'qty'>('sales');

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

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear]);
    for (const sheet of state.sheets) {
      const yr = parseInt(sheet.date.slice(0, 4), 10);
      if (!isNaN(yr)) years.add(yr);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [state.sheets, currentYear]);

  const SHORT_MONTHS = [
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

  const monthlyPivot = useMemo(() => {
    const months = MONTH_NAMES.map((name, index) => {
      const salesByCode: Record<string, number> = {};
      const qtyByCode: Record<string, number> = {};
      for (const cfg of state.itemConfigs) {
        salesByCode[cfg.code] = 0;
        qtyByCode[cfg.code] = 0;
      }
      return {
        monthIndex: index,
        monthName: name,
        shortMonth: SHORT_MONTHS[index],
        sheetCount: 0,
        salesByCode,
        qtyByCode,
        totalSales: 0,
        totalQty: 0,
        totalPaid: 0,
        totalCash: 0,
        totalQris: 0,
        latestSheetDate: '',
        latestPageNumber: -1,
        latestRemaining: 0,
      };
    });

    const totalSalesByCode: Record<string, number> = {};
    const totalQtyByCode: Record<string, number> = {};
    for (const cfg of state.itemConfigs) {
      totalSalesByCode[cfg.code] = 0;
      totalQtyByCode[cfg.code] = 0;
    }

    let grandTotalSales = 0;
    let grandTotalQty = 0;
    let totalSheetsInYear = 0;
    let yearTotalPaid = 0;
    let yearTotalCash = 0;
    let yearTotalQris = 0;
    let latestYearDate = '';
    let latestYearPage = -1;
    let latestYearRemaining = 0;

    for (const sheet of state.sheets) {
      const yr = parseInt(sheet.date.slice(0, 4), 10);
      const mo = parseInt(sheet.date.slice(5, 7), 10) - 1;
      if (yr !== selectedYear || isNaN(mo) || mo < 0 || mo > 11) continue;

      const bucket = months[mo];
      bucket.sheetCount += 1;
      totalSheetsInYear += 1;

      let sheetPaid = 0;
      let sheetCash = 0;
      let sheetQris = 0;
      let sheetRemaining = 0;

      for (const row of sheet.rows) {
        sheetPaid += row.bayar;
        if ((row.paymentMethod ?? 'cash') === 'qris') {
          sheetQris += row.bayar;
        } else {
          sheetCash += row.bayar;
        }
        sheetRemaining += calculateRowRemaining(row, state.itemConfigs);

        for (const cfg of state.itemConfigs) {
          const qty = row.quantities[cfg.code] || 0;
          if (qty <= 0) continue;
          const sales = qty * cfg.price;
          bucket.qtyByCode[cfg.code] += qty;
          bucket.salesByCode[cfg.code] += sales;
          bucket.totalQty += qty;
          bucket.totalSales += sales;

          totalQtyByCode[cfg.code] += qty;
          totalSalesByCode[cfg.code] += sales;
          grandTotalQty += qty;
          grandTotalSales += sales;
        }
      }

      bucket.totalPaid += sheetPaid;
      bucket.totalCash += sheetCash;
      bucket.totalQris += sheetQris;
      yearTotalPaid += sheetPaid;
      yearTotalCash += sheetCash;
      yearTotalQris += sheetQris;

      if (
        sheet.date > bucket.latestSheetDate ||
        (sheet.date === bucket.latestSheetDate && sheet.pageNumber > bucket.latestPageNumber)
      ) {
        bucket.latestSheetDate = sheet.date;
        bucket.latestPageNumber = sheet.pageNumber;
        bucket.latestRemaining = sheetRemaining;
      }

      if (
        sheet.date > latestYearDate ||
        (sheet.date === latestYearDate && sheet.pageNumber > latestYearPage)
      ) {
        latestYearDate = sheet.date;
        latestYearPage = sheet.pageNumber;
        latestYearRemaining = sheetRemaining;
      }
    }

    return {
      months,
      totalSalesByCode,
      totalQtyByCode,
      grandTotalSales,
      grandTotalQty,
      totalSheetsInYear,
      yearTotalPaid,
      yearTotalCash,
      yearTotalQris,
      latestYearRemaining,
    };
  }, [state.sheets, state.itemConfigs, selectedYear]);

  const handleExportMonthlyTotalsCsv = () => {
    const header = [
      'Bulan',
      'Jumlah Lembar',
      'Total Penjualan Item (Rp)',
      'Total Bayar (Rp)',
      'Bayar Cash (Rp)',
      'Bayar QRIS (Rp)',
      'Sisa Terakhir (Rp)',
    ];
    const lines = [header.join(',')];

    for (const m of monthlyPivot.months) {
      lines.push(
        [
          m.monthName,
          m.sheetCount,
          m.totalSales,
          m.totalPaid,
          m.totalCash,
          m.totalQris,
          m.latestRemaining,
        ].join(',')
      );
    }

    lines.push(
      [
        `Total ${selectedYear}`,
        monthlyPivot.totalSheetsInYear,
        monthlyPivot.grandTotalSales,
        monthlyPivot.yearTotalPaid,
        monthlyPivot.yearTotalCash,
        monthlyPivot.yearTotalQris,
        monthlyPivot.latestYearRemaining,
      ].join(',')
    );

    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `total-bulanan-${selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPivotCsv = () => {
    const codeHeaders = state.itemConfigs.map((c) => `${c.code} (Rp)`);
    const header = ['Bulan', 'Jumlah Lembar', ...codeHeaders, 'Total Penjualan (Rp)'];
    const lines = [header.join(',')];

    for (const m of monthlyPivot.months) {
      lines.push(
        [
          m.monthName,
          m.sheetCount,
          ...state.itemConfigs.map((c) => m.salesByCode[c.code] || 0),
          m.totalSales,
        ].join(',')
      );
    }

    lines.push(
      [
        `Total ${selectedYear}`,
        monthlyPivot.totalSheetsInYear,
        ...state.itemConfigs.map((c) => monthlyPivot.totalSalesByCode[c.code] || 0),
        monthlyPivot.grandTotalSales,
      ].join(',')
    );

    const blob = new Blob([lines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap-penjualan-bulanan-${selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `buku-harian-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as LedgerState;
        if (
          !parsed ||
          !Array.isArray(parsed.sheets) ||
          !Array.isArray(parsed.itemConfigs)
        ) {
          throw new Error('Format file cadangan tidak valid.');
        }
        onImportState(parsed);
        setImportFeedback({
          type: 'success',
          message: `Berhasil memulihkan ${parsed.sheets.length} lembar buku harian.`,
        });
      } catch {
        setImportFeedback({
          type: 'error',
          message: 'Gagal membaca file JSON. Pastikan file berasal dari ekspor Buku Harian.',
        });
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const summarizeSheet = (sheet: LedgerSheet, configs: ItemCodeConfig[]) => {
    let awal = 0;
    let additions = 0;
    let total = 0;
    let paid = 0;
    let cashTotal = 0;
    let qrisTotal = 0;
    let remaining = 0;
    const qtyByCode: Record<string, number> = {};
    for (const cfg of configs) {
      qtyByCode[cfg.code] = 0;
    }

    for (const row of sheet.rows) {
      awal += row.saldoAwal;
      additions += calculateRowAdditions(row, configs);
      total += calculateRowTotal(row, configs);
      paid += row.bayar;
      if ((row.paymentMethod ?? 'cash') === 'qris') {
        qrisTotal += row.bayar;
      } else {
        cashTotal += row.bayar;
      }
      remaining += calculateRowRemaining(row, configs);
      for (const cfg of configs) {
        qtyByCode[cfg.code] += row.quantities[cfg.code] || 0;
      }
    }

    return { awal, additions, total, paid, cashTotal, qrisTotal, remaining, qtyByCode };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Rekap & Riwayat Halaman
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Ringkasan pemasukan, total item, dan sisa piutang dari seluruh tanggal yang tercatat.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Impor Cadangan JSON
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Unduh Cadangan JSON
          </button>
        </div>
      </div>

      {importFeedback && (
        <div
          className={`px-4 py-3 text-sm rounded-lg border ${
            importFeedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {importFeedback.message}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center min-w-[820px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Tanggal & Halaman</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Rincian Item</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Sisa</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Tambahan</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Total Tagihan</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Total Bayar</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Sisa Akhir</th>
                <th className="py-2.5 px-4 text-center">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {state.sheets.map((sheet) => {
                const s = summarizeSheet(sheet, state.itemConfigs);
                const itemSummary = state.itemConfigs
                  .filter((c) => s.qtyByCode[c.code] > 0)
                  .map((c) => `${c.code}: ${s.qtyByCode[c.code]}`)
                  .join(' · ');

                return (
                  <tr key={sheet.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 text-center border-r border-slate-200">
                      <button
                        type="button"
                        onClick={() => onSelectSheet(sheet.id)}
                        className="text-center hover:text-teal-700 transition-colors cursor-pointer"
                      >
                        <div className="font-medium text-slate-900">
                          {formatDateIndo(sheet.date)}
                        </div>
                        <div className="text-xs text-slate-500">
                          Hal. {sheet.pageNumber} · {sheet.rows.length} baris
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-xs text-slate-600 border-r border-slate-200">
                      {itemSummary || 'Belum ada item'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums text-slate-700 border-r border-slate-200">
                      {formatRupiah(s.awal)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums text-slate-700 border-r border-slate-200">
                      {formatRupiah(s.additions)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums font-semibold text-slate-900 border-r border-slate-200">
                      {formatRupiah(s.total)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums font-medium text-teal-700 border-r border-slate-200">
                      <div>{formatRupiah(s.paid)}</div>
                      {s.paid > 0 && (
                        <div className="text-[10px] font-normal text-slate-400">
                          C:{formatRupiah(s.cashTotal)} · Q:{formatRupiah(s.qrisTotal)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums text-slate-800 border-r border-slate-200">
                      {formatRupiah(s.remaining)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onExportCsv(sheet)}
                          className="text-xs font-medium text-slate-700 hover:text-teal-700 px-2 py-1 rounded hover:bg-slate-100 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Ekspor CSV
                        </button>
                        {state.sheets.length > 1 && (
                          confirmDeleteId === sheet.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteSheet(sheet.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="text-xs font-medium text-white bg-red-600 hover:bg-red-700 px-2 py-1 rounded transition-colors cursor-pointer"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="text-xs text-slate-600 hover:text-slate-900 px-1.5 py-1 cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(sheet.id)}
                              title="Hapus lembar"
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Total Bulanan Section */}
      <section className="pt-2 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Total Bulanan ({selectedYear})
            </h3>
            <p className="text-sm text-slate-500 mt-0.5">
              Ringkasan total penjualan item, pemasukan Cash & QRIS, dan sisa piutang tiap bulan pada tahun {selectedYear}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {availableYears.length > 1 && (
              <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm">
                <span className="text-xs font-medium text-slate-500">Tahun</span>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="font-mono text-xs sm:text-sm text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={handleExportMonthlyTotalsCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 text-slate-500" />
              Ekspor Total Bulanan CSV
            </button>
          </div>
        </div>

        {/* 4-column Annual Summary Strip */}
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-center">
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Total Penjualan ({selectedYear})</div>
            <div className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              Rp {formatRupiah(monthlyPivot.grandTotalSales)}
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              {monthlyPivot.grandTotalQty} satuan dari {monthlyPivot.totalSheetsInYear} lembar
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Total Bayar Masuk ({selectedYear})</div>
            <div className="mt-1.5 text-xl font-semibold text-teal-700 font-mono tabular-nums">
              Rp {formatRupiah(monthlyPivot.yearTotalPaid)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Akumulasi seluruh pembayaran
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Cash vs QRIS ({selectedYear})</div>
            <div className="mt-1.5 text-base font-semibold text-slate-900 font-mono tabular-nums">
              Cash: Rp {formatRupiah(monthlyPivot.yearTotalCash)}
            </div>
            <div className="mt-1 text-xs text-teal-700 font-mono tabular-nums">
              QRIS: Rp {formatRupiah(monthlyPivot.yearTotalQris)}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Sisa Halaman Terakhir</div>
            <div className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
              Rp {formatRupiah(monthlyPivot.latestYearRemaining)}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Saldo belum lunas terbaru
            </div>
          </div>
        </div>

        {/* 12-Month Totals Table */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-center min-w-[780px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 w-44 text-center border-r border-slate-200 sticky left-0 bg-slate-50 z-10">
                    Bulan
                  </th>
                  <th className="py-2.5 px-3 w-24 text-center border-r border-slate-200">
                    Lembar
                  </th>
                  <th className="py-2.5 px-4 text-center border-r border-slate-200">
                    Penjualan (S–C)
                  </th>
                  <th className="py-2.5 px-4 text-center border-r border-slate-200">
                    Total Bayar
                  </th>
                  <th className="py-2.5 px-4 text-center border-r border-slate-200">
                    Cash
                  </th>
                  <th className="py-2.5 px-4 text-center border-r border-slate-200">
                    QRIS
                  </th>
                  <th
                    className="py-2.5 px-4 text-center"
                    title="Sisa piutang dari halaman terakhir di bulan tersebut"
                  >
                    Sisa Akhir Bulan
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {monthlyPivot.months.map((m) => {
                  const hasSheets = m.sheetCount > 0;
                  return (
                    <tr
                      key={`total-${m.monthIndex}`}
                      className={`transition-colors hover:bg-slate-50/70 ${
                        !hasSheets ? 'text-slate-400' : 'text-slate-800'
                      }`}
                    >
                      <td className="py-2.5 px-4 text-center border-r border-slate-200 sticky left-0 bg-white">
                        <span
                          className={
                            hasSheets
                              ? 'font-medium text-slate-900'
                              : 'font-normal text-slate-400'
                          }
                        >
                          {m.monthName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-xs tabular-nums border-r border-slate-100">
                        {hasSheets ? m.sheetCount : <span className="text-slate-300">-</span>}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalSales > 0 ? (
                          <span className="font-medium text-slate-900">
                            {formatRupiah(m.totalSales)}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums font-semibold border-r border-slate-100">
                        {m.totalPaid > 0 ? (
                          <span className="text-teal-700">{formatRupiah(m.totalPaid)}</span>
                        ) : (
                          <span className="text-slate-300 font-normal">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalCash > 0 ? (
                          formatRupiah(m.totalCash)
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalQris > 0 ? (
                          <span className="text-teal-700">{formatRupiah(m.totalQris)}</span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums">
                        {hasSheets ? (
                          formatRupiah(m.latestRemaining)
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 font-mono text-[13px] font-semibold text-slate-900 tabular-nums text-center">
                  <td className="py-2.5 px-4 text-center border-r border-slate-200 font-sans text-xs text-slate-700 sticky left-0 bg-slate-50">
                    Total Tahun {selectedYear}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200">
                    {monthlyPivot.totalSheetsInYear}
                  </td>
                  <td className="py-2.5 px-4 text-center border-r border-slate-200">
                    Rp {formatRupiah(monthlyPivot.grandTotalSales)}
                  </td>
                  <td className="py-2.5 px-4 text-center border-r border-slate-200 text-teal-700">
                    Rp {formatRupiah(monthlyPivot.yearTotalPaid)}
                  </td>
                  <td className="py-2.5 px-4 text-center border-r border-slate-200">
                    Rp {formatRupiah(monthlyPivot.yearTotalCash)}
                  </td>
                  <td className="py-2.5 px-4 text-center border-r border-slate-200 text-teal-700">
                    Rp {formatRupiah(monthlyPivot.yearTotalQris)}
                  </td>
                  <td className="py-2.5 px-4 text-center">
                    Rp {formatRupiah(monthlyPivot.latestYearRemaining)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      {/* Monthly Sales Pivot Table Section */}
      <section className="pt-2 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Pivot Penjualan Bulanan per Kode ({selectedYear})
            </h3>
            <p className="text-sm text-slate-500 mt-0.5">
              Akumulasi penjualan tiap kode item per bulan dari seluruh lembar pada tahun {selectedYear} ·{' '}
              <span className="font-mono tabular-nums text-slate-700">
                {monthlyPivot.totalSheetsInYear} lembar tercatat
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {availableYears.length > 1 && (
              <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm">
                <span className="text-xs font-medium text-slate-500">Tahun</span>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="font-mono text-xs sm:text-sm text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                >
                  {availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setPivotMetric('sales')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  pivotMetric === 'sales'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Nilai (Rp)
              </button>
              <button
                type="button"
                onClick={() => setPivotMetric('qty')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  pivotMetric === 'qty'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Jumlah (Unit)
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportPivotCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 text-slate-500" />
              Ekspor Pivot CSV
            </button>
          </div>
        </div>

        <MonthlySalesChart
          data={monthlyPivot.months}
          selectedYear={selectedYear}
          metric={pivotMetric}
          grandTotalSales={monthlyPivot.grandTotalSales}
          grandTotalQty={monthlyPivot.grandTotalQty}
          totalSheetsInYear={monthlyPivot.totalSheetsInYear}
        />

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-center min-w-[780px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 w-44 text-center border-r border-slate-200 sticky left-0 bg-slate-50 z-10">
                    Bulan
                  </th>
                  {state.itemConfigs.map((cfg) => (
                    <th
                      key={cfg.id}
                      title={`${cfg.label} — Rp ${formatRupiah(cfg.price)}`}
                      className="py-2 px-3 text-center border-r border-slate-200"
                    >
                      <div className="font-semibold text-slate-900">{cfg.code}</div>
                      <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                        @{formatRupiah(cfg.price)}
                      </div>
                    </th>
                  ))}
                  <th className="py-2.5 px-4 text-center bg-slate-50 font-semibold text-slate-800">
                    {pivotMetric === 'sales' ? 'Total Penjualan' : 'Total Unit'}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100 text-sm">
                {monthlyPivot.months.map((m) => {
                  const hasSheets = m.sheetCount > 0;
                  return (
                    <tr
                      key={m.monthIndex}
                      className={`transition-colors hover:bg-slate-50/70 ${
                        !hasSheets ? 'text-slate-400' : 'text-slate-800'
                      }`}
                    >
                      <td className="py-2.5 px-4 text-center border-r border-slate-200 sticky left-0 bg-white">
                        <div className="flex items-baseline justify-center gap-2">
                          <span
                            className={
                              hasSheets
                                ? 'font-medium text-slate-900'
                                : 'font-normal text-slate-400'
                            }
                          >
                            {m.monthName}
                          </span>
                          {hasSheets && (
                            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                              {m.sheetCount} hal
                            </span>
                          )}
                        </div>
                      </td>

                      {state.itemConfigs.map((cfg) => {
                        const sales = m.salesByCode[cfg.code] || 0;
                        const qty = m.qtyByCode[cfg.code] || 0;

                        return (
                          <td
                            key={cfg.id}
                            className="py-2 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100"
                          >
                            {pivotMetric === 'sales' ? (
                              sales > 0 ? (
                                <div className="flex flex-col items-center leading-tight">
                                  <span className="text-slate-900">
                                    {formatRupiah(sales)}
                                  </span>
                                  <span className="text-[10px] text-slate-400">
                                    {qty}x
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )
                            ) : qty > 0 ? (
                              <span className="text-slate-900 font-medium">{qty}</span>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                        );
                      })}

                      <td className="py-2 px-4 text-center font-mono text-[13px] tabular-nums font-semibold">
                        {pivotMetric === 'sales' ? (
                          m.totalSales > 0 ? (
                            <span className="text-teal-700">
                              Rp {formatRupiah(m.totalSales)}
                            </span>
                          ) : (
                            <span className="text-slate-300 font-normal">-</span>
                          )
                        ) : m.totalQty > 0 ? (
                          <span className="text-teal-700">{m.totalQty}</span>
                        ) : (
                          <span className="text-slate-300 font-normal">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 font-mono text-[13px] font-semibold text-slate-900 tabular-nums text-center">
                  <td className="py-2.5 px-4 text-center border-r border-slate-200 font-sans text-xs text-slate-700 sticky left-0 bg-slate-50">
                    Total Tahun {selectedYear}
                  </td>
                  {state.itemConfigs.map((cfg) => {
                    const totalSales = monthlyPivot.totalSalesByCode[cfg.code] || 0;
                    const totalQty = monthlyPivot.totalQtyByCode[cfg.code] || 0;
                    return (
                      <td
                        key={cfg.id}
                        className="py-2.5 px-3 text-center border-r border-slate-200"
                      >
                        {pivotMetric === 'sales' ? (
                          <div className="flex flex-col items-center leading-tight">
                            <span>{formatRupiah(totalSales)}</span>
                            <span className="text-[10px] font-normal text-slate-500">
                              {totalQty}x
                            </span>
                          </div>
                        ) : (
                          <span>{totalQty}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2.5 px-4 text-center text-teal-800">
                    {pivotMetric === 'sales'
                      ? `Rp ${formatRupiah(monthlyPivot.grandTotalSales)}`
                      : `${monthlyPivot.grandTotalQty} unit`}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
};
