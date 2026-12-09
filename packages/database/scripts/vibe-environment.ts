import type pg from "pg";
import { z } from "zod";
import { createSslClient, quoteIdentifier } from "./db-utils";
import { isPreviewSchema } from "./preview-schema";

export const VibeEnvironmentMode = {
  Seeded: "seeded",
  Blank: "blank",
} as const;
export type VibeEnvironmentMode =
  (typeof VibeEnvironmentMode)[keyof typeof VibeEnvironmentMode];

export const VibeEnvironmentState = {
  Pending: "pending",
  Ready: "ready",
} as const;
export type VibeEnvironmentState =
  (typeof VibeEnvironmentState)[keyof typeof VibeEnvironmentState];

export type VibeEnvironmentMarker = {
  mode: VibeEnvironmentMode;
  state: VibeEnvironmentState;
};

const vibeEnvironmentMarkerSchema = z.object({
  closedloopVibeEnvironment: z.object({
    mode: z.enum([VibeEnvironmentMode.Seeded, VibeEnvironmentMode.Blank]),
    state: z.enum([VibeEnvironmentState.Pending, VibeEnvironmentState.Ready]),
  }),
});

export const VIBE_ENVIRONMENT_KEY_ROOT = "vibe-environments/";

export function parseVibeEnvironmentMarker(
  comment: string | null | undefined
): VibeEnvironmentMarker | null {
  if (!comment) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(comment);
  } catch {
    return null;
  }
  const result = vibeEnvironmentMarkerSchema.safeParse(parsed);
  return result.success ? result.data.closedloopVibeEnvironment : null;
}

export function formatVibeEnvironmentMarker(
  marker: VibeEnvironmentMarker
): string {
  return JSON.stringify({
    closedloopVibeEnvironment: { mode: marker.mode, state: marker.state },
  });
}

export function vibeEnvironmentNeedsRebuild(
  current: VibeEnvironmentMarker | null,
  requested: VibeEnvironmentMode
): boolean {
  return !(
    current !== null &&
    current.mode === requested &&
    current.state === VibeEnvironmentState.Ready
  );
}

export function initialVibeEnvironmentMarker(
  mode: VibeEnvironmentMode
): VibeEnvironmentMarker {
  return {
    mode,
    state:
      mode === VibeEnvironmentMode.Blank
        ? VibeEnvironmentState.Ready
        : VibeEnvironmentState.Pending,
  };
}

export function vibeEnvironmentKeyPrefix(schema: string): string {
  if (!isPreviewSchema(schema)) {
    throw new Error(
      `vibeEnvironmentKeyPrefix refused: ${schema} is not a preview schema`
    );
  }
  return `${VIBE_ENVIRONMENT_KEY_ROOT}${schema}/`;
}

export function schemaOfVibeEnvironmentKey(key: string): string | null {
  if (!key.startsWith(VIBE_ENVIRONMENT_KEY_ROOT)) {
    return null;
  }
  const rest = key.slice(VIBE_ENVIRONMENT_KEY_ROOT.length);
  const slash = rest.indexOf("/");
  const schema = slash === -1 ? rest : rest.slice(0, slash);
  return isPreviewSchema(schema) ? schema : null;
}

export const READ_SCHEMA_COMMENT_SQL =
  "SELECT obj_description(oid, 'pg_namespace') AS comment FROM pg_catalog.pg_namespace WHERE nspname = $1";

type QueryClient = Pick<pg.Client, "query">;

export async function readSchemaComment(
  client: QueryClient,
  schema: string
): Promise<string | null> {
  const { rows } = await client.query<{ comment: string | null }>(
    READ_SCHEMA_COMMENT_SQL,
    [schema]
  );
  return rows[0]?.comment ?? null;
}

export async function writeSchemaComment(
  client: QueryClient,
  schema: string,
  comment: string | null
): Promise<void> {
  const literal =
    comment === null ? "NULL" : `'${comment.replace(/'/g, "''")}'`;
  await client.query(
    `COMMENT ON SCHEMA ${quoteIdentifier(schema)} IS ${literal}`
  );
}

export type VibeEnvironmentDbDeps = {
  createClient?: (databaseUrl: string) => pg.Client;
};

export async function readVibeEnvironmentMarker(
  databaseUrl: string,
  schema: string | null,
  deps: VibeEnvironmentDbDeps = {}
): Promise<VibeEnvironmentMarker | null> {
  if (!(schema && isPreviewSchema(schema))) {
    return null;
  }
  const client = (deps.createClient ?? createSslClient)(databaseUrl);
  await client.connect();
  try {
    return parseVibeEnvironmentMarker(await readSchemaComment(client, schema));
  } finally {
    await client.end();
  }
}

export async function writeVibeEnvironmentMarker(
  databaseUrl: string,
  schema: string,
  marker: VibeEnvironmentMarker,
  deps: VibeEnvironmentDbDeps = {}
): Promise<void> {
  if (!isPreviewSchema(schema)) {
    throw new Error(
      `writeVibeEnvironmentMarker refused: ${schema} is not a preview schema`
    );
  }
  const client = (deps.createClient ?? createSslClient)(databaseUrl);
  await client.connect();
  try {
    await writeSchemaComment(
      client,
      schema,
      formatVibeEnvironmentMarker(marker)
    );
  } finally {
    await client.end();
  }
}
