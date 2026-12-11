import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { CoachingPackInfo } from "../../shared/coaching-pack-contract.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MANIFEST_FILE = "coaching-pack.json";
const PLUGIN_MANIFEST_FILE = path.join(".claude-plugin", "plugin.json");
const ACTIVE_FILE = "active.json";
const DEFAULT_RESOURCES_DIR = "coaching-packs";

const optionalManifestString = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length > 0)
  .optional()
  .catch(undefined);

const manifestSchema = z.object({
  name: optionalManifestString,
  displayName: optionalManifestString,
  display_name: optionalManifestString,
  version: optionalManifestString,
  description: optionalManifestString,
  signals: z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      )
    ),
});

type ParsedManifest = z.infer<typeof manifestSchema>;

const activePointerSchema = z.object({
  activePackName: optionalManifestString,
});

function parseManifest(value: unknown): ParsedManifest | null {
  const result = manifestSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function coachingPackSlug(name: string): string | null {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 100);
  if (!slug || slug === "active" || slug === path.basename(ACTIVE_FILE)) {
    return null;
  }
  return slug;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function readCoachingPackManifest(
  packDir: string
): CoachingPackInfo | null {
  const manifest = parseManifest(readJson(path.join(packDir, MANIFEST_FILE)));
  if (!manifest) {
    return null;
  }
  const { signals } = manifest;
  if (signals.length === 0) {
    return null;
  }
  const plugin = parseManifest(
    readJson(path.join(packDir, PLUGIN_MANIFEST_FILE))
  );
  const name =
    manifest.name ??
    plugin?.name ??
    optionalManifestString.parse(path.basename(packDir));
  if (!name) {
    return null;
  }
  const displayName =
    manifest.displayName ??
    manifest.display_name ??
    plugin?.displayName ??
    plugin?.display_name ??
    name;
  return {
    name,
    displayName,
    version: manifest.version ?? plugin?.version ?? null,
    description: manifest.description ?? plugin?.description ?? null,
    signals,
  };
}

function readActivePackName(packsDir: string): string | null {
  const result = activePointerSchema.safeParse(
    readJson(path.join(packsDir, ACTIVE_FILE))
  );
  return result.success ? (result.data.activePackName ?? null) : null;
}

export function setActiveCoachingPack(
  packsDir: string,
  name: string | null
): void {
  mkdirSync(packsDir, { recursive: true });
  writeFileSync(
    path.join(packsDir, ACTIVE_FILE),
    `${JSON.stringify({ activePackName: name }, null, 2)}\n`
  );
}

export function listInstalledCoachingPacks(
  packsDir: string
): CoachingPackInfo[] {
  if (!existsSync(packsDir)) {
    return [];
  }
  const packs: CoachingPackInfo[] = [];
  for (const entry of readdirSync(packsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const info = readCoachingPackManifest(path.join(packsDir, entry.name));
    if (info) {
      packs.push(info);
    }
  }
  return packs.sort((a, b) => a.name.localeCompare(b.name));
}

export function installCoachingPack(
  sourceDir: string,
  packsDir: string
): CoachingPackInfo {
  let realSourceDir: string;
  try {
    realSourceDir = realpathSync.native(sourceDir);
  } catch {
    throw new Error(
      `not a valid coaching pack (source not found): ${sourceDir}`
    );
  }
  const manifest = readCoachingPackManifest(realSourceDir);
  if (!manifest) {
    throw new Error(
      `not a valid coaching pack (missing ${MANIFEST_FILE} with signals): ${realSourceDir}`
    );
  }
  const slug = coachingPackSlug(manifest.name);
  if (!slug) {
    throw new Error(`invalid coaching pack name: ${manifest.name}`);
  }
  const dest = path.join(packsDir, slug);
  mkdirSync(packsDir, { recursive: true });
  cpSync(realSourceDir, dest, { recursive: true });
  const installed = readCoachingPackManifest(dest);
  if (!installed) {
    throw new Error(`coaching pack failed to install: ${dest}`);
  }
  setActiveCoachingPack(packsDir, slug);
  return installed;
}

export function getActiveCoachingPack(
  packsDir: string
): CoachingPackInfo | null {
  const name = readActivePackName(packsDir);
  if (!name) {
    return null;
  }
  const slug = coachingPackSlug(name);
  if (!slug) {
    return null;
  }
  const packDir = path.join(packsDir, slug);
  if (!(existsSync(packDir) && statSync(packDir).isDirectory())) {
    return null;
  }
  return readCoachingPackManifest(packDir);
}

export function seedBundledCoachingPacks(
  packsDir: string,
  bundledRootDir: string | null
): void {
  if (!(bundledRootDir && existsSync(bundledRootDir))) {
    return;
  }
  mkdirSync(packsDir, { recursive: true });
  for (const entry of readdirSync(bundledRootDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const sourceDir = path.join(bundledRootDir, entry.name);
    const manifest = readCoachingPackManifest(sourceDir);
    if (!manifest) {
      continue;
    }
    const slug = coachingPackSlug(manifest.name);
    if (!slug) {
      continue;
    }
    const dest = path.join(packsDir, slug);
    const installed = readCoachingPackManifest(dest);
    const bundledVersionChanged =
      installed !== null &&
      manifest.version !== null &&
      manifest.version !== installed.version;
    if (!existsSync(dest) || bundledVersionChanged) {
      cpSync(sourceDir, dest, { recursive: true });
    }
  }
  if (!existsSync(path.join(packsDir, ACTIVE_FILE))) {
    const installed = listInstalledCoachingPacks(packsDir);
    if (installed.length > 0) {
      const slug = coachingPackSlug(installed[0].name);
      if (slug) {
        setActiveCoachingPack(packsDir, slug);
      }
    }
  }
}

export function resolveBundledCoachingPacksDir(): string | null {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string })
    .resourcesPath;
  const candidates = [
    resourcesPath ? path.join(resourcesPath, DEFAULT_RESOURCES_DIR) : null,
    path.join(process.cwd(), "resources", DEFAULT_RESOURCES_DIR),
    path.join(
      process.cwd(),
      "apps",
      "desktop",
      "resources",
      DEFAULT_RESOURCES_DIR
    ),
    path.join(__dirname, "..", "..", "resources", DEFAULT_RESOURCES_DIR),
  ].filter((candidate): candidate is string => typeof candidate === "string");
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  return null;
}
