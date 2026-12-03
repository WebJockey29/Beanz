// Removes EXIF/GPS/XMP/IPTC/comments from an image without decoding it (Workers have no image
// codecs). The pixels are untouched. The web app already re-encodes photos through a canvas
// (apps/web/src/lib/image.ts), which drops metadata; this is the server-side guarantee for any
// client that uploads the original file.
//
// Caveat: dropping JPEG EXIF also drops the orientation tag. Canvas-re-encoded uploads are already
// upright; a raw phone JPEG may reach the model rotated (Claude still reads rotated text).

export class MalformedImageError extends Error {}

export type StrippableType = 'image/jpeg' | 'image/png' | 'image/webp';

export function stripMetadata(bytes: Uint8Array, type: StrippableType): Uint8Array {
  switch (type) {
    case 'image/jpeg':
      return stripJpeg(bytes);
    case 'image/png':
      return stripPng(bytes);
    case 'image/webp':
      return stripWebp(bytes);
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * JPEG: keep APP0 (JFIF), APP2 (ICC colour profile) and APP14 (Adobe colour transform); drop
 * APP1 (EXIF incl. GPS, XMP), APP3–APP13, APP15 (IPTC/Photoshop, vendor data) and COM. Everything
 * from SOS on (the entropy-coded image) is copied as-is.
 */
function stripJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new MalformedImageError('Not a JPEG');
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new MalformedImageError('Bad JPEG marker');
    const marker = b[i + 1];
    if (marker === undefined) throw new MalformedImageError('Truncated JPEG');
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    // Standalone markers (no length): TEM, RSTn.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(i, i + 2));
      return concat(parts);
    }
    if (i + 4 > b.length) throw new MalformedImageError('Truncated JPEG segment');
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (len < 2 || i + 2 + len > b.length) throw new MalformedImageError('Bad JPEG segment length');
    const end = i + 2 + len;
    if (marker === 0xda) {
      // Start of scan: the rest is image data (plus any later markers, which carry no metadata).
      parts.push(b.subarray(i));
      return concat(parts);
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    const keep = !(marker === 0xfe || (isApp && marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee));
    if (keep) parts.push(b.subarray(i, end));
    i = end;
  }
  throw new MalformedImageError('JPEG has no image data');
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

/** PNG: drop eXIf and the text chunks (where XMP and other metadata live). */
function stripPng(b: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 8;
  while (i + 12 <= b.length) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(...b.subarray(i + 4, i + 8));
    const end = i + 12 + len;
    if (end > b.length) throw new MalformedImageError('Bad PNG chunk length');
    if (!PNG_DROP.has(type)) parts.push(b.subarray(i, end));
    i = end;
    if (type === 'IEND') return concat(parts);
  }
  throw new MalformedImageError('PNG has no IEND chunk');
}

/** WebP: drop the EXIF and XMP chunks and clear their flags in VP8X. */
function stripWebp(b: Uint8Array): Uint8Array {
  const ascii = (from: number) => String.fromCharCode(...b.subarray(from, from + 4));
  if (ascii(0) !== 'RIFF' || ascii(8) !== 'WEBP') throw new MalformedImageError('Not a WebP');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const fourcc = ascii(i);
    const size = view.getUint32(i + 4, true);
    const end = i + 8 + size + (size & 1);
    if (i + 8 + size > b.length) throw new MalformedImageError('Bad WebP chunk size');
    if (fourcc === 'VP8X') {
      const chunk = b.slice(i, Math.min(end, b.length));
      chunk[8] = chunk[8]! & ~0x0c; // clear EXIF (0x08) and XMP (0x04) flags
      parts.push(chunk);
    } else if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      parts.push(b.subarray(i, Math.min(end, b.length)));
    }
    i = end;
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set(body, 12);
  return out;
}
