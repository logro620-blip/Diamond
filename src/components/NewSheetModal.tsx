import React, { useState } from 'react';
import { X } from 'lucide-react';
import { LedgerSheet } from '../types/ledger';
import { formatDateIndo } from '../data/initialData';

interface NewSheetModalProps {
  isOpen: boolean;
  onClose: () => void;
  previousSheet: LedgerSheet | undefined;
  latestSheetDate?: string;
  existingDates?: string[];
  nextPageNumber: number;
  onCreateSheet: (options: {
    date: string;
    pageNumber: number;
    carryForwardBalances: boolean;
    rowCount: number;
  }) => void;
}

export const NewSheetModal: React.FC<NewSheetModalProps> = ({
  isOpen,
  onClose,
  previousSheet,
  latestSheetDate,
  existingDates = [],
  nextPageNumber,
  onCreateSheet,
}) => {
  const getLocalDateStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const todayStr = getLocalDateStr(new Date());
  const [date, setDate] = useState<string>(() => {
    const anchorDate =
      latestSheetDate && previousSheet?.date
        ? latestSheetDate > previousSheet.date
          ? latestSheetDate
          : previousSheet.date
        : previousSheet?.date || latestSheetDate || '';
    if (anchorDate) {
      const d = new Date(anchorDate + 'T00:00:00');
      d.setDate(d.getDate() + 1);
      return getLocalDateStr(d);
    }
    return todayStr;
  });
  const [pageNumber, setPageNumber] = useState<number>(nextPageNumber);
  const [carryForwardBalances, setCarryForwardBalances] = useState<boolean>(
    Boolean(previousSheet)
  );
  const [rowCount, setRowCount] = useState<number>(
    previousSheet ? Math.max(1, previousSheet.rows.length) : 27
  );

  if (!isOpen) return null;

  const dateAlreadyExists = existingDates.includes(date);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateSheet({
      date,
      pageNumber: Math.max(1, pageNumber),
      carryForwardBalances,
      rowCount: Math.max(1, rowCount),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-sheet-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id="new-sheet-title" className="text-base font-semibold text-slate-900">
            Buat Buku Kas Harian Baru
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="sheet-date"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Tanggal Lembar
              </label>
              <input
                id="sheet-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 text-sm text-center border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 font-mono"
              />
            </div>

            <div>
              <label
                htmlFor="sheet-page"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Nomor Halaman
              </label>
              <input
                id="sheet-page"
                type="number"
                min={1}
                required
                value={pageNumber}
                onChange={(e) => setPageNumber(parseInt(e.target.value, 10) || 1)}
                className="w-full px-3 py-2 text-sm text-center border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 font-mono tabular-nums"
              />
            </div>
          </div>

          {dateAlreadyExists && (
            <div className="px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
              Lembar untuk tanggal <strong>{formatDateIndo(date)}</strong> sudah ada. Membuat lembar ini akan menambah halaman baru pada tanggal tersebut.
            </div>
          )}

          {previousSheet && (
            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer hover:bg-slate-50 transition-colors">
              <input
                type="checkbox"
                checked={carryForwardBalances}
                onChange={(e) => setCarryForwardBalances(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              <div className="text-sm">
                <div className="font-medium text-slate-900">
                  Tarik Sisa Saldo Sebelumnya
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Otomatis memindahkan kolom Sisa Akhir dari Hal. {previousSheet.pageNumber} (
                  {formatDateIndo(previousSheet.date)}) ke kolom Sisa lembar baru ini.
                </div>
              </div>
            </label>
          )}

          {!carryForwardBalances && (
            <div>
              <label
                htmlFor="sheet-rows"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Jumlah Baris Awal
              </label>
              <input
                id="sheet-rows"
                type="number"
                min={1}
                max={200}
                value={rowCount}
                onChange={(e) => setRowCount(parseInt(e.target.value, 10) || 27)}
                className="w-full px-3 py-2 text-sm text-center border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 font-mono tabular-nums"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
            >
              Buat Lembar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
