import { internalBodyLimit } from "@repo/http-service/body-limit";
import { describeCause } from "@repo/http-service/describe-cause";
import { emptyResponse, serviceErrorHandler } from "@repo/http-service/errors";
import {
  type InternalAuthVariables,
  requireInternalAuth,
} from "@repo/http-service/internal-auth";
import {
  createInternalOidcVerifier as createOidcVerifier,
  type InternalOidcConfig,
  type InternalOidcVerifier,
  type InternalOidcVerifierOptions,
} from "@repo/http-service/internal-oidc";
import type { InternalStsVerifier } from "@repo/http-service/internal-sts";
import { jsonBody } from "@repo/http-service/json-body";
import type { NodeBindings } from "@repo/http-service/node-listener";
import { tokenBucketRateLimit } from "@repo/http-service/rate-limit";
import { log } from "@repo/observability/log";
import { parseChannelAddress } from "@repo/realtime-contract/channels";
import {
  type BusMessage,
  BusOp,
  internalPublishBodySchema,
  internalRevokeBodySchema,
  RealtimeInternalPath,
} from "@repo/realtime-contract/internal";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { revokeTargetField } from "../bus/apply";
import type { RealtimeBus } from "../bus/bus";
import {
  type InternalRequestRecord,
  recordInternalRequest,
} from "../telemetry/spans";

export type InternalHandlerOptions = {
  verifyOidc: InternalOidcVerifier;
  verifySts?: InternalStsVerifier;
  bus: Pick<RealtimeBus, "publish">;
  now?: () => number;
};

type InternalRecordVariables = {
  described?: Pick<InternalRequestRecord, "kind" | "type" | "revokeTarget">;
};

export function internalRoutes(
  options: InternalHandlerOptions
): Hono<InternalEnv> {
  const app = new Hono<InternalEnv>();
  const authenticate = requireInternalAuth({
    verifyOidc: options.verifyOidc,
    verifySts: options.verifySts,
  });
  const rateLimit = tokenBucketRateLimit(
    {
      burst: INTERNAL_REQUEST_BURST,
      refillPerSecond: INTERNAL_REQUEST_REFILL_PER_SECOND,
    },
    options.now ?? Date.now,
    { code: null }
  );
  const capBody = internalBodyLimit({
    maxBytes: MAX_INTERNAL_BODY_BYTES,
    status: HTTP_BAD_REQUEST,
    code: null,
  });
  const { Publish, Revoke } = RealtimeInternalPath;
  app.all(Publish, recordInternalRequests(Publish), postOnly);
  app.post(
    Publish,
    authenticate,
    rateLimit,
    capBody,
    jsonBody(internalPublishBodySchema, ANY_CONTENT_TYPE),
    (c) =>
      publishToBus(
        c,
        Publish,
        { op: BusOp.Publish, ...c.req.valid("json") },
        options.bus
      )
  );
  app.all(Revoke, recordInternalRequests(Revoke), postOnly);
  app.post(
    Revoke,
    authenticate,
    rateLimit,
    capBody,
    jsonBody(internalRevokeBodySchema, ANY_CONTENT_TYPE),
    (c) =>
      publishToBus(
        c,
        Revoke,
        { op: BusOp.Revoke, target: c.req.valid("json").target },
        options.bus
      )
  );
  app.onError(
    serviceErrorHandler(INTERNAL_REQUEST_FAULT_EVENT, {
      message: INTERNAL_REQUEST_FAULT_MESSAGE,
      code: null,
    })
  );
  return app;
}

function recordInternalRequests(
  path: RealtimeInternalPath
): MiddlewareHandler<InternalEnv> {
  return async (c, next) => {
    await next();
    const { status } = c.res;
    if (c.error) {
      recordInternalRequest({ path, status });
      return;
    }
    const auth = c.get("internalAuth");
    const oidcRejection = c.get("internalOidcRejection");
    const stsRejection = c.get("internalStsRejection");
    recordInternalRequest({
      path,
      status,
      ...(auth === undefined ? {} : { auth }),
      ...(oidcRejection === undefined ? {} : { oidcRejection }),
      ...(stsRejection === undefined ? {} : { stsRejection }),
      ...c.get("described"),
    });
  };
}

const postOnly: MiddlewareHandler<InternalEnv> = async (c, next) => {
  if (c.req.method !== "POST") {
    return emptyResponse(c, HTTP_METHOD_NOT_ALLOWED);
  }
  await next();
};

async function publishToBus(
  c: Context<InternalEnv>,
  path: RealtimeInternalPath,
  message: BusMessage,
  bus: Pick<RealtimeBus, "publish">
): Promise<Response> {
  c.set("described", describeMessage(message));
  try {
    await bus.publish(message);
  } catch (error) {
    log.warn("Realtime bus publish failed", {
      event: BUS_PUBLISH_FAILED_EVENT,
      path,
      cause: describeCause(error),
    });
    return emptyResponse(c, HTTP_SERVICE_UNAVAILABLE);
  }
  if (message.op === BusOp.Publish) {
    log.info("Realtime accepted an internal publish", {
      event: INTERNAL_PUBLISH_ACCEPTED_EVENT,
      path,
      status: HTTP_ACCEPTED,
      ...c.get("described"),
    });
  }
  return emptyResponse(c, HTTP_ACCEPTED);
}

function describeMessage(
  message: BusMessage
): Pick<InternalRequestRecord, "kind" | "type" | "revokeTarget"> {
  if (message.op === BusOp.Publish) {
    return {
      kind: parseChannelAddress(message.channel)?.kind,
      type: message.type,
    };
  }
  return { revokeTarget: revokeTargetField(message.target) };
}

const ANY_CONTENT_TYPE = { anyContentType: true, code: null };
const HTTP_ACCEPTED = 202;
const HTTP_BAD_REQUEST = 400;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_SERVICE_UNAVAILABLE = 503;

export const INTERNAL_REQUEST_BURST = 500;
export const INTERNAL_REQUEST_REFILL_PER_SECOND = 200;
export const MAX_INTERNAL_BODY_BYTES = 16 * 1024;

export const BUS_PUBLISH_FAILED_EVENT = "realtime.bus_publish_failed";
export const INTERNAL_PUBLISH_ACCEPTED_EVENT =
  "realtime.internal_publish_accepted";
export const INTERNAL_REQUEST_FAULT_EVENT = "realtime.internal_request_fault";
export const INTERNAL_REQUEST_FAULT_MESSAGE =
  "Realtime internal request failed";

export function createInternalOidcVerifier(
  config: InternalOidcConfig,
  options: Omit<InternalOidcVerifierOptions, "unavailableEvent"> = {}
): InternalOidcVerifier {
  return createOidcVerifier(config, {
    ...options,
    unavailableEvent: INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT,
  });
}

export const INTERNAL_OIDC_JWKS_UNAVAILABLE_EVENT =
  "realtime.internal_oidc_jwks_unavailable";

type InternalEnv = {
  Bindings: NodeBindings;
  Variables: InternalAuthVariables & InternalRecordVariables;
};
