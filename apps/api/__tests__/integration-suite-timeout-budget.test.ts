import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createVitest } from "vitest/node";
import {
  type DeclaredTimeout,
  declaredTimeoutsIn,
  localImportSpecifiers,
  OBJECT_PHASE_PREFIX,
  worstOverBoundByFile,
} from "@/__tests__/support/integration-timeout-declarations.test-helpers.ts";

const APP_ROOT = path.resolve(import.meta.dirname, "..");
const INTEGRATION_CONFIG = "vitest.config.integration.mts";
const RESOLVE_TIMEOUT_MS = 60_000;
const TEST_SUPPORT_SEGMENT = "__tests__/";
const JS_EXTENSION_PATTERN = /\.js$/;
const ALIAS_PREFIX = "@/";
const ALIAS_ONLY_SUPPORT_MODULE =
  "__tests__/support/integration/migration-upgrade-harness.ts";

const GRANDFATHERED_DECLARED_TIMEOUT_MS: Readonly<Record<string, number>> = {
  "app/insights/service/iss6825-delivery-org-scope-plan.integration.test.ts": 40_000,
};

async function resolveLocalModule(
  fromFile: string,
  specifier: string
): Promise<string | null> {
  const base = specifier.startsWith(ALIAS_PREFIX)
    ? path.resolve(APP_ROOT, specifier.slice(ALIAS_PREFIX.length))
    : path.resolve(APP_ROOT, path.dirname(fromFile), specifier);
  const candidates = [
    base,
    base.replace(JS_EXTENSION_PATTERN, ".ts"),
    `${base}.ts`,
    path.join(base, "index.ts"),
  ];
  for (const candidate of candidates) {
    try {
      await stat(candidate);
      return path.relative(APP_ROOT, candidate);
    } catch {}
  }
  return null;
}

async function withImportedSupport(collected: string[]): Promise<string[]> {
  const seen = new Set(collected);
  const queue = [...collected];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    const source = await readFile(path.join(APP_ROOT, file), "utf8");
    for (const specifier of localImportSpecifiers(file, source)) {
      const resolved = await resolveLocalModule(file, specifier);
      if (
        resolved === null ||
        seen.has(resolved) ||
        !resolved.includes(TEST_SUPPORT_SEGMENT)
      ) {
        continue;
      }
      seen.add(resolved);
      queue.push(resolved);
    }
  }
  return [...seen].sort();
}

async function resolveIntegrationTier(): Promise<{
  files: string[];
  hookTimeout: number;
  testTimeout: number;
}> {
  const vitest = await createVitest("test", {
    watch: false,
    run: true,
    root: APP_ROOT,
    config: path.join(APP_ROOT, INTEGRATION_CONFIG),
  });
  try {
    const specifications = await vitest.globTestSpecifications();
    const unique = new Set(
      specifications.map((specification) =>
        path.relative(APP_ROOT, specification.moduleId)
      )
    );
    const { hookTimeout, testTimeout } = vitest.config;
    if (typeof testTimeout !== "number" || typeof hookTimeout !== "number") {
      throw new Error(
        `${INTEGRATION_CONFIG} resolved no testTimeout/hookTimeout; the tier bound is unreadable`
      );
    }
    return { files: [...unique].sort(), hookTimeout, testTimeout };
  } finally {
    await vitest.close();
  }
}

describe("apps/api integration-tier timeout budget (ISS-8542)", () => {
  it(
    "lets no collected suite exceed the tier's own budget beyond the frozen grandfather set",
    async () => {
      const { files: collected, ...bounds } = await resolveIntegrationTier();
      expect(collected.length).toBeGreaterThan(0);
      const files = await withImportedSupport(collected);
      expect(files.length).toBeGreaterThan(collected.length);
      expect(files).toContain(ALIAS_ONLY_SUPPORT_MODULE);

      const declared: DeclaredTimeout[] = [];
      const unresolved: string[] = [];
      for (const file of files) {
        const source = await readFile(path.join(APP_ROOT, file), "utf8");
        const found = declaredTimeoutsIn(file, source);
        declared.push(...found.resolved);
        unresolved.push(...found.unresolved);
      }
      expect(unresolved).toEqual([]);
      expect(declared.length).toBeGreaterThan(0);

      const overBound = [...worstOverBoundByFile(declared, bounds)]
        .map(([file, milliseconds]) => ({ file, milliseconds }))
        .sort((left, right) => left.file.localeCompare(right.file));

      const expectedOverBound = Object.entries(
        GRANDFATHERED_DECLARED_TIMEOUT_MS
      )
        .map(([file, milliseconds]) => ({ file, milliseconds }))
        .sort((left, right) => left.file.localeCompare(right.file));

      expect(overBound).toEqual(expectedOverBound);
    },
    RESOLVE_TIMEOUT_MS
  );

  it(
    "keeps the localized suite's per-test transaction budget under the tier's bound, sequences summed",
    async () => {
      const file =
        "__tests__/integration/ingest-writer-bind-parameter-ceiling.integration.test.ts";
      const { files, ...bounds } = await resolveIntegrationTier();
      expect(files).toContain(file);
      const source = await readFile(path.join(APP_ROOT, file), "utf8");
      const { resolved, unresolved } = declaredTimeoutsIn(file, source);

      expect(unresolved).toEqual([]);
      expect(resolved.length).toBeGreaterThan(0);
      expect([...worstOverBoundByFile(resolved, bounds)]).toEqual([]);
    },
    RESOLVE_TIMEOUT_MS
  );
});

const SYNTHETIC_FILE = "synthetic.integration.test.ts";
const SYNTHETIC_BOUNDS = { hookTimeout: 20_000, testTimeout: 30_000 };

function resolvedIn(source: string): DeclaredTimeout[] {
  return declaredTimeoutsIn(SYNTHETIC_FILE, source).resolved;
}

function overBoundIn(source: string): [string, number][] {
  return [...worstOverBoundByFile(resolvedIn(source), SYNTHETIC_BOUNDS)];
}

function objectPhase(source: string, literal: string): string {
  const at = source.indexOf(literal);
  if (at < 0) {
    throw new Error(`fixture does not contain ${literal}`);
  }
  return `${OBJECT_PHASE_PREFIX}${at}`;
}

describe("declaration forms the tier bound must be readable through", () => {
  it("reads a `{ timeout }` shorthand through the constant it names", () => {
    const source = "const timeout = 60_000;\nconst options = { timeout };\n";
    expect(resolvedIn(source)).toEqual([
      {
        file: SYNTHETIC_FILE,
        kind: "either",
        milliseconds: 60_000,
        phase: objectPhase(source, "{ timeout }"),
      },
    ]);
  });

  it("reads a quoted or computed `timeout` key", () => {
    const source =
      'const a = { "timeout": 60_000 };\nconst b = { ["timeout"]: 90_000 };\n';
    expect(resolvedIn(source)).toEqual([
      {
        file: SYNTHETIC_FILE,
        kind: "either",
        milliseconds: 60_000,
        phase: objectPhase(source, '{ "timeout": 60_000 }'),
      },
      {
        file: SYNTHETIC_FILE,
        kind: "either",
        milliseconds: 90_000,
        phase: objectPhase(source, '{ ["timeout"]: 90_000 }'),
      },
    ]);
  });

  it("sums `maxWait` with the `timeout` it precedes, hoisted or inline", () => {
    expect(
      overBoundIn("const TX = { maxWait: 20_000, timeout: 25_000 };\n")
    ).toEqual([[SYNTHETIC_FILE, 45_000]]);
    expect(
      overBoundIn(
        'it("x", async () => { await tx({ maxWait: 20_000, timeout: 25_000 }); });\n'
      )
    ).toEqual([[SYNTHETIC_FILE, 45_000]]);
    expect(
      overBoundIn(
        "const A = { maxWait: 5_000, timeout: 14_000 };\nconst B = { maxWait: 5_000, timeout: 14_000 };\n"
      )
    ).toEqual([]);
  });

  it("takes a timeout option's kind from the phase that awaits it", () => {
    const [hook] = resolvedIn(
      "beforeAll(async () => { await tx({ timeout: 25_000 }); });\n"
    );
    expect(hook).toMatchObject({ kind: "hook", milliseconds: 25_000 });
    const [test] = resolvedIn(
      'it("x", async () => { await tx({ timeout: 25_000 }); });\n'
    );
    expect(test).toMatchObject({ kind: "test", milliseconds: 25_000 });
    expect(hook?.phase).not.toBeNull();
    expect(test?.phase).not.toBeNull();
  });

  it("still reads the trailing positional bound on a test and on a hook", () => {
    expect(resolvedIn('it("x", async () => {}, 60_000);\n')).toEqual([
      { file: SYNTHETIC_FILE, kind: "test", milliseconds: 60_000, phase: null },
    ]);
    expect(resolvedIn("beforeAll(async () => {}, 60_000);\n")).toEqual([
      { file: SYNTHETIC_FILE, kind: "hook", milliseconds: 60_000, phase: null },
    ]);
  });

  it("reads `it(name, { timeout }, fn)` without reporting the callback", () => {
    expect(
      declaredTimeoutsIn(
        SYNTHETIC_FILE,
        'it("x", { timeout: 25_000 }, async () => {});\n'
      )
    ).toEqual({
      resolved: [
        {
          file: SYNTHETIC_FILE,
          kind: "test",
          milliseconds: 25_000,
          phase: null,
        },
      ],
      unresolved: [],
    });
  });

  it("refuses to resolve a constant two declarations disagree about", () => {
    const source = [
      "const T = 60_000;",
      'it("outer", async () => { await tx({ timeout: T }); });',
      'describe("d", () => {',
      "  const T = 20_000;",
      '  it("inner", async () => { await tx({ timeout: T }); });',
      "});",
      "",
    ].join("\n");
    const { resolved, unresolved } = declaredTimeoutsIn(SYNTHETIC_FILE, source);
    expect(resolved).toEqual([]);
    expect(unresolved).toHaveLength(2);
  });

  it("holds each kind to its own bound, and an unattributed one to the stricter", () => {
    const over = (kind: DeclaredTimeout["kind"]) => [
      ...worstOverBoundByFile(
        [{ file: SYNTHETIC_FILE, kind, milliseconds: 25_000, phase: null }],
        SYNTHETIC_BOUNDS
      ),
    ];
    expect(over("hook")).toEqual([[SYNTHETIC_FILE, 25_000]]);
    expect(over("either")).toEqual([[SYNTHETIC_FILE, 25_000]]);
    expect(over("test")).toEqual([]);
  });

  it("counts a bound equal to its phase's budget as over it, hook and test alike", () => {
    expect(
      overBoundIn(
        "beforeAll(async () => { await tx({ timeout: 20_000 }); });\n"
      )
    ).toEqual([[SYNTHETIC_FILE, 20_000]]);
    expect(
      overBoundIn('it("x", async () => { await tx({ timeout: 30_000 }); });\n')
    ).toEqual([[SYNTHETIC_FILE, 30_000]]);
    expect(overBoundIn("beforeAll(async () => {}, 20_000);\n")).toEqual([
      [SYNTHETIC_FILE, 20_000],
    ]);
    expect(overBoundIn('it("x", async () => {}, 30_000);\n')).toEqual([
      [SYNTHETIC_FILE, 30_000],
    ]);
    expect(
      overBoundIn(
        "beforeAll(async () => { await tx({ timeout: 19_999 }); });\n"
      )
    ).toEqual([]);
    expect(
      overBoundIn('it("x", async () => { await tx({ timeout: 29_999 }); });\n')
    ).toEqual([]);
  });

  it("sums the bounds spent from one phase, and keeps separate phases apart", () => {
    expect(
      overBoundIn(
        'it("x", async () => { await tx({ timeout: 20_000 }); await tx({ timeout: 20_000 }); });\n'
      )
    ).toEqual([[SYNTHETIC_FILE, 40_000]]);
    expect(
      overBoundIn(
        'it("a", async () => { await tx({ timeout: 20_000 }); });\nit("b", async () => { await tx({ timeout: 20_000 }); });\n'
      )
    ).toEqual([]);
  });

  it("never adds a phase's own budget to the bounds spent from it", () => {
    expect(
      overBoundIn(
        'it("x", { timeout: 25_000 }, async () => { await tx({ timeout: 20_000 }); });\n'
      )
    ).toEqual([]);
    expect(
      overBoundIn(
        'it("x", async () => { await tx({ timeout: 20_000 }); }, 25_000);\n'
      )
    ).toEqual([]);
  });
});
