import "server-only";

import {
  parseVibeEnvironmentMarker,
  VibeEnvironmentMode,
} from "@repo/database/scripts/vibe-environment";
import {
  readRuntimeSchemaComment,
  runtimePreviewSchema,
} from "./s3-keyspace-prefix";

export async function isSeededVibeEnvironmentRuntime(
  env: Readonly<Record<string, string | undefined>> = process.env,
  readSchemaComment: (
    schema: string
  ) => Promise<string | null> = readRuntimeSchemaComment
): Promise<boolean> {
  const schema = runtimePreviewSchema(env);
  if (schema === null) {
    return false;
  }
  const marker = parseVibeEnvironmentMarker(await readSchemaComment(schema));
  return marker?.mode === VibeEnvironmentMode.Seeded;
}
