import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { ClaudePluginRegistryEntry } from "../src/main/packs/claude-plugin-registry.js";
import {
  emitPluginSkills,
  groupInstalledPluginsByMarketplace,
  scanBundledMarketplace,
  scanPerPluginMarketplace,
} from "../src/main/packs/marketplace-scan.js";
import {
  type AssociationUpsertRow,
  type PackScanSink,
  type PackUpsertRow,
  type SkillUpsertRow,
  scanClaudeMarketplaces,
} from "../src/main/packs/pack-scanner.js";
import { deterministicSkillId } from "../src/main/packs/skill-files.js";

const CLOSEDLOOP_SOURCE = "https://github.com/closedloop-ai/claude-plugins";
const OFFICIAL_SOURCE = "https://github.com/anthropics/claude-plugins-official";

class RecordingSink implements PackScanSink {
  readonly packs: PackUpsertRow[] = [];
  readonly skills: SkillUpsertRow[] = [];
  readonly associations: AssociationUpsertRow[] = [];

  pack(row: PackUpsertRow): Promise<void> {
    this.packs.push(row);
    return Promise.resolve();
  }

  skill(row: SkillUpsertRow): Promise<void> {
    this.skills.push(row);
    return Promise.resolve();
  }

  association(row: AssociationUpsertRow): Promise<void> {
    this.associations.push(row);
    return Promise.resolve();
  }

  recentProjectRoots(): string[] {
    return [];
  }
}

function tempRoot(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSkill(
  root: string,
  dir: string,
  frontmatter: string | null
): string {
  const skillDir = path.join(root, dir);
  mkdirSync(skillDir, { recursive: true });
  const file = path.join(skillDir, "SKILL.md");
  const body = "How to do the thing.\n";
  writeFileSync(
    file,
    frontmatter === null ? body : `---\n${frontmatter}\n---\n${body}`
  );
  return file;
}

function entry(
  pluginName: string,
  marketplace: string | null,
  installPath: string,
  version: string | null
): ClaudePluginRegistryEntry {
  return { pluginName, marketplace, installPath, version };
}

test("groupInstalledPluginsByMarketplace buckets by marketplace, keeping registry order and per-plugin fields", () => {
  const grouped = groupInstalledPluginsByMarketplace([
    entry("alpha", "closedloop-ai", "/p/alpha", "1.0.0"),
    entry("superpowers", "official", "/p/superpowers", null),
    entry("beta", "closedloop-ai", "/p/beta", "1.1.0"),
  ]);

  assert.deepEqual([...grouped.keys()], ["closedloop-ai", "official"]);
  assert.deepEqual(grouped.get("closedloop-ai"), [
    { pluginName: "alpha", installPath: "/p/alpha", version: "1.0.0" },
    { pluginName: "beta", installPath: "/p/beta", version: "1.1.0" },
  ]);
  assert.deepEqual(grouped.get("official"), [
    { pluginName: "superpowers", installPath: "/p/superpowers", version: null },
  ]);
});

test("groupInstalledPluginsByMarketplace drops harness-direct plugins (null marketplace) entirely", () => {
  const grouped = groupInstalledPluginsByMarketplace([
    entry("solo", null, "/p/solo", "9.9.9"),
    entry("alpha", "closedloop-ai", "/p/alpha", null),
    entry("other-solo", null, "/p/other", null),
  ]);

  assert.deepEqual([...grouped.keys()], ["closedloop-ai"]);
  assert.equal(grouped.get("closedloop-ai")?.length, 1);
});

test("groupInstalledPluginsByMarketplace returns an empty map for no entries", () => {
  assert.equal(groupInstalledPluginsByMarketplace([]).size, 0);
});

test("emitPluginSkills bundled shape keys skill ids off the shared cache root and the marketplace pack id", async () => {
  const root = tempRoot("iss7686-bundled-");
  try {
    const install = path.join(root, "install");
    writeSkill(
      install,
      "skills/planner",
      'name: "planner"\nversion: "2.0.0"\ndescription: "Plans things."'
    );
    const cacheRoot = path.join(root, "cache", "closedloop-ai");
    const sink = new RecordingSink();

    const emitted = await emitPluginSkills({
      skillsRoot: path.join(install, "skills"),
      skillIdRoot: cacheRoot,
      packId: "closedloop-ai",
      sourceUrl: CLOSEDLOOP_SOURCE,
      pluginVersion: "1.0.0",
      sink,
    });

    assert.equal(emitted, 1);
    assert.deepEqual(sink.skills, [
      {
        skill_id: deterministicSkillId("claude", cacheRoot, "planner"),
        pack_id: "closedloop-ai",
        harness: "claude",
        install_path: path.join(install, "skills", "planner", "SKILL.md"),
        name: "planner",
        version: "2.0.0",
        description: "Plans things.",
        source_url: CLOSEDLOOP_SOURCE,
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("emitPluginSkills per-plugin shape keys skill ids off the plugin install path and the plugin pack id", async () => {
  const root = tempRoot("iss7686-perplugin-");
  try {
    const install = path.join(root, "superpowers");
    writeSkill(install, "skills/planner", 'name: "planner"');
    const sink = new RecordingSink();

    const emitted = await emitPluginSkills({
      skillsRoot: path.join(install, "skills"),
      skillIdRoot: install,
      packId: "superpowers",
      sourceUrl: null,
      pluginVersion: "3.0.0",
      sink,
    });

    assert.equal(emitted, 1);
    const [row] = sink.skills;
    assert.equal(row.pack_id, "superpowers");
    assert.equal(
      row.skill_id,
      deterministicSkillId("claude", install, "planner")
    );
    assert.equal(row.version, "3.0.0");
    assert.equal(row.description, null);
    assert.equal(row.source_url, null);
    assert.notEqual(
      row.skill_id,
      deterministicSkillId("claude", path.join(root, "cache"), "planner")
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("emitPluginSkills falls back to the containing directory name when frontmatter carries no name", async () => {
  const root = tempRoot("iss7686-dirname-");
  try {
    writeSkill(root, "skills/repo-inspection", 'description: "No name key."');
    writeSkill(root, "skills/blank-name", 'name: ""');
    const sink = new RecordingSink();

    const emitted = await emitPluginSkills({
      skillsRoot: path.join(root, "skills"),
      skillIdRoot: root,
      packId: "pack",
      sourceUrl: null,
      pluginVersion: null,
      sink,
    });

    assert.equal(emitted, 2);
    assert.deepEqual(sink.skills.map((s) => s.name).sort(), [
      "blank-name",
      "repo-inspection",
    ]);
    assert.deepEqual(
      sink.skills.map((s) => s.version),
      [null, null]
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("emitPluginSkills skips a SKILL.md it cannot read and does not count it", async () => {
  if (process.platform === "win32" || process.getuid?.() === 0) {
    return;
  }
  const root = tempRoot("iss7686-unreadable-");
  const locked = writeSkill(root, "skills/locked", 'name: "locked"');
  try {
    writeSkill(root, "skills/readable", 'name: "readable"');
    chmodSync(locked, 0o000);
    const sink = new RecordingSink();

    const emitted = await emitPluginSkills({
      skillsRoot: path.join(root, "skills"),
      skillIdRoot: root,
      packId: "pack",
      sourceUrl: null,
      pluginVersion: null,
      sink,
    });

    assert.equal(emitted, 1);
    assert.deepEqual(
      sink.skills.map((s) => s.name),
      ["readable"]
    );
  } finally {
    chmodSync(locked, 0o644);
    rmSync(root, { recursive: true, force: true });
  }
});

test("scanBundledMarketplace writes ONE pack at the plugin cache root and aggregates every plugin's skills under it", async () => {
  const home = tempRoot("iss7686-home-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const cacheRoot = path.join(home, "plugins", "cache", "closedloop-ai");
    const alpha = path.join(cacheRoot, "alpha");
    const beta = path.join(cacheRoot, "beta");
    writeSkill(alpha, "skills/one", 'name: "one"');
    writeSkill(beta, "skills/two", 'name: "two"');
    const sink = new RecordingSink();

    const counts = await scanBundledMarketplace({
      marketplace: "closedloop-ai",
      plugins: [
        { pluginName: "alpha", installPath: alpha, version: "1.0.0" },
        { pluginName: "beta", installPath: beta, version: "1.1.0" },
        {
          pluginName: "ghost",
          installPath: path.join(cacheRoot, "ghost"),
          version: null,
        },
      ],
      sourceUrl: CLOSEDLOOP_SOURCE,
      sink,
    });

    assert.deepEqual(counts, { installs: 1, skills: 2, plugins: 0 });
    assert.deepEqual(sink.packs, [
      {
        pack_id: "closedloop-ai",
        harness: "claude",
        install_path: cacheRoot,
        install_kind: "directory",
        source_url: CLOSEDLOOP_SOURCE,
        version: null,
      },
    ]);
    assert.deepEqual(
      new Set(sink.skills.map((s) => s.pack_id)),
      new Set(["closedloop-ai"])
    );
    assert.deepEqual(
      sink.skills.map((s) => s.name),
      ["one", "two"]
    );
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanBundledMarketplace still registers the pack when no plugin is on disk", async () => {
  const home = tempRoot("iss7686-home-empty-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const sink = new RecordingSink();
    const counts = await scanBundledMarketplace({
      marketplace: "closedloop-ai",
      plugins: [
        {
          pluginName: "ghost",
          installPath: path.join(home, "nope"),
          version: null,
        },
      ],
      sourceUrl: null,
      sink,
    });

    assert.deepEqual(counts, { installs: 1, skills: 0, plugins: 0 });
    assert.equal(sink.packs.length, 1);
    assert.equal(sink.skills.length, 0);
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanPerPluginMarketplace writes one pack per plugin and skips reserved and off-disk plugins", async () => {
  const root = tempRoot("iss7686-arm-perplugin-");
  try {
    const superpowers = path.join(root, "superpowers");
    const gstack = path.join(root, "gstack");
    writeSkill(superpowers, "skills/deep", 'name: "deep"');
    writeSkill(gstack, "skills/plan", 'name: "plan"');
    const sink = new RecordingSink();

    const counts = await scanPerPluginMarketplace({
      plugins: [
        {
          pluginName: "superpowers",
          installPath: superpowers,
          version: "3.0.0",
        },
        { pluginName: "gstack", installPath: gstack, version: "0.1.0" },
        {
          pluginName: "ghost",
          installPath: path.join(root, "ghost"),
          version: null,
        },
      ],
      sourceUrl: OFFICIAL_SOURCE,
      sink,
    });

    assert.deepEqual(counts, { installs: 1, skills: 1, plugins: 1 });
    assert.deepEqual(sink.packs, [
      {
        pack_id: "superpowers",
        harness: "claude",
        install_path: superpowers,
        install_kind: "directory",
        source_url: OFFICIAL_SOURCE,
        version: "3.0.0",
      },
    ]);
    assert.deepEqual(
      sink.skills.map((s) => s.pack_id),
      ["superpowers"]
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scanClaudeMarketplaces folds both arms, skips reserved marketplaces, and ticks marketplaces per marketplace", async () => {
  const home = tempRoot("iss7686-scan-home-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const cacheRoot = path.join(home, "plugins", "cache", "closedloop-ai");
    const alpha = path.join(cacheRoot, "alpha");
    const beta = path.join(cacheRoot, "beta");
    const superpowers = path.join(home, "elsewhere", "superpowers");
    const zeta = path.join(home, "elsewhere", "zeta");
    const gstack = path.join(home, "elsewhere", "gstack");
    writeSkill(alpha, "skills/one", 'name: "one"');
    writeSkill(beta, "skills/two", null);
    writeSkill(superpowers, "skills/deep", 'name: "deep"');
    writeSkill(zeta, "skills/zed", 'name: "zed"');
    writeSkill(gstack, "skills/plan", 'name: "plan"');

    mkdirSync(path.join(home, "plugins"), { recursive: true });
    writeFileSync(
      path.join(home, "plugins", "installed_plugins.json"),
      JSON.stringify({
        plugins: {
          "alpha@closedloop-ai": [{ installPath: alpha, version: "1.0.0" }],
          "beta@closedloop-ai": [{ installPath: beta, version: "1.1.0" }],
          "superpowers@claude-plugins-official": [
            { installPath: superpowers, version: "3.0.0" },
          ],
          "zeta@indie-marketplace": [{ installPath: zeta, version: null }],
          "gstack@some-marketplace": [
            { installPath: gstack, version: "0.1.0" },
          ],
          "anything@bmad-method": [{ installPath: alpha, version: null }],
          solo: [{ installPath: alpha, version: null }],
        },
      })
    );
    writeKnownMarketplaces(home, {
      "closedloop-ai": {
        source: { source: "github", repo: "closedloop-ai/claude-plugins" },
      },
      "claude-plugins-official": {
        source: {
          source: "github",
          repo: "anthropics/claude-plugins-official",
        },
      },
    });

    const sink = new RecordingSink();
    const counts = await scanClaudeMarketplaces(sink);

    assert.deepEqual(counts, {
      installs: 3,
      skills: 4,
      marketplaces: 4,
      plugins: 2,
    });

    assert.deepEqual(
      sink.packs.map((p) => [p.pack_id, p.install_path, p.source_url]),
      [
        ["closedloop-ai", cacheRoot, CLOSEDLOOP_SOURCE],
        ["superpowers", superpowers, OFFICIAL_SOURCE],
        ["zeta", zeta, null],
      ]
    );
    assert.deepEqual(
      sink.skills.map((s) => [s.pack_id, s.name]),
      [
        ["closedloop-ai", "one"],
        ["closedloop-ai", "two"],
        ["superpowers", "deep"],
        ["zeta", "zed"],
      ]
    );
    const one = sink.skills.find((s) => s.name === "one");
    assert.equal(
      one?.skill_id,
      deterministicSkillId("claude", cacheRoot, "one")
    );
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanClaudeMarketplaces treats prototype-like marketplace names as unknown", async () => {
  const home = tempRoot("iss7969-scan-home-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const constructorPlugin = path.join(home, "constructor-plugin");
    const protoPlugin = path.join(home, "proto-plugin");
    const officialPlugin = path.join(home, "official-plugin");
    mkdirSync(constructorPlugin, { recursive: true });
    mkdirSync(protoPlugin, { recursive: true });
    mkdirSync(officialPlugin, { recursive: true });

    mkdirSync(path.join(home, "plugins"), { recursive: true });
    writeFileSync(
      path.join(home, "plugins", "installed_plugins.json"),
      JSON.stringify({
        plugins: {
          "constructor-plugin@constructor": [
            { installPath: constructorPlugin, version: "1.0.0" },
          ],
          "proto-plugin@__proto__": [
            { installPath: protoPlugin, version: "1.0.0" },
          ],
          "official-plugin@claude-plugins-official": [
            { installPath: officialPlugin, version: "1.0.0" },
          ],
        },
      })
    );
    writeKnownMarketplaces(home, {
      "claude-plugins-official": {
        source: {
          source: "github",
          repo: "anthropics/claude-plugins-official",
        },
      },
    });

    const sink = new RecordingSink();
    await scanClaudeMarketplaces(sink);

    assert.deepEqual(
      sink.packs.map((pack) => [pack.pack_id, pack.source_url]),
      [
        ["constructor-plugin", null],
        ["proto-plugin", null],
        ["official-plugin", OFFICIAL_SOURCE],
      ]
    );
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanClaudeMarketplaces takes each marketplace's source from the marketplace registry, never a literal", async () => {
  const home = tempRoot("iss14299-scan-sources-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const official = path.join(home, "official");
    const gitHosted = path.join(home, "git-hosted");
    const local = path.join(home, "local");
    for (const dir of [official, gitHosted, local]) {
      mkdirSync(dir, { recursive: true });
    }
    mkdirSync(path.join(home, "plugins"), { recursive: true });
    writeFileSync(
      path.join(home, "plugins", "installed_plugins.json"),
      JSON.stringify({
        plugins: {
          "official@claude-plugins-official": [
            { installPath: official, version: "1.0.0" },
          ],
          "git-hosted@team-marketplace": [
            { installPath: gitHosted, version: "2.0.0" },
          ],
          "local@dev-marketplace": [{ installPath: local, version: null }],
        },
      })
    );
    writeKnownMarketplaces(home, {
      "claude-plugins-official": {
        source: { source: "github", repo: "acme/forked-official" },
      },
      "team-marketplace": {
        source: {
          source: "git",
          url: "https://deploy:hunter2@git.example.com/team/plugins.git?ref=main",
        },
      },
      "dev-marketplace": { source: { source: "directory", path: local } },
    });

    const sink = new RecordingSink();
    await scanClaudeMarketplaces(sink);

    assert.deepEqual(
      sink.packs.map((pack) => [pack.pack_id, pack.version, pack.source_url]),
      [
        ["official", "1.0.0", "https://github.com/acme/forked-official"],
        ["git-hosted", "2.0.0", "https://git.example.com/team/plugins.git"],
        ["local", null, null],
      ]
    );
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanClaudeMarketplaces records no source for a marketplace the registry does not list", async () => {
  const home = tempRoot("iss14299-scan-unlisted-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    const plugin = path.join(home, "pyright-lsp");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(path.join(home, "plugins"), { recursive: true });
    writeFileSync(
      path.join(home, "plugins", "installed_plugins.json"),
      JSON.stringify({
        plugins: {
          "pyright-lsp@claude-plugins-official": [
            { installPath: plugin, version: "1.0.0" },
          ],
        },
      })
    );

    const sink = new RecordingSink();
    await scanClaudeMarketplaces(sink);

    assert.deepEqual(
      sink.packs.map((pack) => [pack.pack_id, pack.source_url]),
      [["pyright-lsp", null]]
    );
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("scanClaudeMarketplaces reports zeros and emits nothing when the registry is unreadable", async () => {
  const home = tempRoot("iss7686-scan-corrupt-");
  const previousHome = process.env.CLAUDE_HOME;
  process.env.CLAUDE_HOME = home;
  try {
    mkdirSync(path.join(home, "plugins"), { recursive: true });
    writeFileSync(
      path.join(home, "plugins", "installed_plugins.json"),
      "{ oops"
    );

    const sink = new RecordingSink();
    const counts = await scanClaudeMarketplaces(sink);

    assert.deepEqual(counts, { installs: 0, skills: 0, marketplaces: 0 });
    assert.equal(sink.packs.length, 0);
    assert.equal(sink.skills.length, 0);
  } finally {
    if (previousHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousHome;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

function writeKnownMarketplaces(
  home: string,
  marketplaces: Record<string, unknown>
): void {
  writeFileSync(
    path.join(home, "plugins", "known_marketplaces.json"),
    JSON.stringify(marketplaces)
  );
}
