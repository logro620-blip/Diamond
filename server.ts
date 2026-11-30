import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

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

let cachedAiClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedAiClient && cachedAiClient.apiKey === apiKey) {
    return cachedAiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedAiClient = { apiKey, client };
  return client;
}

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

function parseColumnCText(raw: string): { c: number; sdk: number } | null {
  const text = raw.trim().toLowerCase();
  if (!text || text === '-' || text === '0') return null;

  const hasCup = /(?:\b|\d)cup\b/.test(text);
  const hasSdk = /(?:\b|\d)(?:sdk|sendok)\b/.test(text);

  if (hasCup && hasSdk) {
    const cupMatch =
      /(\d+)\s*cup\b/.exec(text) || /\bcup\s*(\d+)/.exec(text);
    const sdkMatch =
      /(\d+)\s*(?:sdk|sendok)\b/.exec(text) ||
      /(?:\b|\d)(?:sdk|sendok)\s*(\d+)/.exec(text);
    const cQty = cupMatch
      ? Math.min(9999, Math.max(0, parseInt(cupMatch[1], 10) || 0))
      : 1;
    const sdkQty = sdkMatch
      ? Math.min(9999, Math.max(0, parseInt(sdkMatch[1], 10) || 0))
      : 1;
    return { c: cQty, sdk: sdkQty };
  }

  if (hasCup) {
    const numMatch = /(\d+)/.exec(text);
    const cQty = numMatch
      ? Math.min(9999, Math.max(0, parseInt(numMatch[1], 10) || 0))
      : 1;
    return { c: cQty, sdk: 0 };
  }

  if (hasSdk) {
    const numMatch = /(\d+)/.exec(text);
    const sdkQty = numMatch
      ? Math.min(9999, Math.max(0, parseInt(numMatch[1], 10) || 0))
      : 1;
    return { c: 0, sdk: sdkQty };
  }

  if (/^\d+$/.test(text)) {
    const qty = Math.min(9999, Math.max(0, parseInt(text, 10) || 0));
    if (qty > 0) {
      return { c: qty, sdk: qty };
    }
  }

  return null;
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

      const startedAt = Date.now();
      const itemCodes = sanitizeItemCodes(body.itemCodes);
      const members = sanitizeMembers(body.members);
      const scanMode = body.scanMode === 'accurate' ? 'accurate' : 'fast';

      const codeMap = new Map<string, string>();
      for (const cfg of itemCodes) {
        codeMap.set(cfg.code.toUpperCase(), cfg.code);
      }

      const validRowNos =
        members.length > 0 ? new Set(members.map((m) => m.rowNo)) : null;
      const maxRowNo =
        members.length > 0 ? members[members.length - 1].rowNo : 60;

      const codeLegend = itemCodes
        .map((c) => `${c.code}=${c.label}`)
        .join(', ');

      const namedMembers = members.filter((m) => m.name.trim().length > 0);
      const memberLegend =
        namedMembers.length > 0
          ? namedMembers.map((m) => `${m.rowNo}:${m.name}`).join(', ')
          : `Nomor baris valid: 1-${maxRowNo}`;

      const prompt = [
        'Ekstrak jumlah item STMJIC per nomor baris (No.) dari foto catatan/tabel "DIAMOND".',
        `Kode valid: ${codeLegend}.`,
        `Rentang nomor valid: 1-${maxRowNo}. Nama terdaftar: ${memberLegend}.`,
        'Aturan:',
        '1. Cocokkan baris ke "rowNo" (angka bulat) dari nomor atau nama.',
        '2. Kolom C & SDK: jika tidak ada kolom SDK terpisah, tulisan "cup" (mis. "cup"/"2 cup") hanya isi C; tulisan "sdk" hanya isi SDK; angka polos saja (mis. "1") isi C dan SDK dengan angka sama. Isi "columnCText" sesuai teks mentah kolom C & "hasSeparateSdkColumn".',
        '3. Abaikan nominal Rp, Sisa, Bayar, atau Total Tagihan; hanya ambil qty integer > 0.',
      ].join('\n');

      const ai = getGeminiClient(apiKey);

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
          thinkingConfig: {
            thinkingLevel:
              scanMode === 'accurate'
                ? ThinkingLevel.MEDIUM
                : ThinkingLevel.LOW,
          },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summaryNote: {
                type: Type.STRING,
                description:
                  'Ringkasan singkat 1 kalimat dalam bahasa Indonesia tentang hasil pembacaan foto.',
              },
              hasSeparateSdkColumn: {
                type: Type.BOOLEAN,
                description:
                  'true jika di foto terlihat kolom SDK yang terpisah dari kolom C, false jika hanya ada kolom C.',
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
                    columnCText: {
                      type: Type.STRING,
                      description:
                        'Teks atau angka mentah persis di kolom C (contoh: "1", "cup", "1 cup", "sdk", "2 sdk"). Kosongkan jika kolom C kosong.',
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
      let parsed: {
        summaryNote?: unknown;
        hasSeparateSdkColumn?: unknown;
        rows?: unknown;
      } = {};
      try {
        parsed = JSON.parse(rawText) as {
          summaryNote?: unknown;
          hasSeparateSdkColumn?: unknown;
          rows?: unknown;
        };
      } catch {
        res.status(502).json({
          error: 'Hasil pembacaan AI tidak dapat diproses. Coba foto ulang dengan cahaya lebih jelas.',
        });
        return;
      }

      const hasSeparateSdkColumn = parsed.hasSeparateSdkColumn === true;
      const cCode = codeMap.get('C');
      const sdkCode = codeMap.get('SDK');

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

        const columnCText = sanitizeText(rowObj.columnCText, 40);
        if (columnCText && (cCode || sdkCode)) {
          const hasExplicitKeyword = /(?:\b|\d)(?:cup|sdk|sendok)\b/i.test(columnCText);
          if (!hasSeparateSdkColumn || hasExplicitKeyword) {
            const parsedColC = parseColumnCText(columnCText);
            if (parsedColC) {
              if (cCode) {
                if (parsedColC.c > 0) {
                  existing.quantities[cCode] = parsedColC.c;
                } else {
                  delete existing.quantities[cCode];
                }
              }
              if (sdkCode) {
                if (parsedColC.sdk > 0) {
                  existing.quantities[sdkCode] = parsedColC.sdk;
                } else {
                  delete existing.quantities[sdkCode];
                }
              }
            }
          }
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
        elapsedMs: Date.now() - startedAt,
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
