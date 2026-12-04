import React, { useMemo, useState } from 'react';
import { Banknote, Check, QrCode, Trash2, Upload } from 'lucide-react';
import {
  ItemCodeConfig,
  LedgerRow,
  LedgerSheet,
  MemberProfile,
  PaymentMethod,
  QrisConfig,
} from '../types/ledger';
import {
  calculateRowRemaining,
  calculateRowTotal,
  formatDateIndo,
  formatNominalInput,
  formatRupiah,
} from '../data/initialData';

interface PaymentMenuViewProps {
  activeSheet: LedgerSheet;
  itemConfigs: ItemCodeConfig[];
  members: MemberProfile[];
  qrisConfig: QrisConfig;
  onUpdateRow: (rowNo: number, updater: (prev: LedgerRow) => LedgerRow) => void;
  onUpdateQrisConfig: (updates: Partial<QrisConfig>) => void;
}

function parseAmount(raw: string): number {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return 0;
  if (cleaned.endsWith('rb') || cleaned.endsWith('k')) {
    const num = parseInt(cleaned.replace(/(rb|k)$/i, '').replace(/[^\d]/g, ''), 10);
    return isNaN(num) ? 0 : num * 1000;
  }
  const num = parseInt(cleaned.replace(/[^\d]/g, ''), 10);
  return isNaN(num) ? 0 : num;
}

export const PaymentMenuView: React.FC<PaymentMenuViewProps> = ({
  activeSheet,
  itemConfigs,
  members,
  qrisConfig,
  onUpdateRow,
  onUpdateQrisConfig,
}) => {
  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.rowNo, m])),
    [members]
  );

  // Default to first row with unpaid balance, or row 1
  const defaultRowNo = useMemo(() => {
    const unpaid = activeSheet.rows.find(
      (r) => calculateRowRemaining(r, itemConfigs) > 0
    );
    return unpaid ? unpaid.rowNo : activeSheet.rows[0]?.rowNo ?? 1;
  }, [activeSheet.rows, itemConfigs]);

  const [selectedRowNo, setSelectedRowNo] = useState<number>(defaultRowNo);
  const [method, setMethod] = useState<PaymentMethod>('qris');
  const [amountInput, setAmountInput] = useState<string>('');
  const [cashTenderedInput, setCashTenderedInput] = useState<string>('');
  const [paymentMode, setPaymentMode] = useState<'add' | 'set'>('add');
  const [noteInput, setNoteInput] = useState<string>('');
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectedRow =
    activeSheet.rows.find((r) => r.rowNo === selectedRowNo) ??
    activeSheet.rows[0];

  const selectedTotal = selectedRow
    ? calculateRowTotal(selectedRow, itemConfigs)
    : 0;
  const selectedPaid = selectedRow?.bayar ?? 0;
  const selectedRemaining = selectedRow
    ? calculateRowRemaining(selectedRow, itemConfigs)
    : 0;

  const parsedAmount = parseAmount(amountInput);
  const parsedCashTendered = parseAmount(cashTenderedInput);
  const cashChange =
    method === 'cash' && parsedCashTendered > 0
      ? parsedCashTendered - parsedAmount
      : 0;

  // Compute active sheet Cash & QRIS totals
  const paymentSummary = useMemo(() => {
    let cashTotal = 0;
    let qrisTotal = 0;
    let cashCount = 0;
    let qrisCount = 0;
    const paidRows: Array<{
      row: LedgerRow;
      total: number;
      remaining: number;
      method: PaymentMethod;
    }> = [];

    for (const row of activeSheet.rows) {
      if (row.bayar > 0) {
        const m = row.paymentMethod ?? 'cash';
        if (m === 'qris') {
          qrisTotal += row.bayar;
          qrisCount += 1;
        } else {
          cashTotal += row.bayar;
          cashCount += 1;
        }
        paidRows.push({
          row,
          total: calculateRowTotal(row, itemConfigs),
          remaining: calculateRowRemaining(row, itemConfigs),
          method: m,
        });
      }
    }

    return {
      cashTotal,
      qrisTotal,
      cashCount,
      qrisCount,
      totalCollected: cashTotal + qrisTotal,
      paidRows,
    };
  }, [activeSheet.rows, itemConfigs]);

  const handleSelectRow = (rowNo: number) => {
    setSelectedRowNo(rowNo);
    setFeedback(null);
    const target = activeSheet.rows.find((r) => r.rowNo === rowNo);
    if (target) {
      const rem = calculateRowRemaining(target, itemConfigs);
      setAmountInput(rem > 0 ? formatRupiah(rem) : '');
    }
  };

  const handleConfirmPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRow || parsedAmount <= 0) return;

    const nextBayar =
      paymentMode === 'add' ? selectedRow.bayar + parsedAmount : parsedAmount;

    onUpdateRow(selectedRow.rowNo, (prev) => {
      const notePrefix = noteInput.trim();
      const updatedNote = notePrefix
        ? prev.catatan
          ? `${prev.catatan} · ${notePrefix}`
          : notePrefix
        : prev.catatan;
      return {
        ...prev,
        bayar: nextBayar,
        paymentMethod: method,
        catatan: updatedNote,
      };
    });

    const memberName = memberMap.get(selectedRow.rowNo)?.name;
    const label = memberName
      ? `#${selectedRow.rowNo} (${memberName})`
      : `Baris #${selectedRow.rowNo}`;
    setFeedback(
      `Pembayaran ${method === 'qris' ? 'QRIS' : 'Cash'} sebesar Rp ${formatRupiah(
        parsedAmount
      )} untuk ${label} berhasil dicatat.`
    );
    setAmountInput('');
    setCashTenderedInput('');
    setNoteInput('');
  };

  const handleQrisImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = String(reader.result);
      if (rawDataUrl.length <= 280000) {
        onUpdateQrisConfig({ qrImageDataUrl: rawDataUrl });
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          onUpdateQrisConfig({ qrImageDataUrl: rawDataUrl.slice(0, 340000) });
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let compressed = canvas.toDataURL('image/jpeg', 0.82);
        if (compressed.length > 340000) {
          compressed = canvas.toDataURL('image/jpeg', 0.6);
        }
        onUpdateQrisConfig({ qrImageDataUrl: compressed });
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  // Deterministic preview matrix for placeholder QR when no image uploaded
  const qrPattern = useMemo(() => {
    const size = 11;
    const cells: boolean[] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const isTopLeft = r < 3 && c < 3;
        const isTopRight = r < 3 && c >= size - 3;
        const isBottomLeft = r >= size - 3 && c < 3;
        if (isTopLeft || isTopRight || isBottomLeft) {
          cells.push(true);
        } else {
          cells.push((r * 7 + c * 13 + selectedRowNo) % 3 === 0);
        }
      }
    }
    return { size, cells };
  }, [selectedRowNo]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">
          Menu Pembayaran QRIS & Cash
        </h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Catat pembayaran tunai atau QRIS untuk {formatDateIndo(activeSheet.date)} (Hal.{' '}
          {activeSheet.pageNumber}) dengan pemisahan kas otomatis.
        </p>
      </div>

      {/* Summary Strip for Cash vs QRIS */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-center">
        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Pembayaran Cash (Tunai)</div>
          <div className="mt-1.5 text-xl font-semibold text-blue-700 font-mono tabular-nums">
            Rp {formatRupiah(paymentSummary.cashTotal)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {paymentSummary.cashCount} transaksi tunai
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Pembayaran QRIS</div>
          <div className="mt-1.5 text-xl font-semibold text-red-600 font-mono tabular-nums">
            Rp {formatRupiah(paymentSummary.qrisTotal)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {paymentSummary.qrisCount} transaksi non-tunai
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">Total Masuk Hari Ini</div>
          <div className="mt-1.5 text-xl font-semibold text-slate-900 font-mono tabular-nums">
            Rp {formatRupiah(paymentSummary.totalCollected)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {paymentSummary.paidRows.length} baris sudah membayar
          </div>
        </div>
      </div>

      {/* Main 2-column Payment Terminal + QRIS Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Payment Entry Form */}
        <form
          onSubmit={handleConfirmPayment}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-5 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Catat Pembayaran Baru
              </h3>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPaymentMode('add')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    paymentMode === 'add'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tambah Bayar
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMode('set')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    paymentMode === 'set'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Ganti Total Bayar
                </button>
              </div>
            </div>

            {feedback && (
              <div className="flex items-center gap-2 px-3.5 py-2.5 text-xs sm:text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-lg">
                <Check className="w-4 h-4 shrink-0 text-blue-700" />
                <span>{feedback}</span>
              </div>
            )}

            {/* Row / Customer selector */}
            <div>
              <label
                htmlFor="pay-row-select"
                className="block text-xs font-medium text-slate-600 mb-1.5"
              >
                Pilih Nomor Baris / Pelanggan
              </label>
              <select
                id="pay-row-select"
                value={selectedRow?.rowNo ?? selectedRowNo}
                onChange={(e) => handleSelectRow(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm text-center bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 font-mono"
              >
                {activeSheet.rows.map((r) => {
                  const name = memberMap.get(r.rowNo)?.name;
                  const total = calculateRowTotal(r, itemConfigs);
                  const rem = calculateRowRemaining(r, itemConfigs);
                  const labelParts = [`No. ${r.rowNo}`];
                  if (name) labelParts.push(name);
                  if (total > 0) {
                    labelParts.push(
                      rem > 0
                        ? `Sisa Rp ${formatRupiah(rem)}`
                        : 'Lunas'
                    );
                  } else {
                    labelParts.push('Kosong');
                  }
                  return (
                    <option key={r.rowNo} value={r.rowNo}>
                      {labelParts.join(' · ')}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Selected Row Balance Bar */}
            <div className="grid grid-cols-3 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-center">
              <div>
                <div className="text-slate-500">Total Tagihan</div>
                <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums text-sm">
                  Rp {formatRupiah(selectedTotal)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Sudah Dibayar</div>
                <div className="mt-0.5 font-mono font-semibold text-blue-700 tabular-nums text-sm">
                  Rp {formatRupiah(selectedPaid)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Sisa Tagihan</div>
                <div className="mt-0.5 font-mono font-semibold text-red-600 tabular-nums text-sm">
                  Rp {formatRupiah(selectedRemaining)}
                </div>
              </div>
            </div>

            {/* Method Selection: Cash vs QRIS */}
            <div>
              <div className="block text-xs font-medium text-slate-600 mb-1.5">
                Metode Pembayaran
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setMethod('cash')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                    method === 'cash'
                      ? 'bg-blue-50 border-blue-600 text-blue-800'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Banknote className="w-4 h-4" />
                  Cash (Tunai)
                </button>
                <button
                  type="button"
                  onClick={() => setMethod('qris')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                    method === 'qris'
                      ? 'bg-red-50 border-red-600 text-red-700'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <QrCode className="w-4 h-4" />
                  QRIS
                </button>
              </div>
            </div>

            {/* Payment Amount + Quick Chips */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="pay-amount"
                  className="text-xs font-medium text-slate-600"
                >
                  Nominal Pembayaran (Rp)
                </label>
                {selectedRemaining > 0 && (
                  <button
                    type="button"
                    onClick={() => setAmountInput(formatRupiah(selectedRemaining))}
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    Isi Sisa (Rp {formatRupiah(selectedRemaining)})
                  </button>
                )}
              </div>
              <input
                id="pay-amount"
                type="text"
                inputMode="numeric"
                value={amountInput}
                onChange={(e) => setAmountInput(formatNominalInput(e.target.value).formatted)}
                placeholder="Contoh: 150.000 atau 150rb"
                className="w-full px-3 py-2 text-base text-center font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <div className="flex flex-wrap gap-2 mt-2">
                {[20000, 50000, 100000, 150000, 200000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAmountInput(formatRupiah(preset))}
                    className="px-2.5 py-1 text-xs font-mono tabular-nums text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors cursor-pointer"
                  >
                    {formatRupiah(preset)}
                  </button>
                ))}
              </div>
            </div>

            {/* Cash-specific Change Calculator */}
            {method === 'cash' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label
                    htmlFor="cash-tendered"
                    className="block text-xs font-medium text-slate-600 mb-1.5"
                  >
                    Uang Diterima (Opsional)
                  </label>
                  <input
                    id="cash-tendered"
                    type="text"
                    inputMode="numeric"
                    value={cashTenderedInput}
                    onChange={(e) =>
                      setCashTenderedInput(formatNominalInput(e.target.value).formatted)
                    }
                    placeholder="Mis. 200.000"
                    className="w-full px-3 py-2 text-sm text-center font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-center">
                    <div className="text-[11px] text-slate-500">Kembalian</div>
                    <div
                      className={`text-sm font-mono font-semibold tabular-nums ${
                        cashChange < 0 ? 'text-red-600' : 'text-slate-900'
                      }`}
                    >
                      {parsedCashTendered > 0
                        ? cashChange < 0
                          ? `Kurang Rp ${formatRupiah(Math.abs(cashChange))}`
                          : `Rp ${formatRupiah(cashChange)}`
                        : '-'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Optional Note */}
            <div>
              <label
                htmlFor="pay-note"
                className="block text-xs font-medium text-slate-600 mb-1.5"
              >
                Catatan Tambahan (Opsional)
              </label>
              <input
                id="pay-note"
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Mis. Lunas via QRIS BCA / Tunai titipan"
                className="w-full px-3 py-2 text-sm text-center border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={parsedAmount <= 0}
              className={`w-full py-2.5 px-4 text-sm font-medium text-white disabled:bg-slate-200 disabled:text-slate-400 rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed ${
                method === 'qris'
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-blue-700 hover:bg-blue-800'
              }`}
            >
              {method === 'qris'
                ? `Konfirmasi Pembayaran QRIS${
                    parsedAmount > 0 ? ` · Rp ${formatRupiah(parsedAmount)}` : ''
                  }`
                : `Catat Pembayaran Cash${
                    parsedAmount > 0 ? ` · Rp ${formatRupiah(parsedAmount)}` : ''
                  }`}
            </button>
          </div>
        </form>

        {/* Right: QRIS Merchant Display & Configuration */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Tampilan QRIS Toko
              </h3>
              <span className="text-xs font-mono text-slate-500">
                {method === 'qris' ? 'Aktif untuk scan' : 'Mode tunai dipilih'}
              </span>
            </div>

            <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70 flex flex-col items-center text-center space-y-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {qrisConfig.merchantName || 'Buku Harian'}
                </div>
                {qrisConfig.nmid && (
                  <div className="text-xs font-mono text-slate-500 mt-0.5">
                    NMID: {qrisConfig.nmid}
                  </div>
                )}
              </div>

              {qrisConfig.qrImageDataUrl ? (
                <div className="relative bg-white p-2.5 border border-slate-200 rounded-lg">
                  <img
                    src={qrisConfig.qrImageDataUrl}
                    alt="Kode QRIS Toko"
                    className="w-44 h-44 object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
              ) : (
                <div className="bg-white p-3.5 border border-slate-200 rounded-lg flex flex-col items-center">
                  <div
                    className="grid gap-1"
                    style={{
                      gridTemplateColumns: `repeat(${qrPattern.size}, minmax(0, 1fr))`,
                    }}
                    aria-label="Pratinjau QRIS"
                  >
                    {qrPattern.cells.map((filled, idx) => (
                      <div
                        key={idx}
                        className={`w-3 h-3 rounded-[1px] ${
                          filled ? 'bg-slate-900' : 'bg-slate-100'
                        }`}
                      />
                    ))}
                  </div>
                  <div className="mt-2.5 text-[11px] text-slate-500 max-w-[180px]">
                    Pratinjau QRIS. Unggah gambar QRIS asli Anda di bawah.
                  </div>
                </div>
              )}

              <div className="w-full pt-2 border-t border-slate-200">
                <div className="text-xs text-slate-500">Nominal Tagihan</div>
                <div className="text-lg font-mono font-semibold text-red-600 tabular-nums">
                  Rp {formatRupiah(parsedAmount > 0 ? parsedAmount : selectedRemaining)}
                </div>
              </div>
            </div>
          </div>

          {/* Merchant QRIS settings */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-700">
              Pengaturan QRIS Toko
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={qrisConfig.merchantName}
                onChange={(e) =>
                  onUpdateQrisConfig({ merchantName: e.target.value })
                }
                placeholder="Nama Toko / Merchant"
                className="px-3 py-1.5 text-xs text-center bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                value={qrisConfig.nmid}
                onChange={(e) => onUpdateQrisConfig({ nmid: e.target.value })}
                placeholder="NMID (Opsional)"
                className="px-3 py-1.5 text-xs text-center font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                {qrisConfig.qrImageDataUrl ? 'Ganti Gambar QRIS' : 'Unggah Gambar QRIS'}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleQrisImageUpload}
                  className="hidden"
                />
              </label>

              {qrisConfig.qrImageDataUrl && (
                <button
                  type="button"
                  onClick={() => onUpdateQrisConfig({ qrImageDataUrl: undefined })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Gambar
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Paid Rows Breakdown for Active Sheet */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Daftar Pembayaran Tercatat (Hal. {activeSheet.pageNumber})
          </h3>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {paymentSummary.paidRows.length} transaksi
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 w-24 text-center border-r border-slate-200">No.</th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">Nama / Catatan</th>
                <th className="py-2.5 px-4 w-36 text-center border-r border-slate-200">
                  Total Tagihan
                </th>
                <th className="py-2.5 px-4 w-36 text-center border-r border-slate-200">
                  Dibayar
                </th>
                <th className="py-2.5 px-4 w-36 text-center border-r border-slate-200">
                  Sisa
                </th>
                <th className="py-2.5 px-4 w-40 text-center">Metode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {paymentSummary.paidRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-sm text-slate-500">
                    Belum ada pembayaran yang tercatat pada halaman ini.
                  </td>
                </tr>
              ) : (
                paymentSummary.paidRows.map(({ row, total, remaining, method: rowMethod }) => {
                  const memberName = memberMap.get(row.rowNo)?.name;
                  return (
                    <tr key={row.rowNo} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 text-center font-mono text-sm font-bold text-slate-900 tabular-nums border-r border-slate-200">
                        #{row.rowNo}
                      </td>
                      <td className="py-2.5 px-4 text-center text-slate-700 border-r border-slate-200">
                        <div className="font-medium text-slate-900">
                          {memberName || `Baris ${row.rowNo}`}
                        </div>
                        {row.catatan && (
                          <div className="text-xs text-slate-500">{row.catatan}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums text-slate-700 border-r border-slate-200">
                        {formatRupiah(total)}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums font-semibold text-blue-700 border-r border-slate-200">
                        {formatRupiah(row.bayar)}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono text-[13px] tabular-nums border-r border-slate-200">
                        {remaining === 0 ? (
                          <span className="font-sans text-xs font-semibold text-blue-700">
                            Lunas
                          </span>
                        ) : (
                          <span className="text-red-600 font-medium">
                            {formatRupiah(remaining)}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-4 text-center">
                        <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateRow(row.rowNo, (prev) => ({
                                ...prev,
                                paymentMethod: 'cash',
                              }))
                            }
                            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                              rowMethod === 'cash'
                                ? 'bg-white text-blue-700 shadow-2xs'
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
                            className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                              rowMethod === 'qris'
                                ? 'bg-white text-red-600 shadow-2xs'
                                : 'text-slate-500 hover:text-slate-900'
                            }`}
                          >
                            QRIS
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
