import "server-only";
import type { LookupAllOptions, LookupOptions } from "node:dns";
import { lookup as dnsLookup } from "node:dns";
import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { Agent, request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { log } from "@repo/observability/log";
import { isInternalHost, unbracketIpv6Host } from "./credential";

const DEFAULT_HTTPS_PORT = 443;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const MIN_REPRESENTABLE_STATUS = 200;
const MAX_REPRESENTABLE_STATUS = 599;

const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export const EGRESS_LOG_TAG = "[pensero/egress]";

export const EgressBlockReason = {
  InsecureScheme: "insecure_scheme",
  Unresolvable: "unresolvable",
  NoAddresses: "no_addresses",
  InternalAddress: "internal_address",
  RedirectRefused: "redirect_refused",
  ResponseTooLarge: "response_too_large",
  UnrepresentableStatus: "unrepresentable_status",
} as const;
export type EgressBlockReason =
  (typeof EgressBlockReason)[keyof typeof EgressBlockReason];

export class EgressBlockedError extends Error {
  readonly reason: EgressBlockReason;

  constructor(reason: EgressBlockReason) {
    super(`Pensero egress refused: ${reason}`);
    this.name = "EgressBlockedError";
    this.reason = reason;
  }
}

export const pinnedLookup: LookupFunction = (hostname, options, callback) => {
  const allOptions: LookupAllOptions = { ...options, all: true };
  dnsLookup(hostname, allOptions, (error, addresses) => {
    if (error) {
      refuse(callback, hostname, EgressBlockReason.Unresolvable, 0);
      return;
    }
    if (addresses.length === 0) {
      refuse(callback, hostname, EgressBlockReason.NoAddresses, 0);
      return;
    }
    const blocked = addresses.filter((entry) =>
      isInternalHost(entry.address)
    ).length;
    if (blocked > 0) {
      refuse(callback, hostname, EgressBlockReason.InternalAddress, blocked);
      return;
    }
    if (isAllLookup(options)) {
      callback(null, addresses);
      return;
    }
    callback(null, addresses[0].address, addresses[0].family);
  });
};

export type PinnedTransport = (
  url: string | URL,
  init?: PinnedRequestInit
) => Promise<Response>;

export type PinnedRequestInit = Pick<
  RequestInit,
  "method" | "headers" | "signal" | "redirect"
>;

export const pinnedFetch: PinnedTransport = (url, init) =>
  fetchThroughPinnedAgent(url instanceof URL ? url : new URL(url), init);

const PINNED_AGENT = new Agent({
  lookup: pinnedLookup,
  maxCachedSessions: 0,
});

function refuse(
  callback: Parameters<LookupFunction>[2],
  hostname: string,
  reason: EgressBlockReason,
  blockedAddressCount: number
): void {
  logRefusal(hostname, reason, blockedAddressCount);
  callback(new EgressBlockedError(reason), []);
}

function logRefusal(
  hostname: string,
  reason: EgressBlockReason,
  blockedAddressCount: number
): void {
  log.error(`${EGRESS_LOG_TAG} Refused a credentialed fetch`, {
    hostname,
    reason,
    blockedAddressCount,
  });
}

function isRepresentableStatus(status: number): boolean {
  return (
    status >= MIN_REPRESENTABLE_STATUS && status <= MAX_REPRESENTABLE_STATUS
  );
}

function isAllLookup(options: LookupOptions): boolean {
  return options.all === true;
}

function fetchThroughPinnedAgent(
  url: URL,
  init: PinnedRequestInit | undefined
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    if (url.protocol !== "https:") {
      reject(new EgressBlockedError(EgressBlockReason.InsecureScheme));
      return;
    }
    const host = unbracketIpv6Host(url.hostname);
    if (isIP(host) !== 0 && isInternalHost(host)) {
      logRefusal(host, EgressBlockReason.InternalAddress, 1);
      reject(new EgressBlockedError(EgressBlockReason.InternalAddress));
      return;
    }
    const fail = (error: Error) => {
      reject(safeTransportError(error));
    };
    const request = httpsRequest(
      {
        hostname: host,
        port: url.port === "" ? DEFAULT_HTTPS_PORT : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: init?.method ?? "GET",
        headers: outgoingHeaders(init?.headers),
        agent: PINNED_AGENT,
        signal: init?.signal ?? undefined,
      },
      (response) => {
        responseFromIncomingMessage(response).then(resolve, fail);
      }
    );
    request.on("error", fail);
    request.end();
  });
}

export function responseFromIncomingMessage(
  message: IncomingMessage
): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const status = message.statusCode ?? 0;
    if (REDIRECT_STATUSES.has(status)) {
      message.resume();
      reject(new EgressBlockedError(EgressBlockReason.RedirectRefused));
      return;
    }
    if (!isRepresentableStatus(status)) {
      message.resume();
      reject(new EgressBlockedError(EgressBlockReason.UnrepresentableStatus));
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    message.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_RESPONSE_BYTES) {
        message.destroy();
        reject(new EgressBlockedError(EgressBlockReason.ResponseTooLarge));
        return;
      }
      chunks.push(chunk);
    });
    message.on("error", (error: Error) => {
      reject(safeTransportError(error));
    });
    message.on("end", () => {
      const body = NULL_BODY_STATUSES.has(status)
        ? null
        : Buffer.concat(chunks);
      resolve(
        new Response(body, {
          status,
          statusText: message.statusMessage ?? "",
          headers: responseHeaders(message.headers),
        })
      );
    });
  });
}

export class PenseroEgressTransportError extends Error {
  readonly code: string;

  constructor(code: string, cause: Error) {
    super(`Pensero egress transport failed: ${code}`, { cause });
    this.name = "PenseroEgressTransportError";
    this.code = code;
  }
}

function safeTransportError(error: Error): Error {
  if (error instanceof EgressBlockedError) {
    return error;
  }
  return new PenseroEgressTransportError(transportErrorCode(error), error);
}

function transportErrorCode(error: Error): string {
  if ("code" in error && typeof error.code === "string" && error.code !== "") {
    return error.code;
  }
  return error.name;
}

function outgoingHeaders(
  headers: HeadersInit | undefined
): Record<string, string> {
  const outgoing: Record<string, string> = {};
  if (!headers) {
    return outgoing;
  }
  if (headers instanceof Headers) {
    for (const [name, value] of headers.entries()) {
      outgoing[name] = value;
    }
    return outgoing;
  }
  if (Array.isArray(headers)) {
    for (const [name, value] of headers) {
      outgoing[name] = value;
    }
    return outgoing;
  }
  return { ...headers };
}

function responseHeaders(incoming: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming)) {
    if (typeof value === "string") {
      headers.append(name, value);
    } else if (Array.isArray(value)) {
      for (const entry of value) {
        headers.append(name, entry);
      }
    }
  }
  return headers;
}
