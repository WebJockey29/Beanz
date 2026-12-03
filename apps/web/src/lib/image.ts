/**
 * Client-side photo prep before a scan upload (docs/UX_DESIGN.md §5.2):
 * decode (respecting EXIF orientation) → downscale to ~1600 px long edge → re-encode as JPEG.
 * Re-encoding through a canvas also drops every EXIF tag, GPS included. A 4–12 MB phone photo
 * becomes a few hundred KB, small enough to upload quickly on a weak connection.
 *
 * If the browser can't decode the file (e.g. HEIC on Chrome/Android), the original is uploaded
 * unchanged and the server decides (it answers 415 for a format it can't read either).
 */

export const SCAN_LONG_EDGE = 1600;
export const SCAN_JPEG_QUALITY = 0.85;
/** Aim below this; the server cap is larger (8 MiB), but small uploads finish on 3G. */
export const SCAN_TARGET_BYTES = 1.5 * 1024 * 1024;

export interface Decoded {
  width: number;
  height: number;
  /** Draws the (already upright) image scaled to w × h and encodes it as JPEG. */
  encode: (w: number, h: number, quality: number) => Promise<Blob>;
  close: () => void;
}

export interface PrepDeps {
  /** Returns null when this browser can't decode the file. */
  decode: (file: Blob) => Promise<Decoded | null>;
}

export interface PreparedImage {
  blob: Blob;
  /** File name sent with the multipart field. */
  filename: string;
  /** false: the browser couldn't decode it, so the original bytes are sent as-is. */
  processed: boolean;
  width: number | null;
  height: number | null;
}

/** Scale (w, h) so the long edge is at most `longEdge`; never upscales. */
export function fitWithin(w: number, h: number, longEdge: number): { width: number; height: number } {
  const scale = Math.min(1, longEdge / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Encode attempts, best first, until one fits under the byte target. */
const ATTEMPTS: Array<{ longEdge: number; quality: number }> = [
  { longEdge: SCAN_LONG_EDGE, quality: SCAN_JPEG_QUALITY },
  { longEdge: SCAN_LONG_EDGE, quality: 0.72 },
  { longEdge: 1280, quality: 0.72 },
];

export async function prepareScanImage(file: Blob, deps: PrepDeps = browserDeps): Promise<PreparedImage> {
  const originalName = (file as File).name || 'label';
  let decoded: Decoded | null = null;
  try {
    decoded = await deps.decode(file);
  } catch {
    decoded = null;
  }
  if (!decoded) return { blob: file, filename: originalName, processed: false, width: null, height: null };

  try {
    let best: { blob: Blob; width: number; height: number } | null = null;
    for (const a of ATTEMPTS) {
      const size = fitWithin(decoded.width, decoded.height, a.longEdge);
      const blob = await decoded.encode(size.width, size.height, a.quality);
      best = { blob, ...size };
      if (blob.size <= SCAN_TARGET_BYTES) break;
    }
    return { blob: best!.blob, filename: 'label.jpg', processed: true, width: best!.width, height: best!.height };
  } catch {
    return { blob: file, filename: originalName, processed: false, width: null, height: null };
  } finally {
    decoded.close();
  }
}

/* ───────────── Browser implementation ───────────── */

async function decodeWithBitmap(file: Blob): Promise<CanvasImageSource & { width: number; height: number; close?: () => void }> {
  // `from-image` applies the EXIF orientation (the default in current browsers; explicit for older ones).
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

/** Safari decodes HEIC in <img> even where createImageBitmap refuses; <img> also honours EXIF orientation. */
function decodeWithImg(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This browser cannot decode the photo'));
    };
    img.src = url;
  });
}

const browserDeps: PrepDeps = {
  async decode(file) {
    let source: CanvasImageSource & { close?: () => void };
    let width: number;
    let height: number;
    try {
      const bmp = await decodeWithBitmap(file);
      source = bmp;
      width = bmp.width;
      height = bmp.height;
    } catch {
      try {
        const img = await decodeWithImg(file);
        source = img;
        width = img.naturalWidth;
        height = img.naturalHeight;
      } catch {
        return null;
      }
    }
    if (!width || !height) return null;
    return {
      width,
      height,
      encode: (w, h, quality) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return Promise.reject(new Error('Canvas is not available'));
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(source, 0, 0, w, h);
        return new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo'))), 'image/jpeg', quality),
        );
      },
      close: () => source.close?.(),
    };
  },
};

/** HEIC/HEIF (by declared type or the ISO-BMFF `ftyp` brand). The vision server refuses these. */
export async function isHeic(file: Blob): Promise<boolean> {
  if (/^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test((file as File).name ?? '')) return true;
  try {
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const box = String.fromCharCode(...head.slice(4, 12));
    return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)/.test(box);
  } catch {
    return false;
  }
}
