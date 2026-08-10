import type {
  AddonRequest,
  RequestHandler,
} from "@apet97/clockify-addon-sdk";
import {
  createClockifyJsonResponse,
  getClockifyHeaderValues,
  verifyClockifyToken,
  type ClockifySignatureParser,
} from "@apet97/clockify-addon-sdk/clockify";

export interface Viewer {
  readonly userId: string;
  readonly workspaceId: string;
  readonly workspaceRole: string;
  readonly addonId: string;
}

export type ViewerRequestHandler = (
  request: AddonRequest,
  viewer: Viewer,
) => ReturnType<RequestHandler>;

const AUTHORIZATION_HEADER = "authorization";
const BEARER_PREFIX = "Bearer ";

function extractBearerToken(headers: AddonRequest["headers"]): string | undefined {
  const values = getClockifyHeaderValues(headers, AUTHORIZATION_HEADER);
  if (values.length !== 1) return undefined;

  const value = values[0];
  if (value === undefined || !value.startsWith(BEARER_PREFIX)) return undefined;

  const token = value.slice(BEARER_PREFIX.length).trim();
  return token === "" ? undefined : token;
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function unauthorized(): ReturnType<RequestHandler> {
  return createClockifyJsonResponse(
    {
      code: "UNAUTHORIZED",
      error: "Authentication is required.",
    },
    { status: 401 },
  );
}

export function requireViewer(
  parser: ClockifySignatureParser,
  handler: ViewerRequestHandler,
): RequestHandler {
  return async (request) => {
    const token = extractBearerToken(request.headers);
    const result = await verifyClockifyToken(parser, token, {
      requireExpiration: true,
    });
    if (!result.ok) return unauthorized();

    const { user, workspaceId, workspaceRole, addonId } = result.claims;
    if (
      !isNonblankString(user) ||
      !isNonblankString(workspaceId) ||
      !isNonblankString(workspaceRole) ||
      !isNonblankString(addonId)
    ) {
      return unauthorized();
    }

    return handler(request, {
      userId: user,
      workspaceId,
      workspaceRole,
      addonId,
    });
  };
}
