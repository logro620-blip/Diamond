import React, { useState } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import {
  GpsPresenceRecord,
  ItemCodeConfig,
  LedgerSheet,
  MemberProfile,
} from '../types/ledger';
import { calculateRowRemaining, calculateRowTotal, formatRupiah } from '../data/initialData';
import { isPresenceOnline } from '../hooks/useGpsPresence';

interface MembersViewProps {
  members: MemberProfile[];
  activeSheet: LedgerSheet;
  itemConfigs: ItemCodeConfig[];
  presenceByRow?: Record<number, GpsPresenceRecord>;
  nowMs?: number;
  readOnly?: boolean;
  onSelectRowGps?: (rowNo: number) => void;
  onUpdateMember: (rowNo: number, updates: Partial<MemberProfile>) => void;
  onAddMemberRow: (afterRowNo?: number) => void;
  onRemoveMemberRow: (rowNo: number) => void;
}

type NumberEditMode = 'idle' | 'add' | 'remove';

export const MembersView: React.FC<MembersViewProps> = ({
  members,
  activeSheet,
  itemConfigs,
  presenceByRow,
  nowMs,
  readOnly = false,
  onSelectRowGps,
  onUpdateMember,
  onAddMemberRow,
  onRemoveMemberRow,
}) => {
  const [query, setQuery] = useState('');
  const [editMode, setEditMode] = useState<NumberEditMode>('idle');

  const rowMap = new Map(activeSheet.rows.map((r) => [r.rowNo, r]));
  const sortedMembers = [...members].sort((a, b) => a.rowNo - b.rowNo);

  const filtered = sortedMembers.filter((m) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      String(m.rowNo).includes(q) ||
      m.name.toLowerCase().includes(q) ||
      (m.note ?? '').toLowerCase().includes(q)
    );
  });

  const nextLastRowNo =
    sortedMembers.length > 0
      ? Math.max(...sortedMembers.map((m) => m.rowNo)) + 1
      : 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Daftar Nomor & Nama Baris
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Beri nama atau keterangan pada setiap nomor baris agar mudah dikenali di buku kas harian.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nomor atau nama..."
              className="px-9 py-2 text-sm text-center bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600 w-52 sm:w-56"
            />
          </div>

          {!readOnly && (
            <div className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg shrink-0">
              <span className="hidden sm:inline px-2 text-xs font-medium text-slate-500 whitespace-nowrap">
                Tambah / Kurangi Nomor
              </span>
              <button
                type="button"
                onClick={() =>
                  setEditMode((prev) => (prev === 'add' ? 'idle' : 'add'))
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  editMode === 'add'
                    ? 'bg-blue-700 text-white shadow-2xs'
                    : 'text-blue-700 bg-blue-50 hover:bg-blue-100'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                Tambah
              </button>
              <button
                type="button"
                onClick={() =>
                  setEditMode((prev) => (prev === 'remove' ? 'idle' : 'remove'))
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  editMode === 'remove'
                    ? 'bg-red-600 text-white shadow-2xs'
                    : 'text-red-700 bg-red-50 hover:bg-red-100'
                }`}
              >
                <Minus className="w-3.5 h-3.5 shrink-0" />
                Kurangi
              </button>
            </div>
          )}
        </div>
      </div>

      {!readOnly && editMode !== 'idle' && (
        <div
          className={`px-3.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            editMode === 'add'
              ? 'bg-blue-50 border-blue-200 text-blue-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>
            {editMode === 'add'
              ? 'Mode Tambah aktif: tekan ikon + pada kolom nomor untuk menyisipkan nomor baru.'
              : 'Mode Kurangi aktif: tekan ikon - pada nomor yang ingin dihapus.'}
          </span>
          <button
            type="button"
            onClick={() => setEditMode('idle')}
            className="font-semibold underline whitespace-nowrap cursor-pointer"
          >
            Selesai
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th
                  className={`py-2.5 px-3 text-center border-r border-slate-200 ${
                    editMode !== 'idle' ? 'w-28' : 'w-20'
                  }`}
                >
                  No.
                </th>
                <th className="py-2.5 px-4 w-64 text-center border-r border-slate-200">
                  Nama / Identitas Baris
                </th>
                <th className="py-2.5 px-4 w-28 text-center border-r border-slate-200">
                  Status GPS
                </th>
                <th className="py-2.5 px-4 text-center border-r border-slate-200">
                  Keterangan Tetap
                </th>
                <th className="py-2.5 px-4 w-40 text-center border-r border-slate-200">
                  Tagihan Aktif
                </th>
                <th className="py-2.5 px-4 w-40 text-center">
                  Sisa Saat Ini
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((member) => {
                const row = rowMap.get(member.rowNo);
                const total = row ? calculateRowTotal(row, itemConfigs) : 0;
                const remaining = row ? calculateRowRemaining(row, itemConfigs) : 0;
                const presence = presenceByRow?.[member.rowNo];
                const isOnline = isPresenceOnline(presence, nowMs ?? Date.now());
                const effectiveName =
                  (isOnline && presence?.name?.trim()) ||
                  member.name ||
                  presence?.name?.trim() ||
                  '';

                return (
                  <tr key={member.rowNo} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2 px-2.5 text-center font-mono text-sm font-bold text-slate-900 tabular-nums border-r border-slate-200">
                      <div className="inline-flex items-center justify-center gap-1.5">
                        {!readOnly && editMode === 'add' && (
                          <button
                            type="button"
                            onClick={() => onAddMemberRow(member.rowNo)}
                            title={`Tambah nomor baru setelah #${member.rowNo}`}
                            aria-label={`Tambah nomor setelah #${member.rowNo}`}
                            className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-blue-100 text-blue-700 hover:bg-blue-700 hover:text-white transition-colors shrink-0 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!readOnly && editMode === 'remove' && sortedMembers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onRemoveMemberRow(member.rowNo)}
                            title={`Kurangi / hapus nomor #${member.rowNo}`}
                            aria-label={`Hapus nomor #${member.rowNo}`}
                            className="w-6 h-6 inline-flex items-center justify-center rounded-md bg-red-100 text-red-700 hover:bg-red-600 hover:text-white transition-colors shrink-0 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectRowGps?.(member.rowNo)}
                          title={`Klik untuk lihat GPS #${member.rowNo}`}
                          className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded hover:bg-blue-50 transition-colors cursor-pointer"
                        >
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isOnline ? 'bg-emerald-500' : 'bg-red-500'
                            }`}
                          />
                          <span>#{member.rowNo}</span>
                        </button>
                      </div>
                    </td>
                    <td className="p-1 border-r border-slate-200">
                      {readOnly ? (
                        <div className="px-3 py-1.5 text-center text-sm font-medium text-slate-800">
                          {effectiveName || <span className="text-slate-400">Baris {member.rowNo}</span>}
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={effectiveName}
                          placeholder={`Pelanggan / Baris ${member.rowNo}`}
                          onChange={(e) =>
                            onUpdateMember(member.rowNo, { name: e.target.value })
                          }
                          className="w-full px-3 py-1.5 text-center text-sm bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none"
                        />
                      )}
                    </td>
                    <td className="py-2 px-2.5 text-center border-r border-slate-200">
                      <button
                        type="button"
                        onClick={() => onSelectRowGps?.(member.rowNo)}
                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                          isOnline
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                            : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isOnline ? 'bg-emerald-500' : 'bg-red-500'
                          }`}
                        />
                        {isOnline ? 'Online' : 'Offline'}
                      </button>
                    </td>
                    <td className="p-1 border-r border-slate-200">
                      {readOnly ? (
                        <div className="px-3 py-1.5 text-center text-sm text-slate-500">
                          {member.note || '-'}
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={member.note ?? ''}
                          placeholder="Catatan opsional (mis. kamar, lapak, no HP)"
                          onChange={(e) =>
                            onUpdateMember(member.rowNo, { note: e.target.value })
                          }
                          className="w-full px-3 py-1.5 text-center text-sm text-slate-600 bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none"
                        />
                      )}
                    </td>
                    <td className="py-2 px-4 text-center font-mono text-[13px] tabular-nums text-slate-700 border-r border-slate-200">
                      {total > 0 ? formatRupiah(total) : '-'}
                    </td>
                    <td className="py-2 px-4 text-center font-mono text-[13px] tabular-nums">
                      {total === 0 ? (
                        <span className="text-slate-300">-</span>
                      ) : remaining === 0 ? (
                        <span className="font-sans text-xs font-semibold text-blue-700">
                          Lunas
                        </span>
                      ) : (
                        <span className="font-medium text-red-600">
                          {formatRupiah(remaining)}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!readOnly && editMode === 'add' && (
          <div className="p-2.5 bg-slate-50 border-t border-slate-200 flex justify-center">
            <button
              type="button"
              onClick={() => onAddMemberRow()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Nomor Baru (#{nextLastRowNo})
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
