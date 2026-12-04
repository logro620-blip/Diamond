import React, { useMemo, useRef, useState } from 'react';
import { Download, Upload, Trash2 } from 'lucide-react';
import { ItemCodeConfig, LedgerSheet, LedgerState } from '../types/ledger';
import {
  calculateRowAdditions,
  calculateRowRemaining,
  calculateRowTotal,
  formatDateIndo,
  formatRupiah,
  summarizeSheetNotes,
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
  const [selectedNotesMonth, setSelectedNotesMonth] = useState<number | 'all'>('all');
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
        totalService: 0,
        totalBelanja: 0,
        netIncome: 0,
        totalCash: 0,
        totalQris: 0,
        latestSheetDate: '',
        latestPageNumber: -1,
        latestRemaining: 0,
        sheetNotes: [] as Array<{
          sheetId: string;
          date: string;
          pageNumber: number;
          paid: number;
          serviceTotal: number;
          belanjaTotal: number;
          netIncome: number;
          serviceNotes: string[];
          belanjaNotes: string[];
          keteranganNotes: string[];
        }>,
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
    let yearTotalService = 0;
    let yearTotalBelanja = 0;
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

      const notesSummary = summarizeSheetNotes(sheet, state.members);
      const sheetNetIncome = sheetPaid - notesSummary.serviceTotal - notesSummary.belanjaTotal;

      bucket.totalPaid += sheetPaid;
      bucket.totalService += notesSummary.serviceTotal;
      bucket.totalBelanja += notesSummary.belanjaTotal;
      bucket.netIncome += sheetNetIncome;
      bucket.totalCash += sheetCash;
      bucket.totalQris += sheetQris;

      if (
        notesSummary.serviceNotes.length > 0 ||
        notesSummary.belanjaNotes.length > 0 ||
        notesSummary.keteranganNotes.length > 0
      ) {
        bucket.sheetNotes.push({
          sheetId: sheet.id,
          date: sheet.date,
          pageNumber: sheet.pageNumber,
          paid: sheetPaid,
          serviceTotal: notesSummary.serviceTotal,
          belanjaTotal: notesSummary.belanjaTotal,
          netIncome: sheetNetIncome,
          serviceNotes: notesSummary.serviceNotes,
          belanjaNotes: notesSummary.belanjaNotes,
          keteranganNotes: notesSummary.keteranganNotes,
        });
      }

      yearTotalPaid += sheetPaid;
      yearTotalService += notesSummary.serviceTotal;
      yearTotalBelanja += notesSummary.belanjaTotal;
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

    for (const m of months) {
      m.sheetNotes.sort((a, b) =>
        a.date === b.date ? b.pageNumber - a.pageNumber : b.date.localeCompare(a.date)
      );
    }

    const yearNetIncome = yearTotalPaid - yearTotalService - yearTotalBelanja;

    return {
      months,
      totalSalesByCode,
      totalQtyByCode,
      grandTotalSales,
      grandTotalQty,
      totalSheetsInYear,
      yearTotalPaid,
      yearTotalService,
      yearTotalBelanja,
      yearNetIncome,
      yearTotalCash,
      yearTotalQris,
      latestYearRemaining,
    };
  }, [state.sheets, state.itemConfigs, state.members, selectedYear]);

  const handleExportMonthlyTotalsCsv = () => {
    const csvEscape = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const header = [
      'Bulan',
      'Jumlah Lembar',
      'Total Penjualan Item (Rp)',
      'Bayar Masuk (Rp)',
      'Service (Rp)',
      'Belanja (Rp)',
      'Total Pendapatan Bersih (Rp)',
      'Bayar Cash (Rp)',
      'Bayar QRIS (Rp)',
      'Sisa Terakhir (Rp)',
      'Catatan Service',
      'Catatan Belanja',
      'Keterangan',
    ];
    const lines = [header.join(',')];

    for (const m of monthlyPivot.months) {
      const svcText = m.sheetNotes
        .flatMap((sn) => sn.serviceNotes.map((line) => `[Hal.${sn.pageNumber}] ${line}`))
        .join(' | ');
      const bljText = m.sheetNotes
        .flatMap((sn) => sn.belanjaNotes.map((line) => `[Hal.${sn.pageNumber}] ${line}`))
        .join(' | ');
      const ketText = m.sheetNotes
        .flatMap((sn) => sn.keteranganNotes.map((line) => `[Hal.${sn.pageNumber}] ${line}`))
        .join(' | ');

      lines.push(
        [
          m.monthName,
          m.sheetCount,
          m.totalSales,
          m.totalPaid,
          m.totalService,
          m.totalBelanja,
          m.netIncome,
          m.totalCash,
          m.totalQris,
          m.latestRemaining,
          csvEscape(svcText),
          csvEscape(bljText),
          csvEscape(ketText),
        ].join(',')
      );
    }

    lines.push(
      [
        `Total ${selectedYear}`,
        monthlyPivot.totalSheetsInYear,
        monthlyPivot.grandTotalSales,
        monthlyPivot.yearTotalPaid,
        monthlyPivot.yearTotalService,
        monthlyPivot.yearTotalBelanja,
        monthlyPivot.yearNetIncome,
        monthlyPivot.yearTotalCash,
        monthlyPivot.yearTotalQris,
        monthlyPivot.latestYearRemaining,
        '""',
        '""',
        '""',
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
          parsed.sheets.length === 0 ||
          !Array.isArray(parsed.itemConfigs) ||
          parsed.itemConfigs.length === 0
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
    reader.onerror = () => {
      setImportFeedback({
        type: 'error',
        message: 'File cadangan tidak dapat dibaca.',
      });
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

    const notes = summarizeSheetNotes(sheet, state.members);
    const netIncome = paid - notes.serviceTotal - notes.belanjaTotal;

    return {
      awal,
      additions,
      total,
      paid,
      cashTotal,
      qrisTotal,
      remaining,
      qtyByCode,
      serviceTotal: notes.serviceTotal,
      belanjaTotal: notes.belanjaTotal,
      netIncome,
      notes,
    };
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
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
              ? 'bg-blue-50 border-blue-200 text-blue-800'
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
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Service & Belanja</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Pendapatan</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Sisa Akhir</th>
                <th className="py-2.5 px-4 text-center">Catatan & Keterangan</th>
                <th className="py-2.5 px-4 text-center border-l border-slate-200">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {state.sheets.map((sheet) => {
                const s = summarizeSheet(sheet, state.itemConfigs);
                const itemSummary = state.itemConfigs
                  .filter((c) => s.qtyByCode[c.code] > 0)
                  .map((c) => `${c.code}: ${s.qtyByCode[c.code]}`)
                  .join(' · ');
                const totalExpenses = s.serviceTotal + s.belanjaTotal;
                const totalNotesCount =
                  s.notes.serviceNotes.length +
                  s.notes.belanjaNotes.length +
                  s.notes.keteranganNotes.length;

                return (
                  <tr key={sheet.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 text-center border-r border-slate-200">
                      <button
                        type="button"
                        onClick={() => onSelectSheet(sheet.id)}
                        className="text-center hover:text-blue-700 transition-colors cursor-pointer"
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
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums font-medium text-blue-700 border-r border-slate-200">
                      <div>{formatRupiah(s.paid)}</div>
                      {s.paid > 0 && (
                        <div className="text-[10px] font-normal text-slate-400">
                          C:{formatRupiah(s.cashTotal)} · Q:{formatRupiah(s.qrisTotal)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums border-r border-slate-200">
                      {totalExpenses > 0 ? (
                        <div>
                          <div className="font-medium text-red-600">
                            -{formatRupiah(totalExpenses)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            S:{formatRupiah(s.serviceTotal)} · B:{formatRupiah(s.belanjaTotal)}
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td
                      className={`py-3 px-4 text-center font-mono text-[13px] tabular-nums font-semibold border-r border-slate-200 ${
                        s.netIncome < 0 ? 'text-red-600' : 'text-blue-800'
                      }`}
                    >
                      {s.netIncome < 0
                        ? `-${formatRupiah(Math.abs(s.netIncome))}`
                        : formatRupiah(s.netIncome)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-[13px] tabular-nums text-red-600 font-medium border-r border-slate-200">
                      {formatRupiah(s.remaining)}
                    </td>
                    <td className="py-3 px-3 text-center text-xs text-slate-600 border-r border-slate-200 max-w-[240px]">
                      {totalNotesCount === 0 ? (
                        <span className="text-slate-300">-</span>
                      ) : (
                        <div className="space-y-0.5 text-[11px] leading-snug">
                          {s.notes.serviceNotes.length > 0 && (
                            <div className="truncate text-red-700" title={s.notes.serviceNotes.join('\n')}>
                              <strong>Svc:</strong> {s.notes.serviceNotes.join(' · ')}
                            </div>
                          )}
                          {s.notes.belanjaNotes.length > 0 && (
                            <div className="truncate text-red-700" title={s.notes.belanjaNotes.join('\n')}>
                              <strong>Blj:</strong> {s.notes.belanjaNotes.join(' · ')}
                            </div>
                          )}
                          {s.notes.keteranganNotes.length > 0 && (
                            <div className="truncate text-blue-800" title={s.notes.keteranganNotes.join('\n')}>
                              <strong>Ket:</strong> {s.notes.keteranganNotes.join(' · ')}
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onExportCsv(sheet)}
                          className="text-xs font-medium text-slate-700 hover:text-blue-700 px-2 py-1 rounded hover:bg-blue-50 transition-colors cursor-pointer whitespace-nowrap"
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
            <div className="text-xs font-medium text-slate-500">Total Pendapatan ({selectedYear})</div>
            <div
              className={`mt-1.5 text-xl font-semibold font-mono tabular-nums ${
                monthlyPivot.yearNetIncome < 0 ? 'text-red-600' : 'text-blue-700'
              }`}
            >
              {monthlyPivot.yearNetIncome < 0
                ? `-Rp ${formatRupiah(Math.abs(monthlyPivot.yearNetIncome))}`
                : `Rp ${formatRupiah(monthlyPivot.yearNetIncome)}`}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
              {monthlyPivot.yearTotalService > 0 || monthlyPivot.yearTotalBelanja > 0
                ? `Masuk ${formatRupiah(monthlyPivot.yearTotalPaid)} - Svc ${formatRupiah(
                    monthlyPivot.yearTotalService
                  )} - Blj ${formatRupiah(monthlyPivot.yearTotalBelanja)}`
                : 'Otomatis dikurangi catatan service & belanja'}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Cash vs QRIS ({selectedYear})</div>
            <div className="mt-1.5 text-base font-semibold text-blue-700 font-mono tabular-nums">
              Cash: Rp {formatRupiah(monthlyPivot.yearTotalCash)}
            </div>
            <div className="mt-1 text-xs text-red-600 font-mono tabular-nums">
              QRIS: Rp {formatRupiah(monthlyPivot.yearTotalQris)}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">Sisa Halaman Terakhir</div>
            <div className="mt-1.5 text-xl font-semibold text-red-600 font-mono tabular-nums">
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
            <table className="w-full border-collapse text-center min-w-[980px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4 w-40 text-center border-r border-slate-200 sticky left-0 bg-slate-50 z-10">
                    Bulan
                  </th>
                  <th className="py-2.5 px-3 w-20 text-center border-r border-slate-200">
                    Lembar
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200">
                    Penjualan (S–C)
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200">
                    Bayar Masuk
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200 text-red-700">
                    Service
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200 text-red-700">
                    Belanja
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200 text-blue-800">
                    Total Pendapatan
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200">
                    Cash
                  </th>
                  <th className="py-2.5 px-3 text-center border-r border-slate-200">
                    QRIS
                  </th>
                  <th
                    className="py-2.5 px-3 text-center"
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
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalSales > 0 ? (
                          <span className="font-medium text-slate-900">
                            {formatRupiah(m.totalSales)}
                          </span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalPaid > 0 ? (
                          <span className="text-slate-800">{formatRupiah(m.totalPaid)}</span>
                        ) : (
                          <span className="text-slate-300 font-normal">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalService > 0 ? (
                          <span className="text-red-600">-{formatRupiah(m.totalService)}</span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalBelanja > 0 ? (
                          <span className="text-red-600">-{formatRupiah(m.totalBelanja)}</span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums font-semibold border-r border-slate-100">
                        {hasSheets && (m.totalPaid > 0 || m.totalService > 0 || m.totalBelanja > 0) ? (
                          <span className={m.netIncome < 0 ? 'text-red-600' : 'text-blue-700'}>
                            {m.netIncome < 0
                              ? `-${formatRupiah(Math.abs(m.netIncome))}`
                              : formatRupiah(m.netIncome)}
                          </span>
                        ) : (
                          <span className="text-slate-300 font-normal">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalCash > 0 ? (
                          formatRupiah(m.totalCash)
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums border-r border-slate-100">
                        {m.totalQris > 0 ? (
                          <span className="text-red-600">{formatRupiah(m.totalQris)}</span>
                        ) : (
                          <span className="text-slate-300">-</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono text-[13px] tabular-nums">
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
                  <td className="py-2.5 px-3 text-center border-r border-slate-200">
                    Rp {formatRupiah(monthlyPivot.grandTotalSales)}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200 text-slate-900">
                    Rp {formatRupiah(monthlyPivot.yearTotalPaid)}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                    {monthlyPivot.yearTotalService > 0
                      ? `-Rp ${formatRupiah(monthlyPivot.yearTotalService)}`
                      : 'Rp 0'}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                    {monthlyPivot.yearTotalBelanja > 0
                      ? `-Rp ${formatRupiah(monthlyPivot.yearTotalBelanja)}`
                      : 'Rp 0'}
                  </td>
                  <td
                    className={`py-2.5 px-3 text-center border-r border-slate-200 ${
                      monthlyPivot.yearNetIncome < 0 ? 'text-red-600' : 'text-blue-700'
                    }`}
                  >
                    {monthlyPivot.yearNetIncome < 0
                      ? `-Rp ${formatRupiah(Math.abs(monthlyPivot.yearNetIncome))}`
                      : `Rp ${formatRupiah(monthlyPivot.yearNetIncome)}`}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200">
                    Rp {formatRupiah(monthlyPivot.yearTotalCash)}
                  </td>
                  <td className="py-2.5 px-3 text-center border-r border-slate-200 text-red-600">
                    Rp {formatRupiah(monthlyPivot.yearTotalQris)}
                  </td>
                  <td className="py-2.5 px-3 text-center text-red-700">
                    Rp {formatRupiah(monthlyPivot.latestYearRemaining)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Monthly Notes Breakdown: Service, Belanja & Keterangan */}
        {(() => {
          const monthsWithNotes = monthlyPivot.months.filter((m) => m.sheetNotes.length > 0);
          const visibleNoteMonths =
            selectedNotesMonth === 'all'
              ? monthsWithNotes
              : monthsWithNotes.filter((m) => m.monthIndex === selectedNotesMonth);

          const filteredServiceTotal = visibleNoteMonths.reduce(
            (sum, m) => sum + m.totalService,
            0
          );
          const filteredBelanjaTotal = visibleNoteMonths.reduce(
            (sum, m) => sum + m.totalBelanja,
            0
          );

          return (
            <div className="bg-white border border-slate-200 border-t-2 border-t-red-600 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    Catatan Bulanan: Service, Belanja &amp; Keterangan ({selectedYear})
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Otomatis mengumpulkan seluruh catatan tabel &amp; catatan halaman serta mengurangi total pendapatan jika terdapat nominal service/belanja.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                    <span className="font-medium text-slate-500">Bulan</span>
                    <select
                      value={selectedNotesMonth}
                      onChange={(e) => {
                        const v = e.target.value;
                        setSelectedNotesMonth(v === 'all' ? 'all' : Number(v));
                      }}
                      className="font-medium text-slate-900 bg-transparent focus:outline-none cursor-pointer"
                    >
                      <option value="all">Semua Bulan</option>
                      {MONTH_NAMES.map((name, idx) => (
                        <option key={name} value={idx}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>

              {(filteredServiceTotal > 0 || filteredBelanjaTotal > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
                  <div>
                    <div className="text-slate-500">Total Potongan Service</div>
                    <div className="mt-0.5 font-mono font-semibold text-red-600 tabular-nums text-sm">
                      -Rp {formatRupiah(filteredServiceTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Total Potongan Belanja</div>
                    <div className="mt-0.5 font-mono font-semibold text-red-600 tabular-nums text-sm">
                      -Rp {formatRupiah(filteredBelanjaTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Total Pengurangan Pendapatan</div>
                    <div className="mt-0.5 font-mono font-semibold text-red-700 tabular-nums text-sm">
                      -Rp {formatRupiah(filteredServiceTotal + filteredBelanjaTotal)}
                    </div>
                  </div>
                </div>
              )}

              {visibleNoteMonths.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  Belum ada catatan service, belanja, atau keterangan pada periode yang dipilih.
                </div>
              ) : (
                <div className="space-y-4">
                  {visibleNoteMonths.map((m) => (
                    <div
                      key={`notes-${m.monthIndex}`}
                      className="border border-slate-200 rounded-xl overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-blue-50/70 border-b border-blue-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="font-semibold text-blue-900">
                          {m.monthName} {selectedYear} · {m.sheetNotes.length} lembar bercatatan
                        </div>
                        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                          {m.totalService > 0 && (
                            <span className="text-red-600">
                              Service: -Rp {formatRupiah(m.totalService)}
                            </span>
                          )}
                          {m.totalBelanja > 0 && (
                            <span className="text-red-600">
                              Belanja: -Rp {formatRupiah(m.totalBelanja)}
                            </span>
                          )}
                          <span
                            className={`font-semibold ${
                              m.netIncome < 0 ? 'text-red-700' : 'text-blue-800'
                            }`}
                          >
                            Pendapatan: {m.netIncome < 0 ? '-' : ''}Rp{' '}
                            {formatRupiah(Math.abs(m.netIncome))}
                          </span>
                        </div>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {m.sheetNotes.map((sn) => (
                          <div key={sn.sheetId} className="p-3.5 space-y-2.5 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSheet(sn.sheetId)}
                                className="font-semibold text-blue-700 hover:underline cursor-pointer"
                              >
                                {formatDateIndo(sn.date)} · Hal. {sn.pageNumber}
                              </button>
                              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
                                <span className="text-slate-600">
                                  Bayar: Rp {formatRupiah(sn.paid)}
                                </span>
                                {sn.serviceTotal > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                    Svc -Rp {formatRupiah(sn.serviceTotal)}
                                  </span>
                                )}
                                {sn.belanjaTotal > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                    Blj -Rp {formatRupiah(sn.belanjaTotal)}
                                  </span>
                                )}
                                <span
                                  className={`px-1.5 py-0.5 rounded border font-semibold ${
                                    sn.netIncome < 0
                                      ? 'bg-red-50 text-red-700 border-red-200'
                                      : 'bg-blue-50 text-blue-800 border-blue-200'
                                  }`}
                                >
                                  Bersih: {sn.netIncome < 0 ? '-' : ''}Rp{' '}
                                  {formatRupiah(Math.abs(sn.netIncome))}
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                              <div className="p-2.5 rounded-lg bg-red-50/40 border border-red-100 space-y-1">
                                <div className="text-[11px] font-semibold text-red-800">
                                  Service
                                </div>
                                {sn.serviceNotes.length > 0 ? (
                                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-700 text-left">
                                    {sn.serviceNotes.map((line, i) => (
                                      <li key={i} className="break-words">
                                        • {line}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className="text-[11px] text-slate-400">-</div>
                                )}
                              </div>

                              <div className="p-2.5 rounded-lg bg-red-50/40 border border-red-100 space-y-1">
                                <div className="text-[11px] font-semibold text-red-800">
                                  Belanja
                                </div>
                                {sn.belanjaNotes.length > 0 ? (
                                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-700 text-left">
                                    {sn.belanjaNotes.map((line, i) => (
                                      <li key={i} className="break-words">
                                        • {line}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className="text-[11px] text-slate-400">-</div>
                                )}
                              </div>

                              <div className="p-2.5 rounded-lg bg-blue-50/40 border border-blue-100 space-y-1">
                                <div className="text-[11px] font-semibold text-blue-800">
                                  Keterangan
                                </div>
                                {sn.keteranganNotes.length > 0 ? (
                                  <ul className="space-y-0.5 font-mono text-[11px] text-slate-700 text-left">
                                    {sn.keteranganNotes.map((line, i) => (
                                      <li key={i} className="break-words">
                                        • {line}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className="text-[11px] text-slate-400">-</div>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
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
                            <span className="text-blue-700">
                              Rp {formatRupiah(m.totalSales)}
                            </span>
                          ) : (
                            <span className="text-slate-300 font-normal">-</span>
                          )
                        ) : m.totalQty > 0 ? (
                          <span className="text-red-600">{m.totalQty}</span>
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
                  <td
                    className={`py-2.5 px-4 text-center ${
                      pivotMetric === 'sales' ? 'text-blue-800' : 'text-red-700'
                    }`}
                  >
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
