import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const RECORDER_MARKER = "rrweb/console@1";
const MANIFEST_SUFFIX = "_client-reference-manifest.js";

export function inspectRecorderChunk(nextDir) {
  const recorderChunks = readdirSync(path.join(nextDir, "static", "chunks"), {
    recursive: true,
  })
    .filter((file) => file.endsWith(".js"))
    .map((file) => `static/chunks/${file.split(path.sep).join("/")}`)
    .filter((file) =>
      readFileSync(path.join(nextDir, file), "utf8").includes(RECORDER_MARKER)
    );
  if (recorderChunks.length === 0) {
    return [`no client chunk carries the recorder marker "${RECORDER_MARKER}"`];
  }

  const firstLoad = new Set(
    JSON.parse(readFileSync(path.join(nextDir, "build-manifest.json"), "utf8"))
      .rootMainFiles
  );
  let entries = 0;
  for (const file of routeManifests(path.join(nextDir, "server", "app"))) {
    const context = {};
    runInNewContext(readFileSync(file, "utf8"), context);
    for (const manifest of Object.values(context.__RSC_MANIFEST ?? {})) {
      for (const files of Object.values(manifest.entryJSFiles ?? {})) {
        entries += 1;
        for (const chunk of files) {
          firstLoad.add(chunk);
        }
      }
    }
  }
  if (entries === 0) {
    return ["no route manifest lists entry JS files"];
  }

  return recorderChunks
    .filter((chunk) => firstLoad.has(chunk))
    .map((chunk) => `${chunk} carries the recorder and is first-load JS`);
}

function routeManifests(dir) {
  return readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith(MANIFEST_SUFFIX))
    .map((file) => path.join(dir, file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const appDirs = process.argv.slice(2);
  if (appDirs.length === 0) {
    console.error("usage: check-replay-recorder-chunk.mjs <app dir>...");
    process.exit(2);
  }
  const findings = appDirs.flatMap((appDir) =>
    inspectRecorderChunk(path.join(appDir, ".next")).map(
      (finding) => `${appDir}: ${finding}`
    )
  );
  if (findings.length > 0) {
    console.error(
      `The session-replay recorder must load on demand, not with the page (ISS-13487):\n- ${findings.join("\n- ")}`
    );
    process.exit(1);
  }
  console.log(
    `${appDirs.join(", ")}: the session-replay recorder is not first-load JS`
  );
}
