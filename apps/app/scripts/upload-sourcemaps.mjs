import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const UPLOAD_TIMEOUT_MS = 120_000;

const SERVICE = "cl-app";
const DEFAULT_DATADOG_SITE = "datadoghq.com";
const MINIFIED_PATH_PREFIX = "/_next/static";

function log(message) {
  process.stdout.write(`[datadog-sourcemaps] ${message}\n`);
}

function resolveReleaseVersion(env) {
  return env.NEXT_PUBLIC_DATADOG_RUM_VERSION ?? env.VERCEL_GIT_COMMIT_SHA;
}

function collectSourceMaps(dir) {
  if (!existsSync(dir)) {
    return [];
  }
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...collectSourceMaps(full));
    } else if (entry.endsWith(".map")) {
      found.push(full);
    }
  }
  return found;
}

function stripSourceMaps(staticDir) {
  for (const attempt of [1, 2]) {
    const maps = collectSourceMaps(staticDir);
    if (maps.length === 0) {
      return;
    }
    let deleted = 0;
    for (const file of maps) {
      try {
        rmSync(file, { force: true });
        deleted += 1;
      } catch (error) {
        log(`could not delete ${file} (attempt ${attempt}): ${error}`);
      }
    }
    log(
      `attempt ${attempt}: deleted ${deleted} of ${maps.length} .map file(s) from .next/static`
    );
  }
}

function resolveDatadogCli() {
  const require = createRequire(import.meta.url);
  return require.resolve("@datadog/datadog-ci");
}

function narrowUploadEnv(env) {
  const child = Object.create(null);
  if (env.DD_API_KEY !== undefined) {
    child.DATADOG_API_KEY = env.DD_API_KEY;
  }
  for (const key of ["PATH", "HOME"]) {
    if (env[key] !== undefined) {
      child[key] = env[key];
    }
  }
  return child;
}

function runUpload(releaseVersion, staticDir, env) {
  const result = spawnSync(
    process.execPath,
    [
      resolveDatadogCli(),
      "sourcemaps",
      "upload",
      staticDir,
      `--service=${SERVICE}`,
      `--release-version=${releaseVersion}`,
      `--minified-path-prefix=${MINIFIED_PATH_PREFIX}`,
    ],
    {
      env,
      killSignal: "SIGKILL",
      stdio: ["ignore", "inherit", "inherit"],
      timeout: UPLOAD_TIMEOUT_MS,
    }
  );

  if (result.error) {
    log(`upload could not start or timed out: ${result.error}`);
    return;
  }
  if (result.signal) {
    log(
      `upload killed by ${result.signal}; continuing without failing the build`
    );
    return;
  }
  if (result.status !== 0) {
    log(`upload exited ${result.status}; continuing without failing the build`);
    return;
  }
  log(`uploaded source maps for ${SERVICE} @ ${releaseVersion}`);
}

function attemptUpload(env, staticDir, runner) {
  if (!env.DD_API_KEY) {
    log(
      "DD_SOURCEMAP_UPLOAD=true but DD_API_KEY is unset — skipping upload. RUM stacks stay minified."
    );
    return;
  }

  const releaseVersion = resolveReleaseVersion(env);
  if (!releaseVersion) {
    log(
      "no release version (VERCEL_GIT_COMMIT_SHA / NEXT_PUBLIC_DATADOG_RUM_VERSION) — skipping upload. An upload tagged `unknown` could not be joined to RUM events anyway."
    );
    return;
  }

  if (env.DD_SITE && env.DD_SITE !== DEFAULT_DATADOG_SITE) {
    log(
      `DD_SITE ("${env.DD_SITE}") is not forwarded to the CLI — uploading to ${DEFAULT_DATADOG_SITE} instead. See narrowUploadEnv.`
    );
  }

  const maps = collectSourceMaps(staticDir);
  if (maps.length === 0) {
    log(
      "no .map files in .next/static — did productionBrowserSourceMaps stay off? skipping upload."
    );
    return;
  }

  runner(releaseVersion, staticDir, narrowUploadEnv(env));
}

function assertNoPublishedSourceMaps(staticDir) {
  const maps = collectSourceMaps(staticDir);
  if (maps.length > 0) {
    throw new Error(
      `refusing to ship: ${maps.length} source map(s) are in .next/static and would be served publicly: ${maps.join(", ")}`
    );
  }
}

/**
 * The whole post-build source-map step: upload where that is safe, and refuse
 * to ship a map wherever one is found. Called once, from `build.mjs`, after a
 * successful `next build`.
 *
 * `runner` is injectable so tests can drive the failure paths without a real
 * network call; production always uses the spawning default.
 *
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [cwd]
 * @param {(releaseVersion: string, staticDir: string, env: Record<string, string | undefined>) => void} [runner]
 * @returns {void}
 */
export function finalizeBrowserSourceMaps(
  env = process.env,
  cwd = process.cwd(),
  runner = runUpload
) {
  const staticDir = path.join(cwd, ".next", "static");

  if (env.VERCEL) {
    assertNoPublishedSourceMaps(staticDir);
    return;
  }

  if (env.DD_SOURCEMAP_UPLOAD === "true") {
    try {
      attemptUpload(env, staticDir, runner);
    } catch (error) {
      log(`unexpected failure, continuing: ${error}`);
    }

    stripSourceMaps(staticDir);
  }

  assertNoPublishedSourceMaps(staticDir);
}
