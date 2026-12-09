import { spawnSync } from "node:child_process";
import { open, rm } from "node:fs/promises";
import { dirname, resolve as resolvePath } from "node:path";
import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";

const PERF_DATABASE_NAME = "closedloop_perf";

const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1"]);

const LEADING_SLASH = /^\//;

const CREDENTIALS_FILE_MODE = 0o600;

export const PERF_API_KEY_NAME = `perf-workload (${PERF_DATABASE_NAME})`;

export const GuardRefusalCode = {
  ArgsInvalid: "args_invalid",
  DatabaseUrlMissing: "database_url_missing",
  DatabaseUrlUnparseable: "database_url_unparseable",
  DatabaseUrlNotLocal: "database_url_not_local",
  DatabaseUrlNotPerfDatabase: "database_url_not_perf_database",
  OutPathNotGitIgnored: "out_path_not_git_ignored",
  OrganizationAmbiguous: "organization_ambiguous",
  UserAmbiguous: "user_ambiguous",
} as const;
export type GuardRefusalCode =
  (typeof GuardRefusalCode)[keyof typeof GuardRefusalCode];

export type Refusal = { code: GuardRefusalCode; message: string };

export type ResolvedIdentity = { organizationId: string; userId: string };

function refuse(code: GuardRefusalCode, message: string): Refusal {
  return { code, message };
}

export function checkDatabaseUrl(
  databaseUrl: string | undefined
): Result<true, Refusal> {
  if (!databaseUrl?.trim()) {
    return Result.err(
      refuse(
        GuardRefusalCode.DatabaseUrlMissing,
        "DATABASE_URL is not set — point it at the local closedloop_perf database."
      )
    );
  }
  const parsed = URL.parse(databaseUrl.trim());
  if (parsed === null) {
    return Result.err(
      refuse(
        GuardRefusalCode.DatabaseUrlUnparseable,
        "DATABASE_URL is not a parseable URL — refusing to connect."
      )
    );
  }
  if (!LOCAL_DATABASE_HOSTS.has(parsed.hostname)) {
    return Result.err(
      refuse(
        GuardRefusalCode.DatabaseUrlNotLocal,
        `DATABASE_URL host is '${parsed.hostname}', expected localhost or 127.0.0.1 — refusing to write to a remote database.`
      )
    );
  }
  const databaseName = parsed.pathname.replace(LEADING_SLASH, "");
  if (databaseName !== PERF_DATABASE_NAME) {
    return Result.err(
      refuse(
        GuardRefusalCode.DatabaseUrlNotPerfDatabase,
        `DATABASE_URL database is '${databaseName}', expected ${PERF_DATABASE_NAME} — refusing to write to a non-perf database.`
      )
    );
  }
  return Result.ok(true);
}

export function checkOutPathIsGitIgnored(
  outPath: string
): Result<string, Refusal> {
  const directory = dirname(resolvePath(outPath));
  const probe = spawnSync(
    "git",
    ["check-ignore", "--quiet", "--", `${directory}/`],
    {
      cwd: process.cwd(),
      encoding: "utf8",
    }
  );
  if (probe.error || probe.status !== 0) {
    return Result.err(
      refuse(
        GuardRefusalCode.OutPathNotGitIgnored,
        `--out directory '${directory}' is not proven git-ignored (git check-ignore exited ${probe.status ?? "with a spawn error"}) — refusing to write credentials somewhere git would commit them.`
      )
    );
  }
  return Result.ok(directory);
}

export async function resolveIdentity(
  overrides: { organizationId?: string; userId?: string } = {}
): Promise<Result<ResolvedIdentity, Refusal>> {
  const organizationId =
    overrides.organizationId ?? (await findSoleOrganizationId());
  if (organizationId === null) {
    return Result.err(
      refuse(
        GuardRefusalCode.OrganizationAmbiguous,
        `${PERF_DATABASE_NAME} does not hold exactly one organization — pass --organization-id <uuid> (and --user-id <uuid>) to say which identity to import as.`
      )
    );
  }
  const userId = overrides.userId ?? (await findSoleUserId(organizationId));
  if (userId === null) {
    return Result.err(
      refuse(
        GuardRefusalCode.UserAmbiguous,
        `organization ${organizationId} does not hold exactly one user — pass --user-id <uuid> to say which identity to import as.`
      )
    );
  }
  return Result.ok({ organizationId, userId });
}

async function findSoleOrganizationId(): Promise<string | null> {
  const organizations = await withDb((db) =>
    db.organization.findMany({
      take: 2,
      select: { id: true },
      orderBy: { id: "asc" },
    })
  );
  return organizations.length === 1 ? (organizations[0]?.id ?? null) : null;
}

async function findSoleUserId(organizationId: string): Promise<string | null> {
  const users = await withDb((db) =>
    db.user.findMany({
      where: { organizationId },
      take: 2,
      select: { id: true },
      orderBy: { id: "asc" },
    })
  );
  return users.length === 1 ? (users[0]?.id ?? null) : null;
}

export async function writeCredentialsFile<T>(
  outPath: string,
  credentials: T
): Promise<string> {
  const path = resolvePath(outPath);
  await rm(path, { force: true });
  const handle = await open(path, "wx", CREDENTIALS_FILE_MODE);
  try {
    await handle.write(`${JSON.stringify(credentials, null, 2)}\n`);
  } finally {
    await handle.close();
  }
  return path;
}
