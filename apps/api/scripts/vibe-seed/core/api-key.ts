import type { PrismaClient } from "@repo/database";
import { apiKeysService } from "@/app/api-keys/service";
import type { PerfImportCredentials } from "../../perf-import-desktop-snapshot";
import { writeCredentialsFile } from "../../perf-import-desktop-snapshot-guards";

export const VIBE_API_KEY_NAME = "Local tooling";

export async function mintVibeApiKey(input: {
  organizationId: string;
  userId: string;
  outPath: string;
}): Promise<string> {
  const apiKey = await apiKeysService.generate(
    input.organizationId,
    input.userId,
    { name: VIBE_API_KEY_NAME }
  );
  const credentials: PerfImportCredentials = {
    apiBearer: apiKey.plaintext,
    organizationId: input.organizationId,
    userId: input.userId,
  };
  return writeCredentialsFile(input.outPath, credentials);
}

export async function ensureVibeApiKey(input: {
  prisma: PrismaClient;
  organizationId: string;
  userId: string;
}): Promise<void> {
  const existing = await input.prisma.apiKey.findFirst({
    where: {
      organizationId: input.organizationId,
      userId: input.userId,
      name: VIBE_API_KEY_NAME,
      revokedAt: null,
    },
    select: { id: true },
  });
  if (existing === null) {
    await apiKeysService.generate(input.organizationId, input.userId, {
      name: VIBE_API_KEY_NAME,
    });
  }
}
