import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import { censusTestFiles } from "../scripts/node-test-census.mjs";
import {
  parseShardSpec,
  selectShard,
} from "../scripts/run-node-tests-shard.mjs";
import nodeConfig, { nodeLaneInclude } from "../vitest.node.config.js";

const desktopDir = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const SHARD_COUNTS = [1, 2, 3, 4, 8] as const;

const RUNNER_SCRIPT = join(desktopDir, "scripts/run-node-tests.mjs");

const RUNNER_SPAWN_TIMEOUT_MS = 120_000;

const LANE_SEPARATOR = "---lane---";

const INHERITED_SHARD_PREFIX = "NODE_TEST_SHARD=";

type CapturedLane = {
  argv: string[];
  inheritedShard: string;
};

type CapturedRun = {
  lanes: CapturedLane[];
  status: number | null;
};

function spawnRunnerAndCapture(
  shardSpec: string | undefined,
  failingLaneMatch?: string
): CapturedRun {
  const sandbox = mkdtempSync(join(tmpdir(), "run-node-tests-argv-"));
  try {
    const binDir = join(sandbox, "bin");
    mkdirSync(binDir);
    const argvFile = join(sandbox, "argv.txt");
    const failClause =
      failingLaneMatch === undefined
        ? ""
        : `for a in "$@"; do [ "$a" = ${JSON.stringify(failingLaneMatch)} ] && exit 3; done\n`;
    writeFileSync(
      join(binDir, "pnpm"),
      `#!/bin/sh\n{ echo "${INHERITED_SHARD_PREFIX}\${NODE_TEST_SHARD:-}"; printf '%s\\n' "$@"; echo ${LANE_SEPARATOR}; } >> ${JSON.stringify(argvFile)}\n${failClause}exit 0\n`,
      { mode: 0o755 }
    );

    const env: NodeJS.ProcessEnv = { ...process.env, PATH: binDir };
    Reflect.deleteProperty(env, "GITHUB_STEP_SUMMARY");
    if (shardSpec === undefined) {
      Reflect.deleteProperty(env, "NODE_TEST_SHARD");
    } else {
      env.NODE_TEST_SHARD = shardSpec;
    }

    const result = spawnSync(process.execPath, [RUNNER_SCRIPT], {
      cwd: desktopDir,
      encoding: "utf8",
      env,
      timeout: RUNNER_SPAWN_TIMEOUT_MS,
    });
    if (result.status !== 0 && failingLaneMatch === undefined) {
      throw new Error(
        `runner exited ${result.status}\n${result.stdout}\n${result.stderr}`
      );
    }

    const lanes: CapturedLane[] = [];
    let current: string[] = [];
    let inheritedShard = "";
    for (const line of readFileSync(argvFile, "utf8").split("\n")) {
      if (line === LANE_SEPARATOR) {
        lanes.push({ argv: current, inheritedShard });
        current = [];
        inheritedShard = "";
      } else if (line.startsWith(INHERITED_SHARD_PREFIX)) {
        inheritedShard = line.slice(INHERITED_SHARD_PREFIX.length);
      } else if (line !== "") {
        current.push(line);
      }
    }
    return { lanes, status: result.status };
  } finally {
    rmSync(sandbox, { force: true, recursive: true });
  }
}

const MALFORMED_SPEC_MESSAGE = /NODE_TEST_SHARD must be/;
const OUT_OF_RANGE_MESSAGE = /out of range/;

function syntheticFiles(count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `test/file-${index}.test.ts`
  );
}

function realTestFiles(): string[] {
  return readdirSync(join(desktopDir, "test"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => `test/${entry.name}`)
    .sort();
}

describe("parseShardSpec", () => {
  it("treats unset and empty as unsharded", () => {
    assert.equal(parseShardSpec(undefined), null);
    assert.equal(parseShardSpec(null), null);
    assert.equal(parseShardSpec(""), null);
    assert.equal(parseShardSpec("   "), null);
  });

  it("parses a 1-based index/total pair", () => {
    assert.deepEqual(parseShardSpec("1/3"), { index: 1, total: 3 });
    assert.deepEqual(parseShardSpec(" 3/3 "), { index: 3, total: 3 });
    assert.deepEqual(parseShardSpec("1/1"), { index: 1, total: 1 });
  });

  it("throws rather than falling back to the full suite on a malformed spec", () => {
    for (const malformed of [
      "abc",
      "1",
      "1/",
      "/3",
      "1/2/3",
      "1-3",
      "one/three",
    ]) {
      assert.throws(
        () => parseShardSpec(malformed),
        MALFORMED_SPEC_MESSAGE,
        `${malformed} must be rejected`
      );
    }
  });

  it("throws on an out-of-range shard", () => {
    for (const outOfRange of ["0/3", "4/3", "1/0", "0/0"]) {
      assert.throws(
        () => parseShardSpec(outOfRange),
        OUT_OF_RANGE_MESSAGE,
        `${outOfRange} must be rejected`
      );
    }
  });
});

describe("selectShard", () => {
  it("returns every file when unsharded", () => {
    const files = syntheticFiles(7);
    assert.deepEqual(selectShard(files, null), files);
  });

  it("returns a copy, so a caller cannot mutate the source list", () => {
    const files = syntheticFiles(3);
    const selected = selectShard(files, null);
    selected.push("test/injected.test.ts");
    assert.equal(files.length, 3);
  });

  for (const total of SHARD_COUNTS) {
    it(`partitions the real suite across ${total} shard(s) with nothing lost or duplicated`, () => {
      const files = realTestFiles();
      assert.ok(
        files.length > total,
        `expected more desktop test files than shards, found ${files.length}`
      );

      const seen: string[] = [];
      for (let index = 1; index <= total; index++) {
        const selected = selectShard(
          files,
          parseShardSpec(`${index}/${total}`)
        );
        assert.ok(
          selected.length > 0,
          `shard ${index}/${total} selected no files — that shard's runner would exit 1`
        );
        seen.push(...selected);
      }

      assert.equal(
        new Set(seen).size,
        seen.length,
        `shards of ${total} overlap; ${seen.length - new Set(seen).size} file(s) run more than once`
      );
      assert.deepEqual(
        [...seen].sort(),
        files,
        `shards of ${total} do not cover the suite; ${files.length - new Set(seen).size} file(s) would never run`
      );
    });
  }

  it("partitions a suite whose size is NOT divisible by the shard count", () => {
    for (const count of [700, 701, 702, 703]) {
      const files = syntheticFiles(count);
      const seen: string[] = [];
      for (let index = 1; index <= 3; index++) {
        seen.push(...selectShard(files, parseShardSpec(`${index}/3`)));
      }
      assert.equal(new Set(seen).size, seen.length, `${count} files: overlap`);
      assert.deepEqual(
        [...seen].sort(),
        [...files].sort(),
        `${count} files across 3 shards drops ${count - new Set(seen).size} file(s)`
      );
    }
  });

  it("balances shard sizes to within one file", () => {
    const files = syntheticFiles(701);
    const sizes = [1, 2, 3].map(
      (index) => selectShard(files, parseShardSpec(`${index}/3`)).length
    );
    assert.ok(
      Math.max(...sizes) - Math.min(...sizes) <= 1,
      `shard sizes ${sizes.join(", ")} differ by more than one file`
    );
  });

  it("keeps every file when there is exactly one shard", () => {
    const files = realTestFiles();
    assert.deepEqual(selectShard(files, parseShardSpec("1/1")), files);
  });
});

describe("run-node-tests.mjs honours NODE_TEST_SHARD", () => {
  function vitestLane(lanes: CapturedLane[]): CapturedLane {
    const lane = lanes.find((candidate) => candidate.argv.includes("vitest"));
    if (lane === undefined) {
      throw new Error(
        `the runner must spawn the Vitest lane; spawned: ${JSON.stringify(lanes)}`
      );
    }
    return lane;
  }

  function legacyLane(lanes: CapturedLane[]): CapturedLane {
    const lane = lanes.find((candidate) => candidate.argv.includes("--test"));
    if (lane === undefined) {
      throw new Error(
        `the runner must still spawn the legacy node:test lane; spawned: ${JSON.stringify(lanes)}`
      );
    }
    return lane;
  }

  function laneFiles(lane: CapturedLane): string[] {
    return lane.argv.filter((argument) => argument.startsWith("test/"));
  }

  const VITEST_LANE_ARGV = [
    "exec",
    "vitest",
    "run",
    "--config",
    "vitest.node.config.ts",
  ];

  it("spawns the whole suite when NODE_TEST_SHARD is unset", {
    timeout: RUNNER_SPAWN_TIMEOUT_MS,
  }, () => {
    const { lanes } = spawnRunnerAndCapture(undefined);

    assert.deepEqual(
      vitestLane(lanes).argv,
      VITEST_LANE_ARGV,
      "the Vitest lane must run the node config, and must not be handed a file list that could drift from the config's"
    );
    assert.deepEqual(laneFiles(legacyLane(lanes)), censusTestFiles().nodeTest);
    assert.equal(
      vitestLane(lanes).inheritedShard,
      "",
      "an unsharded run must not manufacture a shard for the Vitest child"
    );
  });

  it("spawns exactly this shard's files, and the three shards together spawn the suite", {
    timeout: RUNNER_SPAWN_TIMEOUT_MS,
  }, () => {
    const expectedAll = censusTestFiles().nodeTest;
    const seen: string[] = [];

    for (let index = 1; index <= 3; index++) {
      const spec = `${index}/3`;
      const { lanes } = spawnRunnerAndCapture(spec);
      assert.deepEqual(vitestLane(lanes).argv, VITEST_LANE_ARGV);
      assert.equal(
        vitestLane(lanes).inheritedShard,
        spec,
        `the Vitest child must inherit NODE_TEST_SHARD=${spec}; without it vitest.node.config.ts derives the WHOLE census on every matrix leg`
      );
      const expected = selectShard(expectedAll, parseShardSpec(spec));
      if (expected.length > 0) {
        const spawned = laneFiles(legacyLane(lanes));
        assert.deepEqual(
          spawned,
          expected,
          `NODE_TEST_SHARD=${spec} must reach the spawned argv as this shard's files, not the whole suite`
        );
        seen.push(...spawned);
      } else {
        assert.equal(
          lanes.some((candidate) => candidate.argv.includes("--test")),
          false,
          `NODE_TEST_SHARD=${spec} has no legacy files and must not spawn tsx --test`
        );
      }
    }

    assert.equal(new Set(seen).size, seen.length, "shards overlapped");
    assert.deepEqual(
      [...seen].sort(),
      expectedAll,
      "the three real runner invocations did not cover the legacy lane"
    );
  });

  for (const [label, token] of [
    ["Vitest", "vitest"],
    ["legacy node:test", "--test"],
  ] as const) {
    it(`fails the run when the ${label} lane fails, and still runs the other`, {
      timeout: RUNNER_SPAWN_TIMEOUT_MS,
    }, () => {
      const { lanes, status } = spawnRunnerAndCapture(undefined, token);

      assert.notEqual(
        status,
        0,
        `a failing ${label} lane must fail the runner, not be averaged away`
      );
      assert.equal(
        lanes.length,
        2,
        `both lanes must run even when ${label} fails; got ${lanes.length}`
      );
    });
  }

  it("refuses to run rather than falling back to the full suite on a bad shard", {
    timeout: RUNNER_SPAWN_TIMEOUT_MS,
  }, () => {
    const sandbox = mkdtempSync(join(tmpdir(), "run-node-tests-bad-"));
    try {
      const binDir = join(sandbox, "bin");
      mkdirSync(binDir);
      const argvFile = join(sandbox, "argv.txt");
      writeFileSync(
        join(binDir, "pnpm"),
        `#!/bin/sh\nprintf 'spawned\\n' > ${JSON.stringify(argvFile)}\nexit 0\n`,
        { mode: 0o755 }
      );

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        NODE_TEST_SHARD: "4/3",
        PATH: binDir,
      };
      Reflect.deleteProperty(env, "GITHUB_STEP_SUMMARY");

      const result = spawnSync(process.execPath, [RUNNER_SCRIPT], {
        cwd: desktopDir,
        encoding: "utf8",
        env,
        timeout: RUNNER_SPAWN_TIMEOUT_MS,
      });

      assert.notEqual(result.status, 0, "an out-of-range shard must fail");
      assert.match(result.stderr, OUT_OF_RANGE_MESSAGE);
      assert.throws(() => readFileSync(argvFile, "utf8"));
    } finally {
      rmSync(sandbox, { force: true, recursive: true });
    }
  });
});

describe("vitest.node.config.ts honours NODE_TEST_SHARD", () => {
  it("ships an include that IS the derivation, not a parallel list", () => {
    assert.deepEqual(
      nodeConfig.test?.include,
      nodeLaneInclude(process.env.NODE_TEST_SHARD),
      "the config's `include` must be `nodeLaneInclude()` under the ambient shard — a hand-written glob here would decouple what runs from the census and the partition"
    );
  });

  it("does not alias node:test", () => {
    const alias = nodeConfig.resolve?.alias as
      | Record<string, string>
      | undefined;
    assert.equal(alias?.["node:test"], undefined);
  });

  it("gives hooks the same cap as tests", () => {
    assert.equal(nodeConfig.test?.hookTimeout, nodeConfig.test?.testTimeout);
  });

  it("narrows the include to this shard, and the three cover the lane", () => {
    const expectedAll = censusTestFiles().vitest;
    const seen: string[] = [];
    for (let index = 1; index <= 3; index++) {
      const spec = `${index}/3`;
      const include = nodeLaneInclude(spec);
      assert.deepEqual(
        include,
        selectShard(expectedAll, parseShardSpec(spec)),
        `NODE_TEST_SHARD=${spec} must narrow the include, not leave the whole census`
      );
      assert.ok(
        include.length < expectedAll.length,
        `NODE_TEST_SHARD=${spec} selected every file — the shard spec is being ignored`
      );
      seen.push(...include);
    }

    assert.equal(new Set(seen).size, seen.length, "shards overlapped");
    assert.deepEqual(
      [...seen].sort(),
      [...expectedAll].sort(),
      "the three shards did not cover the Vitest lane"
    );
  });
});
