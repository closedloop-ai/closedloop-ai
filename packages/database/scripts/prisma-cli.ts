import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { readMigrationSql } from "./db-utils";
import { defaultListMigrationDirs } from "./preview-at-head";

export const PRISMA_CLI_ENTRY_ENV = "PRISMA_CLI_ENTRY";

export function prismaCliInvocation(
  args: string[],
  cli: PrismaCliOptions
): {
  command: string;
  args: string[];
  cwd: string | undefined;
} {
  const cwd = cli.cwd?.trim() || undefined;
  const entry = process.env[PRISMA_CLI_ENTRY_ENV];
  if (!entry) {
    return { command: "prisma", args, cwd };
  }
  const preload = cli.preload?.trim();
  const preloadArgs = preload ? ["--import", pathToFileURL(preload).href] : [];
  return {
    command: process.execPath,
    args: [...preloadArgs, entry, ...args],
    cwd,
  };
}

export type PrismaCliOptions = {
  cwd?: string;
  preload?: string;
  migrationsDir?: string;
};

export type MigrationFileReaders = {
  readMigrationSql?: (migrationName: string) => string;
  listMigrationDirs?: () => string[];
};

export function migrationFileReaders(
  cli: PrismaCliOptions
): MigrationFileReaders {
  const migrationsDir = cli.migrationsDir?.trim();
  if (!migrationsDir) {
    return {};
  }
  return {
    readMigrationSql: (migrationName) =>
      readMigrationSql(migrationName, migrationsDir),
    listMigrationDirs: () => defaultListMigrationDirs(migrationsDir),
  };
}

export type PrismaCliResult = {
  status: number | null;
  error: Error | undefined;
  stdout: string;
  stderr: string;
};

const MAX_PRISMA_CLI_OUTPUT_CHARS = 1_000_000;

const PRISMA_CLI_OUTPUT_TRUNCATED_MARKER =
  "\n[output truncated: exceeded the Prisma CLI output ceiling]\n";

export function writeCliOutput(result: PrismaCliResult): void {
  if (result.stdout) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
}

export function runPrismaCli(
  args: string[],
  databaseUrl: string,
  cli: PrismaCliOptions
): Promise<PrismaCliResult> {
  const invocation = prismaCliInvocation(args, cli);
  return new Promise((resolve) => {
    const child = spawn(invocation.command, invocation.args, {
      stdio: "pipe",
      cwd: invocation.cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });

    let stdout = "";
    let stderr = "";
    let overflow: Error | undefined;

    const capture = (append: (text: string) => void) => (chunk: string) => {
      if (overflow) {
        return;
      }
      const remaining =
        MAX_PRISMA_CLI_OUTPUT_CHARS - (stdout.length + stderr.length);
      if (chunk.length <= remaining) {
        append(chunk);
        return;
      }
      append(chunk.slice(0, Math.max(0, remaining)));
      append(PRISMA_CLI_OUTPUT_TRUNCATED_MARKER);
      overflow = new Error(
        `prisma ${args[0] ?? "cli"} produced more than ${MAX_PRISMA_CLI_OUTPUT_CHARS} characters of output and was terminated`
      );
      child.kill();
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on(
      "data",
      capture((text) => {
        stdout += text;
      })
    );
    child.stderr.on(
      "data",
      capture((text) => {
        stderr += text;
      })
    );

    child.on("error", (error) => {
      resolve({ status: null, error: overflow ?? error, stdout, stderr });
    });
    child.on("close", (status) => {
      resolve({ status, error: overflow, stdout, stderr });
    });
  });
}
