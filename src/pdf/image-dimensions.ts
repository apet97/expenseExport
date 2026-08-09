export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const MAX_DIMENSION = 10_000;
const MAX_PIXELS = 20_000_000;

function readUint16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) * 0x100 + (bytes[offset + 1] ?? 0);
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) * 0x1000000 +
    (bytes[offset + 1] ?? 0) * 0x10000 +
    (bytes[offset + 2] ?? 0) * 0x100 +
    (bytes[offset + 3] ?? 0)
  );
}

function checkedDimensions(width: number, height: number): ImageDimensions {
  if (width <= 0 || height <= 0) {
    throw new Error("Image dimensions must be positive");
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new Error("Image dimensions exceed the supported limit");
  }
  if (width * height > MAX_PIXELS) {
    throw new Error("Image pixel count exceeds the supported limit");
  }
  return { width, height };
}

function hasPngSignature(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

function readPngDimensions(bytes: Uint8Array): ImageDimensions {
  if (bytes.length < 24) {
    throw new Error("PNG header is truncated");
  }
  if (readUint32(bytes, 8) !== 13) {
    throw new Error("PNG must start with a 13-byte IHDR chunk");
  }
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    throw new Error("PNG must start with an IHDR chunk");
  }
  return checkedDimensions(readUint32(bytes, 16), readUint32(bytes, 20));
}

function isStartOfFrame(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function isStandaloneMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

function readJpegDimensions(bytes: Uint8Array): ImageDimensions {
  let cursor = 2;

  while (cursor < bytes.length) {
    if (bytes[cursor] !== 0xff) {
      throw new Error("Invalid JPEG marker prefix");
    }
    while (bytes[cursor] === 0xff) {
      cursor += 1;
    }
    if (cursor >= bytes.length) {
      throw new Error("JPEG marker is truncated");
    }

    const marker = bytes[cursor];
    cursor += 1;
    if (marker === undefined) {
      throw new Error("JPEG marker is truncated");
    }
    if (isStandaloneMarker(marker)) {
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      throw new Error("JPEG has no start-of-frame before image data ends");
    }
    if (cursor + 2 > bytes.length) {
      throw new Error("JPEG segment length is truncated");
    }

    const segmentLength = readUint16(bytes, cursor);
    if (segmentLength < 2) {
      throw new Error("JPEG segment length is invalid");
    }
    if (cursor + segmentLength > bytes.length) {
      throw new Error("JPEG segment exceeds the input buffer");
    }

    if (isStartOfFrame(marker)) {
      if (segmentLength < 7) {
        throw new Error("JPEG start-of-frame segment is truncated");
      }
      const height = readUint16(bytes, cursor + 3);
      const width = readUint16(bytes, cursor + 5);
      return checkedDimensions(width, height);
    }

    cursor += segmentLength;
  }

  throw new Error("JPEG has no start-of-frame segment");
}

export function readPngOrJpegDimensions(bytes: Uint8Array): ImageDimensions {
  if (hasPngSignature(bytes)) {
    return readPngDimensions(bytes);
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return readJpegDimensions(bytes);
  }
  throw new Error("Unsupported image type");
}
