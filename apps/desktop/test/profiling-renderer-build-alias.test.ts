import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  isProfilingRendererBuildEnabled,
  PROFILING_RENDERER_BUILD_ENABLED_VALUE,
  ProfilingEnvVar,
} from "../src/shared/profiling.js";

const desktopDir = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const RENDER_DOM_PROFILING_ENTRY = "react-dom/profiling";

const ALIAS_PAYLOAD_MARKER = "<<ALIAS>>";

const REGEX_LITERAL_PATTERN = /^\/(?<source>.*)\/(?<flags>[a-z]*)$/;

type SerializedAlias = { find: string; replacement: string };

function loadRendererAliases(env: NodeJS.ProcessEnv): SerializedAlias[] {
  const script = `
    import("./vite.renderer.config.ts").then((mod) => {
      const alias = mod.default.resolve.alias;
      process.stdout.write(
        ${JSON.stringify(ALIAS_PAYLOAD_MARKER)} +
          JSON.stringify(
            alias.map((entry) => ({
              find: String(entry.find),
              replacement: String(entry.replacement),
            }))
          )
      );
    }).catch((error) => {
      process.stderr.write(String(error && error.stack ? error.stack : error));
      process.exit(1);
    });
  `;

  const result = spawnSync(
    process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    ["exec", "tsx", "-e", script],
    {
      cwd: desktopDir,
      encoding: "utf8",
      env,
      timeout: 120_000,
    }
  );

  if (result.error) {
    throw new Error(
      `loading vite.renderer.config.ts failed to spawn: ${result.error.message}`
    );
  }
  if (result.status !== 0) {
    throw new Error(
      `loading vite.renderer.config.ts exited ${result.status}: ${result.stderr}`
    );
  }

  const marker = result.stdout.lastIndexOf(ALIAS_PAYLOAD_MARKER);
  if (marker === -1) {
    throw new Error(
      `child produced no alias payload. stdout: ${result.stdout} stderr: ${result.stderr}`
    );
  }
  return JSON.parse(result.stdout.slice(marker + ALIAS_PAYLOAD_MARKER.length));
}

function envWithout(key: string): NodeJS.ProcessEnv {
  const env = { ...process.env };
  Reflect.deleteProperty(env, key);
  return env;
}

const REQUIRED_WORKSPACE_ALIASES = [
  "@",
  "@repo/api",
  "@repo/app",
  "@repo/lib",
  "@closedloop-ai/design-system",
];

describe("isProfilingRendererBuildEnabled", () => {
  test("is enabled only by the exact opt-in value", () => {
    assert.equal(
      isProfilingRendererBuildEnabled({
        [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
      }),
      true
    );
    assert.equal(isProfilingRendererBuildEnabled({}), false);
    assert.equal(
      isProfilingRendererBuildEnabled({
        [ProfilingEnvVar.RendererBuild]: "0",
      }),
      false
    );
    assert.equal(
      isProfilingRendererBuildEnabled({
        [ProfilingEnvVar.RendererBuild]: "true",
      }),
      false
    );
  });

  test("does not require the profile run directory", () => {
    assert.equal(
      isProfilingRendererBuildEnabled({
        [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
      }),
      true
    );
  });
});

describe("vite.renderer.config.ts react-dom aliasing", () => {
  test("aliases react-dom/client — and ONLY it — to the profiling build when opted in", () => {
    const aliases = loadRendererAliases({
      ...process.env,
      [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
    });

    const reactDomAliases = aliases.filter((entry) =>
      entry.replacement.includes(RENDER_DOM_PROFILING_ENTRY)
    );
    assert.deepEqual(
      reactDomAliases.map((entry) => entry.find),
      ["/^react-dom\\/client$/"]
    );
    assert.equal(
      reactDomAliases[0].replacement,
      RENDER_DOM_PROFILING_ENTRY,
      "react-dom/client must resolve to the profiling reconciler"
    );
  });

  test("adds no react-dom alias when the flag is unset — production builds are untouched", () => {
    const aliases = loadRendererAliases(
      envWithout(ProfilingEnvVar.RendererBuild)
    );

    const reactDomAliases = aliases.filter(
      (entry) =>
        entry.find.includes("react-dom") ||
        entry.replacement.includes("react-dom")
    );
    assert.deepEqual(
      reactDomAliases,
      [],
      "a shipping renderer must never be built against react-dom/profiling"
    );
  });

  test("keeps every workspace alias in both modes", () => {
    for (const env of [
      {
        ...process.env,
        [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
      },
      envWithout(ProfilingEnvVar.RendererBuild),
    ]) {
      const finds = loadRendererAliases(env).map((entry) => entry.find);
      for (const expected of REQUIRED_WORKSPACE_ALIASES) {
        assert.ok(
          finds.includes(expected),
          `workspace alias ${expected} missing from resolve.alias`
        );
      }
    }
  });

  test("the react-dom pattern is anchored so sibling subpaths still resolve", () => {
    const aliases = loadRendererAliases({
      ...process.env,
      [ProfilingEnvVar.RendererBuild]: PROFILING_RENDERER_BUILD_ENABLED_VALUE,
    });
    const patterns = aliases
      .filter((entry) => entry.replacement === RENDER_DOM_PROFILING_ENTRY)
      .map((entry) => {
        const match = REGEX_LITERAL_PATTERN.exec(entry.find);
        assert.ok(
          match?.groups,
          `alias find is not a regex literal: ${entry.find}`
        );
        return new RegExp(match.groups.source, match.groups.flags);
      });
    assert.equal(patterns.length, 1);

    const matches = (specifier: string) =>
      patterns.some((pattern) => pattern.test(specifier));

    assert.equal(matches("react-dom/client"), true);
    assert.equal(matches("react-dom"), false);
    assert.equal(matches("react-dom/profiling"), false);
    assert.equal(matches("react-dom/server"), false);
    assert.equal(matches("react-dom/server.browser"), false);
    assert.equal(matches("react-dom/test-utils"), false);
  });
});
