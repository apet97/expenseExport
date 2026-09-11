import type { AddonResponse, RequestHandler } from "@apet97/clockify-addon-sdk";
import { createClockifyJsonResponse } from "@apet97/clockify-addon-sdk/clockify";
import { ClockifyApiTimeoutError } from "clockify-sdk-ts-115";
import {
  ClockifyAbortError,
  getErrorCode,
  getRequestIdFromError,
  isClockifyApiError,
  isConnectionError,
} from "clockify-sdk-ts-115/errors";
import { isRawAbortError } from "../../clockify/collect.js";
import { AppError } from "../../domain/errors.js";
import type { Logger } from "../../log.js";
import { ERROR_STATUS } from "./constants.js";

export function errorResponse(error: AppError): AddonResponse {
  return createClockifyJsonResponse(
    { code: error.code, error: error.message },
    { status: ERROR_STATUS[error.code] },
  );
}

export function classifyError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ClockifyApiTimeoutError) {
    return new AppError("EXPORT_TIMEOUT", { cause: error });
  }
  if (isConnectionError(error) || error instanceof ClockifyAbortError) {
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  if (isClockifyApiError(error)) {
    const upstreamCode = getErrorCode(error);
    if (error.statusCode === 401 || error.statusCode === 403) {
      return new AppError("UPSTREAM_AUTH_FAILED", { cause: error });
    }
    if (error.statusCode === 429) {
      return new AppError("RATE_LIMITED", { cause: error });
    }
    if (
      upstreamCode === "1000" ||
      upstreamCode === "4003" ||
      upstreamCode === "4017"
    ) {
      return new AppError("UPSTREAM_AUTH_FAILED", { cause: error });
    }
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  if (isRawAbortError(error)) {
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  return new AppError("INTERNAL_ERROR", { cause: error });
}

export function withStableErrors(
  route: string,
  logger: Logger,
  handler: RequestHandler,
): RequestHandler {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      const mapped = classifyError(error);
      const requestId = getRequestIdFromError(error);
      const fields: Record<string, unknown> = {
        route,
        code: mapped.code,
        status: ERROR_STATUS[mapped.code],
      };
      if (requestId !== undefined) fields.requestId = requestId;
      logger.error("API route failed", fields);
      return errorResponse(mapped);
    }
  };
}
