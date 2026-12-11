import { normalizePreviewSchemaName } from "@repo/database/schema-utils";
import { deriveBranchSchemaName } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { log } from "@repo/observability/log";

const PREVIEW_SCHEMA_BOOTSTRAP_VAR = "PREVIEW_SCHEMA_BOOTSTRAP";

const PREVIEW_SCHEMA_BOOTSTRAP_ENABLED_VALUES = new Set([
  "1",
  "true",
  "yes",
  "on",
]);

const PREVIEW_VERCEL_ENV = "preview";

let bootstrapAttempt: Promise<void> | null = null;

export function isPreviewSchemaBootstrapEnabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (env.VERCEL_ENV !== PREVIEW_VERCEL_ENV) {
    return false;
  }
  const raw = env[PREVIEW_SCHEMA_BOOTSTRAP_VAR];
  return (
    raw !== undefined &&
    PREVIEW_SCHEMA_BOOTSTRAP_ENABLED_VALUES.has(raw.trim().toLowerCase())
  );
}

export function ensurePreviewSchemaBootstrap(
  env: NodeJS.ProcessEnv = process.env
): Promise<void> {
  if (!isPreviewSchemaBootstrapEnabled(env)) {
    return Promise.resolve();
  }

  const branch = env.VERCEL_GIT_COMMIT_REF;
  if (!branch) {
    log.warn("[preview-schema-bootstrap] No VERCEL_GIT_COMMIT_REF; skipping");
    return Promise.resolve();
  }

  if (bootstrapAttempt) {
    return bootstrapAttempt;
  }

  const attempt = runBootstrap(branch);
  bootstrapAttempt = attempt;
  attempt.catch(() => {
    if (bootstrapAttempt === attempt) {
      bootstrapAttempt = null;
    }
  });
  return attempt;
}

async function runBootstrap(branch: string): Promise<void> {
  const schema = deriveBranchSchemaName(branch, normalizePreviewSchemaName);
  log.info("[preview-schema-bootstrap] Bootstrapping preview schema", {
    branch,
    schema,
  });

  const { ensureSchemaAtHead } = await import(
    "@/app/preview-schemas/ensure/service"
  );
  const result = await ensureSchemaAtHead(branch, schema);

  if (!result.ok) {
    throw new Error(
      `Preview schema bootstrap failed for "${schema}": ${result.message}`
    );
  }

  log.info("[preview-schema-bootstrap] Preview schema is at head", {
    branch,
    schema,
    invalidIndexes: result.invalidIndexes,
  });
}
