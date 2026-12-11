import "server-only";

import { log } from "@repo/observability/log";
import { z } from "zod";
import {
  apiKeysService,
  DesktopManagedKeyRotationConflictError,
} from "@/app/api-keys/service";
import { uuidValidator } from "@/app/compute-targets/validators";
import type { DesktopManagedKeyProvisionResponse } from "@/app/desktop/contract";
import { findActiveDeviceSession } from "@/app/desktop/session/service";
import { verifyDesktopSessionPop } from "@/lib/auth/desktop-session-pop";
import { normalizeEd25519SpkiPublicKeyPem } from "@/lib/auth/ed25519-spki-pem";
import type {
  AuthContext,
  AuthenticatedJsonResponse,
} from "@/lib/auth/with-auth";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";

const provisionRequestValidator = z
  .object({
    gatewayId: uuidValidator,
    gatewayPublicKeyPem: z.string().trim().min(1).max(16_384),
  })
  .strict();

export async function handleManagedKeyProvision(
  authContext: AuthContext,
  request: Request
): Promise<AuthenticatedJsonResponse<DesktopManagedKeyProvisionResponse>> {
  if (authContext.authMethod !== "desktop_session") {
    return forbiddenResponse();
  }

  const { body, errorResponse: parseErrorResponse } = await parseBody(
    request,
    provisionRequestValidator
  );
  if (parseErrorResponse) {
    return parseErrorResponse;
  }

  const gatewayPublicKeyPem = normalizeEd25519SpkiPublicKeyPem(
    body.gatewayPublicKeyPem
  );
  if (!gatewayPublicKeyPem) {
    return badRequestResponse("Invalid gateway public key");
  }

  const organizationId = authContext.user.organizationId;
  const userId = authContext.user.id;

  let session: Awaited<ReturnType<typeof findActiveDeviceSession>>;
  try {
    session = await findActiveDeviceSession({
      userId,
      organizationId,
      gatewayId: body.gatewayId,
    });
  } catch (error) {
    return errorResponse(
      "Failed to resolve desktop session for managed key provisioning",
      error
    );
  }

  if (!session) {
    return forbiddenResponse();
  }

  const sessionBoundKey = normalizeEd25519SpkiPublicKeyPem(
    session.boundPublicKey
  );
  if (!sessionBoundKey || sessionBoundKey !== gatewayPublicKeyPem) {
    return forbiddenResponse();
  }

  const pop = verifyDesktopSessionPop({
    request,
    boundPublicKeyPem: session.boundPublicKey,
    expectedGatewayId: session.gatewayId,
  });
  if (!pop.ok) {
    log.warn("desktop_managed_key_provision_pop_rejected", {
      sessionId: session.id,
      gatewayId: session.gatewayId,
      reason: pop.reason,
    });
    return forbiddenResponse();
  }

  try {
    const managedKey = await apiKeysService.rotateDesktopManagedKey({
      organizationId,
      userId,
      gatewayId: body.gatewayId,
      boundPublicKey: gatewayPublicKeyPem,
    });

    log.info("desktop_managed_key_provisioned", {
      apiKeyId: managedKey.id,
      organizationId,
      userId,
      gatewayId: body.gatewayId,
      sessionId: session.id,
    });

    return successResponse<DesktopManagedKeyProvisionResponse>({
      apiKey: managedKey.plaintext,
      source: "DESKTOP_MANAGED",
      gatewayId: body.gatewayId,
    });
  } catch (error) {
    if (error instanceof DesktopManagedKeyRotationConflictError) {
      return errorResponse(
        "Concurrent desktop-managed key provisioning conflict",
        error,
        409
      );
    }
    return errorResponse("Failed to provision desktop-managed key", error);
  }
}
