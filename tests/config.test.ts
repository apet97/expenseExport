import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("loadConfig", () => {
  it("generates and reuses a private development encryption key", () => {
    const directory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(directory);
    const env = {
      PUBLIC_BASE_URL: "https://example.invalid",
      CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
    };
    const first = loadConfig(env, directory);
    const second = loadConfig(env, directory);
    expect(first.tokenEncryptionKeyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(second.tokenEncryptionKeyHex).toBe(first.tokenEncryptionKeyHex);
    expect(readFileSync(join(directory, "var/key.hex"), "utf8").trim()).toBe(
      first.tokenEncryptionKeyHex,
    );
    expect(statSync(join(directory, "var/key.hex")).mode & 0o777).toBe(0o600);
  });

  it("rejects a base URL that is not an HTTPS origin", () => {
    expect(() =>
      loadConfig({
        PUBLIC_BASE_URL: "http://example.invalid/path",
        CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
        TOKEN_ENCRYPTION_KEY_HEX: "00".repeat(32),
      }),
    ).toThrow(/PUBLIC_BASE_URL/);
  });
});
