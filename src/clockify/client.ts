import {
  resolveClockifyApiBaseUrl,
  type ClockifyInstallationContext,
} from "@apet97/clockify-addon-sdk/clockify";
import {
  createClockifyClient,
  type ClockifyClient,
} from "clockify-sdk-ts-115/create-client";
import type { PersistedInstallationContext } from "../store.js";

export function buildClockifyClient(
  installation: ClockifyInstallationContext,
  fetchOverride?: typeof fetch,
): ClockifyClient {
  const { backendUrl } = installation as PersistedInstallationContext;
  const baseUrl = resolveClockifyApiBaseUrl({
    apiUrl: installation.apiUrl,
    ...(backendUrl === undefined ? {} : { backendUrl }),
  });
  if (baseUrl === undefined) {
    throw new TypeError("The installation does not contain a valid Clockify API URL.");
  }

  return createClockifyClient({
    addonToken: installation.authToken,
    baseUrl,
    timeoutInSeconds: 30,
    retryPolicy: { maxRetries: 4 },
    ...(fetchOverride === undefined ? {} : { fetch: fetchOverride }),
  });
}
