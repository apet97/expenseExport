import { AppError } from "../../domain/errors.js";

export interface Deadline {
  /** Frozen per-request reason; deadline ownership is decided by identity, never by message. */
  readonly reason: Error;
  readonly deadlineAt: number;
  readonly signal: AbortSignal;
  /** Arms the timer. Call as the first statement of the try block whose finally calls clear(). */
  start(): void;
  /** Aborts with the own reason once the wall clock passes the deadline. Never throws. */
  expire(): void;
  /** expire(), then rethrow whatever aborted this deadline. */
  check(): void;
  clear(): void;
}

export function createDeadline(name: string, deadlineAt: number): Deadline {
  const reason = Object.freeze(new Error(name));
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expire = (): void => {
    if (!controller.signal.aborted && Date.now() >= deadlineAt) controller.abort(reason);
  };
  return {
    reason,
    deadlineAt,
    signal: controller.signal,
    start() {
      if (timer !== undefined) return;
      timer = setTimeout(() => controller.abort(reason), Math.max(0, deadlineAt - Date.now()));
      timer.unref?.();
    },
    expire,
    check() {
      expire();
      if (controller.signal.aborted) throw controller.signal.reason;
    },
    clear() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

export function throwOwnedDeadline(error: unknown, reasons: readonly Error[]): never {
  if (reasons.some((reason) => error === reason)) {
    throw new AppError("EXPORT_TIMEOUT", { cause: error });
  }
  throw error;
}
