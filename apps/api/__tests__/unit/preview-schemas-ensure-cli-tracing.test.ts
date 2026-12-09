import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PROBED_REQUIRED_DEV_DEPENDENCIES,
  prismaCliTracingIncludes,
  UNUSED_CLOSURE_LEAVES,
} from "@/lib/build/prisma-cli-tracing";

let storeRoot: string | null = null;

const STORE_RELATIVE = path.join("node_modules", ".pnpm");

function writePackage(
  monorepoRoot: string,
  storeDirectory: string,
  packageName: string,
  dependencies: Record<string, string> = {},
  optionalDependencies: Record<string, string> = {}
): void {
  const siblings = path.join(
    monorepoRoot,
    STORE_RELATIVE,
    storeDirectory,
    "node_modules"
  );
  const packageDirectory = path.join(siblings, packageName);
  mkdirSync(packageDirectory, { recursive: true });
  writeFileSync(
    path.join(packageDirectory, "package.json"),
    JSON.stringify({
      name: packageName,
      dependencies: Object.fromEntries(
        Object.keys(dependencies).map((name) => [name, "*"])
      ),
      optionalDependencies,
    })
  );
  for (const [dependency, dependencyStoreDirectory] of Object.entries(
    dependencies
  )) {
    const link = path.join(siblings, dependency);
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(
      path.join(
        monorepoRoot,
        STORE_RELATIVE,
        dependencyStoreDirectory,
        "node_modules",
        dependency
      ),
      link
    );
  }
}

function linkApiCli(monorepoRoot: string, storeDirectory: string): void {
  const link = path.join(monorepoRoot, "apps", "api", "node_modules", "prisma");
  mkdirSync(path.dirname(link), { recursive: true });
  symlinkSync(
    path.join(
      monorepoRoot,
      STORE_RELATIVE,
      storeDirectory,
      "node_modules",
      "prisma"
    ),
    link
  );
}

function createSyntheticStore(): string {
  const root = mkdtempSync(path.join(tmpdir(), "iss5983-store-"));
  storeRoot = root;
  writePackage(root, "prisma@7.8.0_abc", "prisma", {
    "@prisma/config": "@prisma+config@7.8.0_magicast@0.5.3",
    "@prisma/engines": "@prisma+engines@7.8.0",
  });
  writePackage(root, "@prisma+config@7.8.0_magicast@0.5.3", "@prisma/config", {
    c12: "c12@3.4.0",
  });
  writePackage(root, "@prisma+engines@7.8.0", "@prisma/engines");
  writePackage(root, "c12@3.4.0", "c12");
  writePackage(root, "unrelated@1.0.0", "unrelated");
  linkApiCli(root, "prisma@7.8.0_abc");
  return root;
}

afterEach(() => {
  if (storeRoot) {
    rmSync(storeRoot, { recursive: true, force: true });
    storeRoot = null;
  }
});

describe("prismaCliTracingIncludes", () => {
  it("walks past the CLI's direct dependencies into their own dependencies", () => {
    const globs = prismaCliTracingIncludes(createSyntheticStore());

    expect(globs).toContain(
      "../../node_modules/.pnpm/c12@3.4.0/node_modules/c12/**"
    );
    expect(globs).toContain(
      "../../node_modules/.pnpm/@prisma+config@7.8.0_magicast@0.5.3/node_modules/@prisma/config/**"
    );
    expect(globs).toContain(
      "../../node_modules/.pnpm/@prisma+engines@7.8.0/node_modules/@prisma/engines/**"
    );
  });

  it("leaves packages outside the CLI's closure out of the function bundle", () => {
    const globs = prismaCliTracingIncludes(createSyntheticStore());

    expect(globs.some((glob) => glob.includes("unrelated"))).toBe(false);
  });

  it("writes every glob relative to apps/api, where Next matches them", () => {
    const globs = prismaCliTracingIncludes(createSyntheticStore());

    expect(globs.length).toBeGreaterThan(0);
    for (const glob of globs) {
      expect(glob.startsWith("../../node_modules/.pnpm/")).toBe(true);
    }
  });

  it("degrades to no globs instead of breaking the build on an unknown layout", () => {
    expect(
      prismaCliTracingIncludes(path.join(tmpdir(), "no-such-root"))
    ).toEqual([]);
  });

  it("resolves the real CLI, its config loader and its native engines", () => {
    const monorepoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");

    const globs = prismaCliTracingIncludes(monorepoRoot);

    expect(globs.some((glob) => glob.endsWith("/prisma/**"))).toBe(true);
    expect(globs.some((glob) => glob.endsWith("/@prisma/config/**"))).toBe(
      true
    );
    expect(globs.some((glob) => glob.endsWith("/@prisma/engines/**"))).toBe(
      true
    );
  });

  it("skips the probed-unused leaves AND the subtrees only they reach", () => {
    const root = mkdtempSync(path.join(tmpdir(), "iss8556-store-"));
    storeRoot = root;
    writePackage(root, "prisma@7.10.0_abc", "prisma", {
      "@prisma/studio-core": "@prisma+studio-core@0.33.0",
    });
    writePackage(root, "@prisma+studio-core@0.33.0", "@prisma/studio-core", {
      "d3-shape": "d3-shape@3.2.0",
      elkjs: "elkjs@0.11.1",
    });
    writePackage(root, "d3-shape@3.2.0", "d3-shape", {
      "d3-path": "d3-path@3.1.0",
    });
    writePackage(root, "d3-path@3.1.0", "d3-path");
    writePackage(root, "elkjs@0.11.1", "elkjs");
    linkApiCli(root, "prisma@7.10.0_abc");

    const globs = prismaCliTracingIncludes(root);

    expect(globs.some((glob) => glob.includes("d3-shape@"))).toBe(false);
    expect(globs.some((glob) => glob.includes("elkjs@"))).toBe(false);
    expect(globs.some((glob) => glob.includes("d3-path@"))).toBe(false);
  });

  it("still traces @prisma/studio-core and @prisma/dev, which cli.js requires at top level", () => {
    const monorepoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");

    const globs = prismaCliTracingIncludes(monorepoRoot);

    expect(globs.some((glob) => glob.endsWith("/@prisma/studio-core/**"))).toBe(
      true
    );
    expect(globs.some((glob) => glob.endsWith("/@prisma/dev/**"))).toBe(true);
  });

  it("still traces every dependency the probe caught the CLI eagerly loading", () => {
    const monorepoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");

    const globs = prismaCliTracingIncludes(monorepoRoot);

    for (const dependency of PROBED_REQUIRED_DEV_DEPENDENCIES) {
      expect(
        globs.some((glob) => glob.endsWith(`/${dependency}/**`)),
        `${dependency} is loaded by the spawned CLI and must stay traced`
      ).toBe(true);
    }
  });

  it("has no exclusion entry that matches nothing in the real store", () => {
    const storeDirectory = path.join(
      import.meta.dirname,
      "..",
      "..",
      "..",
      "..",
      "node_modules",
      ".pnpm"
    );
    if (!existsSync(storeDirectory)) {
      expect.fail(
        `no pnpm store at ${storeDirectory}; this assertion needs a populated node_modules and cannot report a verdict without one`
      );
    }
    const entries = readdirSync(storeDirectory);

    for (const name of UNUSED_CLOSURE_LEAVES) {
      const prefix = `${name.replace("/", "+")}@`;
      expect(
        entries.some((entry) => entry.startsWith(prefix)),
        `${name} is in UNUSED_CLOSURE_LEAVES but resolves to no installed package`
      ).toBe(true);
    }
  });

  it("traces only the store entries the CLI links to, not same-named twins", () => {
    const root = mkdtempSync(path.join(tmpdir(), "iss14002-store-"));
    storeRoot = root;
    writePackage(
      root,
      "prisma@7.10.1_@types+node@25.9.1",
      "prisma",
      { mysql2: "mysql2@3.24.4_@types+node@25.9.1" },
      { fsevents: "2.3.3" }
    );
    writePackage(root, "prisma@7.10.1_@types+node@24.12.4", "prisma", {
      mysql2: "mysql2@3.24.4_@types+node@24.12.4",
    });
    writePackage(root, "mysql2@3.24.4_@types+node@25.9.1", "mysql2");
    writePackage(root, "mysql2@3.24.4_@types+node@24.12.4", "mysql2");
    linkApiCli(root, "prisma@7.10.1_@types+node@25.9.1");

    expect(prismaCliTracingIncludes(root)).toEqual([
      "../../node_modules/.pnpm/prisma@7.10.1_@types+node@25.9.1/node_modules/prisma/**",
      "../../node_modules/.pnpm/mysql2@3.24.4_@types+node@25.9.1/node_modules/mysql2/**",
    ]);
  });

  it("traces exactly the one CLI store entry apps/api links to in the real store", () => {
    const monorepoRoot = path.join(import.meta.dirname, "..", "..", "..", "..");
    const cliLink = path.join(
      monorepoRoot,
      "apps",
      "api",
      "node_modules",
      "prisma"
    );
    if (!existsSync(cliLink)) {
      expect.fail(
        `no resolvable prisma link at ${cliLink}; this assertion needs a populated node_modules and cannot report a verdict without one`
      );
    }
    const linkedCli = realpathSync(cliLink);
    const linkedEntry = path.basename(path.dirname(path.dirname(linkedCli)));

    const cliGlobs = prismaCliTracingIncludes(monorepoRoot).filter((glob) =>
      glob.endsWith("/node_modules/prisma/**")
    );

    expect(cliGlobs).toEqual([
      `../../node_modules/.pnpm/${linkedEntry}/node_modules/prisma/**`,
    ]);
  });
});
