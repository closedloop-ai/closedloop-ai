import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { normalizeRepoFullName } from "../enrichment/git-exec.js";
import { resolveClaudeHome } from "./claude-home.js";

export type ClaudePluginRegistryEntry = {
  pluginName: string;
  marketplace: string | null;
  installPath: string;
  version: string | null;
};

export type ClaudePluginRegistryRead =
  | { status: "ok"; entries: ClaudePluginRegistryEntry[] }
  | { status: "unreadable" };

export const RESERVED_PLUGIN_PACK_IDS: ReadonlySet<string> = new Set([
  "gstack",
  "bmad-method",
]);

export function readClaudeInstalledPluginRegistry(): ClaudePluginRegistryRead {
  const registryPath = path.join(
    resolveClaudeHome(),
    "plugins",
    "installed_plugins.json"
  );

  if (isTccProtectedPath(registryPath)) {
    return { status: "unreadable" };
  }

  let raw: string;
  try {
    raw = readFileSync(registryPath, "utf8");
  } catch (e: unknown) {
    if (isFileNotFound(e)) {
      return { status: "ok", entries: [] };
    }
    return { status: "unreadable" };
  }

  let registry: { plugins?: unknown };
  try {
    registry = JSON.parse(raw);
  } catch {
    return { status: "unreadable" };
  }

  if (!registry || typeof registry.plugins !== "object" || !registry.plugins) {
    return { status: "ok", entries: [] };
  }

  const entries: ClaudePluginRegistryEntry[] = [];
  for (const [pluginRef, scopes] of Object.entries(
    registry.plugins as Record<string, unknown>
  )) {
    if (Array.isArray(scopes)) {
      appendScopeEntries(pluginRef, scopes, entries);
    }
  }
  return { status: "ok", entries };
}

function isFileNotFound(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { code?: unknown }).code === "ENOENT"
  );
}

function appendScopeEntries(
  pluginRef: string,
  scopes: unknown[],
  out: ClaudePluginRegistryEntry[]
): void {
  const at = pluginRef.lastIndexOf("@");
  const pluginName = at >= 1 ? pluginRef.slice(0, at) : pluginRef;
  const marketplace = at >= 1 ? pluginRef.slice(at + 1) : null;
  for (const entry of scopes) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const e = entry as { installPath?: unknown; version?: unknown };
    if (typeof e.installPath !== "string" || !e.installPath) {
      continue;
    }
    out.push({
      pluginName,
      marketplace,
      installPath: e.installPath,
      version: typeof e.version === "string" ? e.version : null,
    });
  }
}

const GITHUB_REPO_RE = /^[\w.-]+\/[\w.-]+$/;

const KnownMarketplaceSchema = z.object({
  source: z.object({
    source: z.string(),
    repo: z.string().optional(),
    url: z.string().optional(),
  }),
});

export function readClaudeKnownMarketplaceSources(): ReadonlyMap<
  string,
  string
> {
  const sources = new Map<string, string>();
  const registryPath = path.join(
    resolveClaudeHome(),
    "plugins",
    "known_marketplaces.json"
  );
  if (isTccProtectedPath(registryPath)) {
    return sources;
  }
  let registry: unknown;
  try {
    registry = JSON.parse(readFileSync(registryPath, "utf8"));
  } catch {
    return sources;
  }
  const entries = z.record(z.string(), z.unknown()).safeParse(registry);
  if (!entries.success) {
    return sources;
  }
  for (const [marketplace, value] of Object.entries(entries.data)) {
    const parsed = KnownMarketplaceSchema.safeParse(value);
    const sourceUrl = parsed.success
      ? marketplaceSourceUrl(parsed.data.source)
      : null;
    if (sourceUrl) {
      sources.set(marketplace, sourceUrl);
    }
  }
  return sources;
}

function marketplaceSourceUrl(source: {
  source: string;
  repo?: string;
  url?: string;
}): string | null {
  if (source.source === "github") {
    return source.repo && GITHUB_REPO_RE.test(source.repo)
      ? `https://github.com/${source.repo}`
      : null;
  }
  if (!source.url) {
    return null;
  }
  const githubRepo = normalizeRepoFullName(source.url);
  if (githubRepo) {
    return `https://github.com/${githubRepo}`;
  }
  try {
    const url = new URL(source.url);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}
