import type { MigrationPipelineDeps } from "./migration-pipeline";
import { isPreviewSchema } from "./preview-schema";
import {
  initialVibeEnvironmentMarker,
  type VibeEnvironmentMarker,
  type VibeEnvironmentMode,
  vibeEnvironmentNeedsRebuild,
} from "./vibe-environment";

export type VibeEnvironmentBuildDeps = Pick<
  MigrationPipelineDeps,
  | "dropSchema"
  | "ensureSchemaExists"
  | "readVibeEnvironmentMarker"
  | "writeVibeEnvironmentMarker"
>;

export type SchemaForBuild = {
  isNew: boolean;
  vibeEnvironment: VibeEnvironmentMarker | null;
  rebuilt: boolean;
};

export async function ensureSchemaForBuild(
  deps: VibeEnvironmentBuildDeps,
  databaseUrl: string,
  schema: string | null,
  requested: VibeEnvironmentMode | undefined
): Promise<SchemaForBuild> {
  if (requested === undefined) {
    const isNew = await deps.ensureSchemaExists(databaseUrl, schema);
    const vibeEnvironment = isPreviewSchema(schema)
      ? await deps.readVibeEnvironmentMarker(databaseUrl, schema)
      : null;
    return { isNew, vibeEnvironment, rebuilt: false };
  }
  if (!(schema && isPreviewSchema(schema))) {
    throw new Error(
      `Refusing to build a vibe environment in ${schema ?? "public"}: only branch preview schemas can be one (ISS-12056)`
    );
  }
  const current = await deps.readVibeEnvironmentMarker(databaseUrl, schema);
  const rebuilt = vibeEnvironmentNeedsRebuild(current, requested);
  if (rebuilt) {
    console.log(
      `↪ Rebuilding ${schema} empty as a ${requested} vibe environment (ISS-12056)`
    );
    await deps.dropSchema(databaseUrl, schema);
  }
  const isNew = await deps.ensureSchemaExists(databaseUrl, schema);
  if (!rebuilt) {
    return { isNew, vibeEnvironment: current, rebuilt };
  }
  const marker = initialVibeEnvironmentMarker(requested);
  await deps.writeVibeEnvironmentMarker(databaseUrl, schema, marker);
  return { isNew, vibeEnvironment: marker, rebuilt };
}
