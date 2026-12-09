import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runMigrateWithRetry } from "@repo/database/scripts/migration-pipeline";
import { PRISMA_CLI_ENTRY_ENV } from "@repo/database/scripts/prisma-cli";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { LayoutProbe } from "@/app/preview-schemas/ensure/prisma-runtime-layout";
import {
  applyMigrateRuntimeLayout,
  candidateRoots,
  resolveMigrateRuntimeLayout,
} from "@/app/preview-schemas/ensure/prisma-runtime-layout";

const BUNDLE_ROOT = "/var/task";
const WORKING_DIRECTORY = "/var/task/apps/api/.next/server";
const CONFIG_FILE = `${BUNDLE_ROOT}/packages/database/prisma-runtime/prisma.config.mjs`;
const RESOLVER_FILE = `${BUNDLE_ROOT}/packages/database/prisma-runtime/esm-store-resolver.mjs`;
const REAL_RUNTIME_CONFIG_DIR = path.join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "packages",
  "database",
  "prisma-runtime"
);
const ESM_RESOLVER_FILES = [
  "esm-store-resolver.mjs",
  "esm-store-resolver-hooks.mjs",
];
const SCHEMA_FILE = `${BUNDLE_ROOT}/packages/database/prisma/schema.prisma`;
const MIGRATIONS_DIR = `${BUNDLE_ROOT}/packages/database/prisma/migrations`;
const PNPM_STORE = `${BUNDLE_ROOT}/node_modules/.pnpm`;
const PNPM_CLI_DIR = "prisma@7.8.0_@types+react@19.2.17";
const PNPM_ENGINE_DIR = "@prisma+engines@7.8.0";
const CLI_ENTRY = `${PNPM_STORE}/${PNPM_CLI_DIR}/node_modules/prisma/build/index.js`;
const ENGINE_BINARY = `${PNPM_STORE}/${PNPM_ENGINE_DIR}/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x`;
const BIN_SHIM = `${BUNDLE_ROOT}/node_modules/.bin/prisma`;

function probeFor(
  files: string[],
  directories: Record<string, string[]> = {}
): LayoutProbe {
  return {
    exists: (candidate) => files.includes(candidate),
    listDir: (candidate) => directories[candidate] ?? [],
  };
}

const storeListing = {
  [PNPM_STORE]: [PNPM_CLI_DIR, PNPM_ENGINE_DIR, "zod@4.3.6"],
  [`${PNPM_STORE}/${PNPM_ENGINE_DIR}/node_modules/@prisma/engines`]: [
    "dist",
    "schema-engine-debian-openssl-3.0.x",
    "package.json",
  ],
};

const fullBundle = () =>
  probeFor(
    [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
    storeListing
  );

beforeEach(() => {
  vi.stubEnv(PRISMA_CLI_ENTRY_ENV, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("prisma runtime layout resolution", () => {
  it("walks up from the working directory to the bundle root", () => {
    const roots = candidateRoots(WORKING_DIRECTORY);

    expect(roots[0]).toBe(WORKING_DIRECTORY);
    expect(roots).toContain(BUNDLE_ROOT);
  });

  it("resolves the config dir, CLI entrypoint and native engine from the bundle root", () => {
    const result = resolveMigrateRuntimeLayout(WORKING_DIRECTORY, fullBundle());

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.root).toBe(BUNDLE_ROOT);
    expect(result.layout.configDir).toBe(
      `${BUNDLE_ROOT}/packages/database/prisma-runtime`
    );
    expect(result.layout.cliEntry).toBe(CLI_ENTRY);
    expect(result.layout.schemaEngineBinary).toBe(ENGINE_BINARY);
    expect(result.layout.esmResolverEntry).toBe(RESOLVER_FILE);
    expect(result.layout.migrationsDir).toBe(MIGRATIONS_DIR);
  });

  it("fails rather than resolving a root that carries the schema but no migrations directory", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, CLI_ENTRY],
        storeListing
      )
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("migrations directory");
  });

  it("fails rather than resolving a root that carries the config but no ESM store resolver", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor([CONFIG_FILE, SCHEMA_FILE, CLI_ENTRY], storeListing)
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("ESM store resolver");
  });

  it("fails on a bundle carrying only the bin shim, not the CLI entrypoint", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, BIN_SHIM],
        storeListing
      )
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain("build/index.js");
  });

  it("falls back to a hoisted install when the pnpm store is absent", () => {
    const hoistedEntry = `${BUNDLE_ROOT}/node_modules/prisma/build/index.js`;
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor([
        CONFIG_FILE,
        RESOLVER_FILE,
        SCHEMA_FILE,
        MIGRATIONS_DIR,
        hoistedEntry,
      ])
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.cliEntry).toBe(hoistedEntry);
  });

  it("reports the roots it tried when the CLI was never traced in", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor([CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR])
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.rootsTried).toContain(BUNDLE_ROOT);
    expect(result.reason).toContain("outputFileTracingIncludes");
  });

  it("fails rather than resolving a root that carries the CLI but no schema", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor([CONFIG_FILE, RESOLVER_FILE, CLI_ENTRY], storeListing)
    );

    expect(result.ok).toBe(false);
  });

  it("rejects an operator entrypoint override that is not present", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      fullBundle(),
      { [PRISMA_CLI_ENTRY_ENV]: "/opt/stale/prisma/build/index.js" }
    );

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.reason).toContain(PRISMA_CLI_ENTRY_ENV);
    expect(result.reason).toContain("/opt/stale/prisma/build/index.js");
  });

  it("adopts an operator entrypoint override once it has been probed", () => {
    const override = "/opt/custom/prisma/build/index.js";
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, override],
        storeListing
      ),
      { [PRISMA_CLI_ENTRY_ENV]: override }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.cliEntry).toBe(override);
  });

  it("treats a whitespace-only override as no override at all", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      fullBundle(),
      {
        [PRISMA_CLI_ENTRY_ENV]: "   ",
      }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.cliEntry).toBe(CLI_ENTRY);
  });

  it("pairs the engine with the SAME Prisma version as the chosen CLI", () => {
    const otherCliDir = "prisma@8.1.0_@types+react@19.2.17";
    const otherEngineDir = "@prisma+engines@8.1.0";
    const engineListing = [
      "dist",
      "schema-engine-debian-openssl-3.0.x",
      "package.json",
    ];
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
        {
          [PNPM_STORE]: [
            otherEngineDir,
            PNPM_CLI_DIR,
            PNPM_ENGINE_DIR,
            otherCliDir,
          ],
          [`${PNPM_STORE}/${PNPM_ENGINE_DIR}/node_modules/@prisma/engines`]:
            engineListing,
          [`${PNPM_STORE}/${otherEngineDir}/node_modules/@prisma/engines`]:
            engineListing,
        }
      ),
      {}
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.cliEntry).toBe(CLI_ENTRY);
    expect(result.layout.schemaEngineBinary).toBe(ENGINE_BINARY);
  });

  it.each([["0"], ["false"], ["FALSE"], ["off"], ["No"], [" 0 "]])(
    "honours %j as an off value, not just the exact string 0",
    (value) => {
      const otherCliDir = "prisma@8.1.0_@types+react@19.2.17";
      const result = resolveMigrateRuntimeLayout(
        WORKING_DIRECTORY,
        probeFor(
          [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
          { [PNPM_STORE]: [otherCliDir, PNPM_CLI_DIR] }
        ),
        { PRISMA_NODE_PATH_CLI_FIRST: value }
      );

      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      const indexOf = (entry: string): number =>
        result.layout.modulePaths.findIndex((candidate) =>
          candidate.includes(entry)
        );
      expect(indexOf(otherCliDir)).toBeLessThan(indexOf(PNPM_CLI_DIR));
    }
  );

  it("keeps the ordering ON for an unrecognised off value", () => {
    const otherCliDir = "prisma@8.1.0_@types+react@19.2.17";
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
        { [PNPM_STORE]: [otherCliDir, PNPM_CLI_DIR] }
      ),
      { PRISMA_NODE_PATH_CLI_FIRST: "disable-please" }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const indexOf = (entry: string): number =>
      result.layout.modulePaths.findIndex((candidate) =>
        candidate.includes(entry)
      );
    expect(indexOf(PNPM_CLI_DIR)).toBeLessThan(indexOf(otherCliDir));
  });

  it("restores the raw listDir order when the off switch is set", () => {
    const otherCliDir = "prisma@8.1.0_@types+react@19.2.17";
    const listing = [otherCliDir, PNPM_CLI_DIR];
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
        { [PNPM_STORE]: listing }
      ),
      { PRISMA_NODE_PATH_CLI_FIRST: "0" }
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const indexOf = (entry: string): number =>
      result.layout.modulePaths.findIndex((candidate) =>
        candidate.includes(entry)
      );

    expect(indexOf(otherCliDir)).toBeLessThan(indexOf(PNPM_CLI_DIR));
  });

  it("puts the CLI's own Prisma version ahead of the other one on NODE_PATH", () => {
    const otherCliDir = "prisma@8.1.0_@types+react@19.2.17";
    const otherEngineDir = "@prisma+engines@8.1.0";
    const unrelatedAtCliVersion = "some-unrelated-package@7.8.0";
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
        {
          [PNPM_STORE]: [
            otherEngineDir,
            unrelatedAtCliVersion,
            PNPM_CLI_DIR,
            otherCliDir,
            PNPM_ENGINE_DIR,
          ],
        }
      ),
      {}
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const indexOf = (entry: string): number =>
      result.layout.modulePaths.findIndex((candidate) =>
        candidate.includes(entry)
      );

    expect(indexOf(PNPM_CLI_DIR)).toBeLessThan(indexOf(otherCliDir));
    expect(indexOf(PNPM_ENGINE_DIR)).toBeLessThan(indexOf(otherEngineDir));

    expect(indexOf(unrelatedAtCliVersion)).toBeGreaterThan(
      indexOf(PNPM_CLI_DIR)
    );

    expect(indexOf(otherCliDir)).toBeGreaterThan(-1);
  });

  it("resolves without an engine binary rather than failing the whole layout", () => {
    const result = resolveMigrateRuntimeLayout(
      WORKING_DIRECTORY,
      probeFor(
        [CONFIG_FILE, RESOLVER_FILE, SCHEMA_FILE, MIGRATIONS_DIR, CLI_ENTRY],
        {
          [PNPM_STORE]: [PNPM_CLI_DIR],
        }
      )
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.layout.schemaEngineBinary).toBeNull();
  });
});

describe("applying the prisma runtime layout", () => {
  const layout = {
    root: BUNDLE_ROOT,
    configDir: `${BUNDLE_ROOT}/packages/database/prisma-runtime`,
    esmResolverEntry: RESOLVER_FILE,
    migrationsDir: MIGRATIONS_DIR,
    cliEntry: CLI_ENTRY,
    schemaEngineBinary: `${BUNDLE_ROOT}/engines/schema-engine-linux`,
    modulePaths: [
      `${PNPM_STORE}/${PNPM_CLI_DIR}/node_modules`,
      `${BUNDLE_ROOT}/node_modules`,
    ],
  };

  it("exports the CLI entrypoint and engine", () => {
    const proc = fakeProcess({}, "/var/task/apps/api");

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env[PRISMA_CLI_ENTRY_ENV]).toBe(layout.cliEntry);
    expect(proc.env.PRISMA_SCHEMA_ENGINE_BINARY).toBe(
      layout.schemaEngineBinary
    );
  });

  it("NEVER publishes the config directory or the resolver to the environment", () => {
    const proc = fakeProcess({}, "/var/task/apps/api");

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env.PRISMA_CLI_CWD).toBeUndefined();
    expect(proc.env.NODE_OPTIONS).toBeUndefined();
    expect(Object.values(proc.env).join("\n")).not.toContain(
      "esm-store-resolver"
    );
  });

  it("NEVER moves this process's working directory", () => {
    const proc = fakeProcess({}, "/var/task/apps/api");

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.chdir).not.toHaveBeenCalled();
    expect(proc.cwd()).toBe("/var/task/apps/api");
  });

  it("is idempotent across warm invocations", () => {
    const proc = fakeProcess({}, "/var/task/apps/api");

    applyMigrateRuntimeLayout(layout, proc);
    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env[PRISMA_CLI_ENTRY_ENV]).toBe(layout.cliEntry);
    expect(proc.chdir).not.toHaveBeenCalled();
  });

  it("never overwrites an operator-set engine binary", () => {
    const proc = fakeProcess(
      { PRISMA_SCHEMA_ENGINE_BINARY: "/opt/custom-engine" },
      "/var/task/apps/api"
    );

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env.PRISMA_SCHEMA_ENGINE_BINARY).toBe("/opt/custom-engine");
  });

  const LAMBDA_NODE_PATH =
    "/opt/nodejs/node20/node_modules:/opt/nodejs/node_modules:/var/runtime/node_modules:/var/task";

  it("prepends the store directories to a Lambda-preset NODE_PATH", () => {
    const proc = fakeProcess(
      { NODE_PATH: LAMBDA_NODE_PATH },
      "/var/task/apps/api"
    );

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env.NODE_PATH).toBe(
      [...layout.modulePaths, LAMBDA_NODE_PATH].join(path.delimiter)
    );
  });

  it("does not grow a Lambda-preset NODE_PATH across warm invocations", () => {
    const proc = fakeProcess(
      { NODE_PATH: LAMBDA_NODE_PATH },
      "/var/task/apps/api"
    );

    applyMigrateRuntimeLayout(layout, proc);
    const afterFirst = proc.env.NODE_PATH;
    applyMigrateRuntimeLayout(layout, proc);
    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env.NODE_PATH).toBe(afterFirst);
    expect(
      proc.env.NODE_PATH?.split(path.delimiter).filter(
        (entry) => entry === layout.modulePaths[0]
      )
    ).toHaveLength(1);
  });

  it("writes the validated entrypoint over an unvalidated inherited one", () => {
    const proc = fakeProcess(
      { PRISMA_CLI_ENTRY: "/opt/stale/prisma/build/index.js" },
      "/var/task/apps/api"
    );

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env[PRISMA_CLI_ENTRY_ENV]).toBe(layout.cliEntry);
  });

  it("hands the spawned CLI every store directory as a NODE_PATH entry", () => {
    const proc = fakeProcess({}, "/var/task/apps/api");

    applyMigrateRuntimeLayout(layout, proc);

    expect(proc.env.NODE_PATH).toBe(layout.modulePaths.join(path.delimiter));
  });
});

describe("running the bundled CLI out of a traced layout", () => {
  const bundle = mkdtempSync(path.join(tmpdir(), "prisma-traced-bundle-"));
  const store = path.join(bundle, "node_modules", ".pnpm");

  function writeStorePackage(
    storeEntry: string,
    packageName: string,
    files: Record<string, string>,
    manifest: Record<string, unknown> = {}
  ) {
    const packageDir = path.join(
      store,
      storeEntry,
      "node_modules",
      ...packageName.split("/")
    );
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      path.join(packageDir, "package.json"),
      JSON.stringify({
        name: packageName,
        main: "index.js",
        version: "0.0.0",
        ...manifest,
      })
    );
    for (const [name, contents] of Object.entries(files)) {
      const filePath = path.join(packageDir, name);
      mkdirSync(path.dirname(filePath), { recursive: true });
      writeFileSync(filePath, contents);
    }
  }

  const configDir = path.join(bundle, "packages", "database", "prisma-runtime");
  const schemaDir = path.join(bundle, "packages", "database", "prisma");
  mkdirSync(configDir, { recursive: true });
  mkdirSync(schemaDir, { recursive: true });
  writeFileSync(
    path.join(configDir, "prisma.config.mjs"),
    "export default {};"
  );
  writeFileSync(path.join(schemaDir, "schema.prisma"), "// schema");
  mkdirSync(path.join(schemaDir, "migrations"), { recursive: true });
  for (const resolverFile of ESM_RESOLVER_FILES) {
    copyFileSync(
      path.join(REAL_RUNTIME_CONFIG_DIR, resolverFile),
      path.join(configDir, resolverFile)
    );
  }

  writeStorePackage("prisma@7.8.0_@types+react@19.2.17", "prisma", {
    "build/index.js": [
      'require("@prisma/engines");',
      'const fs = require("node:fs");',
      "const args = process.argv.slice(2);",
      "function run(config) {",
      '  process.stdout.write("prisma-cli-started config=" + config);',
      "  if (args.length === 0) { process.exit(0); }",
      '  process.stdout.write("\\ncwd=" + process.cwd() + "\\n");',
      "  const stateFile = process.env.STANDIN_STATE_FILE;",
      '  const seen = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, "utf8") : "";',
      '  if (args[1] === "deploy") {',
      '    if (seen === "") {',
      '      fs.writeFileSync(stateFile, "deploy-1");',
      '      process.stderr.write("Error: P3009\\nMigration name: 20260101000000_add_widget\\n");',
      "      process.exit(1);",
      "    }",
      '    fs.appendFileSync(stateFile, "|deploy-2");',
      '    process.stdout.write("1 migration applied\\n");',
      "    process.exit(0);",
      "  }",
      '  if (args[1] === "resolve") {',
      '    fs.appendFileSync(stateFile, "|resolved:" + args[3]);',
      '    process.stdout.write("rolled back\\n");',
      "    process.exit(0);",
      "  }",
      "  process.exit(0);",
      "}",
      'require("@prisma/config").loadConfig().then(run, (error) => {',
      '  process.stderr.write("Unknown error during config file loading: " + error);',
      "  process.exit(1);",
      "});",
    ].join("\n"),
  });
  writeStorePackage("@prisma+config@7.8.0", "@prisma/config", {
    "index.js":
      'module.exports = { loadConfig: () => import("c12").then((c12) => c12.loadConfig()) };',
  });
  writeStorePackage("@prisma+engines@7.8.0", "@prisma/engines", {
    "index.js": "module.exports = {};",
    "schema-engine-debian-openssl-3.0.x": "#!/bin/sh\n",
  });
  writeStorePackage(
    "c12@3.3.3",
    "c12",
    {
      "index.js":
        'import { createJiti } from "jiti";\nexport const loadConfig = () => createJiti();',
    },
    { type: "module", dependencies: { jiti: "^2.0.0" } }
  );
  writeStorePackage(
    "jiti@2.0.0",
    "jiti",
    { "index.js": 'export const createJiti = () => "jiti@2";' },
    { type: "module", version: "2.0.0" }
  );
  writeStorePackage(
    "jiti@1.21.7",
    "jiti",
    { "index.js": "module.exports = function jiti() {};" },
    { version: "1.21.7" }
  );
  const hoisted = path.join(store, "node_modules");
  mkdirSync(hoisted, { recursive: true });
  symlinkSync(
    path.join("..", "c12@3.3.3", "node_modules", "c12"),
    path.join(hoisted, "c12"),
    "dir"
  );
  symlinkSync(
    path.join("..", "jiti@1.21.7", "node_modules", "jiti"),
    path.join(hoisted, "jiti"),
    "dir"
  );

  afterAll(() => {
    rmSync(bundle, { force: true, recursive: true });
  });

  it("starts the CLI entrypoint without a MODULE_NOT_FOUND", () => {
    const result = resolveMigrateRuntimeLayout(
      path.join(bundle, "apps", "api", ".next", "server")
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const proc = fakeProcess({}, bundle);
    applyMigrateRuntimeLayout(result.layout, proc);

    const spawned = spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(result.layout.esmResolverEntry).href,
        result.layout.cliEntry,
      ],
      {
        encoding: "utf8",
        env: proc.env,
        timeout: 30_000,
      }
    );

    expect(spawned.error).toBeUndefined();
    expect(spawned.stderr).not.toContain("MODULE_NOT_FOUND");
    expect(spawned.stdout).toContain("prisma-cli-started config=jiti@2");
    expect(spawned.status).toBe(0);
  });

  it("reproduces the ISS-6781 config-loader failure when the resolver is not preloaded", () => {
    const result = resolveMigrateRuntimeLayout(
      path.join(bundle, "apps", "api", ".next", "server")
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const proc = fakeProcess({}, bundle);
    applyMigrateRuntimeLayout(result.layout, proc);

    const spawned = spawnSync(process.execPath, [result.layout.cliEntry], {
      encoding: "utf8",
      env: proc.env,
      timeout: 30_000,
    });

    expect(spawned.status).toBe(1);
    expect(spawned.stderr).toContain(
      "Unknown error during config file loading"
    );
    expect(spawned.stderr).toContain("Named export 'createJiti' not found");
    expect(spawned.stderr).toContain("is a CommonJS module");
    expect(spawned.stdout).not.toContain("prisma-cli-started");
  });

  it("runs the real pipeline over real children: cwd, output, resolve/retry", async () => {
    const result = resolveMigrateRuntimeLayout(
      path.join(bundle, "apps", "api", ".next", "server")
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    const proc = fakeProcess({}, bundle);
    applyMigrateRuntimeLayout(result.layout, proc);
    vi.stubEnv(PRISMA_CLI_ENTRY_ENV, proc.env[PRISMA_CLI_ENTRY_ENV]);
    vi.stubEnv("NODE_PATH", proc.env.NODE_PATH);
    const stateFile = path.join(bundle, "standin-state");
    vi.stubEnv("STANDIN_STATE_FILE", stateFile);
    vi.stubEnv("NODE_OPTIONS", "");

    const forwarded: string[] = [];
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((chunk) => {
        forwarded.push(String(chunk));
        return true;
      });

    let didReset: boolean;
    try {
      didReset = await runMigrateWithRetry(
        "postgresql://user:placeholder@example.com:5432/cl",
        "public",
        undefined,
        undefined,
        {},
        {
          cwd: result.layout.configDir,
          preload: result.layout.esmResolverEntry,
        }
      );
    } finally {
      stdoutSpy.mockRestore();
    }

    expect(didReset).toBe(false);
    expect(readFileSync(stateFile, "utf8")).toBe(
      "deploy-1|resolved:20260101000000_add_widget|deploy-2"
    );

    const output = forwarded.join("");
    const childCwds = [...output.matchAll(/^cwd=(.+)$/gm)].map(
      (match) => match[1]
    );
    const configDir = realpathSync(result.layout.configDir);
    expect(childCwds).toEqual([configDir, configDir, configDir]);
    expect(output.match(/config=jiti@2/g)).toHaveLength(3);
    expect(output).toContain("rolled back");
    expect(output).toContain("1 migration applied");
    expect(output).not.toContain("MODULE_NOT_FOUND");
    expect(output).not.toContain("Unknown error during config file loading");
  }, 60_000);
});

function fakeProcess(
  overrides: {
    PRISMA_CLI_ENTRY?: string;
    PRISMA_SCHEMA_ENGINE_BINARY?: string;
    NODE_PATH?: string;
  },
  cwd: string
) {
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", ...overrides };
  let current = cwd;
  return {
    env,
    cwd: () => current,
    chdir: vi.fn((next: string) => {
      current = next;
    }),
  };
}
