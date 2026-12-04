import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, MapPin, Navigation, Search, UserCheck, X } from 'lucide-react';
import {
  ConfirmedUserIdentity,
  GpsPresenceRecord,
  MemberProfile,
} from '../types/ledger';
import { isPresenceOnline } from '../hooks/useGpsPresence';

interface IdentityConfirmModalProps {
  isOpen: boolean;
  members: MemberProfile[];
  rowNumbers: number[];
  currentIdentity: ConfirmedUserIdentity | null;
  presenceByRow: Record<number, GpsPresenceRecord>;
  nowMs: number;
  allowCancel: boolean;
  onConfirm: (rowNo: number, name: string) => void;
  onClose?: () => void;
}

export const IdentityConfirmModal: React.FC<IdentityConfirmModalProps> = ({
  isOpen,
  members,
  rowNumbers,
  currentIdentity,
  presenceByRow,
  nowMs,
  allowCancel,
  onConfirm,
  onClose,
}) => {
  const memberMap = useMemo(() => {
    const map = new Map<number, MemberProfile>();
    for (const m of members) {
      map.set(m.rowNo, m);
    }
    return map;
  }, [members]);

  const availableRowNumbers = useMemo(() => {
    const set = new Set<number>(rowNumbers);
    for (const m of members) {
      set.add(m.rowNo);
    }
    if (set.size === 0) {
      for (let i = 1; i <= 27; i += 1) set.add(i);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [members, rowNumbers]);

  const [selectedRowNo, setSelectedRowNo] = useState<string>(() =>
    String(currentIdentity?.rowNo ?? availableRowNumbers[0] ?? 1)
  );
  const [nameInput, setNameInput] = useState<string>(() => {
    if (currentIdentity?.name) return currentIdentity.name;
    const defaultNo = availableRowNumbers[0] ?? 1;
    return memberMap.get(defaultNo)?.name ?? '';
  });
  const [quickFilter, setQuickFilter] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    const initialNo = currentIdentity?.rowNo ?? availableRowNumbers[0] ?? 1;
    setSelectedRowNo(String(initialNo));
    setNameInput(currentIdentity?.name || memberMap.get(initialNo)?.name || '');
    setQuickFilter('');
    setErrorMsg('');
  }, [isOpen, currentIdentity, availableRowNumbers, memberMap]);

  const parsedRowNo = parseInt(selectedRowNo, 10);
  const isValidRowNo =
    Number.isInteger(parsedRowNo) && parsedRowNo >= 1 && parsedRowNo <= 300;
  const targetPresence = isValidRowNo ? presenceByRow[parsedRowNo] : undefined;
  const targetOnline = isPresenceOnline(targetPresence, nowMs);

  const filteredChoices = useMemo(() => {
    const q = quickFilter.trim().toLowerCase();
    return availableRowNumbers.filter((num) => {
      if (!q) return true;
      const memberName = (memberMap.get(num)?.name ?? '').toLowerCase();
      return String(num).includes(q) || memberName.includes(q);
    });
  }, [availableRowNumbers, memberMap, quickFilter]);

  if (!isOpen) return null;

  const handlePickRow = (num: number) => {
    setSelectedRowNo(String(num));
    const knownName = memberMap.get(num)?.name?.trim() || '';
    if (knownName) {
      setNameInput(knownName);
    }
    setErrorMsg('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidRowNo) {
      setErrorMsg('Masukkan nomor urut yang valid (1 - 300).');
      return;
    }
    const cleanName = nameInput.trim();
    if (!cleanName) {
      setErrorMsg('Silakan isi atau konfirmasi nama Anda terlebih dahulu.');
      return;
    }
    onConfirm(parsedRowNo, cleanName);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-4"
      onClick={() => {
        if (allowCancel && onClose) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white border border-slate-200 border-t-4 border-t-blue-700 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center shrink-0">
              <Navigation className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 leading-tight">
                Konfirmasi Nama &amp; Nomor
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Konfirmasi identitas Anda terlebih dahulu. Setelah konfirmasi, GPS otomatis aktif untuk status online &amp; lokasi.
              </p>
            </div>
          </div>
          {allowCancel && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup konfirmasi identitas"
              className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Quick row picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="identity-quick-search"
                className="text-xs font-semibold text-slate-700"
              >
                Pilih Nomor Urut Anda
              </label>
              <div className="relative w-36">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="identity-quick-search"
                  type="text"
                  value={quickFilter}
                  onChange={(e) => setQuickFilter(e.target.value)}
                  placeholder="Cari no / nama"
                  className="w-full pl-7 pr-2 py-1 text-left text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 max-h-32 overflow-y-auto p-1.5 bg-slate-50 border border-slate-200 rounded-xl">
              {filteredChoices.slice(0, 60).map((num) => {
                const memberName = memberMap.get(num)?.name?.trim() || '';
                const rec = presenceByRow[num];
                const isOnline = isPresenceOnline(rec, nowMs);
                const isSelected = isValidRowNo && parsedRowNo === num;
                return (
                  <button
                    key={num}
                    type="button"
                    onClick={() => handlePickRow(num)}
                    title={memberName ? `No. ${num} · ${memberName}` : `No. ${num}`}
                    className={`px-1.5 py-1.5 rounded-lg border text-center transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-700 text-white border-blue-700 shadow-2xs'
                        : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300 hover:bg-blue-50/60'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-1 font-mono text-xs font-bold tabular-nums leading-none">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isOnline ? 'bg-emerald-500' : 'bg-red-500'
                        } ${isSelected ? 'ring-1 ring-white/80' : ''}`}
                      />
                      <span>{num}</span>
                    </div>
                    {memberName && (
                      <div
                        className={`text-[9px] truncate mt-0.5 ${
                          isSelected ? 'text-blue-100' : 'text-slate-500'
                        }`}
                      >
                        {memberName}
                      </div>
                    )}
                  </button>
                );
              })}
              {filteredChoices.length === 0 && (
                <div className="col-span-full py-2 text-center text-xs text-slate-400">
                  Nomor tidak ditemukan di daftar, ketik manual di bawah.
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-1 space-y-1">
              <label
                htmlFor="identity-row-no"
                className="block text-xs font-semibold text-slate-700"
              >
                Nomor
              </label>
              <input
                id="identity-row-no"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={selectedRowNo}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D+/g, '').slice(0, 3);
                  setSelectedRowNo(val);
                  if (val) {
                    const n = parseInt(val, 10);
                    if (Number.isInteger(n) && n >= 1 && n <= 300) {
                      const known = memberMap.get(n)?.name?.trim();
                      if (known) setNameInput(known);
                    }
                  }
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="1-300"
                className="w-full px-3 py-2 text-center font-mono text-sm font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none tabular-nums"
              />
            </div>

            <div className="col-span-2 space-y-1">
              <label
                htmlFor="identity-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Nama Anda
              </label>
              <input
                id="identity-name"
                type="text"
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Tulis nama Anda..."
                className="w-full px-3 py-2 text-left text-sm font-medium text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {isValidRowNo && (
            <div className="px-3 py-2 rounded-lg bg-blue-50/70 border border-blue-100 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span className="truncate">
                  Status No. <strong className="font-mono">{parsedRowNo}</strong> saat ini:
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 font-semibold shrink-0 ${
                  targetOnline ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    targetOnline ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                />
                {targetOnline
                  ? `Online (${targetPresence?.name || 'Aktif'})`
                  : 'Offline'}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700 text-center">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            {allowCancel && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-xl cursor-pointer"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              {currentIdentity ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <UserCheck className="w-4 h-4 shrink-0" />
              )}
              <span>Konfirmasi &amp; Aktifkan GPS</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
