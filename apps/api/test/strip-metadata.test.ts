import { describe, expect, it } from 'vitest';
import { MalformedImageError, stripMetadata } from '../src/vision/strip-metadata';

const enc = (s: string) => new TextEncoder().encode(s);
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s));

function pngChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(enc(type), 4);
  out.set(data, 8);
  return out; // CRC left as zeros: the stripper copies chunks, it doesn't verify them
}
function riffChunk(fourcc: string, data: Uint8Array) {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  out.set(enc(fourcc));
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

describe('stripMetadata', () => {
  it('JPEG: drops APP1 (EXIF/XMP), APP13 and COM; keeps JFIF, ICC and the scan', () => {
    const seg = (m: number, s: string) => [0xff, m, 0, s.length + 2, ...enc(s)];
    const jpeg = new Uint8Array([
      0xff, 0xd8,
      ...seg(0xe0, 'JFIF\0'),
      ...seg(0xe1, 'Exif\0\0GPS-LAT'),
      ...seg(0xe2, 'ICC_PROFILE\0'),
      ...seg(0xed, 'Photoshop IPTC'),
      ...seg(0xfe, 'comment here'),
      ...seg(0xda, 'SOS'),
      1, 2, 3, 0xff, 0xd9,
    ]);
    const out = stripMetadata(jpeg, 'image/jpeg');
    expect(has(out, 'GPS-LAT') || has(out, 'IPTC') || has(out, 'comment')).toBe(false);
    expect(has(out, 'JFIF') && has(out, 'ICC_PROFILE') && has(out, 'SOS')).toBe(true);
    expect(Array.from(out.slice(-5))).toEqual([1, 2, 3, 0xff, 0xd9]);
  });

  it('PNG: drops eXIf and text chunks', () => {
    const png = new Uint8Array([
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...pngChunk('IHDR', new Uint8Array(13)),
      ...pngChunk('eXIf', enc('GPS-LAT')),
      ...pngChunk('iTXt', enc('XML:com.adobe.xmp')),
      ...pngChunk('IDAT', new Uint8Array([9, 9])),
      ...pngChunk('IEND', new Uint8Array()),
    ]);
    const out = stripMetadata(png, 'image/png');
    expect(has(out, 'GPS-LAT') || has(out, 'xmp')).toBe(false);
    expect(has(out, 'IHDR') && has(out, 'IDAT') && has(out, 'IEND')).toBe(true);
  });

  it('WebP: drops EXIF/XMP chunks, clears the VP8X flags and fixes the RIFF size', () => {
    const vp8x = new Uint8Array(10);
    vp8x[0] = 0x08 | 0x04 | 0x10; // EXIF | XMP | alpha
    const body = [
      ...enc('WEBP'),
      ...riffChunk('VP8X', vp8x),
      ...riffChunk('VP8 ', new Uint8Array([7, 7, 7])),
      ...riffChunk('EXIF', enc('GPS-LAT')),
      ...riffChunk('XMP ', enc('xmp!')),
    ];
    const webp = new Uint8Array([...enc('RIFF'), 0, 0, 0, 0, ...body]);
    new DataView(webp.buffer).setUint32(4, body.length, true);
    const out = stripMetadata(webp, 'image/webp');
    expect(has(out, 'GPS-LAT') || has(out, 'xmp!')).toBe(false);
    expect(out[20]).toBe(0x10); // only the alpha flag left
    expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
  });

  it('throws MalformedImageError on truncated files', () => {
    expect(() => stripMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 50]), 'image/jpeg')).toThrow(MalformedImageError);
  });
});
