import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  storybookBaselineRoot,
  storybookBaselineVersion,
  storybookLifecycleTags,
  storybookNextVersion,
  storybookReleaseOfLifecycle,
  storybookVersionedLevels,
  storybookVersionedRoot,
} from "../story-group-order.ts";
import {
  storybookMainPath,
  storyExtensionsForDirectory,
  storyFileExtensions,
  storyFileSuffixPattern,
} from "./story-globs.mjs";
import {
  APP_CORE_PRIMITIVE_ELEMENT_KIND,
  APP_CORE_RECLASSIFY_LINES,
  APP_CORE_RECLASSIFY_PATTERN,
  DESKTOP_DOMAIN,
  DOMAIN_OVERRIDE_BY_ID,
  DS_SINGLE_ELEMENT_OVERRIDE,
  designSystemGroup,
  domainForFeature,
  LABEL_OVERRIDE_BY_ID,
  resolveAgentsPackageDomain,
  SURFACE_OVERRIDE_BY_ID,
  V2_PLACEMENT_BY_ID,
} from "./taxonomy-classification.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const catalogOutputPath = path.join(
  repoRoot,
  "packages/design-system/storybook/component-catalog.ts"
);
const storybookStoriesRoot = path.join(repoRoot, "apps/storybook/stories");

const designSystemRoot = path.join(
  repoRoot,
  "packages/design-system/components/ui"
);

const appPackageRoot = path.join(repoRoot, "packages/app");
const desktopComponentsRoot = path.join(
  repoRoot,
  "apps/desktop/src/renderer/components"
);

export const canonicalStorybookLevels = [
  "Foundations",
  "Primitives",
  "Composites",
  "Patterns",
  "Surfaces",
];
export const startHereRoot = "Start Here";

const designSystemOverridesById = {
  "grid-table": {
    note: "Superseded by Grid Table V2, which is the champion Gridview implementation (ISS-9289). Compose Grid Table V2 on new surfaces; the modules still rendering this one migrate on their own tickets. Its column primitives (GridTableColumn, ROW_ACTIONS_COLUMN) remain canonical and are shared by both.",
  },

  "inline-date-cell": {
    note: 'The date variant of Inline Scalar Cell, reached through type="date". Its stories are on Composites/Shared/Artifact List/Inline Scalar Cell: Dates, Retained Date Save Failure and Date Write Rejects.',
  },
  resizable: {
    label: "Resizable Panel Group",
  },
};

const appComponentSurfaces = [
  {
    id: "confirmation-dialog",
    sourcePath: "packages/app/shared/components/confirmation-dialog.tsx",
    group: "Overlays",
  },
  {
    id: "delete-confirmation-dialog",
    sourcePath: "packages/app/shared/components/delete-confirmation-dialog.tsx",
    group: "Overlays",
  },
  {
    id: "page-loading-spinner",
    sourcePath: "packages/app/shared/components/page-loading-spinner.tsx",
    group: "Feedback & Status",
  },
  {
    id: "list-surface-toolbar",
    label: "Filtering and Sorting Model",
    sourcePath: "packages/app/shared/components/list-surface-toolbar.tsx",
    level: "Composites",
    group: "Shared/Artifact List",
    storyId: "filtering-and-sorting-model",
    storyTitle: "Composites/Shared/Artifact List/Filtering and Sorting Model",
  },
  {
    id: "list-surface",
    label: "List Surface",
    sourcePath: "packages/app/shared/components/list-surface/list-surface.tsx",
    level: "Composites",
    group: "Shared/Artifact List",
    storyId: "v2-list-surface",
    storyTitle: "Composites/Shared/Artifact List/List Surface",
  },

  {
    id: "sidebar-nav-link-item",
    sourcePath: "packages/design-system/components/ui/sidebar.tsx",
    group: "Navigation",
  },
  {
    id: "sidebar-section-header",
    sourcePath: "packages/design-system/components/ui/sidebar.tsx",
    group: "Navigation",
  },
];

// session-replay wrapper the grid and card bodies share (ISS-13467).
// `row-context-menu` is the hook the grid tables call
// to mount their one row menu (ISS-14491); the Context Menu story draws the
// menu itself. None is cataloged on its own.
const designSystemPrivateSurfaceIds = new Set([
  "empty",
  "pagination",
  "grid-table-card-list",
  "grid-table-v2-compact-label",
  "grid-table-v2-drag-feedback",
  "grid-table-v2-flat-rows",
  "grid-table-v2-frame",
  "grid-table-v2-grouped-rows",
  "grid-table-v2-row",
  "grid-table-v2-windowed-rows",
  "replay-blocked-group",
  "row-context-menu",
]);

const wordOverrides = {
  api: "API",
  cli: "CLI",
  db: "DB",
  dnd: "DnD",
  github: "GitHub",
  id: "ID",
  json: "JSON",
  jsonl: "JSONL",
  kpi: "KPI",
  loc: "LOC",
  mdx: "MDX",
  otp: "OTP",
  pr: "PR",
  prd: "PRD",
  prds: "PRDs",
  repo: "Repo",
  repos: "Repos",
  rum: "RUM",
  yaml: "YAML",
};

const camelCaseBoundaryRegex = /([a-z0-9])([A-Z])/g;
const acronymBoundaryRegex = /([A-Z]+)([A-Z][a-z])/g;
const splitWordsRegex = /[-_\s]+/;
const uppercaseWordRegex = /^[A-Z0-9]+$/;

export const metaTitleRegex = /const meta\b[\s\S]*?\btitle:\s*"([^"]+)"/;
const metaStartRegex = /const meta\b/;
const metaEndRegex = /\n\}/;
const metaTagsRegex = /\btags:\s*\[([^\]]*)\]/;
const quotedTagRegex = /"([^"]+)"/g;

const storyFileSuffixRegex = storyFileSuffixPattern(storyFileExtensions());

function isStoryFileName(fileName) {
  return storyFileSuffixRegex.test(fileName);
}

export function storyStem(fullPath) {
  return path.basename(fullPath).replace(storyFileSuffixRegex, "");
}
const dsAliasImportRegex =
  /@(?:repo|closedloop-ai)\/design-system\/components\/ui\/([a-z0-9-]+)/g;

const relativeImportRegex = /from\s+["'](\.\.?\/[^"']+)["']/g;

function toPosixPath(value) {
  return value.split(path.sep).join("/");
}

function walkTsxFiles(dirPath) {
  const entries = [];

  for (const dirent of readdirSync(dirPath, { withFileTypes: true })) {
    if (dirent.isDirectory() && dirent.name === "internal") {
      continue;
    }

    const fullPath = path.join(dirPath, dirent.name);
    if (dirent.isDirectory()) {
      entries.push(...walkTsxFiles(fullPath));
      continue;
    }

    if (
      dirent.isFile() &&
      dirent.name.endsWith(".tsx") &&
      !dirent.name.endsWith(".test.tsx") &&
      !isStoryFileName(dirent.name)
    ) {
      entries.push(toPosixPath(path.relative(repoRoot, fullPath)));
    }
  }

  return entries;
}

function titleCaseFromStem(stem) {
  return stem
    .replace(camelCaseBoundaryRegex, "$1 $2")
    .replace(acronymBoundaryRegex, "$1 $2")
    .split(splitWordsRegex)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      const override = wordOverrides[lower];

      if (override) {
        return override;
      }

      if (uppercaseWordRegex.test(part)) {
        return part;
      }

      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(" ");
}

function collectStoryIds() {
  return new Set(collectRootStoryFiles().map(storyStem));
}

export function collectRootStoryFiles() {
  return walkStoryFiles(
    storybookStoriesRoot,
    storyExtensionsForDirectory(storybookStoriesRoot)
  );
}

export function walkStoryFiles(dirPath, acceptedExtensions) {
  return walkStoryFilesMatching(
    dirPath,
    storyFileSuffixPattern(acceptedExtensions)
  );
}

function walkStoryFilesMatching(dirPath, suffixPattern) {
  const files = [];

  for (const dirent of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, dirent.name);
    if (dirent.isDirectory()) {
      files.push(...walkStoryFilesMatching(fullPath, suffixPattern));
      continue;
    }

    if (dirent.isFile() && suffixPattern.test(dirent.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

export function collectAppCoreStoryFiles(
  packageRoot = appPackageRoot,
  mainPath = storybookMainPath
) {
  const files = [];

  for (const dirent of readdirSync(packageRoot, { withFileTypes: true })) {
    if (!dirent.isDirectory()) {
      continue;
    }

    const featureDir = path.join(packageRoot, dirent.name);
    for (const componentsDir of [
      path.join(featureDir, "components"),

      ...readdirSync(featureDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => path.join(featureDir, d.name, "components")),
    ]) {
      if (!isReadableDirectory(componentsDir)) {
        continue;
      }

      files.push(
        ...walkStoryFiles(
          componentsDir,
          storyExtensionsForDirectory(componentsDir, mainPath)
        )
      );
    }
  }

  return [...new Set(files)];
}

export function collectDesktopStoryFiles(
  componentsRoot = desktopComponentsRoot,
  mainPath = storybookMainPath
) {
  const acceptedExtensions = storyExtensionsForDirectory(
    componentsRoot,
    mainPath
  );

  if (!existsSync(componentsRoot)) {
    return [];
  }

  return walkStoryFiles(componentsRoot, acceptedExtensions);
}

function isReadableDirectory(dirPath) {
  try {
    readdirSync(dirPath);
    return true;
  } catch {
    return false;
  }
}

function designSystemImportCount(sourcePath, selfId) {
  const src = readFileSync(sourcePath, "utf8");
  const aliasMatches = [...src.matchAll(dsAliasImportRegex)].map((m) => m[1]);

  const dsRootWithSep = `${designSystemRoot}${path.sep}`;
  const relativeMatches = [];
  for (const match of src.matchAll(relativeImportRegex)) {
    const resolved = path.resolve(path.dirname(sourcePath), match[1]);
    if (resolved.startsWith(dsRootWithSep) && existsSync(`${resolved}.tsx`)) {
      relativeMatches.push(path.basename(resolved));
    }
  }

  const matches = [...aliasMatches, ...relativeMatches].filter(
    (id) => id !== selfId
  );
  return new Set(matches).size;
}

function buildStoryTitle(level, pathSegments, label, version) {
  const root = version
    ? storybookVersionedRoot(level, version)
    : storybookBaselineRoot(level);
  return pathSegments.length
    ? `${root}/${pathSegments.join("/")}/${label}`
    : `${root}/${label}`;
}

export function storyFileVersion(source) {
  const start = source.search(metaStartRegex);
  if (start === -1) {
    return;
  }
  const fromMeta = source.slice(start);
  const end = fromMeta.search(metaEndRegex);
  const meta = end === -1 ? fromMeta : fromMeta.slice(0, end);
  const tags = meta.match(metaTagsRegex)?.[1] ?? "";
  for (const [, tag] of tags.matchAll(quotedTagRegex)) {
    if (storybookLifecycleTags.includes(tag)) {
      const release = storybookReleaseOfLifecycle(tag);
      return release === storybookBaselineVersion ? undefined : release;
    }
  }
}

function placeV2Entry(id, storyVersion, entry) {
  if (storyVersion !== storybookNextVersion) {
    return entry;
  }
  const placement = V2_PLACEMENT_BY_ID[id];
  if (!placement) {
    if (entry.level === "Composites") {
      throw new Error(
        `Composite "${id}" (current release) has no place in the page tree. Add it to V2_PLACEMENT_BY_ID in taxonomy-classification.mjs (TAXONOMY.md, "The page tree").`
      );
    }
    return entry;
  }
  const root = storybookVersionedRoot(placement.level, storyVersion);
  const pathSegments = [...placement.path];
  const pagePath = `${root}/${pathSegments.join("/")}`;
  return {
    ...entry,
    level: placement.level,
    pathSegments,
    version: storyVersion,
    storyTitle:
      placement.level === "Patterns" ? pagePath : `${pagePath}/${entry.label}`,
  };
}

function entryVersion(level, version) {
  return version && storybookVersionedLevels.includes(level)
    ? version
    : undefined;
}

function rootStoryVersions() {
  return new Map(
    collectRootStoryFiles().map((storyPath) => [
      storyStem(storyPath),
      storyFileVersion(readFileSync(storyPath, "utf8")),
    ])
  );
}

function buildDesignSystemEntries() {
  const availableStoryIds = collectStoryIds();
  const storyVersions = rootStoryVersions();
  const allEntries = walkTsxFiles(designSystemRoot);
  const rootSurfaceNames = new Set(
    allEntries
      .filter((sourcePath) => {
        const relativePath = sourcePath.replace(
          "packages/design-system/components/ui/",
          ""
        );
        return !relativePath.includes("/");
      })
      .map((sourcePath) => path.basename(sourcePath, ".tsx"))
  );

  return allEntries
    .filter((sourcePath) => {
      const fileStem = path.basename(sourcePath, ".tsx");
      return !designSystemPrivateSurfaceIds.has(fileStem);
    })
    .filter((sourcePath) => {
      const fileStem = path.basename(sourcePath, ".tsx");
      const relativePath = sourcePath.replace(
        "packages/design-system/components/ui/",
        ""
      );

      if (!relativePath.startsWith("primitives/")) {
        return true;
      }

      return !rootSurfaceNames.has(fileStem);
    })
    .map((sourcePath) => {
      const fileStem = path.basename(sourcePath, ".tsx");
      const override = designSystemOverridesById[fileStem] ?? {};
      const classification = designSystemGroup(fileStem);

      if (!classification) {
        throw new Error(
          `No taxonomy classification for design-system component "${fileStem}" (${sourcePath}). Add it to taxonomy-classification.mjs.`
        );
      }

      const importCount = designSystemImportCount(
        path.join(repoRoot, sourcePath),
        fileStem
      );
      const level =
        (classification.kind === "domain" || importCount > 0) &&
        !DS_SINGLE_ELEMENT_OVERRIDE.has(fileStem)
          ? "Composites"
          : "Primitives";
      const label = override.label ?? titleCaseFromStem(fileStem);
      const version = entryVersion(level, storyVersions.get(fileStem));
      const pathSegments = classification.group.split("/");

      return placeV2Entry(fileStem, storyVersions.get(fileStem), {
        id: fileStem,
        label,
        sourcePath,
        level,
        pathSegments,
        storyId:
          override.storyStatus === "catalog-only" ||
          !availableStoryIds.has(fileStem)
            ? undefined
            : fileStem,
        storyStatus:
          override.storyStatus ??
          (availableStoryIds.has(fileStem) ? undefined : "catalog-only"),
        internal: override.internal,
        note: override.note,
        version,
        storyTitle: buildStoryTitle(level, pathSegments, label, version),
      });
    })
    .sort((left, right) => {
      const leftKey = `${left.level}/${left.pathSegments.join("/")}`;
      const rightKey = `${right.level}/${right.pathSegments.join("/")}`;

      if (leftKey !== rightKey) {
        return leftKey.localeCompare(rightKey);
      }

      return left.label.localeCompare(right.label);
    });
}

function renderCatalogSource({
  designSystemEntries,
  appEntries,
  appCoreEntries,
  desktopEntries,
}) {
  return `export const canonicalStorybookLevels = ${JSON.stringify(
    canonicalStorybookLevels
  )} as const;

export type StorybookCatalogLevel = (typeof canonicalStorybookLevels)[number];

export type StorybookCatalogEntry = {
  id: string;
  label: string;
  sourcePath: string;
  level: StorybookCatalogLevel;
  pathSegments: readonly string[];
  version?: string;
  storyTitle: string;
  storyId?: string;
  storyStatus?: "catalog-only";
  internal?: boolean;
  note?: string;
};

export const designSystemComponentCatalog =
  ${JSON.stringify(designSystemEntries, null, 2)} as const satisfies readonly StorybookCatalogEntry[];

export const appComponentCatalog =
  ${JSON.stringify(appEntries, null, 2)} as const satisfies readonly StorybookCatalogEntry[];

export const appCoreComponentCatalog =
  ${JSON.stringify(appCoreEntries, null, 2)} as const satisfies readonly StorybookCatalogEntry[];

export const desktopComponentCatalog =
  ${JSON.stringify(desktopEntries, null, 2)} as const satisfies readonly StorybookCatalogEntry[];

export const storybookComponentCatalog = [
  ...designSystemComponentCatalog,
  ...appComponentCatalog,
  ...appCoreComponentCatalog,
  ...desktopComponentCatalog,
] as const satisfies readonly StorybookCatalogEntry[];

export function hasStory(entry: StorybookCatalogEntry) {
  return Boolean(entry.storyId) && !entry.internal;
}
`.trimEnd();
}

export function buildCatalogData() {
  const storiedEntries = [
    {
      id: "grid-table-v2-narrow-list",
      label: "Grid Table Grouped Sections",
      sourcePath: "packages/design-system/components/ui/grid-table-v2.tsx",
      level: "Composites",
      pathSegments: ["Shared", "Artifact List"],
      storyId: "grid-table-grouped-sections",
      version: "v2.0",
      storyTitle: buildStoryTitle(
        "Composites",
        ["Shared", "Artifact List"],
        "Grid Table Grouped Sections",
        "v2.0"
      ),
    },

    {
      id: "avatar-primitive",
      label: "Avatar",
      sourcePath: "packages/design-system/components/ui/person-avatar.tsx",
      level: "Primitives",
      pathSegments: ["Data Display"],
      storyId: "avatar-primitive",
      version: "v2.0",
      storyTitle: buildStoryTitle(
        "Primitives",
        ["Data Display"],
        "Avatar",
        "v2.0"
      ),
    },
    {
      id: "segmented-bar-primitive",
      label: "Segmented Bar",
      sourcePath:
        "packages/design-system/components/ui/primitives/segmented-bar.tsx",
      level: "Primitives",
      pathSegments: ["Data Display"],
      storyId: "segmented-bar-primitive",
      version: "v2.0",
      storyTitle: buildStoryTitle(
        "Primitives",
        ["Data Display"],
        "Segmented Bar",
        "v2.0"
      ),
    },
  ];

  const storiedSources = new Set(
    storiedEntries.map((entry) => entry.sourcePath)
  );
  const designSystemEntries = [
    ...buildDesignSystemEntries().filter(
      (entry) =>
        entry.storyStatus !== "catalog-only" ||
        !storiedSources.has(entry.sourcePath)
    ),
    ...storiedEntries,
  ].sort((left, right) => {
    const leftKey = `${left.level}/${left.pathSegments.join("/")}`;
    const rightKey = `${right.level}/${right.pathSegments.join("/")}`;

    if (leftKey !== rightKey) {
      return leftKey.localeCompare(rightKey);
    }

    return left.label.localeCompare(right.label);
  });
  const appEntries = buildAppEntries();
  const appCoreEntries = buildFeatureEntries({
    storyFiles: collectAppCoreStoryFiles(),
    resolveDomain: (relativePath, id) => {
      if (DOMAIN_OVERRIDE_BY_ID[id]) {
        return DOMAIN_OVERRIDE_BY_ID[id];
      }
      const feature = relativePath.split("/")[2];
      const domain = domainForFeature(feature);
      if (domain === "Agents") {
        return resolveAgentsPackageDomain(relativePath);
      }
      return [domain];
    },
  });
  const desktopEntries = buildFeatureEntries({
    storyFiles: collectDesktopStoryFiles(),
    resolveDomain: () => [DESKTOP_DOMAIN],

    alwaysComposite: true,
  });

  return {
    designSystemEntries,
    appEntries,
    appCoreEntries,
    desktopEntries,
    source: renderCatalogSource({
      designSystemEntries,
      appEntries,
      appCoreEntries,
      desktopEntries,
    }),
  };
}

function classifyFeatureComponent({
  id,
  componentSourcePath,
  resolveDomain,
  relativePath,
  alwaysComposite,
}) {
  const surfaceOverride = SURFACE_OVERRIDE_BY_ID[id];
  if (surfaceOverride) {
    const [group, label] = Array.isArray(surfaceOverride)
      ? surfaceOverride
      : [undefined, surfaceOverride];
    return {
      level: "Surfaces",
      pathSegments: group ? [group] : [],
      label,
    };
  }

  if (alwaysComposite) {
    return {
      level: "Composites",
      pathSegments: resolveDomain(relativePath, id),
    };
  }

  const isPrimitiveOverride = APP_CORE_PRIMITIVE_ELEMENT_KIND[id];
  if (isPrimitiveOverride) {
    return {
      level: "Primitives",
      pathSegments: isPrimitiveOverride.split("/"),
    };
  }

  const measuredPath = path.join(repoRoot, componentSourcePath);
  const hasSiblingComponent = existsSync(measuredPath);

  if (!hasSiblingComponent) {
    return {
      level: "Composites",
      pathSegments: resolveDomain(relativePath, id),
    };
  }

  const measuredSource = readFileSync(measuredPath, "utf8");
  const dsImports = designSystemImportCount(measuredPath, null);
  const lines = measuredSource.split("\n").length;
  const isComposite =
    dsImports > 0 ||
    lines > APP_CORE_RECLASSIFY_LINES ||
    APP_CORE_RECLASSIFY_PATTERN.test(id);

  return {
    level: isComposite ? "Composites" : "Primitives",
    pathSegments: isComposite
      ? resolveDomain(relativePath, id)
      : ["Data Display"],
  };
}

function buildFeatureEntries({ storyFiles, resolveDomain, alwaysComposite }) {
  const entries = [];

  for (const fullPath of storyFiles) {
    const source = readFileSync(fullPath, "utf8");
    const titleMatch = source.match(metaTitleRegex);
    if (!titleMatch) {
      continue;
    }

    const id = storyStem(fullPath);
    const relativePath = toPosixPath(path.relative(repoRoot, fullPath));

    const componentSourcePath = relativePath.replace(
      storyFileSuffixRegex,
      ".tsx"
    );
    const sourcePath = existsSync(path.join(repoRoot, componentSourcePath))
      ? componentSourcePath
      : relativePath;

    const classification = classifyFeatureComponent({
      id,
      componentSourcePath,
      resolveDomain,
      relativePath,
      alwaysComposite,
    });
    const { level, pathSegments } = classification;

    const label =
      classification.label ?? LABEL_OVERRIDE_BY_ID[id] ?? titleCaseFromStem(id);
    const storyVersion = storyFileVersion(source);
    const version = entryVersion(level, storyVersion);
    const storyTitle = buildStoryTitle(level, pathSegments, label, version);

    entries.push(
      placeV2Entry(id, storyVersion, {
        id,
        label,
        sourcePath,
        level,
        pathSegments,
        storyId: id,
        version,
        storyTitle,
      })
    );
  }

  return entries.sort((left, right) => {
    const leftKey = `${left.level}/${left.pathSegments.join("/")}`;
    const rightKey = `${right.level}/${right.pathSegments.join("/")}`;

    if (leftKey !== rightKey) {
      return leftKey.localeCompare(rightKey);
    }

    return left.label.localeCompare(right.label);
  });
}

function buildAppEntries() {
  const availableStoryIds = collectStoryIds();
  const storyVersions = rootStoryVersions();

  return appComponentSurfaces.map((entry) => {
    const { id, sourcePath, group } = entry;
    const label = entry.label ?? titleCaseFromStem(id);
    const pathSegments = group.split("/");
    const level = entry.level ?? "Primitives";
    const storyId = entry.storyId ?? id;
    const hasStory = availableStoryIds.has(storyId);
    const version = entryVersion(level, storyVersions.get(storyId));

    return {
      id,
      label,
      sourcePath,
      level,
      pathSegments,
      storyId: hasStory ? storyId : undefined,
      storyStatus: hasStory ? undefined : "catalog-only",
      version,
      storyTitle:
        entry.storyTitle ??
        buildStoryTitle(level, pathSegments, label, version),
    };
  });
}

function syncCatalogFile() {
  const { source } = buildCatalogData();
  writeFileSync(catalogOutputPath, `${source}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const currentSource = readFileSync(catalogOutputPath, "utf8");
  const { source } = buildCatalogData();

  if (process.argv.includes("--check")) {
    if (`${source}\n` !== currentSource) {
      console.error(
        "packages/design-system/storybook/component-catalog.ts is out of date."
      );
      process.exitCode = 1;
    }
  } else {
    syncCatalogFile();
  }
}
