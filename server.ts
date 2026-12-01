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
const PRIMARY_TIMEOUT_MS = 22000;
const FALLBACK_TIMEOUT_MS = 25000;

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
  bayar?: number;
}

function normalizeBayarValue(raw: unknown): number {
  const num = Math.round(Number(raw));
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(100_000_000, num);
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function parseJsonLenient(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const candidates = [trimmed];
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(trimmed);
  if (fencedMatch?.[1]) {
    candidates.push(fencedMatch[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

function extractErrStatus(err: unknown): number {
  if (
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
  ) {
    return (err as { status: number }).status;
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match = /\b(400|401|403|404|408|429|500|502|503|504)\b/.exec(msg);
  return match ? parseInt(match[1], 10) : 500;
}

function extractErrMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return String(err ?? '');
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`${label} timeout setelah ${ms}ms`);
          (timeoutErr as Error & { status?: number }).status = 408;
          reject(timeoutErr);
        }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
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
        res.status(500).json({
          error:
            'Layanan pembacaan kamera AI belum aktif karena GEMINI_API_KEY belum dikonfigurasi di server.',
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      let rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (rawMime === 'image/jpg') {
        rawMime = 'image/jpeg';
      }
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
        'Baca foto catatan/tabel penjualan "DIAMOND" (atau tangkapan layar tabel aplikasi) dan ekstrak jumlah item STMJIC serta nominal Bayar per nomor baris (No.).',
        `Kode valid: ${codeLegend}.`,
        `Rentang nomor valid: 1-${maxRowNo}. Daftar nama: ${memberLegend}.`,
        'Aturan wajib:',
        '1. HANYA masukkan baris yang angka/tulisannya BENAR-BENAR terlihat jelas pada gambar. Jika gambar kosong, buram, atau tidak memuat tabel/angka STMJIC, kembalikan hasReadableTable=false dan rows=[]. Dilarang mengarang atau menebak data.',
        '2. Cocokkan baris ke "rowNo" (angka bulat) berdasarkan nomor baris atau nama di foto. Perhatikan garis vertikal kolom (S, T, M, J, I, C) agar angka tidak bergeser kolom walau ada sel kosong di sebelah kirinya. Jika terlihat baris total di bawah tabel, gunakan untuk memverifikasi kolom I vs C.',
        '3. Kolom C & SDK: periksa header tabel foto apakah ada kolom SDK terpisah. Jika tidak ada kolom SDK terpisah, set hasSeparateSdkColumn=false. Di kolom C: tulisan "cup" (mis. "cup"/"1 cup"/"2 cup") hanya isi C; tulisan "sdk" hanya isi SDK; angka polos (mis. "1") tanpa kata cup/sdk isi C dan SDK dengan angka sama. Selalu isi "columnCText" persis sesuai isi sel kolom C (atau "" jika kosong).',
        '4. Kolom Bayar (kolom ke-3 di sebelah kanan area STMJIC): di sebelah kanan kolom STMJIC pada buku catatan terdapat hingga 3 kolom nominal uang — kolom ke-1 (Sisa), kolom ke-2 (Total), dan kolom ke-3 paling kanan adalah BAYAR (pada foto layar aplikasi adalah kolom "Bayar"). Ambil HANYA nominal dari kolom ke-3 sebelah kanan STMJIC / kolom Bayar tersebut ke field "bayar" sebagai angka Rupiah penuh (contoh: "21.000" -> 21000, "265-000" -> 265000, "40.00" atau "40.000" -> 40000, "100.000" -> 100000). Jika kolom ke-3 / Bayar kosong, isi bayar=0. Jangan mengambil kolom ke-1 (Sisa) atau kolom ke-2 (Total).',
      ].join('\n');

      const ai = getGeminiClient(apiKey);
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          hasReadableTable: {
            type: Type.BOOLEAN,
            description:
              'true hanya jika gambar benar-benar memperlihatkan tulisan atau tabel angka STMJIC/Bayar yang terbaca; false jika gambar kosong, polos, gelap, atau buram.',
          },
          summaryNote: {
            type: Type.STRING,
            description:
              'Ringkasan singkat 1 kalimat dalam bahasa Indonesia tentang apa yang benar-benar terlihat di foto.',
          },
          hasSeparateSdkColumn: {
            type: Type.BOOLEAN,
            description:
              'true jika di foto terlihat kolom SDK yang terpisah dari kolom C, false jika hanya ada kolom C (mis. header hanya S T M J I C).',
          },
          rows: {
            type: Type.ARRAY,
            description: 'Daftar baris nomor, jumlah kode item, dan nominal Bayar yang benar-benar terlihat di foto (kosong [] jika hasReadableTable false).',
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
                    'Teks atau angka mentah persis di kolom C (contoh: "1", "cup", "1 cup", "sdk", "2 sdk", atau "" jika kolom C kosong).',
                },
                bayar: {
                  type: Type.INTEGER,
                  description:
                    'Nominal pembayaran Rupiah penuh dari kolom ke-3 sebelah kanan STMJIC (atau kolom Bayar di aplikasi), mis. 21000 untuk "21.000", 100000 untuk "100.000", atau 0 jika kosong.',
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
              required: ['rowNo', 'columnCText', 'bayar', 'quantities'],
            },
          },
        },
        required: ['hasReadableTable', 'hasSeparateSdkColumn', 'rows'],
      };

      const attempts: Array<{
        model: string;
        thinkingLevel: ThinkingLevel;
        timeoutMs: number;
      }> =
        scanMode === 'accurate'
          ? [
              {
                model: 'gemini-3.1-flash-lite',
                thinkingLevel: ThinkingLevel.MEDIUM,
                timeoutMs: PRIMARY_TIMEOUT_MS,
              },
              {
                model: 'gemini-4-hydrogen',
                thinkingLevel: ThinkingLevel.LOW,
                timeoutMs: FALLBACK_TIMEOUT_MS,
              },
            ]
          : [
              {
                model: 'gemini-3.1-flash-lite',
                thinkingLevel: ThinkingLevel.MINIMAL,
                timeoutMs: PRIMARY_TIMEOUT_MS,
              },
              {
                model: 'gemini-4-hydrogen',
                thinkingLevel: ThinkingLevel.LOW,
                timeoutMs: FALLBACK_TIMEOUT_MS,
              },
            ];

      let parsed: Record<string, unknown> | null = null;
      let usedModel = attempts[0].model;
      let lastError: unknown = null;

      for (const attempt of attempts) {
        try {
          const response = await withTimeout(
            ai.models.generateContent({
              model: attempt.model,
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
                systemInstruction:
                  'Kamu pembaca OCR tabel pembukuan DIAMOND. Ekstrak HANYA angka dan teks yang benar-benar tampak pada gambar. Jika gambar kosong/polos atau tidak memuat angka tabel, wajib set hasReadableTable=false dan rows=[].',
                thinkingConfig: {
                  thinkingLevel: attempt.thinkingLevel,
                },
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
            attempt.timeoutMs,
            attempt.model
          );

          const rawText = response.text?.trim() ?? '';
          const jsonObj = parseJsonLenient(rawText);
          if (!jsonObj) {
            throw new Error(`Respons JSON kosong/tidak valid dari ${attempt.model}`);
          }
          parsed = jsonObj;
          usedModel = attempt.model;
          break;
        } catch (attemptErr) {
          lastError = attemptErr;
          const status = extractErrStatus(attemptErr);
          console.error(
            `[scan-stmjic] attempt ${attempt.model} failed (status ${status}):`,
            extractErrMessage(attemptErr)
          );
          if (status === 400 || status === 401 || status === 403) {
            break;
          }
        }
      }

      if (!parsed) {
        const status = extractErrStatus(lastError);
        const msg = extractErrMessage(lastError);
        if (status === 429) {
          res.status(429).json({
            error: 'Kuota/layanan pembacaan foto AI sedang penuh. Tunggu sebentar lalu coba lagi.',
          });
          return;
        }
        if (status === 401 || status === 403) {
          res.status(500).json({
            error: 'Akses API AI ditolak atau API key belum valid di Settings > Secrets.',
          });
          return;
        }
        if (status === 408) {
          res.status(500).json({
            error: 'Proses pembacaan foto terlalu lama (timeout). Coba mode AI Cepat atau foto yang lebih dekat/terang.',
          });
          return;
        }
        res.status(500).json({
          error:
            msg.includes('JSON')
              ? 'Hasil pembacaan AI belum terbaca rapi. Coba foto ulang dengan cahaya lebih jelas.'
              : 'Layanan AI sedang sibuk atau foto gagal diproses. Silakan coba lagi beberapa detik lagi.',
        });
        return;
      }

      const hasReadableTable = parsed.hasReadableTable !== false;
      const hasSeparateSdkColumn = parsed.hasSeparateSdkColumn === true;
      const cCode = codeMap.get('C');
      const sdkCode = codeMap.get('SDK');

      const mergedByRow = new Map<
        number,
        {
          rowNo: number;
          matchedName?: string;
          quantities: Record<string, number>;
          bayar: number;
        }
      >();

      const rawRows =
        hasReadableTable && Array.isArray(parsed.rows) ? parsed.rows : [];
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
          bayar: 0,
        };

        const parsedBayar = normalizeBayarValue(rowObj.bayar);
        if (parsedBayar > 0 && existing.bayar === 0) {
          existing.bayar = parsedBayar;
        }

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
        } else if (
          !hasSeparateSdkColumn &&
          cCode &&
          sdkCode &&
          (existing.quantities[cCode] || 0) > 0 &&
          !(existing.quantities[sdkCode] || 0)
        ) {
          existing.quantities[sdkCode] = existing.quantities[cCode];
        }

        if (Object.keys(existing.quantities).length > 0 || existing.bayar > 0) {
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
            ...(r.bayar > 0 ? { bayar: r.bayar } : {}),
          })
        );

      const summaryNote =
        sanitizeText(parsed.summaryNote, 240) ||
        (rows.length > 0
          ? `Berhasil membaca ${rows.length} nomor dari foto.`
          : 'Tidak ada data angka STMJIC yang terbaca pada foto.');

      res.json({
        summaryNote,
        model: usedModel,
        elapsedMs: Date.now() - startedAt,
        rows,
      });
    } catch (err) {
      console.error('[scan-stmjic] error:', err);
      const status = extractErrStatus(err);
      const clientMessage =
        status === 429
          ? 'Layanan pembacaan foto sedang sibuk. Tunggu sebentar lalu coba lagi.'
          : 'Terjadi kesalahan saat memproses foto di server. Silakan coba lagi.';
      res.status(status === 429 || status === 400 ? status : 500).json({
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
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(hmrDisabled ? { ws: false, hmr: false } : {}),
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      const noopViteClient = [
        'const sheetsMap = new Map();',
        'export function updateStyle(id, content) {',
        '  let style = sheetsMap.get(id);',
        '  if (!style) {',
        '    style = document.createElement("style");',
        '    style.setAttribute("type", "text/css");',
        '    style.setAttribute("data-vite-dev-id", id);',
        '    style.textContent = content;',
        '    document.head.appendChild(style);',
        '    sheetsMap.set(id, style);',
        '  } else {',
        '    style.textContent = content;',
        '  }',
        '}',
        'export function removeStyle(id) {',
        '  const style = sheetsMap.get(id);',
        '  if (style) {',
        '    document.head.removeChild(style);',
        '    sheetsMap.delete(id);',
        '  }',
        '}',
        'export function createHotContext() {',
        '  return {',
        '    data: {},',
        '    accept() {},',
        '    acceptExports() {},',
        '    dispose() {},',
        '    prune() {},',
        '    invalidate() {},',
        '    decline() {},',
        '    on() {},',
        '    off() {},',
        '    send() {},',
        '  };',
        '}',
        'export function injectQuery(url) { return url; }',
        'export class ErrorOverlay { constructor() {} close() {} }',
      ].join('\n');
      app.get('/@vite/client', (_req: Request, res: Response) => {
        res.type('application/javascript').send(noopViteClient);
      });
    }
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
