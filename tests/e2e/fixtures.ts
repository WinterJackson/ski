import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { inflateSync } from 'zlib';
import { build } from 'vite';

const E2E_DIR = dirname(fileURLToPath(import.meta.url));
let cachedBundle: string | null = null;

/**
 * Compile Ski's TypeScript modules once per worker via Vite so Playwright tests
 * execute real extension CSS/DOM/compositing logic in Chromium and Firefox.
 */
export async function getE2EBundle(): Promise<string> {
  if (cachedBundle) return cachedBundle;

  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: resolve(E2E_DIR, 'harness-entry.ts'),
        name: 'SkiE2EBundle',
        formats: ['iife'],
        fileName: () => 'ski-e2e.js',
      },
    },
  });

  const outputs = Array.isArray(result) ? result : [result];
  for (const out of outputs) {
    if ('output' in out && Array.isArray(out.output)) {
      const chunk = out.output.find(item => item.type === 'chunk');
      if (chunk && 'code' in chunk) {
        cachedBundle = chunk.code;
        return cachedBundle;
      }
    }
  }

  throw new Error('Failed to build Playwright E2E harness bundle');
}

export const YOUTUBE_PLAYER_MOCK_CSS = `
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    font-family: system-ui, -apple-system, sans-serif;
  }
  .html5-video-player {
    position: relative;
    width: 960px;
    height: 540px;
    overflow: hidden;
    background: #000;
  }
  video {
    width: 100%;
    height: 100%;
    display: block;
    background: #ff2244;
  }
  /* Realistic 2025/2026 YouTube overlay layers with contain/transform stacking contexts & pointer-events: none */
  .ytp-ad-module {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 15;
    pointer-events: none;
    contain: layout style;
  }
  .ytp-ad-player-overlay-layout {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 16;
    pointer-events: none;
    transform: translateZ(0);
    will-change: transform;
  }
  .ytp-ad-clutter-banner {
    position: absolute;
    inset: 0;
    background: #ffffff;
    color: #000000;
    pointer-events: auto;
    z-index: 20;
  }
  .ytp-ad-player-overlay-layout__skip-or-preview-container {
    position: absolute;
    right: 0;
    bottom: 48px;
    pointer-events: none;
  }
  .ytp-skip-ad {
    pointer-events: auto;
  }
  .ytp-skip-ad-button {
    position: relative;
    pointer-events: auto;
    padding: 10px 22px;
    border-radius: 20px;
    border: 0;
    background: rgba(20, 20, 20, 0.9);
    color: #ffffff;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .ytp-ad-action-interstitial {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    background: #ffffff;
    z-index: 25;
  }
  .ytp-ad-action-interstitial-background-container {
    position: absolute;
    inset: 0;
    background: #ffffff;
  }
  .ytp-ad-action-interstitial-card {
    position: absolute;
    inset: 40px;
    background: #ffffff;
    color: #111111;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .ytp-ad-action-interstitial-skip-slot {
    position: absolute;
    right: 16px;
    bottom: 48px;
  }
  yt-confirm-dialog-renderer {
    position: fixed;
    top: 120px;
    left: 240px;
    width: 360px;
    padding: 20px;
    background: #222;
    color: #fff;
    border-radius: 12px;
    z-index: 5000;
  }
`;

export function renderMockPlayerPage(innerHtml: string): string {
  return `<!DOCTYPE html>
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <style>${YOUTUBE_PLAYER_MOCK_CSS}</style>
      <script>
        window.browser = {
          storage: {
            local: { get: async () => ({}), set: async () => {} },
            sync: { get: async () => ({}), set: async () => {} },
            onChanged: { addListener: () => {}, removeListener: () => {} }
          }
        };
      </script>
    </head>
    <body>
      ${innerHtml}
    </body>
  </html>`;
}

export interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode an 8-bit RGB/RGBA PNG buffer (such as Playwright's element.screenshot())
 * and verify zero non-black pixel leakage outside the optional elevated Skip button box.
 */
export function analyzePlayerScreenshot(
  pngBuffer: Buffer,
  excludeBoxes?: PixelBox | PixelBox[],
  boxMargin = 4,
): {
  width: number;
  height: number;
  leakedOutsideCount: number;
  nonBlackInsideBoxCount: number;
  boxCounts: number[];
} {
  let offset = 8; // skip 8-byte PNG signature
  let width = 0;
  let height = 0;
  let colorType = 6;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (type === 'IHDR') {
      width = pngBuffer.readUInt32BE(dataStart);
      height = pngBuffer.readUInt32BE(dataStart + 4);
      colorType = pngBuffer[dataStart + 9] ?? 6;
    } else if (type === 'IDAT') {
      idatChunks.push(pngBuffer.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4; // skip CRC
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);

  const normalizedBoxes = excludeBoxes
    ? (Array.isArray(excludeBoxes) ? excludeBoxes : [excludeBoxes]).map(box => ({
        minX: Math.floor(box.x - boxMargin),
        minY: Math.floor(box.y - boxMargin),
        maxX: Math.ceil(box.x + box.width + boxMargin),
        maxY: Math.ceil(box.y + box.height + boxMargin),
      }))
    : [];
  const boxCounts = normalizedBoxes.map(() => 0);

  let leakedOutsideCount = 0;
  let nonBlackInsideBoxCount = 0;

  let srcPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[srcPos++] ?? 0;
    for (let xByte = 0; xByte < stride; xByte++) {
      const val = raw[srcPos++] ?? 0;
      const a = xByte >= bpp ? (curr[xByte - bpp] ?? 0) : 0;
      const b = prev[xByte] ?? 0;
      const c = xByte >= bpp ? (prev[xByte - bpp] ?? 0) : 0;
      let recon = val;
      if (filter === 1) recon = val + a;
      else if (filter === 2) recon = val + b;
      else if (filter === 3) recon = val + ((a + b) >> 1);
      else if (filter === 4) recon = val + paethPredictor(a, b, c);
      curr[xByte] = recon & 0xff;
    }

    for (let x = 0; x < width; x++) {
      const idx = x * bpp;
      const r = curr[idx] ?? 0;
      const g = curr[idx + 1] ?? 0;
      const b = curr[idx + 2] ?? 0;
      const isBlack = r === 0 && g === 0 && b === 0;
      if (!isBlack) {
        let matchedIndex = -1;
        for (let i = 0; i < normalizedBoxes.length; i++) {
          const box = normalizedBoxes[i]!;
          if (x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) {
            matchedIndex = i;
            break;
          }
        }
        if (matchedIndex >= 0) {
          nonBlackInsideBoxCount++;
          boxCounts[matchedIndex] = (boxCounts[matchedIndex] ?? 0) + 1;
        } else {
          leakedOutsideCount++;
        }
      }
    }

    prev.set(curr);
  }

  return { width, height, leakedOutsideCount, nonBlackInsideBoxCount, boxCounts };
}

