import type { LogLevel } from "./config.js";

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY = /authorization|token|secret|api.?key/i;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

function sanitize(fields: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (fields === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => {
      if (SECRET_KEY.test(key)) return [key, "[REDACTED]"];
      return [key, typeof value === "string" ? value.replace(JWT, "[REDACTED]") : value];
    }),
  );
}

export function createLogger(level: LogLevel): Logger {
  const threshold = LEVEL_RANK[level];
  function write(entryLevel: LogLevel, message: string, fields?: Record<string, unknown>): void {
    if (LEVEL_RANK[entryLevel] < threshold) return;
    process.stdout.write(
      `${JSON.stringify({ time: new Date().toISOString(), level: entryLevel, message, ...sanitize(fields) })}\n`,
    );
  }
  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
  };
}
