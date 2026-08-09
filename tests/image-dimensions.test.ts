import { describe, expect, it } from "vitest";

import { readPngOrJpegDimensions } from "../src/pdf/image-dimensions.js";

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = Math.floor(value / 0x1000000) & 0xff;
  bytes[offset + 1] = Math.floor(value / 0x10000) & 0xff;
  bytes[offset + 2] = Math.floor(value / 0x100) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  writeUint32(bytes, 8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  writeUint32(bytes, 16, width);
  writeUint32(bytes, 20, height);
  return bytes;
}

function jpeg(width: number, height: number, marker = 0xc0): Uint8Array {
  return Uint8Array.from([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x12,
    0x34,
    0xff,
    0xff,
    marker,
    0x00,
    0x07,
    0x08,
    (height >>> 8) & 0xff,
    height & 0xff,
    (width >>> 8) & 0xff,
    width & 0xff,
  ]);
}

describe("readPngOrJpegDimensions", () => {
  it("reads strict big-endian PNG IHDR dimensions", () => {
    expect(readPngOrJpegDimensions(png(0x0102, 0x0304))).toEqual({
      width: 0x0102,
      height: 0x0304,
    });
  });

  it("requires a complete PNG signature and canonical first IHDR", () => {
    expect(() => readPngOrJpegDimensions(png(1, 1).subarray(0, 23))).toThrow();

    const badLength = png(1, 1);
    writeUint32(badLength, 8, 12);
    expect(() => readPngOrJpegDimensions(badLength)).toThrow();

    const badType = png(1, 1);
    badType[15] = 0x58;
    expect(() => readPngOrJpegDimensions(badType)).toThrow();

    const badSignature = png(1, 1);
    badSignature[7] = 0x00;
    expect(() => readPngOrJpegDimensions(badSignature)).toThrow();
  });

  it("reads JPEG SOF variants after sized, fill, and standalone markers", () => {
    const withStandaloneMarkers = Uint8Array.from([
      0xff,
      0xd8,
      0xff,
      0x01,
      0xff,
      0xd2,
      ...jpeg(640, 480, 0xcf).subarray(2),
    ]);

    expect(readPngOrJpegDimensions(withStandaloneMarkers)).toEqual({
      width: 640,
      height: 480,
    });
  });

  it.each([0xc0, 0xc3, 0xc5, 0xc7, 0xc9, 0xcb, 0xcd, 0xcf])(
    "accepts JPEG SOF marker 0x%s",
    (marker) => {
      expect(readPngOrJpegDimensions(jpeg(320, 200, marker))).toEqual({
        width: 320,
        height: 200,
      });
    },
  );

  it("rejects JPEG scan/end markers before SOF and missing marker prefixes", () => {
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0xff, 0xda])),
    ).toThrow();
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])),
    ).toThrow();
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0x12, 0x34])),
    ).toThrow();
  });

  it("rejects malformed and out-of-bounds JPEG segment lengths", () => {
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01])),
    ).toThrow();
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x05, 0x00])),
    ).toThrow();
    expect(() =>
      readPngOrJpegDimensions(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x06, 0, 0, 1, 0])),
    ).toThrow();
  });

  it.each([
    [png(0, 1), "zero PNG width"],
    [png(1, 0), "zero PNG height"],
    [jpeg(0, 1), "zero JPEG width"],
    [jpeg(1, 0), "zero JPEG height"],
    [png(10_001, 1), "oversized PNG width"],
    [jpeg(1, 10_001), "oversized JPEG height"],
    [png(5_000, 5_000), "oversized PNG pixel count"],
    [jpeg(5_000, 5_000), "oversized JPEG pixel count"],
  ])("rejects %s", (bytes) => {
    expect(() => readPngOrJpegDimensions(bytes as Uint8Array)).toThrow();
  });

  it("accepts dimensions exactly at the pixel limit", () => {
    expect(readPngOrJpegDimensions(png(10_000, 2_000))).toEqual({
      width: 10_000,
      height: 2_000,
    });
  });

  it("rejects non-PNG/JPEG magic and missing JPEG SOF", () => {
    expect(() => readPngOrJpegDimensions(Uint8Array.from([0x47, 0x49, 0x46]))).toThrow();
    expect(() =>
      readPngOrJpegDimensions(
        Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x12, 0x34]),
      ),
    ).toThrow();
  });
});
