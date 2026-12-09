import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const launcher = fileURLToPath(
  new URL("../../scripts/test-integration-cloud.sh", import.meta.url)
);

it("AC-4 starts a UTF-8 PG16 cluster with the clean CI environment for Prisma and the API tier", () => {
  const dir = mkdtempSync(join(tmpdir(), "api-native-pg-"));
  try {
    const script = copyLauncher(dir);
    const trace = join(dir, "connections");
    const programs = {
      pg_virtualenv: `while [ "$#" -gt 0 ] && [ "$1" != bash ]; do
  printf '%s\\n' "$1" >> "$HOME/connections.pg"
  shift
done
[ "$#" -gt 0 ] || exit 2
PGPORT=56182 exec "$@"`,
      psql: "exit 0",
      pnpm: `printf '%s|%s|%s|%s\\n' "$*" "$CI" "\${CI_ENV_SENTINEL-unset}" "\${VERCEL_ENV-unset}" >> "$HOME/commands"
if [ "$*" = "--filter=api test:integration" ]; then
  printf '%s\\n' "$DATABASE_URL" "$MIGRATE_DATABASE_URL" "$NODE_ENV" "$DD_TEST_SESSION_NAME" "$DD_LOGS_DISABLED" "\${AWS_REGION-unset}" "\${AWS_EXECUTION_ENV-unset}" > "$HOME/connections"
fi`,
      node: "exit 0",
    };
    for (const [name, body] of Object.entries(programs)) {
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o700 });
    }
    const run = spawnSync("bash", [script], {
      encoding: "utf8",
      env: {
        NODE_ENV: "production",
        HOME: dir,
        CI_ENV_SENTINEL: "parent-value",
        AWS_REGION: "parent-value",
        VERCEL_ENV: "parent-value",
        PATH: `${dir}:/usr/bin:/bin`,
        MIGRATE_DATABASE_URL: "postgresql://old@localhost:5432/old",
      },
      timeout: 10_000,
    });
    expect(run.status, run.stderr).toBe(0);
    expect(readFileSync(`${trace}.pg`, "utf8").trim().split("\n")).toEqual([
      "-t",
      "-v",
      "16",
      "-c",
      "--encoding=UTF8",
    ]);
    const allocated = "postgresql://testuser:testpass@localhost:56182/testdb";
    expect(readFileSync(trace, "utf8").split("\n")).toEqual([
      allocated,
      allocated,
      "test",
      "symphony-api-integration",
      "1",
      "",
      "",
      "",
    ]);
    expect(
      readFileSync(join(dir, "commands"), "utf8").trim().split("\n")
    ).toEqual([
      "--dir packages/database prisma generate|true|unset|unset",
      "--dir packages/database prisma migrate deploy|true|unset|unset",
      "--filter=api test:integration|true|unset|unset",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["apps/api/.env.local", "packages/database/.env"])(
  "AC-4 refuses the local environment file %s before opening a cluster",
  (file) => {
    const dir = mkdtempSync(join(tmpdir(), "api-native-pg-"));
    try {
      const script = copyLauncher(dir);
      mkdirSync(join(dir, "packages/database"), { recursive: true });
      writeFileSync(join(dir, file), "SYNTHETIC=true");
      writeFileSync(
        join(dir, "pg_virtualenv"),
        '#!/bin/sh\ntouch "$HOME/started"\n',
        {
          mode: 0o700,
        }
      );
      const run = spawnSync("bash", [script], {
        encoding: "utf8",
        env: { NODE_ENV: "test", HOME: dir, PATH: `${dir}:/usr/bin:/bin` },
        timeout: 10_000,
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(file);
      expect(existsSync(join(dir, "started"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);

function copyLauncher(dir: string): string {
  const scripts = join(dir, "apps/api/scripts");
  mkdirSync(scripts, { recursive: true });
  const script = join(scripts, "test-integration-cloud.sh");
  copyFileSync(launcher, script);
  return script;
}
