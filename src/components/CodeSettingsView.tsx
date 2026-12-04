import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ItemCodeConfig } from '../types/ledger';
import { formatNominalInput, formatRupiah } from '../data/initialData';

interface CodeSettingsViewProps {
  itemConfigs: ItemCodeConfig[];
  onUpdateConfig: (id: string, updates: Partial<ItemCodeConfig>) => void;
  onAddConfig: (code: string, label: string, price: number) => void;
  onRemoveConfig: (id: string) => void;
}

export const CodeSettingsView: React.FC<CodeSettingsViewProps> = ({
  itemConfigs,
  onUpdateConfig,
  onAddConfig,
  onRemoveConfig,
}) => {
  const [newCode, setNewCode] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newPrice, setNewPrice] = useState('3.000');
  const [error, setError] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCode = newCode.trim().toUpperCase().slice(0, 4);
    if (!cleanedCode) {
      setError('Kode huruf wajib diisi.');
      return;
    }
    if (itemConfigs.some((c) => c.code.toUpperCase() === cleanedCode)) {
      setError(`Kode "${cleanedCode}" sudah ada.`);
      return;
    }
    const priceNum = formatNominalInput(newPrice).value;
    onAddConfig(cleanedCode, newLabel.trim() || `Kode ${cleanedCode}`, priceNum);
    setNewCode('');
    setNewLabel('');
    setNewPrice('3.000');
    setError('');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">
          Pengaturan Kode & Harga Satuan
        </h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Sesuaikan arti dan harga satuan untuk kolom S, T, M, J, I, C, SDK. Perubahan harga langsung memperbarui kalkulasi di lembar aktif.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full border-collapse text-center">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600">
              <th className="py-2.5 px-4 w-24 text-center border-r border-slate-200">Kode</th>
              <th className="py-2.5 px-4 text-center border-r border-slate-200">Nama / Keterangan Item</th>
              <th className="py-2.5 px-4 w-48 text-center border-r border-slate-200">
                Harga Satuan (Rp)
              </th>
              <th className="py-2.5 px-4 w-20 text-center">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {itemConfigs.map((cfg) => (
              <tr key={cfg.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="py-2 px-4 text-center font-mono font-semibold text-slate-900 border-r border-slate-200">
                  {cfg.code}
                </td>
                <td className="p-1.5 border-r border-slate-200">
                  <input
                    type="text"
                    value={cfg.label}
                    onChange={(e) => onUpdateConfig(cfg.id, { label: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-center text-sm bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none"
                  />
                </td>
                <td className="p-1.5 border-r border-slate-200">
                  <div className="flex items-center justify-center gap-1.5">
                    <span className="text-xs text-slate-400">Rp</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={cfg.price > 0 ? formatRupiah(cfg.price) : ''}
                      placeholder="0"
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const { value } = formatNominalInput(e.target.value);
                        onUpdateConfig(cfg.id, { price: value });
                      }}
                      className="w-32 text-center font-mono tabular-nums px-2.5 py-1.5 text-sm bg-transparent rounded border border-transparent hover:border-slate-200 focus:bg-white focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </td>
                <td className="py-2 px-4 text-center">
                  {itemConfigs.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => onRemoveConfig(cfg.id)}
                      title={`Hapus kode ${cfg.code}`}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  ) : (
                    <span className="text-xs text-slate-300">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Add new item code */}
      <form
        onSubmit={handleAdd}
        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
      >
        <div className="text-sm font-semibold text-slate-900">Tambah Kolom Kode Baru</div>
        {error && (
          <div className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="new-code" className="block text-xs font-medium text-slate-600 mb-1">
              Kode Singkat
            </label>
            <input
              id="new-code"
              type="text"
              maxLength={4}
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="Mis. K"
              className="w-full px-3 py-2 text-sm text-center font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="new-label" className="block text-xs font-medium text-slate-600 mb-1">
              Keterangan Item
            </label>
            <input
              id="new-label"
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Mis. Kopi / Tambahan Lain"
              className="w-full px-3 py-2 text-sm text-center border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
          <div>
            <label htmlFor="new-price" className="block text-xs font-medium text-slate-600 mb-1">
              Harga (Rp)
            </label>
            <input
              id="new-price"
              type="text"
              inputMode="numeric"
              value={newPrice}
              onChange={(e) => setNewPrice(formatNominalInput(e.target.value).formatted)}
              placeholder="3.000"
              className="w-full px-3 py-2 text-sm text-center font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Pratinjau: Rp {formatRupiah(formatNominalInput(newPrice).value)}
          </span>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Tambah Kode
          </button>
        </div>
      </form>
    </div>
  );
};
