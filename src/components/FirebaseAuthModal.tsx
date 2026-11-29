import React, { useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  Check,
  Cloud,
  CloudOff,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CloudSyncStatus,
  LedgerAccessRecord,
  LedgerRole,
  fetchLedgerAccessByUid,
  upsertLedgerAccess,
} from '../lib/ledgerSync';

interface FirebaseAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  accessRecord: LedgerAccessRecord | null;
  effectiveRole: LedgerRole | null;
  syncStatus: CloudSyncStatus;
  syncError: string | null;
  lastSyncedAt: string | null;
  localSheetCount: number;
  cloudSheetCount: number;
  hasLocalOnlySheets: boolean;
  hasLocalBackup: boolean;
  onSignIn: (email: string, password: string) => Promise<void>;
  onRegister: (email: string, password: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
  onSendVerification: () => Promise<void>;
  onRefreshUser: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onRetrySync: () => Promise<void>;
  onMigrateLocalToCloud: () => Promise<{ uploadedSheets: number }>;
  onRestoreLocalBackup: () => void;
}

export const FirebaseAuthModal: React.FC<FirebaseAuthModalProps> = ({
  isOpen,
  onClose,
  user,
  accessRecord,
  effectiveRole,
  syncStatus,
  syncError,
  lastSyncedAt,
  localSheetCount,
  cloudSheetCount,
  hasLocalOnlySheets,
  hasLocalBackup,
  onSignIn,
  onRegister,
  onResetPassword,
  onSendVerification,
  onRefreshUser,
  onSignOut,
  onRetrySync,
  onMigrateLocalToCloud,
  onRestoreLocalBackup,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authMessage, setAuthMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  // Admin ledgerAccess manager state
  const [targetUid, setTargetUid] = useState('');
  const [targetName, setTargetName] = useState('');
  const [targetRole, setTargetRole] = useState<LedgerRole>('viewer');
  const [targetActive, setTargetActive] = useState(true);
  const [accessBusy, setAccessBusy] = useState(false);
  const [accessFeedback, setAccessFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [migrating, setMigrating] = useState(false);

  if (!isOpen) return null;

  const isVerifiedAdmin = Boolean(user && user.emailVerified && effectiveRole === 'admin');

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setAuthLoading(true);
    setAuthMessage(null);
    try {
      if (authMode === 'login') {
        await onSignIn(email.trim(), password);
        setAuthMessage({
          type: 'success',
          text: 'Berhasil masuk ke Firebase Authentication.',
        });
      } else {
        await onRegister(email.trim(), password);
        setAuthMessage({
          type: 'success',
          text: 'Akun dibuat & email verifikasi dikirim. Cek inbox/spam lalu minta admin mendaftarkan UID Anda ke koleksi ledgerAccess.',
        });
      }
      setPassword('');
    } catch (err) {
      setAuthMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memproses autentikasi.',
      });
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email.trim()) {
      setAuthMessage({
        type: 'error',
        text: 'Masukkan alamat email Anda terlebih dahulu untuk reset kata sandi.',
      });
      return;
    }
    setAuthLoading(true);
    setAuthMessage(null);
    try {
      await onResetPassword(email.trim());
      setAuthMessage({
        type: 'success',
        text: 'Link reset kata sandi telah dikirim ke email Anda.',
      });
    } catch (err) {
      setAuthMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal mengirim reset kata sandi.',
      });
    } finally {
      setAuthLoading(false);
    }
  };

  const handleCopyUid = async () => {
    if (!user?.uid) return;
    try {
      await navigator.clipboard.writeText(user.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSaveAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.uid || !targetUid.trim()) return;
    setAccessBusy(true);
    setAccessFeedback(null);
    try {
      await upsertLedgerAccess(
        {
          targetUid: targetUid.trim(),
          role: targetRole,
          active: targetActive,
          displayName: targetName.trim(),
        },
        user.uid
      );
      setAccessFeedback({
        type: 'success',
        text: `Izin UID ${targetUid.trim()} (${targetRole}, ${targetActive ? 'aktif' : 'nonaktif'}) berhasil disimpan ke ledgerAccess.`,
      });
    } catch (err) {
      setAccessFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan izin ledgerAccess.',
      });
    } finally {
      setAccessBusy(false);
    }
  };

  const handleCheckTargetUid = async () => {
    if (!targetUid.trim()) return;
    setAccessBusy(true);
    setAccessFeedback(null);
    try {
      const found = await fetchLedgerAccessByUid(targetUid.trim());
      if (found) {
        setTargetRole(found.role);
        setTargetActive(found.active);
        setTargetName(found.displayName ?? '');
        setAccessFeedback({
          type: 'success',
          text: `Ditemukan: ${found.role} (${found.active ? 'aktif' : 'nonaktif'}).`,
        });
      } else {
        setAccessFeedback({
          type: 'error',
          text: 'UID belum terdaftar di koleksi ledgerAccess.',
        });
      }
    } catch (err) {
      setAccessFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memeriksa UID.',
      });
    } finally {
      setAccessBusy(false);
    }
  };

  const handleMigrateClick = async () => {
    setMigrating(true);
    setAuthMessage(null);
    try {
      const res = await onMigrateLocalToCloud();
      setAuthMessage({
        type: 'success',
        text:
          res.uploadedSheets > 0
            ? `Berhasil memigrasikan ${res.uploadedSheets} lembar ke Firestore. Cadangan localStorage tetap dipertahankan.`
            : 'Semua lembar lokal sudah ada di Firestore.',
      });
    } catch (err) {
      setAuthMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal migrasi data lokal.',
      });
    } finally {
      setMigrating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            {user ? (
              <Cloud className="w-4 h-4 text-teal-700" />
            ) : (
              <CloudOff className="w-4 h-4 text-slate-500" />
            )}
            <h2 className="text-base font-semibold text-slate-900">
              Sinkronisasi Cloud & Akun Firebase
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {authMessage && (
          <div
            className={`px-3.5 py-2.5 text-xs rounded-lg border flex items-start gap-2 ${
              authMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {authMessage.type === 'success' ? (
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{authMessage.text}</span>
          </div>
        )}

        {syncError && (
          <div className="px-3.5 py-2.5 text-xs rounded-lg border bg-amber-50 border-amber-200 text-amber-900 flex items-start justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{syncError}</span>
            </div>
            {user && (
              <button
                type="button"
                onClick={() => void onRetrySync()}
                className="text-xs font-semibold text-amber-900 underline shrink-0 cursor-pointer"
              >
                Coba Lagi
              </button>
            )}
          </div>
        )}

        {!user ? (
          <div className="space-y-4">
            {syncStatus === 'synced' ? (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-900 leading-relaxed">
                <strong>Mode Lihat Publik Aktif:</strong> Anda sedang melihat isi pembukuan terbaru secara <strong>real-time (hanya lihat)</strong> tanpa perlu login. Masuk dengan akun <strong>Admin</strong> di bawah hanya jika Anda ingin mengedit atau menambah data.
              </div>
            ) : (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 leading-relaxed">
                Masuk dengan Email & Password proyek Firebase <span className="font-mono font-semibold text-slate-800">buku-harian-kas</span> untuk menyinkronkan & mengedit data sebagai Admin. Data lokal Anda di perangkat ini tetap aman dan tidak akan dihapus.
              </div>
            )}

            <div className="inline-flex w-full p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setAuthMessage(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  authMode === 'login'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Masuk (Login)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('register');
                  setAuthMessage(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  authMode === 'register'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Daftar Akun Baru
              </button>
            </div>

            <form onSubmit={handleSubmitAuth} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Kata Sandi
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="w-full pl-9 pr-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan sandi' : 'Lihat sandi'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                {authMode === 'login' ? (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={authLoading}
                    className="text-xs text-teal-700 hover:underline cursor-pointer"
                  >
                    Lupa kata sandi?
                  </button>
                ) : (
                  <span className="text-[11px] text-slate-500">
                    Setelah daftar, berikan UID Anda ke Admin.
                  </span>
                )}
                <button
                  type="submit"
                  disabled={authLoading}
                  className="px-4 py-2 text-xs sm:text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {authLoading
                    ? 'Memproses...'
                    : authMode === 'login'
                    ? 'Masuk Cloud'
                    : 'Buat Akun'}
                </button>
              </div>
            </form>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Account & Role Status */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-slate-500">Email Login</div>
                  <div className="font-medium text-slate-900 text-sm break-all">
                    {user.email}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded font-medium ${
                    user.emailVerified
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {user.emailVerified ? 'Email Terverifikasi' : 'Belum Verifikasi'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                <div className="min-w-0">
                  <div className="text-slate-500">UID Pengguna (untuk ledgerAccess)</div>
                  <div className="font-mono text-[11px] text-slate-800 truncate">
                    {user.uid}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCopyUid}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md shrink-0 cursor-pointer"
                >
                  {copiedUid ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Salin UID
                    </>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200/70">
                <div>
                  <div className="text-slate-500">Izin ledgerAccess</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {effectiveRole === 'admin'
                      ? 'Admin (Baca & Tulis)'
                      : effectiveRole === 'viewer'
                      ? 'Viewer (Lihat Saja)'
                      : accessRecord && !accessRecord.active
                      ? 'Dinonaktifkan'
                      : 'Belum Terdaftar'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Status Sinkronisasi</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {syncStatus === 'synced' && 'Tersinkron Live'}
                    {syncStatus === 'syncing' && 'Menyinkronkan...'}
                    {syncStatus === 'connecting' && 'Menghubungkan...'}
                    {syncStatus === 'unauthorized' && 'Belum Diizinkan'}
                    {syncStatus === 'unverified' && 'Menunggu Verifikasi Email'}
                    {syncStatus === 'error' && 'Gangguan Sinkronisasi'}
                    {syncStatus === 'offline' && 'Lokal / Offline'}
                  </div>
                </div>
              </div>

              {lastSyncedAt && (
                <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                  Pembaruan terakhir: {new Date(lastSyncedAt).toLocaleTimeString('id-ID')} · Lokal{' '}
                  {localSheetCount} hal · Cloud {cloudSheetCount} hal
                </div>
              )}
            </div>

            {!user.emailVerified && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2 text-xs text-amber-900">
                <div className="font-semibold">Verifikasi Email Diperlukan untuk Penulisan Cloud</div>
                <p className="leading-relaxed">
                  Aturan keamanan Firestore mensyaratkan email terverifikasi sebelum akun dapat menulis atau mengelola data.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setAuthLoading(true);
                      try {
                        await onSendVerification();
                        setAuthMessage({
                          type: 'success',
                          text: 'Email verifikasi telah dikirim. Cek kotak masuk / folder spam email Anda.',
                        });
                      } catch (err) {
                        setAuthMessage({
                          type: 'error',
                          text: err instanceof Error ? err.message : 'Gagal mengirim verifikasi.',
                        });
                      } finally {
                        setAuthLoading(false);
                      }
                    }}
                    disabled={authLoading}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md cursor-pointer"
                  >
                    Kirim Email Verifikasi
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setAuthLoading(true);
                      try {
                        await onRefreshUser();
                      } finally {
                        setAuthLoading(false);
                      }
                    }}
                    disabled={authLoading}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Saya Sudah Verifikasi
                  </button>
                </div>
              </div>
            )}

            {effectiveRole === null && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1.5">
                <div className="font-semibold text-slate-900">
                  Menunggu Izin Koleksi ledgerAccess
                </div>
                <p className="leading-relaxed">
                  Salin UID Anda di atas, lalu minta Admin mendaftarkannya di koleksi Firestore{' '}
                  <code className="font-mono bg-slate-200/70 px-1 rounded">ledgerAccess/{'{uid}'}</code>{' '}
                  dengan <code className="font-mono bg-slate-200/70 px-1 rounded">role: &quot;admin&quot;</code> atau{' '}
                  <code className="font-mono bg-slate-200/70 px-1 rounded">&quot;viewer&quot;</code> dan{' '}
                  <code className="font-mono bg-slate-200/70 px-1 rounded">active: true</code>. Data lokal di HP Anda tetap aman dan tidak disentuh.
                </p>
              </div>
            )}

            {/* Safe Local Migration & Backup */}
            {isVerifiedAdmin && (
              <div className="p-3.5 bg-teal-50/50 border border-teal-200 rounded-xl space-y-2.5 text-xs">
                <div className="font-semibold text-teal-900 flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  Migrasi & Cadangan Data Lokal
                </div>
                <p className="text-slate-600 leading-relaxed">
                  Data lokal di <code className="font-mono">localStorage</code> selalu dicadangkan sebelum sinkronisasi.{' '}
                  {hasLocalOnlySheets
                    ? 'Ditemukan lembar lokal yang belum ada di Firestore.'
                    : 'Anda dapat mengunggah ulang lembar lokal yang belum tersinkron kapan saja.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleMigrateClick}
                    disabled={migrating}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {migrating ? 'Memigrasikan...' : 'Migrasi / Gabung Data Lokal ke Cloud'}
                  </button>
                  {hasLocalBackup && (
                    <button
                      type="button"
                      onClick={onRestoreLocalBackup}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer"
                    >
                      Pulihkan Cadangan Lokal Awal
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Admin-only ledgerAccess Manager */}
            {isVerifiedAdmin && (
              <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3 text-xs">
                <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-teal-700" />
                  Kelola Izin Pengguna (ledgerAccess)
                </div>

                {accessFeedback && (
                  <div
                    className={`px-3 py-2 rounded-lg border ${
                      accessFeedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {accessFeedback.text}
                  </div>
                )}

                <form onSubmit={handleSaveAccess} className="space-y-2.5">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={targetUid}
                      onChange={(e) => setTargetUid(e.target.value)}
                      placeholder="Tempel UID pengguna..."
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCheckTargetUid}
                      disabled={accessBusy || !targetUid.trim()}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Cek
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={targetName}
                      onChange={(e) => setTargetName(e.target.value)}
                      placeholder="Nama (opsional)"
                      className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                    />
                    <select
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value as LedgerRole)}
                      className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                    >
                      <option value="viewer">Viewer (Lihat Saja)</option>
                      <option value="admin">Admin (Edit Penuh)</option>
                    </select>
                    <label className="inline-flex items-center justify-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetActive}
                        onChange={(e) => setTargetActive(e.target.checked)}
                        className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                      />
                      <span>Aktif</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={accessBusy || !targetUid.trim()}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium text-white bg-slate-800 hover:bg-slate-900 disabled:opacity-50 rounded-lg cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {accessBusy ? 'Menyimpan...' : 'Simpan Izin ke ledgerAccess'}
                  </button>
                </form>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={async () => {
                  await onSignOut();
                  setAuthMessage(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar Akun Firebase
              </button>

              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
