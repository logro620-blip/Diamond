interface VercelManifestRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelManifestResponse {
  statusCode?: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
  status?: (code: number) => VercelManifestResponse;
}

function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function formatDefaultStoreName(slug: string): string {
  if (!slug || slug === 'baru') return 'Toko Baru';
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function sanitizeStoreDisplayName(raw: string, slug: string): string {
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40);
  return cleaned || formatDefaultStoreName(slug);
}

export default function handler(
  req: VercelManifestRequest,
  res: VercelManifestResponse
): void {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  let rawToko = '';
  let rawName = '';
  let rawMode = '';

  if (req.query) {
    const qToko = req.query.toko;
    const qName = req.query.name;
    const qMode = req.query.mode;
    rawToko = Array.isArray(qToko) ? qToko[0] ?? '' : qToko ?? '';
    rawName = Array.isArray(qName) ? qName[0] ?? '' : qName ?? '';
    rawMode = Array.isArray(qMode) ? qMode[0] ?? '' : qMode ?? '';
  }

  if (!rawToko && req.url) {
    try {
      const parsedUrl = new URL(req.url, 'http://localhost');
      rawToko = parsedUrl.searchParams.get('toko') ?? '';
      rawName = rawName || (parsedUrl.searchParams.get('name') ?? '');
      rawMode = rawMode || (parsedUrl.searchParams.get('mode') ?? '');
    } catch {
      // Ignore URL parse error
    }
  }

  const slug = sanitizeSlug(rawToko);
  const icons = [
    {
      src: '/pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ];

  const manifest = slug
    ? (() => {
        const displayName = sanitizeStoreDisplayName(rawName, slug);
        const isQueryMode = rawMode === 'query';
        const storeBase = isQueryMode
          ? `/?toko=${encodeURIComponent(slug)}`
          : `/toko/${encodeURIComponent(slug)}`;
        const startUrl = isQueryMode
          ? `/?toko=${encodeURIComponent(slug)}&pwa=1`
          : `/toko/${encodeURIComponent(slug)}?pwa=1`;
        const scope = isQueryMode ? '/' : `/toko/${encodeURIComponent(slug)}`;

        return {
          id: storeBase,
          name: `DIAMOND — ${displayName}`,
          short_name: displayName.slice(0, 12),
          description: `Buku kas harian terpisah untuk ${displayName}. Data tersimpan khusus untuk toko ini.`,
          start_url: startUrl,
          scope,
          display: 'standalone',
          theme_color: '#1d4ed8',
          background_color: '#ffffff',
          icons,
        };
      })()
    : {
        id: '/',
        name: 'DIAMOND',
        short_name: 'DIAMOND',
        description:
          'Aplikasi pembukuan harian untuk mencatat kode S-T-M-J-I-C, saldo awal, total tagihan, pembayaran, dan sisa piutang secara otomatis.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#1d4ed8',
        background_color: '#ffffff',
        icons,
      };

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.end(JSON.stringify(manifest, null, 2));
}
