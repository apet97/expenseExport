import { RELOAD_MESSAGE } from "./messages.js";
import type { TokenWindow } from "./types.js";

/** Captures the one permitted token before removing every token parameter from browser history. */
export function readAuthToken(target: TokenWindow): string {
  const current = new URL(target.location.href);
  const values = current.searchParams.getAll("auth_token");
  const token = values.length === 1 ? values[0]?.trim() : undefined;

  current.searchParams.delete("auth_token");
  target.history.replaceState(
    null,
    "",
    `${current.pathname}${current.search}${current.hash}`,
  );

  if (token === undefined || token === "") throw new Error(RELOAD_MESSAGE);
  return token;
}
