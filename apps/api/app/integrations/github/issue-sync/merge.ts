import { isDeepStrictEqual } from "node:util";
import type { Prisma } from "@repo/database";

type JsonObject = Prisma.JsonObject;

export function mergeGitHubFields(
  base: JsonObject,
  local: JsonObject,
  remote: JsonObject
) {
  const merged = { ...local };
  const conflicts: JsonObject = {};
  for (const field of new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])) {
    if (isDeepStrictEqual(remote[field], base[field])) {
      continue;
    }
    if (
      isDeepStrictEqual(local[field], base[field]) ||
      isDeepStrictEqual(local[field], remote[field])
    ) {
      if (Object.hasOwn(remote, field)) {
        merged[field] = remote[field];
      } else {
        delete merged[field];
      }
    } else {
      conflicts[field] = {
        ...(Object.hasOwn(local, field) ? { local: local[field] } : {}),
        ...(Object.hasOwn(remote, field) ? { remote: remote[field] } : {}),
      };
    }
  }
  return { merged, conflicts };
}
