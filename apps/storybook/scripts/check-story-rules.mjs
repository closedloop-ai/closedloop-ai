//     no `// Preview: <flag key> is off in production` comment naming a
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { storyFileExtensions, storyFileSuffixPattern } from "./story-globs.mjs";
import { findCopiedStoryHelpers } from "./story-rules-copies.mjs";
import { definedFlagKeys } from "./story-rules-preview.mjs";
import {
  checkReleaseAgainstBase,
  checkVersionHistoryCounts,
  filesAtRef,
  measureCounts,
  readAtRef,
  repoRoot,
  resolveBase,
  storiesOfSource,
} from "./story-rules-release.mjs";
import {
  definedComponentNames,
  findLocalComponentCopies,
  findNonLiteralOptions,
  findNoopHandlers,
  findPreviewOutsideLabs,
  isFrozenStoryFile,
  parseSource,
  StoryRule,
} from "./story-rules-scan.mjs";
import {
  findUnregisteredViewports,
  PREVIEW_CONFIG_PATH,
  registeredViewportNames,
} from "./story-rules-viewport.mjs";
import {
  buildCatalogData,
  collectAppCoreStoryFiles,
  collectDesktopStoryFiles,
  collectRootStoryFiles,
} from "./sync-component-catalog.mjs";

const baselineRelativePath = "apps/storybook/scripts/story-rules-baseline.json";
const scriptsRelativeDir = "apps/storybook/scripts";
const SCRIPT_MODULE = /\.mjs$/;
const storiesRoot = path.join(repoRoot, "apps/storybook/stories");
const SOURCE_FILE = new RegExp(`\\.(?:${storyFileExtensions().join("|")})$`);

function walkSources(dirPath) {
  const files = [];
  for (const dirent of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, dirent.name);
    if (dirent.isDirectory()) {
      files.push(...walkSources(fullPath));
    } else if (SOURCE_FILE.test(dirent.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

const relative = (file) =>
  path.relative(repoRoot, file).split(path.sep).join("/");

function storySideFiles(storyFiles) {
  return [...new Set([...storyFiles, ...walkSources(storiesRoot)])].sort();
}

function liveComponentNames(catalogEntries) {
  const names = new Set();
  for (const sourcePath of new Set(catalogEntries.map((e) => e.sourcePath))) {
    try {
      const sourceFile = parseSource(
        sourcePath,
        readFileSync(path.join(repoRoot, sourcePath), "utf8")
      );
      for (const { name } of definedComponentNames(sourceFile, {
        exportedOnly: true,
      })) {
        names.add(name);
      }
    } catch {}
  }
  return names;
}

export function scanFiles(files, liveNames, flagKeys = new Set()) {
  const isStoryFile = storyFileSuffixPattern(storyFileExtensions());
  const found = [];
  for (const file of files) {
    const rel = relative(file);
    const sourceFile = parseSource(file, readFileSync(file, "utf8"));
    if (isFrozenStoryFile(sourceFile)) {
      continue;
    }
    const findings = [
      ...findNoopHandlers(sourceFile),
      ...findNonLiteralOptions(sourceFile),
      ...findLocalComponentCopies(sourceFile, liveNames),
    ];
    if (isStoryFile.test(file)) {
      findings.push(...findPreviewOutsideLabs(sourceFile, flagKeys));
    }
    for (const finding of findings) {
      found.push({ ...finding, key: rel });
    }
  }
  return found;
}

function catalogOnlyFindings(catalogEntries) {
  return catalogEntries
    .filter((entry) => entry.storyStatus === "catalog-only")
    .map((entry) => ({
      rule: StoryRule.CatalogOnlyComponent,
      key: entry.id,
      line: 0,
      message: `\`${entry.sourcePath}\` is cataloged with no story; add a story, or add "${entry.id}" to designSystemPrivateSurfaceIds in sync-component-catalog.mjs if only its parent renders it`,
    }));
}

export function applyBaseline(findings, baseline) {
  const errors = [];
  const grouped = new Map();
  for (const finding of findings) {
    const id = `${finding.rule}\u0000${finding.key}`;
    grouped.set(id, [...(grouped.get(id) ?? []), finding]);
  }
  const keys = new Set(grouped.keys());
  for (const [rule, rows] of Object.entries(baseline.rules)) {
    for (const key of Object.keys(rows)) {
      keys.add(`${rule}\u0000${key}`);
    }
  }
  for (const id of keys) {
    const [rule, key] = id.split("\u0000");
    const actual = grouped.get(id) ?? [];
    const allowed = baseline.rules[rule]?.[key]?.count ?? 0;
    if (actual.length > allowed) {
      const lines = actual.map(
        (f) => `${key}${f.line ? `:${f.line}` : ""} ${f.message}`
      );
      errors.push(
        `[${rule}] ${actual.length} found, ${allowed} allowed by the baseline:\n  ${lines.join("\n  ")}`
      );
    } else if (actual.length < allowed) {
      errors.push(
        `[${rule}] ${key}: the baseline allows ${allowed} but ${actual.length} remain; lower its count to ${actual.length} (or delete the row at 0) in ${baselineRelativePath}. The baseline only shrinks.`
      );
    }
  }
  return errors;
}

export function checkBaselineShrinks(
  baseline,
  baseBaseline,
  rulesCheckedAtBase = undefined
) {
  const errors = [];
  for (const [rule, rows] of Object.entries(baseline.rules)) {
    if (rulesCheckedAtBase !== undefined && !rulesCheckedAtBase.has(rule)) {
      continue;
    }
    for (const [key, row] of Object.entries(rows)) {
      const before = baseBaseline.rules[rule]?.[key]?.count ?? 0;
      if (row.count > before) {
        errors.push(
          `[${rule}] ${key}: the baseline row is ${row.count}, but the merge base had ${before}; ${baselineRelativePath} may only shrink. Fix the instance instead.`
        );
      }
    }
  }
  return errors;
}

export function collectFindings() {
  const storyFiles = [
    ...new Set([
      ...collectRootStoryFiles(),
      ...collectAppCoreStoryFiles(),
      ...collectDesktopStoryFiles(),
    ]),
  ];
  const { designSystemEntries, appEntries, appCoreEntries, desktopEntries } =
    buildCatalogData();
  const catalogEntries = [
    ...designSystemEntries,
    ...appEntries,
    ...appCoreEntries,
    ...desktopEntries,
  ];

  const sideFiles = storySideFiles(storyFiles);
  const findings = [
    ...scanFiles(
      sideFiles,
      liveComponentNames(catalogEntries),
      definedFlagKeys(repoRoot)
    ),
    ...catalogOnlyFindings(catalogEntries),
    ...copiedHelperFindings(storyFiles),
    ...viewportFindings(sideFiles),
  ];
  return { findings, storyFiles, catalogEntries };
}

export function baseIsRequired(env = process.env) {
  return (
    env.STORYBOOK_RULES_REQUIRE_BASE === "1" || env.GITHUB_ACTIONS === "true"
  );
}

export function missingBaseOutcome(requireBase) {
  const message =
    "no merge base to read (no STORYBOOK_RULES_BASE, CI_DIFF_BASE_REF, SOURCE_GATE_BASE_REF or origin/main resolves here): the version bump, frozen-root and baseline-shrink rules cannot run";
  return requireBase
    ? {
        errors: [
          `${message}. CI must check out history that reaches the base (fetch-depth 0, or fetch the base); a skip here would read as a pass.`,
        ],
        notes: [],
      }
    : { errors: [], notes: [`${message}; skipped`] };
}

export function runStoryRules({ requireBase = baseIsRequired() } = {}) {
  const errors = [];
  const notes = [];
  const baseline = JSON.parse(
    readFileSync(path.join(repoRoot, baselineRelativePath), "utf8")
  );
  const { findings, storyFiles } = collectFindings();
  errors.push(...applyBaseline(findings, baseline));

  const stories = storyFiles.flatMap((file) =>
    storiesOfSource(file, readFileSync(file, "utf8"))
  );
  const versionHistoryText = readFileSync(
    path.join(
      repoRoot,
      "apps/storybook/stories/start-here-version-history.stories.tsx"
    ),
    "utf8"
  );
  const packageVersion = JSON.parse(
    readFileSync(path.join(repoRoot, "apps/storybook/package.json"), "utf8")
  ).version;
  errors.push(
    ...checkVersionHistoryCounts({
      versionHistoryText,
      packageVersion,
      measured: measureCounts(stories),
    })
  );

  const base = resolveBase();
  if (base === undefined) {
    const outcome = missingBaseOutcome(requireBase);
    errors.push(...outcome.errors);
    notes.push(...outcome.notes);
  } else {
    errors.push(
      ...checkReleaseAgainstBase({ base, versionHistoryText, packageVersion })
    );
    const baseBaselineText = readAtRef(base, baselineRelativePath);
    if (baseBaselineText !== undefined) {
      errors.push(
        ...checkBaselineShrinks(
          baseline,
          JSON.parse(baseBaselineText),
          rulesCheckedAt(base, Object.keys(baseline.rules))
        )
      );
    }
  }
  return { errors, notes, checkedFiles: storySideFiles(storyFiles).length };
}

export function copiedHelperFindings(files) {
  const isStoryFile = storyFileSuffixPattern(storyFileExtensions());
  return findCopiedStoryHelpers(
    files
      .filter((file) => isStoryFile.test(file))
      .map((file) => {
        const sourceFile = parseSource(file, readFileSync(file, "utf8"));
        return {
          key: relative(file),
          sourceFile,
          frozen: isFrozenStoryFile(sourceFile),
        };
      })
  );
}

export function rulesCheckedAt(
  base,
  ruleIds,
  { list = filesAtRef, read = readAtRef } = {}
) {
  const sources = list(base, scriptsRelativeDir)
    .filter((file) => SCRIPT_MODULE.test(file))
    .map((file) => read(base, file) ?? "")
    .join("\n");
  return new Set(ruleIds.filter((rule) => sources.includes(`"${rule}"`)));
}

export function viewportFindings(files, previewPath = PREVIEW_CONFIG_PATH) {
  const previewFile = path.resolve(repoRoot, previewPath);
  const preview = parseSource(previewFile, readFileSync(previewFile, "utf8"));
  const previewNames = registeredViewportNames(preview);
  const targets = [
    ...files.map((file) => ({
      relativePath: relative(file),
      sourceFile: parseSource(file, readFileSync(file, "utf8")),
    })),
    { relativePath: relative(previewFile), sourceFile: preview },
  ];
  return targets.flatMap(({ relativePath, sourceFile }) =>
    findUnregisteredViewports(sourceFile, { relativePath, previewNames })
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { errors, notes, checkedFiles } = runStoryRules();
  if (process.argv.includes("--json")) {
    process.stdout.write(
      `${JSON.stringify({ errors, notes, checkedFiles })}\n`
    );
    process.exit(0);
  }
  for (const note of notes) {
    console.warn(`Storybook rules: ${note}`);
  }
  for (const message of errors) {
    console.error(message);
  }
  if (errors.length > 0) {
    process.exitCode = 1;
  } else {
    console.log(
      `Storybook rules: ${checkedFiles} story-side files and the release checks passed.`
    );
  }
}
