import type { IncomingMessage, ServerResponse } from "node:http";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import type {
  ComputeTargetCapabilities,
  HealthResponse,
} from "../shared/contracts.js";
import { isOriginAllowed } from "./gateway-cors-policy.js";

export type GatewayRouterOptions = {
  webAppOrigin: string;
  getWebAppOrigin?: () => string;
  machineName: string;
  version: string;
  capabilities: ComputeTargetCapabilities;
  getOnboardingCompleted?: () => boolean;
  getActivePort: () => number;
  prodOriginsOnly?: boolean;
  getGatewayId: () => string;
};

const MALFORMED_REQUEST_TARGET_CODE = "malformed_request_target";
export const UNHANDLED_REQUEST_ERROR_CODE = "unhandled_request_error";
const MAX_LOGGED_REQUEST_TARGET_CHARS = 120;

export class GatewayRouter {
  private readonly options: GatewayRouterOptions;

  constructor(options: GatewayRouterOptions) {
    this.options = options;
  }

  handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      this.routeRequest(request, response);
    } catch (error) {
      this.writeUnhandledRequestFailure(request, response, error);
    }
    return Promise.resolve();
  }

  private routeRequest(
    request: IncomingMessage,
    response: ServerResponse
  ): void {
    this.applyCorsHeaders(request, response);

    const method = request.method?.toUpperCase() ?? "GET";
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://localhost");
    } catch {
      gatewayLog.warn(
        "gateway-router",
        `${MALFORMED_REQUEST_TARGET_CODE} method=${method} status=400 target=${(request.url ?? "").slice(0, MAX_LOGGED_REQUEST_TARGET_CHARS)}`
      );
      response.statusCode = 400;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "malformed request target" }));
      return;
    }

    if (method === "OPTIONS") {
      response.statusCode = 204;
      response.end();
      return;
    }

    if (method === "GET" && url.pathname === "/health") {
      const health: HealthResponse = {
        status: "ok",
        machineName: this.options.machineName,
        capabilities: this.options.capabilities,
        gatewayId: this.options.getGatewayId() || undefined,
        onboardingCompleted: this.options.getOnboardingCompleted?.() ?? false,
        version: this.options.version,
        port: this.options.getActivePort(),
      };
      response.statusCode = 200;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(health));
      return;
    }

    response.statusCode = 404;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ error: "route not found" }));
  }

  private applyCorsHeaders(
    request: IncomingMessage,
    response: ServerResponse
  ): void {
    const requestOrigin = firstHeaderValue(request.headers.origin);
    const resolvedWebAppOrigin =
      this.options.getWebAppOrigin?.() ?? this.options.webAppOrigin;
    const allowed = this.isOriginAllowed(requestOrigin);

    response.setHeader(
      "Access-Control-Allow-Origin",
      allowed && requestOrigin ? requestOrigin : resolvedWebAppOrigin
    );
    response.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Access-Control-Allow-Credentials", "false");
    response.setHeader(
      "Vary",
      "Origin,Access-Control-Request-Headers,Access-Control-Request-Private-Network"
    );

    const privateNetworkRequest = firstHeaderValue(
      request.headers["access-control-request-private-network"]
    );
    if (privateNetworkRequest?.toLowerCase() === "true" && allowed) {
      response.setHeader("Access-Control-Allow-Private-Network", "true");
    }
  }

  private isOriginAllowed(origin: string | null | undefined): boolean {
    const webAppOrigin =
      this.options.getWebAppOrigin?.() ?? this.options.webAppOrigin;
    return isOriginAllowed(origin, {
      webAppOrigin,
      prodOriginsOnly: this.options.prodOriginsOnly ?? false,
    });
  }

  private writeUnhandledRequestFailure(
    request: IncomingMessage,
    response: ServerResponse,
    error: unknown
  ): void {
    const method = request.method?.toUpperCase() ?? "GET";
    const target = (request.url ?? "").slice(
      0,
      MAX_LOGGED_REQUEST_TARGET_CHARS
    );
    const detail = (
      error instanceof Error ? error.message : String(error)
    ).slice(0, MAX_LOGGED_REQUEST_TARGET_CHARS);
    gatewayLog.error(
      "gateway-router",
      `${UNHANDLED_REQUEST_ERROR_CODE} method=${method} target=${target} error=${detail} status=500`
    );
    if (response.headersSent) {
      response.destroy();
      return;
    }
    try {
      response.statusCode = 500;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ error: "internal error" }));
    } catch {
      response.destroy();
    }
  }
}

function firstHeaderValue(value: string | string[] | undefined): string | null {
  if (!value) {
    return null;
  }
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value;
}
