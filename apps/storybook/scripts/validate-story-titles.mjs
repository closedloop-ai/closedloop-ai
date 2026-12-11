import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import {
  lifecycleFitsRoot,
  storybookBaselineRoot,
  storybookBaselineVersion,
  storybookCompositesV2Order,
  storybookLevelGroupOrder,
  storybookLifecycleTags,
  storybookNextVersion,
  storybookPatternsV2Order,
  storybookPatternsV2Root,
  storybookSurfacesV2Root,
  storybookSurfacesV2RootOrder,
  storybookV2PageTreeOrder,
  storybookVersionedRoot,
  storySortOrderPaths,
} from "../story-group-order.ts";
import { runStoryRules } from "./check-story-rules.mjs";
import {
  storybookMainPath,
  storyExtensionsForDirectory,
} from "./story-globs.mjs";
import { checkStateOrder } from "./story-state-order.mjs";
import {
  buildCatalogData,
  canonicalStorybookLevels,
  collectAppCoreStoryFiles,
  collectDesktopStoryFiles,
  collectRootStoryFiles,
  metaTitleRegex,
  startHereRoot,
  storyStem,
} from "./sync-component-catalog.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const catalogPath = path.join(
  repoRoot,
  "packages/design-system/storybook/component-catalog.ts"
);
const storiesDir = path.join(repoRoot, "apps/storybook/stories");
const storyExtensions = storyExtensionsForDirectory(
  storiesDir,
  storybookMainPath
);
const ignoredStoryIds = new Set([
  "catalog",
  "empty-state-app",
  "pagination",
  "start-here-introduction",
  "start-here-version-history",
]);

const uncatalogedExpectedTitles = new Map([
  ["colors", "Foundations v1.0/Colors"],
  ["dashboard", "Surfaces v1.0/Dashboard"],
  ["document-detail", "Surfaces v1.0/Documents/Document Detail"],
  ["documents-listing", "Surfaces v1.0/Documents/Listing"],
  [
    "grid-table-v2-card-list",
    "Composites v1.0/Data Display/Tables/Grid Table V2 Card List",
  ],
  [
    "implementation-plan-detail",
    "Surfaces v1.0/Implementation Plans/Plan Detail",
  ],
  ["issue-detail", "Surfaces v1.0/Issues/Issue Detail"],
  ["login", "Surfaces v1.0/Login"],
  ["motion", "Foundations v1.0/Motion"],
  ["onboarding", "Surfaces v1.0/Onboarding"],
  ["prd-detail", "Surfaces v1.0/PRDs/PRD Detail"],
  ["radius-elevation", "Foundations v1.0/Radius & Elevation"],
  ["settings", "Surfaces v1.0/Settings"],
  ["spacing", "Foundations v1.0/Spacing"],
  ["typography", "Foundations v1.0/Typography"],
]);

const {
  designSystemEntries,
  appEntries,
  appCoreEntries,
  desktopEntries,
  source: expectedCatalogSource,
} = buildCatalogData();
const expectedCatalogData = {
  designSystemEntries,
  appEntries,
  appCoreEntries,
  desktopEntries,
};
const currentCatalogModule = await import(
  `${pathToFileURL(catalogPath).href}?t=${Date.now()}`
);
const currentCatalogData = {
  designSystemEntries: currentCatalogModule.designSystemComponentCatalog,
  appEntries: currentCatalogModule.appComponentCatalog,
  appCoreEntries: currentCatalogModule.appCoreComponentCatalog,
  desktopEntries: currentCatalogModule.desktopComponentCatalog,
};

if (
  JSON.stringify(currentCatalogData) !== JSON.stringify(expectedCatalogData)
) {
  console.error(
    "packages/design-system/storybook/component-catalog.ts is out of date. Run `pnpm -C apps/storybook run catalog:sync`."
  );
  process.exitCode = 1;
}

if (`${expectedCatalogSource}\n` !== readFileSync(catalogPath, "utf8")) {
  console.error(
    "packages/design-system/storybook/component-catalog.ts does not match its generated source (entries may agree while the rest of the file is stale). Run `pnpm -C apps/storybook run catalog:sync`."
  );
  process.exitCode = 1;
}

const expectedTitles = new Map(uncatalogedExpectedTitles);

for (const entry of [...designSystemEntries, ...appEntries]) {
  if (!entry.storyId || entry.internal) {
    continue;
  }

  expectedTitles.set(entry.storyId, entry.storyTitle);
}

const actualTitles = new Map();
const storyFiles = collectRootStoryFiles();
const lifecycleMetaRegex = /const meta\b[\s\S]*?\n\}/;
const lifecycleTagsRegex = /\btags:\s*\[([^\]]*)\]/;
const lifecycleQuotedRegex = /"([^"]+)"/g;
const storyPathsById = new Map();
const surfacesV2Dir = `surfaces-v2${path.sep}`;
const surfacesV2Files = [];
const patternsV2Dir = `patterns-v2${path.sep}`;
const patternsV2Files = [];
const compositesV2Dir = `composites-v2${path.sep}`;
const compositesV2Files = [];
const foundationsV2Dir = `foundations-v2${path.sep}`;
const foundationsV2Files = [];

for (const storyPath of storyFiles) {
  const fileName = path.relative(storiesDir, storyPath);
  const storyId = storyStem(storyPath);
  if (fileName.startsWith(surfacesV2Dir)) {
    surfacesV2Files.push(storyPath);
    continue;
  }
  if (fileName.startsWith(patternsV2Dir)) {
    patternsV2Files.push(storyPath);
    continue;
  }
  if (fileName.startsWith(compositesV2Dir) && !expectedTitles.has(storyId)) {
    compositesV2Files.push(storyPath);
    const storyId = storyStem(storyPath);
    if (expectedTitles.has(storyId)) {
      const storySource = readFileSync(storyPath, "utf8");
      const titleMatch = storySource.match(metaTitleRegex);
      if (titleMatch) {
        actualTitles.set(storyId, titleMatch[1]);
      }
    }
    continue;
  }
  if (fileName.startsWith(foundationsV2Dir)) {
    foundationsV2Files.push(storyPath);
    continue;
  }
  storyPathsById.set(storyId, storyPath);
  if (ignoredStoryIds.has(storyId)) {
    continue;
  }

  let storySource;

  try {
    storySource = readFileSync(storyPath, "utf8");
  } catch (error) {
    console.error(
      `Unable to read ${fileName}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    process.exitCode = 1;
    continue;
  }

  const titleMatch = storySource.match(metaTitleRegex);

  if (!titleMatch) {
    console.error(`Missing string-literal title in ${fileName}`);
    process.exitCode = 1;
    continue;
  }

  actualTitles.set(storyId, titleMatch[1]);
}

for (const [storyId, expectedTitle] of expectedTitles) {
  const actualTitle = actualTitles.get(storyId);

  if (!actualTitle) {
    console.error(`Missing story file for catalog entry "${storyId}"`);
    process.exitCode = 1;
    continue;
  }

  if (actualTitle !== expectedTitle) {
    console.error(
      `Title mismatch for "${storyId}": expected "${expectedTitle}", found "${actualTitle}"`
    );
    process.exitCode = 1;
  }
}

for (const [storyId, actualTitle] of actualTitles) {
  if (!expectedTitles.has(storyId)) {
    console.error(
      `Story "${storyId}" is not cataloged. Found title "${actualTitle}"`
    );
    process.exitCode = 1;
  }
}

const levelRoots = [
  ...canonicalStorybookLevels,
  ...canonicalStorybookLevels
    .filter((level) => level !== storybookPatternsV2Root)
    .map((level) => storybookBaselineRoot(level)),
];

const v2PageTreePaths = storySortOrderPaths(storybookV2PageTreeOrder);
let v2PlacementCount = 0;
for (const entry of [...designSystemEntries, ...appEntries]) {
  checkV2Placement(entry);
}

function checkV2Placement(entry) {
  if (entry.version !== storybookNextVersion) {
    return;
  }
  if (entry.level !== "Composites" && entry.level !== "Patterns") {
    return;
  }
  v2PlacementCount += 1;
  const pagePath = entry.pathSegments.join("/");
  if (!v2PageTreePaths.has(pagePath)) {
    console.error(
      `v2.0 ${entry.level} "${entry.id}" is placed at "${pagePath}", which is not a node of the page tree (storybookV2PageTreeOrder in story-group-order.ts). Fix its V2_PLACEMENT_BY_ID entry.`
    );
    process.exitCode = 1;
  }
}

function checkColocatedStories(files, kindLabel) {
  let count = 0;
  const byId = new Map(
    [...appCoreEntries, ...desktopEntries].map((entry) => [
      entry.storyId,
      entry.storyTitle,
    ])
  );

  for (const storyFile of files) {
    const titleMatch = readFileSync(storyFile, "utf8").match(metaTitleRegex);
    const relativePath = path.relative(repoRoot, storyFile);
    const storyId = storyStem(storyFile);

    if (!titleMatch) {
      console.error(`Missing string-literal title in ${relativePath}`);
      process.exitCode = 1;
      continue;
    }

    count += 1;
    const title = titleMatch[1];
    const startsWithLevel = levelRoots.some((root) =>
      title.startsWith(`${root}/`)
    );

    if (!startsWithLevel) {
      console.error(
        `${kindLabel} story ${relativePath} has title "${title}" — must start with one of ${levelRoots.join(", ")}. See TAXONOMY.md.`
      );
      process.exitCode = 1;
      continue;
    }

    const expected = byId.get(storyId);
    if (expected && expected !== title) {
      console.error(
        `Title mismatch for ${kindLabel.toLowerCase()} story "${storyId}": expected "${expected}" (from taxonomy-classification.mjs), found "${title}" in ${relativePath}`
      );
      process.exitCode = 1;
    }
  }

  return count;
}

for (const entry of [...appCoreEntries, ...desktopEntries]) {
  checkV2Placement(entry);
}

const appCoreStoryCount = checkColocatedStories(
  collectAppCoreStoryFiles(),
  "App Core"
);
const desktopStoryCount = checkColocatedStories(
  collectDesktopStoryFiles(),
  "Desktop"
);

const sourcePathsByTitle = new Map();
for (const entry of [
  ...designSystemEntries,
  ...appEntries,
  ...appCoreEntries,
  ...desktopEntries,
]) {
  if (!entry.storyTitle) {
    continue;
  }

  const existing = sourcePathsByTitle.get(entry.storyTitle);
  if (existing) {
    existing.push(entry.sourcePath);
    continue;
  }

  sourcePathsByTitle.set(entry.storyTitle, [entry.sourcePath]);
}

for (const [storyTitle, sourcePaths] of sourcePathsByTitle) {
  if (sourcePaths.length > 1) {
    console.error(
      `Duplicate story title "${storyTitle}" claimed by ${sourcePaths.length} components: ${sourcePaths.join(", ")}. Story titles must be unique — give each a distinct "<Level>/<Group>/<Component>" title (see TAXONOMY.md) and re-run catalog:sync.`
    );
    process.exitCode = 1;
  }
}

for (const [storyId, expectedTitle] of [
  ["start-here-introduction", `${startHereRoot}/Introduction`],
  ["catalog", `${startHereRoot}/Catalog`],
  ["start-here-version-history", `${startHereRoot}/Version History`],
]) {
  const actualTitle = actualTitles.get(storyId) ?? null;
  if (actualTitle === null) {
    const filePath = storyPathsById.get(storyId);
    if (!filePath) {
      console.error(
        `Missing required Start Here page: ${storyId}.stories.{${storyExtensions.join(",")}}`
      );
      process.exitCode = 1;
      continue;
    }
    const fileName = path.relative(storiesDir, filePath);
    let source;
    try {
      source = readFileSync(filePath, "utf8");
    } catch {
      console.error(`Unable to read required Start Here page: ${fileName}`);
      process.exitCode = 1;
      continue;
    }
    const titleMatch = source.match(metaTitleRegex);
    if (!titleMatch || titleMatch[1] !== expectedTitle) {
      console.error(
        `${fileName} must be titled "${expectedTitle}", found "${titleMatch?.[1] ?? "(no title)"}"`
      );
      process.exitCode = 1;
    }
  }
}

const surfacesV2TitleCount = checkV2Stories(surfacesV2Files, {
  root: storybookSurfacesV2Root,
  order: storybookSurfacesV2RootOrder,
  orderName: "storybookSurfacesV2RootOrder",
  dir: "stories/surfaces-v2/",
});
const foundationsV2TitleCount = checkV2Stories(foundationsV2Files, {
  root: storybookVersionedRoot("Foundations", storybookNextVersion),
  order: storybookLevelGroupOrder.Foundations.map((group) => group.name),
  orderName: "storybookLevelGroupOrder.Foundations",
  dir: "stories/foundations-v2/",
});
const patternsV2TitleCount = checkV2Stories(patternsV2Files, {
  root: storybookPatternsV2Root,
  order: storybookPatternsV2Order,
  orderName: "storybookPatternsV2Order",
  dir: "stories/patterns-v2/",
});
const compositesV2PageCount = checkV2Stories(compositesV2Files, {
  root: storybookVersionedRoot("Composites", storybookNextVersion),
  order: storybookCompositesV2Order,
  orderName: "storybookCompositesV2Order",
  dir: "stories/composites-v2/",
  labelled: true,
});

const stateOrder = checkStateOrder([
  ...storyFiles,
  ...collectAppCoreStoryFiles(),
  ...collectDesktopStoryFiles(),
]);
for (const message of stateOrder.errors) {
  console.error(message);
  process.exitCode = 1;
}

const lifecycleCount = checkLifecycleTags([
  ...storyFiles,
  ...collectAppCoreStoryFiles(),
  ...collectDesktopStoryFiles(),
]);

function checkLifecycleTags(files) {
  let count = 0;
  for (const storyFile of files) {
    const source = readFileSync(storyFile, "utf8");
    const titleMatch = source.match(metaTitleRegex);
    if (!titleMatch) {
      continue;
    }
    count += 1;
    const relativePath = path.relative(repoRoot, storyFile);
    const meta = source.match(lifecycleMetaRegex)?.[0] ?? "";
    const tags = [
      ...(meta.match(lifecycleTagsRegex)?.[1] ?? "").matchAll(
        lifecycleQuotedRegex
      ),
    ].map((match) => match[1]);
    const lifecycle = tags.filter((tag) =>
      storybookLifecycleTags.includes(tag)
    );
    if (lifecycle.length !== 1) {
      console.error(
        `${relativePath} must carry exactly one lifecycle tag in its meta (${storybookLifecycleTags.join(", ")}); found ${lifecycle.length ? lifecycle.join(", ") : "none"}. See TAXONOMY.md, "Lifecycle".`
      );
      process.exitCode = 1;
      continue;
    }
    const root = titleMatch[1].split("/")[0];
    if (!lifecycleFitsRoot(lifecycle[0], root)) {
      console.error(
        `${relativePath} is tagged "${lifecycle[0]}" under "${root}": a "<Level> ${storybookBaselineVersion}" root holds only Deprecated stories. See TAXONOMY.md, "Lifecycle".`
      );
      process.exitCode = 1;
    }
  }
  return count;
}

const storyRules = runStoryRules();
for (const note of storyRules.notes) {
  console.warn(`Storybook rules: ${note}`);
}
for (const message of storyRules.errors) {
  console.error(message);
  process.exitCode = 1;
}

if (!process.exitCode) {
  console.log(
    `Validated ${expectedTitles.size} cataloged story titles against ${actualTitles.size} story files, plus ${appCoreStoryCount} colocated App Core stories, ${desktopStoryCount} desktop stories, ${sourcePathsByTitle.size} unique story titles, ${foundationsV2TitleCount} Foundations titles, ${v2PlacementCount} page-tree placements, ${compositesV2PageCount} Composites pages and copies, ${patternsV2TitleCount} Patterns titles, ${surfacesV2TitleCount} Surfaces titles, the state order of ${stateOrder.checked} page-tree entries, and the lifecycle tag of ${lifecycleCount} story files.`
  );
}

function checkV2Stories(files, { root, order, orderName, dir, labelled }) {
  const orderedPaths = new Set();
  const collect = (nodes, prefix) => {
    let last = null;
    for (const node of nodes) {
      if (typeof node === "string") {
        last = [...prefix, node];
        orderedPaths.add(last.join("/"));
      } else if (last) {
        collect(node, last);
      }
    }
  };
  collect(order, []);

  const seen = new Map();
  for (const storyFile of files) {
    const relativePath = path.relative(repoRoot, storyFile);
    const titleMatch = readFileSync(storyFile, "utf8").match(metaTitleRegex);
    if (!titleMatch) {
      console.error(`Missing string-literal title in ${relativePath}`);
      process.exitCode = 1;
      continue;
    }

    const title = titleMatch[1];
    const rootPrefix = `${root}/`;
    if (!title.startsWith(rootPrefix)) {
      console.error(
        `${relativePath} has title "${title}" — every story under ${dir} must start with "${rootPrefix}".`
      );
      process.exitCode = 1;
      continue;
    }

    const maxDepth = labelled ? 5 : 4;
    if (title.split("/").length > maxDepth) {
      console.error(
        `${relativePath} has title "${title}" — more than ${maxDepth} levels deep (ISS-11361; TAXONOMY.md, "The page tree").`
      );
      process.exitCode = 1;
    }

    const titlePath = title.slice(rootPrefix.length);
    const pagePath = titlePath.split("/").slice(0, -1).join("/");
    if (
      !(orderedPaths.has(titlePath) || (labelled && orderedPaths.has(pagePath)))
    ) {
      console.error(
        `${relativePath} has title "${title}", which is not listed in ${orderName} (story-group-order.ts). Add it there and regenerate preview.tsx.`
      );
      process.exitCode = 1;
    }

    const earlier = seen.get(title);
    if (earlier) {
      console.error(
        `Duplicate ${root} title "${title}" in ${earlier} and ${relativePath}.`
      );
      process.exitCode = 1;
    }
    seen.set(title, relativePath);
  }

  return seen.size;
}
