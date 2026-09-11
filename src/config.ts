import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface AppConfig {
  readonly port: number;
  readonly publicBaseUrl: string;
  readonly clockifyParentOrigin: string;
  readonly databasePath: string;
  readonly addonKey: string;
  readonly tokenEncryptionKeyHex: string;
  readonly logLevel: LogLevel;
}

const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];

function readPort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 8790;
  if (!/^\d+$/.test(raw)) throw new Error("PORT must be an integer from 1 through 65535.");
  const value = Number(raw);
  if (value < 1 || value > 65_535) throw new Error("PORT must be an integer from 1 through 65535.");
  return value;
}

function readHttpsOrigin(raw: string | undefined, name: string): string {
  if (raw === undefined || raw.trim() === "") throw new Error(`${name} is required.`);
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.origin !== raw || url.username || url.password) {
    throw new Error(`${name} must be an HTTPS origin without a path, query, or credentials.`);
  }
  return url.origin;
}

function readLogLevel(raw: string | undefined): LogLevel {
  if (raw === undefined || raw.trim() === "") return "info";
  if (!LOG_LEVELS.includes(raw as LogLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(", ")}.`);
  }
  return raw as LogLevel;
}

function validateKey(value: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error("TOKEN_ENCRYPTION_KEY_HEX must contain exactly 64 hexadecimal characters.");
  }
  return value.toLowerCase();
}

function readEncryptionKey(env: NodeJS.ProcessEnv, workingDirectory: string): string {
  const configured = env.TOKEN_ENCRYPTION_KEY_HEX;
  if (configured !== undefined && configured.trim() !== "") return validateKey(configured.trim());
  const nodeEnv = env.NODE_ENV?.trim().toLowerCase();
  if (nodeEnv !== undefined && nodeEnv !== "development") {
    throw new Error("TOKEN_ENCRYPTION_KEY_HEX is required when NODE_ENV is not development.");
  }

  const keyPath = resolve(workingDirectory, "var/key.hex");
  try {
    return validateKey(readFileSync(keyPath, "utf8").trim());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  const generated = randomBytes(32).toString("hex");
  writeFileSync(keyPath, `${generated}\n`, { encoding: "utf8", mode: 0o600, flag: "wx" });
  chmodSync(keyPath, 0o600);
  return generated;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  workingDirectory = process.cwd(),
): AppConfig {
  const databasePath = env.DATABASE_PATH?.trim() || resolve(workingDirectory, "var/app.sqlite");
  return {
    port: readPort(env.PORT),
    publicBaseUrl: readHttpsOrigin(env.PUBLIC_BASE_URL, "PUBLIC_BASE_URL"),
    clockifyParentOrigin: readHttpsOrigin(
      env.CLOCKIFY_PARENT_ORIGIN,
      "CLOCKIFY_PARENT_ORIGIN",
    ),
    databasePath,
    addonKey: env.ADDON_KEY?.trim() || "approval-pdf-export",
    tokenEncryptionKeyHex: readEncryptionKey(env, workingDirectory),
    logLevel: readLogLevel(env.LOG_LEVEL),
  };
}
