import "server-only";

import { z } from "zod";
import {
  DesktopConnectRejectionCause,
  DesktopConnectStage,
  desktopConnectRejected,
  desktopContractError,
  desktopContractSuccess,
} from "@/app/desktop/contract";
import {
  DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES,
  readBoundedJsonBody,
} from "@/app/desktop/route-helpers";
import { canonicalizeTrustedOrigin } from "@/lib/auth/canonical-trusted-origin";
import { normalizeEd25519SpkiPublicKeyPem } from "@/lib/auth/ed25519-spki-pem";
import { resolveSessionUser } from "@/lib/auth/session-user";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { desktopAuthorizeService } from "./service";

const authorizeRequestValidator = z
  .object({
    webAppOrigin: z.string().trim().min(1).max(2048),
    gatewayId: z.string().trim().min(1).max(255),
    gatewayPublicKeyPem: z.string().trim().min(1).max(4096),
    codeChallenge: z.string().trim().min(1).max(255),
    codeChallengeMethod: z.string().trim().min(1).max(16),
    redirectUri: z.string().trim().min(1).max(2048),
  })
  .strict();

async function handlePost(request: Request) {
  let session: Awaited<ReturnType<typeof resolveSessionUser>>;
  try {
    session = await resolveSessionUser();
  } catch {
    return desktopConnectRejected(503, "DESKTOP_AUTHORIZE_FAILED", true, {
      stage: DesktopConnectStage.Authorize,
      cause: DesktopConnectRejectionCause.SessionLookupFaulted,
    });
  }
  if (!session) {
    return desktopContractError(401, "SESSION_REQUIRED", false);
  }

  const { rawBody } = await readBoundedJsonBody(
    request,
    DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES
  );
  const parsedBody = authorizeRequestValidator.safeParse(rawBody);
  if (!parsedBody.success) {
    return desktopContractError(400, "INVALID_DESKTOP_AUTHORIZE", false);
  }

  const webAppOrigin = canonicalizeTrustedOrigin(parsedBody.data.webAppOrigin);
  const requestOriginHeader = request.headers.get("origin");
  const requestOrigin = requestOriginHeader
    ? canonicalizeTrustedOrigin(requestOriginHeader)
    : null;
  if (!(webAppOrigin && requestOrigin && requestOrigin === webAppOrigin)) {
    return desktopContractError(403, "DESKTOP_AUTHORIZE_FORBIDDEN", false);
  }

  const gatewayPublicKeyPem = normalizeEd25519SpkiPublicKeyPem(
    parsedBody.data.gatewayPublicKeyPem
  );
  if (!gatewayPublicKeyPem) {
    return desktopContractError(400, "INVALID_DESKTOP_AUTHORIZE", false);
  }

  const outcome = await desktopAuthorizeService
    .mint({
      userId: session.user.id,
      organizationId: session.user.organizationId,
      gatewayId: parsedBody.data.gatewayId,
      gatewayPublicKeyPem,
      codeChallenge: parsedBody.data.codeChallenge,
      codeChallengeMethod: parsedBody.data.codeChallengeMethod,
      redirectUri: parsedBody.data.redirectUri,
    })
    .catch(() => null);

  if (outcome === null) {
    return desktopContractError(503, "DESKTOP_AUTHORIZE_FAILED", true);
  }
  if (!outcome.ok) {
    return desktopContractError(
      400,
      "DESKTOP_AUTHORIZE_INVALID_REQUEST",
      false
    );
  }

  return desktopContractSuccess(outcome.value);
}

export const POST = withRequestCompleted(handlePost);
