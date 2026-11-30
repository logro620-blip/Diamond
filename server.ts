import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' &&
    fs.existsSync(path.join(DIST_DIR, 'index.html')));

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BASE64_CHARS = 8 * 1024 * 1024;

interface ScanItemCodeInput {
  code: string;
  label: string;
}

interface ScanMemberInput {
  rowNo: number;
  name: string;
}

interface ScanResponseQuantity {
  code: string;
  qty: number;
}

interface ScanResponseRow {
  rowNo: number;
  matchedName?: string;
  quantities: ScanResponseQuantity[];
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeItemCodes(raw: unknown): ScanItemCodeInput[] {
  const fallback: ScanItemCodeInput[] = [
    { code: 'S', label: 'Es Cream' },
    { code: 'T', label: 'Toping' },
    { code: 'M', label: 'Misis' },
    { code: 'J', label: 'Jelly' },
    { code: 'I', label: 'Cup Kertas' },
    { code: 'C', label: 'Coklat' },
    { code: 'SDK', label: 'Sendok' },
  ];

  if (!Array.isArray(raw)) return fallback;

  const cleaned: ScanItemCodeInput[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 30)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const code = sanitizeText(obj.code, 20);
    if (!code) continue;
    const upper = code.toUpperCase();
    if (seen.has(upper)) continue;
    seen.add(upper);
    const label = sanitizeText(obj.label, 40) || code;
    cleaned.push({ code, label });
  }

  return cleaned.length > 0 ? cleaned : fallback;
}

function sanitizeMembers(raw: unknown): ScanMemberInput[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: ScanMemberInput[] = [];
  const seen = new Set<number>();

  for (const entry of raw.slice(0, 300)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rowNo = Number(obj.rowNo);
    if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;
    if (seen.has(rowNo)) continue;
    seen.add(rowNo);
    cleaned.push({
      rowNo,
      name: sanitizeText(obj.name, 80),
    });
  }

  return cleaned.sort((a, b) => a.rowNo - b.rowNo);
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', express.json({ limit: '10mb' }));

  app.post('/api/scan-stmjic', async (req: Request, res: Response) => {
    try {
      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(503).json({
          error:
            'Layanan pembacaan kamera AI belum aktif karena GEMINI_API_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (!ALLOWED_MIME_TYPES.has(rawMime)) {
        res.status(400).json({
          error: 'Format gambar tidak didukung. Gunakan foto JPG, PNG, atau WebP.',
        });
        return;
      }

      if (typeof body.imageBase64 !== 'string' || !body.imageBase64.trim()) {
        res.status(400).json({ error: 'Data gambar tidak ditemukan.' });
        return;
      }

      let cleanBase64 = body.imageBase64.trim();
      const dataUrlMatch = /^data:image\/(?:jpeg|jpg|png|webp);base64,(.+)$/i.exec(cleanBase64);
      if (dataUrlMatch) {
        cleanBase64 = dataUrlMatch[1];
      }
      cleanBase64 = cleanBase64.replace(/\s+/g, '');

      if (
        cleanBase64.length === 0 ||
        cleanBase64.length > MAX_BASE64_CHARS ||
        !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)
      ) {
        res.status(400).json({
          error: 'Ukuran atau format data foto tidak valid (maksimal ~6 MB).',
        });
        return;
      }

      const itemCodes = sanitizeItemCodes(body.itemCodes);
      const members = sanitizeMembers(body.members);

      const codeMap = new Map<string, string>();
      for (const cfg of itemCodes) {
        codeMap.set(cfg.code.toUpperCase(), cfg.code);
      }

      const validRowNos =
        members.length > 0 ? new Set(members.map((m) => m.rowNo)) : null;

      const codeLegend = itemCodes
        .map((c) => `- "${c.code}": ${c.label}`)
        .join('\n');

      const memberLegend =
        members.length > 0
          ? members
              .map((m) => `${m.rowNo}: ${m.name ? m.name : '(tanpa nama)'}`)
              .join('\n')
          : 'Gunakan nomor urut 1 sampai 60 sesuai tulisan pada foto.';

      const prompt = [
        'Kamu adalah asisten pembukuan toko es krim "DIAMOND Buku Harian".',
        'Tugasmu adalah membaca foto catatan pesanan / lembar buku harian / struk / daftar ambil barang dan mengekstrak jumlah (qty) per kode item untuk setiap nomor baris (No.).',
        '',
        'Daftar kode item yang valid (gunakan kode persis seperti ini):',
        codeLegend,
        '',
        'Daftar Nomor & Nama Anggota pada buku kas:',
        memberLegend,
        '',
        'Aturan pembacaan:',
        '1. Cocokkan setiap baris pada foto ke "rowNo" (angka bulat) berdasarkan nomor yang tertulis atau berdasarkan kecocokan nama anggota.',
        '2. Jika foto berupa tabel kolom S, T, M, J, I, C (dan SDK jika ada), baca angka jumlah di tiap kolom secara teliti.',
        '3. Jika foto berupa catatan teks/tulisan tangan (misal: "No 5: S 10, T 2, C 1" atau "Budi S=15 M=3"), ubah menjadi pasangan code dan qty bilangan bulat positif.',
        '4. Abaikan kolom nominal uang (Rp), Saldo Awal, Bayar, atau Total Tagihan — hanya ambil jumlah unit/pcs item.',
        '5. Jangan masukkan kode yang jumlahnya 0 atau kosong. Jika ada baris yang tidak memiliki nomor yang jelas di daftar, abaikan atau jelaskan singkat di summaryNote.',
        '6. Kembalikan JSON sesuai skema tanpa teks tambahan di luar JSON.',
      ].join('\n');

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: rawMime,
                  data: cleanBase64,
                },
              },
              {
                text: prompt,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summaryNote: {
                type: Type.STRING,
                description:
                  'Ringkasan singkat 1 kalimat dalam bahasa Indonesia tentang hasil pembacaan foto.',
              },
              rows: {
                type: Type.ARRAY,
                description: 'Daftar baris nomor dan jumlah kode item yang terbaca.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    rowNo: {
                      type: Type.INTEGER,
                      description: 'Nomor urut anggota/baris pada buku kas.',
                    },
                    matchedName: {
                      type: Type.STRING,
                      description: 'Nama yang terbaca di foto jika ada.',
                    },
                    quantities: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          code: { type: Type.STRING },
                          qty: { type: Type.INTEGER },
                        },
                        required: ['code', 'qty'],
                      },
                    },
                  },
                  required: ['rowNo', 'quantities'],
                },
              },
            },
            required: ['rows'],
          },
        },
      });

      const rawText = response.text?.trim() ?? '';
      let parsed: { summaryNote?: unknown; rows?: unknown } = {};
      try {
        parsed = JSON.parse(rawText) as { summaryNote?: unknown; rows?: unknown };
      } catch {
        res.status(502).json({
          error: 'Hasil pembacaan AI tidak dapat diproses. Coba foto ulang dengan cahaya lebih jelas.',
        });
        return;
      }

      const mergedByRow = new Map<
        number,
        { rowNo: number; matchedName?: string; quantities: Record<string, number> }
      >();

      const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      for (const item of rawRows) {
        if (!item || typeof item !== 'object') continue;
        const rowObj = item as Record<string, unknown>;
        const rowNo = Number(rowObj.rowNo);
        if (!Number.isInteger(rowNo) || rowNo < 1 || rowNo > 300) continue;
        if (validRowNos && !validRowNos.has(rowNo)) continue;

        const rawQtys = Array.isArray(rowObj.quantities) ? rowObj.quantities : [];
        const existing = mergedByRow.get(rowNo) ?? {
          rowNo,
          matchedName: sanitizeText(rowObj.matchedName, 80) || undefined,
          quantities: {},
        };

        for (const qItem of rawQtys) {
          if (!qItem || typeof qItem !== 'object') continue;
          const qObj = qItem as Record<string, unknown>;
          const rawCode = sanitizeText(qObj.code, 20).toUpperCase();
          const canonicalCode = codeMap.get(rawCode);
          if (!canonicalCode) continue;
          const qtyNum = Math.round(Number(qObj.qty));
          if (!Number.isFinite(qtyNum) || qtyNum <= 0) continue;
          const clampedQty = Math.min(9999, qtyNum);
          existing.quantities[canonicalCode] =
            (existing.quantities[canonicalCode] || 0) + clampedQty;
        }

        if (Object.keys(existing.quantities).length > 0) {
          mergedByRow.set(rowNo, existing);
        }
      }

      const rows = Array.from(mergedByRow.values())
        .sort((a, b) => a.rowNo - b.rowNo)
        .map(
          (r): ScanResponseRow => ({
            rowNo: r.rowNo,
            matchedName: r.matchedName,
            quantities: Object.entries(r.quantities).map(([code, qty]) => ({
              code,
              qty,
            })),
          })
        );

      const summaryNote =
        sanitizeText(parsed.summaryNote, 240) ||
        (rows.length > 0
          ? `Berhasil membaca ${rows.length} nomor dari foto.`
          : 'Tidak ada data angka STMJIC yang terbaca pada foto.');

      res.json({
        summaryNote,
        rows,
      });
    } catch (err) {
      console.error('[scan-stmjic] error:', err);
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      const clientMessage =
        status === 429
          ? 'Layanan pembacaan foto sedang sibuk. Tunggu sebentar lalu coba lagi.'
          : 'Terjadi kesalahan saat memproses foto di server. Silakan coba lagi.';
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: clientMessage,
      });
    }
  });

  // Always return JSON for unknown /api routes instead of falling through to SPA HTML
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // JSON parse error handler for /api
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 400;
      res.status(status).json({
        error: 'Permintaan tidak valid atau ukuran foto melebihi batas.',
      });
      return;
    }
    next(err);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DIAMOND server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
