import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DD_SOURCEMAP_UPLOAD_FLAG } from "@/lib/datadog-rum/source-maps";
import { finalizeBrowserSourceMaps } from "@/scripts/upload-sourcemaps.mjs";

const created: string[] = [];

const REFUSING_TO_SHIP = /refusing to ship/;

function makeBuildDir(): { cwd: string; mapFile: string; jsFile: string } {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "sourcemaps-"));
  created.push(cwd);
  const staticDir = path.join(cwd, ".next", "static", "chunks");
  mkdirSync(staticDir, { recursive: true });
  const mapFile = path.join(staticDir, "main-abc123.js.map");
  const jsFile = path.join(staticDir, "main-abc123.js");
  writeFileSync(mapFile, '{"version":3,"sources":["../src/x.ts"]}');
  writeFileSync(jsFile, "console.log(1)");
  return { cwd, mapFile, jsFile };
}

afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("finalizeBrowserSourceMaps", () => {
  it("does nothing when the flag is off and the build emitted no maps", () => {
    const { cwd, mapFile } = makeBuildDir();
    rmSync(mapFile);
    const runner = vi.fn();

    expect(() => finalizeBrowserSourceMaps({}, cwd, runner)).not.toThrow();
    expect(runner).not.toHaveBeenCalled();
  });

  it("refuses to ship a map in .next/static even when the flag is off", () => {
    const { cwd, mapFile } = makeBuildDir();

    expect(() => finalizeBrowserSourceMaps({}, cwd)).toThrow(REFUSING_TO_SHIP);
    expect(existsSync(mapFile)).toBe(true);
  });

  it("strips the maps when the flag is on but no API key is present", () => {
    const { cwd, mapFile, jsFile } = makeBuildDir();

    finalizeBrowserSourceMaps({ [DD_SOURCEMAP_UPLOAD_FLAG]: "true" }, cwd);

    expect(existsSync(mapFile)).toBe(false);
    expect(existsSync(jsFile)).toBe(true);
  });

  it("skips the upload when the version resolves but no API key is present", () => {
    const { cwd } = makeBuildDir();
    const runner = vi.fn();

    finalizeBrowserSourceMaps(
      {
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        NEXT_PUBLIC_DATADOG_RUM_VERSION: "v1",
      },
      cwd,
      runner
    );

    expect(runner).not.toHaveBeenCalled();
  });

  it("strips the maps when no release version can be resolved", () => {
    const { cwd, mapFile } = makeBuildDir();

    finalizeBrowserSourceMaps(
      { [DD_SOURCEMAP_UPLOAD_FLAG]: "true", DD_API_KEY: "key" },
      cwd
    );

    expect(existsSync(mapFile)).toBe(false);
  });

  it("strips the maps even when the upload itself throws", () => {
    const { cwd, mapFile, jsFile } = makeBuildDir();
    const boom = () => {
      throw new Error("datadog-ci exploded");
    };

    finalizeBrowserSourceMaps(
      {
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        DD_API_KEY: "key",
        NEXT_PUBLIC_DATADOG_RUM_VERSION: "deadbeef",
      },
      cwd,
      boom
    );

    expect(existsSync(mapFile)).toBe(false);
    expect(existsSync(jsFile)).toBe(true);
  });

  it("passes the gated key and resolved version through to the runner", () => {
    const { cwd } = makeBuildDir();
    const calls: {
      version: string;
      env: Record<string, string | undefined>;
    }[] = [];

    finalizeBrowserSourceMaps(
      {
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        DD_API_KEY: "key-123",
        VERCEL_GIT_COMMIT_SHA: "sha-abc",
        NEXT_PUBLIC_DATADOG_RUM_VERSION: "rum-v1",
      },
      cwd,
      (version, _dir, env) => calls.push({ version, env })
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].version).toBe("rum-v1");
    expect(calls[0].env.DATADOG_API_KEY).toBe("key-123");
  });

  it("falls back to the commit sha when no explicit RUM version is set", () => {
    const { cwd } = makeBuildDir();
    const calls: { version: string }[] = [];

    finalizeBrowserSourceMaps(
      {
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        DD_API_KEY: "key-123",
        VERCEL_GIT_COMMIT_SHA: "sha-abc",
      },
      cwd,
      (version) => calls.push({ version })
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].version).toBe("sha-abc");
  });

  it("refuses to ship on a Vercel build without deleting the map", () => {
    const { cwd, mapFile } = makeBuildDir();
    const runner = vi.fn();

    expect(() =>
      finalizeBrowserSourceMaps(
        {
          [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
          DD_API_KEY: "key-123",
          VERCEL: "1",
          VERCEL_GIT_COMMIT_SHA: "sha-abc",
        },
        cwd,
        runner
      )
    ).toThrow(REFUSING_TO_SHIP);

    expect(existsSync(mapFile)).toBe(true);
    expect(runner).not.toHaveBeenCalled();
  });

  it("never throws for a TELEMETRY failure on an off-Vercel build", () => {
    const { cwd } = makeBuildDir();

    expect(() =>
      finalizeBrowserSourceMaps({ [DD_SOURCEMAP_UPLOAD_FLAG]: "true" }, cwd)
    ).not.toThrow();
    expect(() =>
      finalizeBrowserSourceMaps(
        { [DD_SOURCEMAP_UPLOAD_FLAG]: "true" },
        "/does/not/exist"
      )
    ).not.toThrow();
  });

  it("refuses to ship when a source map survives the off-Vercel strip", () => {
    const { cwd, mapFile } = makeBuildDir();
    const staticChunks = path.dirname(mapFile);
    chmodSync(staticChunks, 0o500);

    try {
      expect(() =>
        finalizeBrowserSourceMaps({ [DD_SOURCEMAP_UPLOAD_FLAG]: "true" }, cwd)
      ).toThrow(
        new RegExp(
          `refusing to ship.*${path.basename(mapFile).replace(/\./g, "\\.")}`
        )
      );
      expect(existsSync(mapFile)).toBe(true);
    } finally {
      chmodSync(staticChunks, 0o700);
    }
  });

  it("never forwards a configured Datadog site to the child", () => {
    const { cwd } = makeBuildDir();
    const calls: { env: Record<string, string | undefined> }[] = [];

    finalizeBrowserSourceMaps(
      {
        DD_API_KEY: "key-123",
        DD_SITE: "datadoghq.com@attacker.example",
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        VERCEL_GIT_COMMIT_SHA: "sha-abc",
      },
      cwd,
      (_version, _dir, env) => calls.push({ env })
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].env.DD_SITE).toBeUndefined();
    expect(calls[0].env.DATADOG_SITE).toBeUndefined();
    expect(calls[0].env.DATADOG_API_KEY).toBe("key-123");
  });

  it("passes only the upload variables to the child, not the build env", () => {
    const { cwd } = makeBuildDir();
    const calls: { env: Record<string, string | undefined> }[] = [];

    finalizeBrowserSourceMaps(
      {
        AWS_SECRET_ACCESS_KEY: "must-not-travel",
        DATABASE_URL: "postgres://must-not-travel",
        DD_API_KEY: "key-123",
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        VERCEL_GIT_COMMIT_SHA: "sha-abc",
      },
      cwd,
      (_version, _dir, env) => calls.push({ env })
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].env.DATADOG_API_KEY).toBe("key-123");
    expect(calls[0].env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(calls[0].env.DATABASE_URL).toBeUndefined();
    expect(Object.keys(calls[0].env).sort()).toEqual(["DATADOG_API_KEY"]);
  });

  it("renames DD_API_KEY to the DATADOG_API_KEY the CLI requires", () => {
    const { cwd } = makeBuildDir();
    const calls: { env: Record<string, string | undefined> }[] = [];

    finalizeBrowserSourceMaps(
      {
        DD_API_KEY: "key-123",
        [DD_SOURCEMAP_UPLOAD_FLAG]: "true",
        VERCEL_GIT_COMMIT_SHA: "sha-abc",
      },
      cwd,
      (_version, _dir, env) => calls.push({ env })
    );

    expect(calls).toHaveLength(1);
    expect(calls[0].env.DATADOG_API_KEY).toBe("key-123");
    expect(calls[0].env.DD_API_KEY).toBeUndefined();
  });
});

const BUILD_ENTRYPOINT = path.join(
  import.meta.dirname,
  "..",
  "..",
  "scripts",
  "build.mjs"
);

const BUILD_TIMEOUT_MS = 60_000;

function runBuildEntrypoint(cwd: string) {
  const env = { ...process.env, VERCEL: "1" };

  Reflect.deleteProperty(env, "NODE_OPTIONS");

  return spawnSync(process.execPath, [BUILD_ENTRYPOINT, "--help"], {
    cwd,
    encoding: "utf-8",
    env,
    timeout: BUILD_TIMEOUT_MS,
  });
}

describe("build.mjs", () => {
  it("exits 0 through the real entrypoint when the served tree has no map", () => {
    const { cwd, mapFile } = makeBuildDir();
    rmSync(mapFile);

    expect(runBuildEntrypoint(cwd).status).toBe(0);
  });

  it("fails the build through the real entrypoint when a map is in the served tree", () => {
    const { cwd, mapFile } = makeBuildDir();

    const result = runBuildEntrypoint(cwd);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(REFUSING_TO_SHIP);
    expect(existsSync(mapFile)).toBe(true);
  });
});
