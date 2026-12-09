import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import { isImportableCollectorSource } from "../src/main/collectors/engine/source-admission.js";
import { listDossierDirs } from "../src/main/collectors/golden/corpus-layout.js";
import {
  createGoldenCollectors,
  stageGoldenCorpus,
} from "../src/main/collectors/golden/golden-collectors.js";
import { createTempDirManager } from "./helpers/temp-dir.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REAL_CORPUS_DIR = path.resolve(
  __dirname,
  "../../../packages/golden-sessions"
);

const DISJOINT_ERROR = /disjoint/;
const MISSING_RAW_ERROR = /has no raw\/ directory/;
const OPENCODE_DB_NAME_ERROR = /must be named opencode\.db/;

const CLAUDE_SID = "claude-golden-test-001";
const CODEX_SID = "codex-golden-test-001";
const OPENCODE_SID = "ses_goldentestopen";

const CODEX_PARENT_ROLLOUT = `rollout-2026-01-01T00-00-00-${CODEX_SID}.jsonl`;
const CODEX_CHILD_ROLLOUT = "rollout-2026-01-01T00-00-01-child-abc.jsonl";

const { makeTempDir } = createTempDirManager("golden-collectors-");

function makeClaudeDossier(corpusDir: string): void {
  const rawDir = path.join(corpusDir, CLAUDE_SID, "raw");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(path.join(rawDir, `${CLAUDE_SID}.jsonl`), '{"type":"test"}\n');
  const subagentsDir = path.join(rawDir, CLAUDE_SID, "subagents");
  mkdirSync(subagentsDir, { recursive: true });
  writeFileSync(
    path.join(subagentsDir, "agent-1.jsonl"),
    '{"type":"subagent"}\n'
  );
}

function makeCodexDossier(corpusDir: string): void {
  const rawDir = path.join(corpusDir, CODEX_SID, "raw");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(path.join(rawDir, CODEX_PARENT_ROLLOUT), '{"type":"parent"}\n');
  writeFileSync(path.join(rawDir, CODEX_CHILD_ROLLOUT), '{"type":"child"}\n');
}

function makeOpencodeDossier(
  corpusDir: string,
  sessionId: string = OPENCODE_SID
): void {
  const rawDir = path.join(corpusDir, sessionId, "raw");
  mkdirSync(rawDir, { recursive: true });
  const dbPath = path.join(rawDir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode=WAL;");
  db.close();
}

function snapshotDir(dir: string): Map<string, number> {
  const result = new Map<string, number>();
  function walk(d: string, rel: string): void {
    for (const name of readdirSync(d).sort()) {
      const abs = path.join(d, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const stat = statSync(abs);
      if (stat.isDirectory()) {
        walk(abs, relPath);
      } else {
        result.set(relPath, stat.size);
      }
    }
  }
  walk(dir, "");
  return result;
}

test("stageGoldenCorpus: staging mirrors dossier raw/ contents exactly", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");

  makeClaudeDossier(corpusDir);
  makeCodexDossier(corpusDir);
  mkdirSync(path.join(corpusDir, "_templates"), { recursive: true });
  writeFileSync(path.join(corpusDir, "stray.txt"), "stray");

  stageGoldenCorpus(corpusDir, stagingDir);

  assert.ok(
    existsSync(path.join(stagingDir, CLAUDE_SID, `${CLAUDE_SID}.jsonl`)),
    "claude main .jsonl is staged"
  );
  assert.ok(
    existsSync(
      path.join(
        stagingDir,
        CLAUDE_SID,
        CLAUDE_SID,
        "subagents",
        "agent-1.jsonl"
      )
    ),
    "claude subagent sidecar tree is preserved in staging"
  );
  assert.ok(
    existsSync(path.join(stagingDir, CODEX_SID, CODEX_PARENT_ROLLOUT)),
    "codex parent rollout is staged"
  );
  assert.ok(
    existsSync(path.join(stagingDir, CODEX_SID, CODEX_CHILD_ROLLOUT)),
    "codex child rollout is staged"
  );
  assert.ok(
    !existsSync(path.join(stagingDir, "_templates")),
    "_templates is not staged"
  );
  assert.ok(
    !existsSync(path.join(stagingDir, "stray.txt")),
    "stray root file is not staged"
  );
});

test("CORPUS-INTEGRITY: staging + collectors + listSources/watchRoots never write to the corpus", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");

  makeClaudeDossier(corpusDir);
  makeCodexDossier(corpusDir);
  makeOpencodeDossier(corpusDir);

  const before = snapshotDir(corpusDir);

  stageGoldenCorpus(corpusDir, stagingDir);
  const collectors = createGoldenCollectors(stagingDir);

  for (const collector of collectors) {
    collector.listSources();
    collector.watchRoots();
  }

  const after = snapshotDir(corpusDir);

  assert.equal(
    before.size,
    after.size,
    "no files added or removed from corpus"
  );
  for (const [relPath, sizeBefore] of before) {
    assert.ok(after.has(relPath), `corpus file disappeared: ${relPath}`);
    assert.equal(
      after.get(relPath),
      sizeBefore,
      `corpus file size changed: ${relPath}`
    );
  }

  for (const [relPath] of after) {
    assert.ok(
      before.has(relPath),
      `unexpected new file in corpus after golden operations: ${relPath}`
    );
  }
});

test("stageGoldenCorpus idempotency: removed dossier disappears; planted alien file is wiped", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");

  makeClaudeDossier(corpusDir);
  makeCodexDossier(corpusDir);

  stageGoldenCorpus(corpusDir, stagingDir);
  assert.ok(
    existsSync(path.join(stagingDir, CODEX_SID)),
    "codex dossier staged on first pass"
  );

  rmSync(path.join(corpusDir, CODEX_SID), { recursive: true, force: true });
  writeFileSync(path.join(stagingDir, "alien.txt"), "should be wiped");

  stageGoldenCorpus(corpusDir, stagingDir);

  assert.ok(
    !existsSync(path.join(stagingDir, CODEX_SID)),
    "removed dossier is gone from staging after re-stage"
  );
  assert.ok(
    !existsSync(path.join(stagingDir, "alien.txt")),
    "manually planted alien file is wiped by re-stage"
  );
  assert.ok(
    existsSync(path.join(stagingDir, CLAUDE_SID, `${CLAUDE_SID}.jsonl`)),
    "remaining claude dossier is still staged"
  );
});

test("stageGoldenCorpus throws when a dossier has no raw/ directory", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");
  mkdirSync(path.join(corpusDir, "incomplete-dossier"), { recursive: true });
  assert.throws(
    () => stageGoldenCorpus(corpusDir, stagingDir),
    MISSING_RAW_ERROR,
    "a dossier without raw/ must fail staging, never be skipped"
  );
});

test("createGoldenCollectors throws when an opencode db is not named opencode.db", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");
  const rawDir = path.join(corpusDir, "ses_wrongname", "raw");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(path.join(rawDir, "custom-name.db"), "not-a-real-db");
  stageGoldenCorpus(corpusDir, stagingDir);
  assert.throws(
    () => createGoldenCollectors(stagingDir),
    OPENCODE_DB_NAME_ERROR,
    "a mis-named opencode db must fail loudly, not import zero sessions"
  );
});

describe("stageGoldenCorpus assertDisjoint", () => {
  test("stagingDir inside corpusDir throws", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = path.join(corpusDir, "staging");
    assert.throws(
      () => stageGoldenCorpus(corpusDir, stagingDir),
      DISJOINT_ERROR,
      "staging inside corpus must throw"
    );
  });

  test("corpusDir inside stagingDir throws", () => {
    const stagingDir = makeTempDir("staging-");
    const corpusDir = path.join(stagingDir, "corpus");
    assert.throws(
      () => stageGoldenCorpus(corpusDir, stagingDir),
      DISJOINT_ERROR,
      "corpus inside staging must throw"
    );
  });

  test("disjoint dirs do not throw", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");
    assert.doesNotThrow(
      () => stageGoldenCorpus(corpusDir, stagingDir),
      "disjoint dirs must not throw"
    );
  });
});

describe("createGoldenCollectors wiring", () => {
  test("returns exactly claude + codex collectors when no opencode dossier is present", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");

    makeClaudeDossier(corpusDir);
    makeCodexDossier(corpusDir);

    stageGoldenCorpus(corpusDir, stagingDir);
    const collectors = createGoldenCollectors(stagingDir);

    const keys = collectors.map((c) => c.key);
    assert.ok(keys.includes("claude"), "claude collector present");
    assert.ok(keys.includes("codex"), "codex collector present");
    assert.ok(!keys.includes("opencode"), "opencode collector absent");
    assert.ok(!keys.includes("cursor"), "cursor collector never present");
    assert.ok(!keys.includes("copilot"), "copilot collector never present");
  });

  test("claude collector listSources returns exactly the staged main files, not sidecars", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");

    makeClaudeDossier(corpusDir);
    stageGoldenCorpus(corpusDir, stagingDir);
    const collectors = createGoldenCollectors(stagingDir);

    const claudeCollector = collectors.find((c) => c.key === "claude");
    assert.ok(claudeCollector, "claude collector must exist");
    const sources = claudeCollector.listSources();

    assert.equal(sources.length, 1, "exactly one claude main source");
    assert.equal(
      sources[0],
      path.join(stagingDir, CLAUDE_SID, `${CLAUDE_SID}.jsonl`),
      "claude main file path matches"
    );
    for (const src of sources) {
      assert.ok(
        !src.includes("subagents"),
        `claude listSources must not include subagent sidecars, but got: ${src}`
      );
    }
  });

  test("codex collector listSources returns ALL staged rollouts (parent + child)", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");

    makeCodexDossier(corpusDir);
    stageGoldenCorpus(corpusDir, stagingDir);
    const collectors = createGoldenCollectors(stagingDir);

    const codexCollector = collectors.find((c) => c.key === "codex");
    assert.ok(codexCollector, "codex collector must exist");
    const sources = codexCollector.listSources().sort();

    assert.equal(sources.length, 2, "both parent and child rollouts listed");
    assert.ok(
      sources.some((s) => s.endsWith(CODEX_PARENT_ROLLOUT)),
      "parent rollout is in listSources()"
    );
    assert.ok(
      sources.some((s) => s.endsWith(CODEX_CHILD_ROLLOUT)),
      "child rollout is in listSources()"
    );
  });

  test("ISS-8561: several opencode dossiers become ONE collector holding every store", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");

    const secondSid = `${OPENCODE_SID}two`;
    makeOpencodeDossier(corpusDir);
    makeOpencodeDossier(corpusDir, secondSid);

    stageGoldenCorpus(corpusDir, stagingDir);
    const collectors = createGoldenCollectors(stagingDir);

    assert.equal(
      collectors.filter((c) => c.key === "opencode").length,
      1,
      "exactly one opencode collector, however many opencode dossiers there are"
    );
    const opencodeCollector = collectors.find((c) => c.key === "opencode");
    assert.ok(opencodeCollector, "opencode collector must exist");
    assert.deepEqual(
      opencodeCollector.listSources().sort(),
      [
        path.join(stagingDir, OPENCODE_SID, "opencode.db"),
        path.join(stagingDir, secondSid, "opencode.db"),
      ].sort(),
      "every staged opencode store is offered — a dossier the collector never lists imports nothing and no layer above 1 can notice"
    );
  });

  test("every listSources() and watchRoots() path from every collector is inside stagingDir", () => {
    const corpusDir = makeTempDir("corpus-");
    const stagingDir = makeTempDir("staging-");

    makeClaudeDossier(corpusDir);
    makeCodexDossier(corpusDir);
    makeOpencodeDossier(corpusDir);

    stageGoldenCorpus(corpusDir, stagingDir);
    const collectors = createGoldenCollectors(stagingDir);

    for (const collector of collectors) {
      for (const p of collector.listSources()) {
        assert.ok(
          p.startsWith(stagingDir + path.sep) || p === stagingDir,
          `${collector.key} listSources() path outside stagingDir: ${p}`
        );
      }
      for (const r of collector.watchRoots()) {
        assert.ok(
          r.startsWith(stagingDir + path.sep) || r === stagingDir,
          `${collector.key} watchRoots() path outside stagingDir: ${r}`
        );
      }
    }
  });
});

test("every listSources() entry from every collector is admissible via isImportableCollectorSource", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");

  makeClaudeDossier(corpusDir);
  makeCodexDossier(corpusDir);
  makeOpencodeDossier(corpusDir);

  stageGoldenCorpus(corpusDir, stagingDir);
  const collectors = createGoldenCollectors(stagingDir);

  for (const collector of collectors) {
    for (const source of collector.listSources()) {
      assert.ok(
        isImportableCollectorSource(collector, source),
        `${collector.key} source not admissible: ${source}`
      );
    }
  }
});

test("createGoldenCollectors returns [] for an empty corpus (only scaffolding and stray files)", () => {
  const corpusDir = makeTempDir("corpus-");
  const stagingDir = makeTempDir("staging-");

  mkdirSync(path.join(corpusDir, "_templates"), { recursive: true });
  writeFileSync(path.join(corpusDir, "README.md"), "not a dossier");

  stageGoldenCorpus(corpusDir, stagingDir);
  const collectors = createGoldenCollectors(stagingDir);

  assert.deepEqual(collectors, [], "empty corpus yields no collectors");
});

test("real golden corpus: every opencode dossier reaches the collector", () => {
  const stagingDir = makeTempDir("real-corpus-opencode-");
  stageGoldenCorpus(REAL_CORPUS_DIR, stagingDir);

  const opencodeDossierIds = listDossierDirs(stagingDir)
    .filter(({ dir }) => existsSync(path.join(dir, "opencode.db")))
    .map(({ sessionId }) => sessionId);
  assert.ok(
    opencodeDossierIds.length > 1,
    "this case is about the multi-store path; a one-dossier corpus would make it vacuous"
  );

  const collectors = createGoldenCollectors(stagingDir);
  const opencodeCollectors = collectors.filter((c) => c.key === "opencode");
  assert.equal(
    opencodeCollectors.length,
    1,
    "one opencode collector — CollectorManager keys its bookkeeping by collector.key, so a second would collide rather than add a store"
  );
  assert.deepEqual(
    opencodeCollectors[0].listSources().sort(),
    opencodeDossierIds
      .map((sessionId) => path.join(stagingDir, sessionId, "opencode.db"))
      .sort(),
    "every opencode dossier in the real corpus is offered for import — one that is never listed contributes nothing to any layer, silently"
  );
});

test("real golden corpus: listDossierDirs matches the expectations.yaml inventory", () => {
  const stagingDir = makeTempDir("real-corpus-staging-");

  stageGoldenCorpus(REAL_CORPUS_DIR, stagingDir);

  const dossiers = listDossierDirs(REAL_CORPUS_DIR);
  const expectationsDirs = readdirSync(REAL_CORPUS_DIR).filter(
    (name) =>
      !name.startsWith("_") &&
      existsSync(path.join(REAL_CORPUS_DIR, name, "expectations.yaml"))
  );
  assert.ok(dossiers.length > 0, "corpus has at least one dossier");
  assert.deepEqual(
    dossiers.map((d) => d.sessionId).sort(),
    expectationsDirs.sort(),
    "listDossierDirs must return exactly the dirs carrying expectations.yaml"
  );

  const kindsSeen = new Set<string>();
  for (const { sessionId, dir } of listDossierDirs(stagingDir)) {
    const files = readdirSync(dir);
    if (files.some((f) => f.endsWith(".db"))) {
      kindsSeen.add("opencode");
    } else if (
      files.some((f) => f.startsWith("rollout-") && f.endsWith(".jsonl"))
    ) {
      kindsSeen.add("codex");
    } else if (files.some((f) => f === `${sessionId}.jsonl`)) {
      kindsSeen.add("claude");
    }
  }
  assert.ok(kindsSeen.has("claude"), "at least one claude dossier in corpus");
  assert.ok(kindsSeen.has("codex"), "at least one codex dossier in corpus");
  assert.ok(
    kindsSeen.has("opencode"),
    "at least one opencode dossier in corpus"
  );
});
