import { Harness } from "@repo/api/src/types/agent-component";
import { z } from "zod";
import { INSTALLABLE_AGENT_COMPONENT_KINDS } from "../../shared/agent-component-install-contract.js";

export const MAX_INSTALL_CONTENT_CHARS = 8 * 1024 * 1024;

const SHA256_HEX = /^[0-9a-f]{64}$/;

const revisionShape = {
  kind: z.enum(INSTALLABLE_AGENT_COMPONENT_KINDS),
  componentKey: z.string().min(1).max(256),
  harness: z.enum(Harness).optional(),
  content: z.string().max(MAX_INSTALL_CONTENT_CHARS),
  hash: z.string().regex(SHA256_HEX),
};

export const installInspectRequestSchema = z.object(revisionShape).strict();

export const installWriteRequestSchema = z
  .object({
    ...revisionShape,
    targetPath: z.string().min(1).max(4096),
    expectedDiskHash: z.string().regex(SHA256_HEX).nullable(),
  })
  .strict();

export type InstallInspectRequest = z.infer<typeof installInspectRequestSchema>;
