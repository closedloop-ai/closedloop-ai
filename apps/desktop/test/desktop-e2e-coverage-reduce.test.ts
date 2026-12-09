import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, test } from "vitest";
import {
  COVERAGE_LAUNCH_RECORD_FORMAT,
  desktopBuildPath,
  freeRecordPath,
  type LaunchRecord,
  reduceLaunchDir,
  reduceLaunchInto,
  reduceScripts,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const DROPPED_FIELDS = /secret source|onReady|functionName|isBlockCoverage/;

const ROOT = path.join(tmpdir(), "checkout-under-test");
const MAIN_JS = path.join(ROOT, "apps/desktop/dist/main/index.js");
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-coverage-"));
  dirs.push(dir);
  return dir;
}

function fn(name: string, ranges: [number, number, number][], block = false) {
  return {
    functionName: name,
    isBlockCoverage: block,
    ranges: ranges.map(([startOffset, endOffset, count]) => ({
      startOffset,
      endOffset,
      count,
    })),
  };
}

function readRecord(file: string): LaunchRecord {
  return JSON.parse(gunzipSync(fs.readFileSync(file)).toString("utf8"));
}

describe("desktopBuildPath", () => {
  test("names files of the desktop build, from file URLs, absolute paths and app://renderer", () => {
    assert.equal(
      desktopBuildPath(pathToFileURL(MAIN_JS).href, ROOT),
      "apps/desktop/dist/main/index.js"
    );
    assert.equal(
      desktopBuildPath(MAIN_JS, ROOT),
      "apps/desktop/dist/main/index.js"
    );
    assert.equal(
      desktopBuildPath("app://renderer/assets/index-abc.js", ROOT),
      "apps/desktop/dist/renderer/assets/index-abc.js"
    );
  });

  test("refuses everything outside the build", () => {
    for (const url of [
      pathToFileURL(path.join(ROOT, "node_modules/react/index.js")).href,
      pathToFileURL(path.join(ROOT, "apps/desktop/src/main/index.ts")).href,
      pathToFileURL(path.join(tmpdir(), "elsewhere/apps/desktop/dist/x.js"))
        .href,
      "node:internal/modules/cjs/loader",
      "electron/js2c/browser_init",
      "app://renderer/",
      "app://renderer/../../etc/passwd",
      "https://example.test/app.js",
      "",
    ]) {
      assert.equal(desktopBuildPath(url, ROOT), null, url);
    }
  });
});

describe("reduceScripts", () => {
  test("keeps the build's scripts with every range, count 0 included, and drops names and sources", () => {
    const { kept, dropped } = reduceScripts(
      [
        {
          url: pathToFileURL(MAIN_JS).href,
          source: "secret source text",
          functions: [
            fn("", [[0, 100, 1]]),
            fn("onReady", [[10, 40, 0]]),
            fn(
              "render",
              [
                [50, 90, 3],
                [60, 70, 0],
              ],
              true
            ),
          ],
        },
        { url: "node:internal/main", functions: [fn("x", [[0, 1, 1]])] },
        { url: "app://renderer/index.js", sha256: "f00d", functions: [] },
        { url: 7, functions: [] },
      ],
      ROOT
    );
    assert.equal(dropped, 2);
    assert.deepEqual(kept, [
      {
        path: "apps/desktop/dist/main/index.js",
        functions: [
          { ranges: [[0, 100, 1]] },
          { ranges: [[10, 40, 0]] },
          {
            ranges: [
              [50, 90, 3],
              [60, 70, 0],
            ],
            block: true,
          },
        ],
      },
      {
        path: "apps/desktop/dist/renderer/index.js",
        sha256: "f00d",
        functions: [],
      },
    ]);
    assert.doesNotMatch(JSON.stringify(kept), DROPPED_FIELDS);
  });
});

describe("reduceLaunchDir", () => {
  test("reduces main processes and status, and drops processes with no build script", () => {
    const launchDir = path.join(tempDir(), "123-456-ab");
    fs.mkdirSync(path.join(launchDir, "main"), { recursive: true });
    fs.mkdirSync(path.join(launchDir, "renderer"), { recursive: true });
    fs.writeFileSync(
      path.join(launchDir, "launch.json"),
      JSON.stringify({ launch: "123-456-ab", windowsSeen: 1 })
    );
    fs.writeFileSync(
      path.join(launchDir, "main", "coverage-4242-1700000000000-0.json"),
      JSON.stringify({
        result: [
          {
            url: pathToFileURL(MAIN_JS).href,
            functions: [fn("", [[0, 9, 1]])],
          },
        ],
      })
    );
    fs.writeFileSync(
      path.join(launchDir, "main", "coverage-4343-1700000000001-0.json"),
      JSON.stringify({ result: [{ url: "node:fs", functions: [] }] })
    );
    fs.writeFileSync(
      path.join(launchDir, "main", "coverage-1-2-3.json"),
      "{not json"
    );
    const record = reduceLaunchDir(launchDir, ROOT);
    assert.equal(record.format, COVERAGE_LAUNCH_RECORD_FORMAT);
    assert.equal(record.launch, "123-456-ab");
    assert.equal(record.status.windowsSeen, 1);
    assert.deepEqual(record.processes, [
      {
        file: "coverage-4242-1700000000000-0.json",
        pid: 4242,
        threadId: 0,
        kind: "unknown",
        scripts: [
          {
            path: "apps/desktop/dist/main/index.js",
            functions: [{ ranges: [[0, 9, 1]] }],
          },
        ],
      },
    ]);
    assert.deepEqual(record.windows, []);
    assert.deepEqual(record.dropped, {
      processes: 1,
      scripts: 1,
      unreadable: ["main/coverage-1-2-3.json"],
      appScripts: 0,
      otherScripts: 1,
    });
    assert.equal(record.status.documents, null);
    assert.equal(record.status.processes?.main, null);
  });

  test("a launch with nothing written reduces to an empty record, not an error", () => {
    const launchDir = path.join(tempDir(), "empty-launch");
    fs.mkdirSync(launchDir);
    const record = reduceLaunchDir(launchDir, ROOT);
    assert.deepEqual(record.processes, []);
    assert.deepEqual(record.windows, []);
    assert.deepEqual(record.dropped.unreadable, ["launch.json"]);
  });
});

describe("reduceLaunchInto", () => {
  test("writes gzip JSON beside earlier records of the same launch, and deletes the raw directory", () => {
    const root = tempDir();
    const outDir = path.join(root, "tests", "spec", "t1-r0");
    const raw = () => {
      const launchDir = path.join(root, "raw", "spec", "t1-r0", "L1");
      fs.mkdirSync(path.join(launchDir, "main"), { recursive: true });
      return launchDir;
    };
    const first = reduceLaunchInto(raw(), outDir, ROOT);
    assert.equal(first, path.join(outDir, "L1.json.gz"));
    assert.equal(readRecord(first).launch, "L1");
    assert.equal(
      fs.existsSync(path.join(root, "raw", "spec", "t1-r0", "L1")),
      false
    );
    const late = reduceLaunchInto(raw(), outDir, ROOT);
    assert.equal(late, path.join(outDir, "L1.late-1.json.gz"));
    assert.equal(
      freeRecordPath(outDir, "L1"),
      path.join(outDir, "L1.late-2.json.gz")
    );
  });
});
