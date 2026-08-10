import {
  createClockifyBridge,
  type ClockifyBridge,
  type ClockifyBrowserWindow,
} from "@apet97/clockify-addon-sdk/ui";

const REFRESH_TIMEOUT_MS = 5_000;
const PROACTIVE_REFRESH_INTERVAL_MS = 25 * 60 * 1_000;

export interface TokenAuthority {
  getToken(): string;
  refresh(): Promise<string | undefined>;
}

export interface TokenAuthorityHandle extends TokenAuthority {
  dispose(): void;
}

function isTokenBody(body: unknown): body is string {
  return typeof body === "string" && body.trim() !== "";
}

export function createTokenAuthority(
  bridge: ClockifyBridge,
  initialToken: string,
): TokenAuthorityHandle {
  let currentToken = initialToken;
  let disposed = false;
  const pending = new Set<(token: string | undefined) => void>();

  const unsubscribe = bridge.subscribe("refreshAddonToken", (body) => {
    if (!isTokenBody(body)) return;
    currentToken = body;
    const settle = [...pending];
    for (const finish of settle) finish(body);
  });

  function refresh(): Promise<string | undefined> {
    if (disposed) return Promise.resolve(undefined);

    return new Promise((resolve) => {
      let settled = false;
      const finish = (token: string | undefined) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        pending.delete(finish);
        resolve(token);
      };
      const timer = setTimeout(() => finish(undefined), REFRESH_TIMEOUT_MS);
      pending.add(finish);
      try {
        bridge.refreshAddonToken();
      } catch {
        finish(undefined);
      }
    });
  }

  const interval = setInterval(() => {
    if (!disposed) bridge.refreshAddonToken();
  }, PROACTIVE_REFRESH_INTERVAL_MS);

  return {
    getToken: () => currentToken,
    refresh,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(interval);
      unsubscribe();
      for (const finish of [...pending]) finish(undefined);
    },
  };
}

export interface AppBridge {
  readonly bridge: ClockifyBridge;
  readonly auth: TokenAuthorityHandle;
  dispose(): void;
}

export function setupBridge(
  window: ClockifyBrowserWindow,
  parentOrigin: string,
  initialToken: string,
): AppBridge {
  const bridge = createClockifyBridge({ window, parentOrigin });
  const auth = createTokenAuthority(bridge, initialToken);
  let disposed = false;

  return {
    bridge,
    auth,
    dispose() {
      if (disposed) return;
      disposed = true;
      auth.dispose();
      bridge.dispose();
    },
  };
}
