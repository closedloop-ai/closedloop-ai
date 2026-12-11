import path from "node:path";

import { resolveClaudeHome } from "./claude-home.js";
import {
  type ClaudePluginRegistryEntry,
  RESERVED_PLUGIN_PACK_IDS,
} from "./claude-plugin-registry.js";
import type { PackScanSink } from "./pack-scanner.js";
import {
  deterministicSkillId,
  findSkillFiles,
  parseSkillFrontmatter,
  safeReadFile,
  safeStat,
} from "./skill-files.js";

export type MarketplacePlugin = {
  pluginName: string;
  installPath: string;
  version: string | null;
};

export type MarketplaceScanCounts = {
  installs: number;
  skills: number;
  plugins: number;
};

export function groupInstalledPluginsByMarketplace(
  entries: readonly ClaudePluginRegistryEntry[]
): Map<string, MarketplacePlugin[]> {
  const byMarketplace = new Map<string, MarketplacePlugin[]>();
  for (const entry of entries) {
    if (entry.marketplace === null) {
      continue;
    }
    const bucket = byMarketplace.get(entry.marketplace) ?? [];
    bucket.push({
      pluginName: entry.pluginName,
      installPath: entry.installPath,
      version: entry.version,
    });
    byMarketplace.set(entry.marketplace, bucket);
  }
  return byMarketplace;
}

export async function emitPluginSkills(options: {
  skillsRoot: string;
  skillIdRoot: string;
  packId: string;
  sourceUrl: string | null;
  pluginVersion: string | null;
  sink: PackScanSink;
}): Promise<number> {
  const { skillsRoot, skillIdRoot, packId, sourceUrl, pluginVersion, sink } =
    options;
  let emitted = 0;
  for (const skillFile of findSkillFiles(skillsRoot)) {
    const content = safeReadFile(skillFile);
    if (content == null) {
      continue;
    }
    const meta = parseSkillFrontmatter(content) || {};
    const dirName = path.basename(path.dirname(skillFile));
    const name = meta.name || dirName;
    if (!name) {
      continue;
    }
    await sink.skill({
      skill_id: deterministicSkillId("claude", skillIdRoot, name),
      pack_id: packId,
      harness: "claude",
      install_path: skillFile,
      name,
      version: meta.version || pluginVersion || null,
      description: meta.description || null,
      source_url: sourceUrl,
    });
    emitted += 1;
  }
  return emitted;
}

export async function scanBundledMarketplace(options: {
  marketplace: string;
  plugins: readonly MarketplacePlugin[];
  sourceUrl: string | null;
  sink: PackScanSink;
}): Promise<MarketplaceScanCounts> {
  const { marketplace, plugins, sourceUrl, sink } = options;
  const cacheRoot = path.join(
    resolveClaudeHome(),
    "plugins",
    "cache",
    marketplace
  );
  await sink.pack({
    pack_id: marketplace,
    harness: "claude",
    install_path: cacheRoot,
    install_kind: "directory",
    source_url: sourceUrl,
    version: null,
  });
  let skills = 0;
  for (const plugin of plugins) {
    if (!safeStat(plugin.installPath)) {
      continue;
    }
    skills += await emitPluginSkills({
      skillsRoot: path.join(plugin.installPath, "skills"),
      skillIdRoot: cacheRoot,
      packId: marketplace,
      sourceUrl,
      pluginVersion: plugin.version,
      sink,
    });
  }
  return { installs: 1, skills, plugins: 0 };
}

export async function scanPerPluginMarketplace(options: {
  plugins: readonly MarketplacePlugin[];
  sourceUrl: string | null;
  sink: PackScanSink;
}): Promise<MarketplaceScanCounts> {
  const { plugins, sourceUrl, sink } = options;
  const counts: MarketplaceScanCounts = { installs: 0, skills: 0, plugins: 0 };
  for (const plugin of plugins) {
    if (!safeStat(plugin.installPath)) {
      continue;
    }
    if (RESERVED_PLUGIN_PACK_IDS.has(plugin.pluginName)) {
      continue;
    }
    await sink.pack({
      pack_id: plugin.pluginName,
      harness: "claude",
      install_path: plugin.installPath,
      install_kind: "directory",
      source_url: sourceUrl,
      version: plugin.version,
    });
    counts.installs += 1;
    counts.plugins += 1;
    counts.skills += await emitPluginSkills({
      skillsRoot: path.join(plugin.installPath, "skills"),
      skillIdRoot: plugin.installPath,
      packId: plugin.pluginName,
      sourceUrl,
      pluginVersion: plugin.version,
      sink,
    });
  }
  return counts;
}
