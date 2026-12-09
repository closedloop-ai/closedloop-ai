import { z } from "zod";
import {
  ALLOWED_DIRECTORIES_MAX_COUNT,
  ALLOWED_DIRECTORY_MAX_LENGTH,
  MACHINE_NAME_MAX_LENGTH,
  SUPPORTED_OPERATION_MAX_LENGTH,
  SUPPORTED_OPERATIONS_MAX_COUNT,
} from "@/lib/compute-target-field-limits";
import { jsonObjectValidator } from "@/lib/validators/json";
import {
  machineIdentityDigestSchema,
  reportInvalidMachineIdentity,
} from "./service/machine-identity";

export const uuidValidator = z.uuid();

const supportedOperationsSchema = z
  .array(z.string().trim().min(1).max(SUPPORTED_OPERATION_MAX_LENGTH))
  .max(SUPPORTED_OPERATIONS_MAX_COUNT);

const allowedDirectoriesSchema = z
  .array(z.string().trim().min(1).max(ALLOWED_DIRECTORY_MAX_LENGTH))
  .max(ALLOWED_DIRECTORIES_MAX_COUNT);

export const registerComputeTargetValidator = z.object({
  machineName: z.string().trim().min(1).max(MACHINE_NAME_MAX_LENGTH),
  platform: z.string().trim().min(1).max(80),
  capabilities: jsonObjectValidator.optional(),
  supportedOperations: supportedOperationsSchema,
  allowedDirectories: allowedDirectoriesSchema.optional(),
  pluginVersion: z.string().trim().min(1).max(120).optional(),
  machineIdentityDigest: machineIdentityDigestSchema.optional().catch(() => {
    reportInvalidMachineIdentity(["machineIdentityDigest"]);
    return undefined;
  }),
  /** ISS-12032: `null` clears an unprotected gatewayId; omitted leaves it alone. */
  gatewayId: uuidValidator.nullable().optional(),
});
