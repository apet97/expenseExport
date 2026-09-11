import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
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

  it("requires an explicit encryption key for any non-development environment", () => {
    const directory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(directory);
    const baseEnv = {
      PUBLIC_BASE_URL: "https://example.invalid",
      CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
    };

    expect(() => loadConfig({ ...baseEnv, NODE_ENV: "production" }, directory)).toThrow(
      /TOKEN_ENCRYPTION_KEY_HEX/,
    );
    expect(existsSync(join(directory, "var", "key.hex"))).toBe(false);

    const stagingDirectory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(stagingDirectory);
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: "staging" }, stagingDirectory)).toThrow(
      /TOKEN_ENCRYPTION_KEY_HEX/,
    );
    expect(existsSync(join(stagingDirectory, "var", "key.hex"))).toBe(false);
  });

  it("accepts an explicit encryption key in production and does not generate a fallback", () => {
    const directory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(directory);
    const key = "00".repeat(32);
    const config = loadConfig(
      {
        NODE_ENV: "production",
        PUBLIC_BASE_URL: "https://example.invalid",
        CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
        TOKEN_ENCRYPTION_KEY_HEX: key,
      },
      directory,
    );
    expect(config.tokenEncryptionKeyHex).toBe(key);
    expect(existsSync(join(directory, "var", "key.hex"))).toBe(false);
  });

  it("requires an explicit key when NODE_ENV is empty or whitespace-padded", () => {
    const baseEnv = {
      PUBLIC_BASE_URL: "https://example.invalid",
      CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
    };

    const emptyDirectory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(emptyDirectory);
    expect(() => loadConfig({ ...baseEnv, NODE_ENV: "" }, emptyDirectory)).toThrow(
      /TOKEN_ENCRYPTION_KEY_HEX/,
    );
    expect(existsSync(join(emptyDirectory, "var", "key.hex"))).toBe(false);

    const paddedDirectory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(paddedDirectory);
    expect(() =>
      loadConfig({ ...baseEnv, NODE_ENV: "  production  " }, paddedDirectory),
    ).toThrow(/TOKEN_ENCRYPTION_KEY_HEX/);
    expect(existsSync(join(paddedDirectory, "var", "key.hex"))).toBe(false);
  });

  it("accepts a mixed-case Development NODE_ENV and generates a fallback key", () => {
    const directory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(directory);
    const config = loadConfig(
      {
        NODE_ENV: "Development",
        PUBLIC_BASE_URL: "https://example.invalid",
        CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
      },
      directory,
    );
    expect(config.tokenEncryptionKeyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(directory, "var/key.hex"), "utf8").trim()).toBe(
      config.tokenEncryptionKeyHex,
    );
  });

  it("falls back to var/key.hex when NODE_ENV is explicitly development", () => {
    const directory = mkdtempSync(join(tmpdir(), "expense-export-config-"));
    temporaryDirectories.push(directory);
    const config = loadConfig(
      {
        NODE_ENV: "development",
        PUBLIC_BASE_URL: "https://example.invalid",
        CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
      },
      directory,
    );
    expect(config.tokenEncryptionKeyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(directory, "var/key.hex"), "utf8").trim()).toBe(
      config.tokenEncryptionKeyHex,
    );
  });
});
