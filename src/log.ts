import { inspect } from "node:util";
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
const CIRCULAR = "[Circular]";
const REDACTED = "[REDACTED]";

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return value.replace(JWT, REDACTED);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) {
    try {
      return (value as Date).toJSON();
    } catch {
      return null;
    }
  }
  if (seen.has(value)) return CIRCULAR;
  seen.add(value);

  if (Array.isArray(value)) {
    const result = value.map((item) => sanitizeValue(item, seen));
    seen.delete(value);
    return result;
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    result[key] = SECRET_KEY.test(key) ? REDACTED : sanitizeValue(val, seen);
  }
  seen.delete(value);
  return result;
}

function sanitize(fields: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (fields === undefined) return undefined;
  return sanitizeValue(fields, new WeakSet()) as Record<string, unknown>;
}

function safeSerialize(value: unknown): string {
  return inspect(value, { depth: 10, breakLength: Infinity, maxStringLength: 10_000 });
}

export function createLogger(level: LogLevel): Logger {
  const threshold = LEVEL_RANK[level];
  function write(entryLevel: LogLevel, message: string, fields?: Record<string, unknown>): void {
    if (LEVEL_RANK[entryLevel] < threshold) return;

    const sanitized = sanitize(fields);
    const base = { time: new Date().toISOString(), level: entryLevel, message };
    const payload = sanitized === undefined ? base : { ...base, ...sanitized };

    let line: string;
    try {
      line = JSON.stringify(payload);
    } catch {
      if (sanitized === undefined) {
        line = JSON.stringify(base);
      } else {
        try {
          line = JSON.stringify({ ...base, fields: safeSerialize(sanitized) });
        } catch {
          line = JSON.stringify({ ...base, fields: "[UNSERIALIZABLE]" });
        }
      }
    }
    process.stdout.write(`${line}\n`);
  }
  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields),
  };
}
