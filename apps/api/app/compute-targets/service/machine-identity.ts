import type { JsonObject } from "@repo/api/src/types/common";
import { log } from "@repo/observability/log";
import { buildValidationFailedPayload } from "@repo/observability/telemetry/emitter";
import { z } from "zod";
import { MACHINE_NAME_MAX_LENGTH } from "@/lib/compute-target-field-limits";
import { parseJsonObject } from "@/lib/json-schema";

export const MACHINE_IDENTITY_KEY = "_registrationMachineIdentityV1";
export const MACHINE_IDENTITY_DIGEST_FIELD = "machineIdentityDigest";
const HEX_DIGEST = /^[0-9a-f]{64}$/;
export const machineIdentityDigestSchema = z.string().regex(HEX_DIGEST);

const storedIdentitySchema = z.object({
  digest: machineIdentityDigestSchema,
  reportedNameAtSplit: z
    .string()
    .min(1)
    .max(MACHINE_NAME_MAX_LENGTH)
    .optional(),
  retiredGatewayIds: z.array(z.string().min(1)).optional(),
  sharedBinding: z
    .object({ targetId: z.uuid(), gatewayId: z.string().min(1) })
    .strict()
    .optional(),
});

export type StoredMachineIdentity = z.infer<typeof storedIdentitySchema>;

export const MACHINE_IDENTITY_STORAGE_VERSION = 1;
const versionedIdentitySchema = storedIdentitySchema.strict().extend({
  version: z.literal(MACHINE_IDENTITY_STORAGE_VERSION),
});

/** Private registration data may enter storage only through the identity decision. */
export function publicComputeTargetCapabilities(value: unknown): JsonObject {
  return stripPrivateComputeTargetCapabilities(parseJsonObject(value) ?? {});
}

function stripPrivateComputeTargetCapabilities(value: JsonObject): JsonObject {
  const capabilities = { ...value };
  delete capabilities[MACHINE_IDENTITY_KEY];
  delete capabilities[MACHINE_IDENTITY_DIGEST_FIELD];
  return capabilities;
}

/** Use only the current registration format. Never report stored values. */
export function readMachineIdentity(
  value: unknown
): StoredMachineIdentity | undefined {
  const stored = parseJsonObject(value)?.[MACHINE_IDENTITY_KEY];
  if (stored === undefined) {
    return undefined;
  }
  const result = versionedIdentitySchema.safeParse(stored);
  if (!result.success) {
    reportInvalidMachineIdentity(["capabilities", MACHINE_IDENTITY_KEY]);
    return undefined;
  }
  const { version: _version, ...identity } = result.data;
  return identity;
}

function storedMachineIdentity(identity: StoredMachineIdentity) {
  return { ...identity, version: MACHINE_IDENTITY_STORAGE_VERSION };
}

export function withMachineIdentity(
  capabilities: JsonObject,
  identity: StoredMachineIdentity | undefined
): JsonObject {
  return identity
    ? {
        ...capabilities,
        [MACHINE_IDENTITY_KEY]: storedMachineIdentity(identity),
      }
    : capabilities;
}

export function reportInvalidMachineIdentity(path: string[]): void {
  log.warn(
    JSON.stringify(
      buildValidationFailedPayload(undefined, [{ path, code: "custom" }])
    )
  );
}
