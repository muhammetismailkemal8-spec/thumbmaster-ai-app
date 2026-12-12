const MAX_DIMENSION = 4096;
const MAX_PIXELS = 12_000_000;

function dimensionsAllowed(width: number, height: number): boolean {
  return width > 0 && height > 0 && width <= MAX_DIMENSION && height <= MAX_DIMENSION &&
    width * height <= MAX_PIXELS;
}

/** Check the container and its image-bearing records before sending bytes upstream. */
export function matchesImageContainer(bytes: Buffer, mimeType: string): boolean {
  if (mimeType === 'image/png') {
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
    if (bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
        !dimensionsAllowed(bytes.readUInt32BE(16), bytes.readUInt32BE(20))) return false;
    let hasPixels = false;
    for (let offset = 33; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + length + 12;
      if (end > bytes.length) return false;
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (type === 'acTL') return false;
      if (type === 'IDAT' && length > 0) hasPixels = true;
      if (type === 'IEND') return hasPixels && length === 0 && end === bytes.length;
      offset = end;
    }
    return false;
  }

  if (mimeType === 'image/jpeg') {
    if (bytes.length < 14 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
    let hasFrame = false;
    for (let offset = 2; offset + 4 <= bytes.length;) {
      if (bytes[offset++] !== 0xff) return false;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (offset + 2 > bytes.length) return false;
      const length = bytes.readUInt16BE(offset);
      const end = offset + length;
      if (length < 2 || end > bytes.length - 2) return false;
      if (marker === 0xda) return hasFrame && length >= 6 && end < bytes.length - 2;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        hasFrame = length >= 8 && dimensionsAllowed(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
      }
      offset = end;
    }
    return false;
  }

  if (mimeType === 'image/webp') {
    if (bytes.length < 20 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
        bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
    let hasPixels = false;
    let offset = 12;
    for (; offset + 8 <= bytes.length;) {
      const length = bytes.readUInt32LE(offset + 4);
      const end = offset + 8 + length + (length % 2);
      if (end > bytes.length) return false;
      const type = bytes.toString('ascii', offset, offset + 4);
      const start = offset + 8;
      if (type === 'ANIM' || type === 'ANMF') return false;
      if (type === 'VP8X') {
        if (length !== 10 || (bytes[start] & 2) ||
            !dimensionsAllowed(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1)) return false;
      }
      if (type === 'VP8 ' || type === 'VP8L') {
        if (hasPixels) return false;
        if (type === 'VP8 ') {
          if (length <= 10 || !bytes.subarray(start + 3, start + 6).equals(Buffer.from('9d012a', 'hex')) ||
              !dimensionsAllowed(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff)) return false;
        } else {
          if (length <= 5 || bytes[start] !== 0x2f) return false;
          const bits = bytes.readUInt32LE(start + 1);
          if (!dimensionsAllowed((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)) return false;
        }
        hasPixels = true;
      }
      offset = end;
    }
    return hasPixels && offset === bytes.length;
  }

  return false;
}
