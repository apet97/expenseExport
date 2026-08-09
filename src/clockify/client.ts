import {
  resolveClockifyApiBaseUrl,
  type ClockifyInstallationContext,
} from "@apet97/clockify-addon-sdk/clockify";
import {
  createClockifyClient,
  type ClockifyClient,
} from "clockify-sdk-ts-115/create-client";

export function buildClockifyClient(
  installation: ClockifyInstallationContext,
  fetchOverride?: typeof fetch,
): ClockifyClient {
  const baseUrl = resolveClockifyApiBaseUrl({ apiUrl: installation.apiUrl });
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
