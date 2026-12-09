import "server-only";

import { log } from "@repo/observability/log";
import { z } from "zod";
import {
  desktopContractError,
  desktopContractSuccess,
} from "@/app/desktop/contract";
import {
  DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES,
  readBoundedJsonBody,
} from "@/app/desktop/route-helpers";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { desktopAuthorizeService } from "../service";

const tokenRequestValidator = z
  .object({
    code: z.string().trim().min(1).max(255),
    codeVerifier: z.string().trim().min(43).max(128),
    gatewayId: z.string().trim().min(1).max(255),
    redirectUri: z.string().trim().min(1).max(2048),
  })
  .strict();

async function handlePost(request: Request) {
  const { rawBody } = await readBoundedJsonBody(
    request,
    DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES
  );
  const parsedBody = tokenRequestValidator.safeParse(rawBody);
  if (!parsedBody.success) {
    return desktopContractError(400, "INVALID_DESKTOP_AUTHORIZE_TOKEN", false);
  }

  const outcome = await desktopAuthorizeService
    .redeem({
      code: parsedBody.data.code,
      codeVerifier: parsedBody.data.codeVerifier,
      gatewayId: parsedBody.data.gatewayId,
      redirectUri: parsedBody.data.redirectUri,
      request,
    })
    .catch((error: unknown) => {
      log.error("desktop_authorize_token_redeem_faulted", {
        reason: error instanceof Error ? error.message : String(error),
      });
      return null;
    });

  if (outcome === null) {
    return desktopContractError(503, "DESKTOP_AUTHORIZE_TOKEN_FAILED", true);
  }
  if (!outcome.ok) {
    switch (outcome.error) {
      case "pop_failed":
        return desktopContractError(403, "DESKTOP_SESSION_POP_REQUIRED", false);
      default:
        return desktopContractError(
          401,
          "DESKTOP_AUTHORIZE_TOKEN_INVALID",
          false
        );
    }
  }

  return desktopContractSuccess(outcome.value);
}

export const POST = withRequestCompleted(handlePost);
