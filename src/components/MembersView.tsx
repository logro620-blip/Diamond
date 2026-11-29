import React, { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { ItemCodeConfig, LedgerSheet, MemberProfile } from '../types/ledger';
import { calculateRowRemaining, calculateRowTotal, formatRupiah } from '../data/initialData';

interface MembersViewProps {
  members: MemberProfile[];
  activeSheet: LedgerSheet;
  itemConfigs: ItemCodeConfig[];
  onUpdateMember: (rowNo: number, updates: Partial<MemberProfile>) => void;
  onAddMemberRow: () => void;
}

export const MembersView: React.FC<MembersViewProps> = ({
  members,
  activeSheet,
  itemConfigs,
  onUpdateMember,
  onAddMemberRow,
}) => {
  const [query, setQuery] = useState('');

  const rowMap = new Map(activeSheet.rows.map((r) => [r.rowNo, r]));

  const filtered = members.filter((m) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      String(m.rowNo).includes(q) ||
      m.name.toLowerCase().includes(q) ||
      (m.note ?? '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Daftar Nomor & Nama Baris
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Beri nama atau keterangan pada setiap nomor baris agar mudah dikenali di lembar harian.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nomor atau nama..."
              className="px-9 py-2 text-sm text-center bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 w-56"
            />
          </div>
          <button
            type="button"
            onClick={onAddMemberRow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah Nomor
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
                <th className="py-2.5 px-4 w-20 text-center border-r border-slate-200">No.</th>
                <th className="py-2.5 px-4 w-64 text-center border-r border-slate-200">
                  Nama / Identitas Baris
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

                return (
                  <tr key={member.rowNo} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2 px-4 text-center font-mono text-xs font-semibold text-slate-600 tabular-nums border-r border-slate-200">
                      #{member.rowNo}
                    </td>
                    <td className="p-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={member.name}
                        placeholder={`Pelanggan / Baris ${member.rowNo}`}
                        onChange={(e) =>
                          onUpdateMember(member.rowNo, { name: e.target.value })
                        }
                        className="w-full px-3 py-1.5 text-center text-sm bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none"
                      />
                    </td>
                    <td className="p-1 border-r border-slate-200">
                      <input
                        type="text"
                        value={member.note ?? ''}
                        placeholder="Catatan opsional (mis. kamar, lapak, no HP)"
                        onChange={(e) =>
                          onUpdateMember(member.rowNo, { note: e.target.value })
                        }
                        className="w-full px-3 py-1.5 text-center text-sm text-slate-600 bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-teal-600 focus:outline-none"
                      />
                    </td>
                    <td className="py-2 px-4 text-center font-mono text-[13px] tabular-nums text-slate-700 border-r border-slate-200">
                      {total > 0 ? formatRupiah(total) : '-'}
                    </td>
                    <td className="py-2 px-4 text-center font-mono text-[13px] tabular-nums">
                      {total === 0 ? (
                        <span className="text-slate-300">-</span>
                      ) : remaining === 0 ? (
                        <span className="font-sans text-xs font-semibold text-emerald-700">
                          Lunas
                        </span>
                      ) : (
                        <span className="font-medium text-slate-900">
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
      </div>
    </div>
  );
};
