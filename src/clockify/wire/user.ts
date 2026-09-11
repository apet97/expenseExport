import type { NormalizedUser } from "../../domain/model.js";
import {
  isValidTimeZone,
  isWeekStart,
  optionalRecord,
  requireNonemptyString,
  requireRecord,
} from "./shared.js";
import type { UserNormalization } from "./types.js";

export function normalizeUser(raw: unknown): UserNormalization {
  const source = requireRecord(raw);
  const id = requireNonemptyString(source.id);
  const name = requireNonemptyString(source.name);
  const settings = optionalRecord(source.settings);
  const candidateTimeZone = settings?.timeZone;
  const validTimeZone =
    typeof candidateTimeZone === "string" &&
    candidateTimeZone.trim().length > 0 &&
    isValidTimeZone(candidateTimeZone);

  const user: NormalizedUser = {
    id,
    name,
    timeZone: validTimeZone ? candidateTimeZone : "UTC",
    weekStart: isWeekStart(settings?.weekStart) ? settings.weekStart : "MONDAY",
  };
  return validTimeZone
    ? { user }
    : { user, warning: `User ${name} has no valid timezone; UTC was used.` };
}
