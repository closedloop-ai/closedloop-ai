import type { JsonObject } from "@repo/api/src/types/common";
import { Prisma } from "@repo/database";
import { parseJsonObject } from "@/lib/json-schema";

export function commentThreadMetadataObject(metadata: unknown): JsonObject {
  return metadata === Prisma.JsonNull ? {} : (parseJsonObject(metadata) ?? {});
}
