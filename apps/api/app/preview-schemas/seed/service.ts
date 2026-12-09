import { validateHost } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { sanitizeOperatorMessageFragment } from "@repo/database/scripts/migrate-deploy-recovery";
import { isPreviewSchema } from "@repo/database/scripts/preview-schema";
import { runPreviewSeedInProcess } from "@repo/database/scripts/preview-seed";
import {
  SeedAdmissionRefusal,
  withPreviewSeedAdmission,
} from "@repo/database/scripts/preview-seed-lock";
import { readVibeEnvironmentMarker } from "@repo/database/scripts/vibe-environment";
import { log } from "@repo/observability/log";
import {
  IAM_NOT_CONFIGURED_MESSAGE,
  mintSchemaUrls,
} from "../service/iam-schema-url";
import { SeedFailureReason } from "./constants";

const HOST_REFUSED_MESSAGE =
  "Refusing to seed a schema: this deployment is not wired to the allowlisted non-production database host";

export type SeedSchemaResult =
  | {
      ok: true;
      branch: string;
      schema: string;
      organizationId: string;
      userId: string;
      elapsedMs: number;
    }
  | {
      ok: true;
      branch: string;
      schema: string;
      skipped: typeof SEED_SKIPPED_VIBE_ENVIRONMENT;
    }
  | { ok: false; reason: SeedFailureReason; message: string };

export const SEED_SKIPPED_VIBE_ENVIRONMENT = "vibe_environment";

export async function seedPreviewSchema(
  branch: string,
  schema: string
): Promise<SeedSchemaResult> {
  const hostError = validateHost({
    pgHost: process.env.PGHOST,
    stagePgHost: process.env.STAGE_PGHOST,
  });
  if (hostError) {
    log.error("[preview-schema-seed] Refusing: host is not allowlisted", {
      branch,
      schema,
      hostError,
    });
    return {
      ok: false,
      reason: SeedFailureReason.HostNotAllowed,
      message: HOST_REFUSED_MESSAGE,
    };
  }

  if (!isPreviewSchema(schema)) {
    return {
      ok: false,
      reason: SeedFailureReason.NotAPreviewSchema,
      message: `Refusing to seed "${schema}": only preview schemas are seeded`,
    };
  }

  const urls = await mintSchemaUrls(schema);
  if (!urls) {
    return {
      ok: false,
      reason: SeedFailureReason.Failed,
      message: IAM_NOT_CONFIGURED_MESSAGE,
    };
  }

  if ((await readVibeEnvironmentMarker(urls.databaseUrl, schema)) !== null) {
    log.info("[preview-schema-seed] Skipping a vibe environment", {
      branch,
      schema,
    });
    return {
      ok: true,
      branch,
      schema,
      skipped: SEED_SKIPPED_VIBE_ENVIRONMENT,
    };
  }

  log.info("[preview-schema-seed] Seeding preview schema", { branch, schema });
  const admission = await withPreviewSeedAdmission(
    { databaseUrl: urls.databaseUrl, schema },
    () =>
      runPreviewSeedInProcess(
        urls.databaseUrl,
        schema,
        process.env,
        createSanitizedSeedLogger()
      )
  );

  if (!admission.admitted) {
    return refuseUnadmittedSeed(branch, schema, admission);
  }
  const result = admission.result;

  if (!result.ran) {
    return {
      ok: false,
      reason: SeedFailureReason.NotAPreviewSchema,
      message: `Refusing to seed "${schema}": only preview schemas are seeded`,
    };
  }
  if (!result.ok) {
    const message = sanitizeOperatorMessageFragment(result.error);
    log.error("[preview-schema-seed] Seed failed", {
      branch,
      schema,
      error: message,
    });
    return {
      ok: false,
      reason: SeedFailureReason.Failed,
      message: `Failed to seed schema "${schema}": ${message}`,
    };
  }

  const { organizationId, userId, elapsedMs } = result.summary;
  log.info("[preview-schema-seed] Preview schema seeded", {
    branch,
    schema,
    organizationId,
    elapsedMs,
  });
  return { ok: true, branch, schema, organizationId, userId, elapsedMs };
}

function refuseUnadmittedSeed(
  branch: string,
  schema: string,
  admission: { refusal: SeedAdmissionRefusal; detail: string }
): SeedSchemaResult {
  if (admission.refusal === SeedAdmissionRefusal.Contended) {
    log.info("[preview-schema-seed] Already seeding this schema", {
      branch,
      schema,
    });
    return {
      ok: false,
      reason: SeedFailureReason.AlreadyRunning,
      message: `A seed is already running for "${schema}"`,
    };
  }
  const detail = sanitizeOperatorMessageFragment(admission.detail);
  log.error("[preview-schema-seed] Seed admission unavailable", {
    branch,
    schema,
    error: detail,
  });
  return {
    ok: false,
    reason: SeedFailureReason.Failed,
    message: `Failed to seed schema "${schema}": could not acquire the seed admission lock: ${detail}`,
  };
}

export function createSanitizedSeedLogger(): Pick<
  Console,
  "log" | "warn" | "error"
> {
  const forward =
    (sink: (message: string, ...args: unknown[]) => void) =>
    (...args: unknown[]): void => {
      sink(args.map(sanitizeSeedLogArg).join(" "));
    };
  return {
    log: forward(log.info),
    warn: forward(log.warn),
    error: forward(log.error),
  };
}

function sanitizeSeedLogArg(arg: unknown): string {
  if (arg instanceof Error) {
    return sanitizeOperatorMessageFragment(
      arg.stack ?? `${arg.name}: ${arg.message}`
    );
  }
  return sanitizeOperatorMessageFragment(
    typeof arg === "string" ? arg : String(arg)
  );
}
