import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import {
  storyConfigPatternsFromText,
  storyGlobMatcher,
} from "./story-globs.mjs";
import { parseSource, unwrap } from "./story-rules-scan.mjs";

export const repoRoot = path.resolve(import.meta.dirname, "..", "..", "..");
const versionHistoryPath =
  "apps/storybook/stories/start-here-version-history.stories.tsx";
const packageJsonPath = "apps/storybook/package.json";
const FROZEN_ROOT = / v1\.0(?:\/|$)/;
export const countedLevels = [
  "Primitives",
  "Composites",
  "Patterns",
  "Surfaces",
];

export const Bump = { None: 0, Patch: 1, Minor: 2, Major: 3 };
const BumpName = ["none", "patch", "minor", "major"];

const META_TITLE = "title";
const NON_STORY_EXPORTS = new Set(["default", "__namedExportsOrder"]);

function exportedName(statement) {
  return statement.modifiers?.some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
  );
}

function statementExportNames(statement) {
  if (ts.isVariableStatement(statement) && exportedName(statement)) {
    return statement.declarationList.declarations
      .filter((declaration) => ts.isIdentifier(declaration.name))
      .map((declaration) => declaration.name.text);
  }
  if (
    ts.isFunctionDeclaration(statement) &&
    statement.name &&
    exportedName(statement)
  ) {
    return [statement.name.text];
  }
  const clause =
    ts.isExportDeclaration(statement) && !statement.isTypeOnly
      ? statement.exportClause
      : undefined;
  return clause && ts.isNamedExports(clause)
    ? clause.elements
        .filter((element) => !element.isTypeOnly)
        .map((element) => element.name.text)
    : [];
}

function exportedStoryNames(sourceFile) {
  return sourceFile.statements
    .flatMap(statementExportNames)
    .filter((name) => !NON_STORY_EXPORTS.has(name));
}

function topLevelValues(sourceFile) {
  const values = new Map();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const init = declaration.initializer && unwrap(declaration.initializer);
      if (ts.isIdentifier(declaration.name) && init) {
        values.set(declaration.name.text, init);
      }
    }
  }
  return values;
}

function metaTitle(sourceFile) {
  const values = topLevelValues(sourceFile);
  const assignment = sourceFile.statements.find(
    (statement) => ts.isExportAssignment(statement) && !statement.isExportEquals
  );
  if (!assignment) {
    return undefined;
  }
  let meta = unwrap(assignment.expression);
  if (ts.isIdentifier(meta)) {
    meta = values.get(meta.text);
  }
  return meta && ts.isObjectLiteralExpression(meta)
    ? literalProperty(meta, META_TITLE)?.text
    : undefined;
}

export function storiesOfSource(fileName, text) {
  const sourceFile = parseSource(fileName, text);
  const title = metaTitle(sourceFile);
  return title === undefined
    ? []
    : exportedStoryNames(sourceFile).map((name) => ({
        id: `${title}::${name}`,
        title,
        name,
      }));
}

export function measureCounts(stories) {
  const titlesByLevel = new Map();
  const storiesByLevel = new Map();
  for (const { title } of stories) {
    const level = title.split("/")[0];
    if (!countedLevels.includes(level)) {
      continue;
    }
    titlesByLevel.set(
      level,
      (titlesByLevel.get(level) ?? new Set()).add(title)
    );
    storiesByLevel.set(level, (storiesByLevel.get(level) ?? 0) + 1);
  }
  return new Map(
    countedLevels.map((level) => [
      level,
      {
        entries: titlesByLevel.get(level)?.size ?? 0,
        stories: storiesByLevel.get(level) ?? 0,
      },
    ])
  );
}

function literalProperty(object, name) {
  for (const property of object.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name
    ) {
      return unwrap(property.initializer);
    }
  }
  return undefined;
}

function releasesList(sourceFile) {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const isReleases =
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === "RELEASES";
      const list =
        isReleases &&
        declaration.initializer &&
        unwrap(declaration.initializer);
      if (list && ts.isArrayLiteralExpression(list)) {
        return list;
      }
    }
  }
  return undefined;
}

function recordedContents(contents) {
  const recorded = new Map();
  if (!(contents && ts.isArrayLiteralExpression(contents))) {
    return recorded;
  }
  for (const item of contents.elements) {
    if (!ts.isObjectLiteralExpression(item)) {
      continue;
    }
    const level = literalProperty(item, "level");
    const entries = literalProperty(item, "entries");
    const stories = literalProperty(item, "stories");
    if (level && entries && stories) {
      recorded.set(level.text, {
        entries: Number(entries.text),
        stories: Number(stories.text),
      });
    }
  }
  return recorded;
}

function releaseEntry(element) {
  return {
    version: literalProperty(element, "version")?.text,
    formerly: literalProperty(element, "formerly")?.text,
    date: literalProperty(element, "date")?.text,
    recorded: recordedContents(literalProperty(element, "contents")),
  };
}

export function newestVersionHistoryEntry(text) {
  const first = releasesList(parseSource(versionHistoryPath, text))
    ?.elements[0];
  return first && ts.isObjectLiteralExpression(first)
    ? releaseEntry(first)
    : undefined;
}

export function checkVersionHistoryCounts({
  versionHistoryText,
  packageVersion,
  measured,
}) {
  const newest = newestVersionHistoryEntry(versionHistoryText);
  if (!newest) {
    return [`${versionHistoryPath} has no RELEASES list with a first entry`];
  }
  const errors = [];
  if (newest.version !== packageVersion) {
    errors.push(
      `the newest Version History entry is ${newest.version}, but ${packageJsonPath} is ${packageVersion}`
    );
  }
  for (const level of countedLevels) {
    const want = measured.get(level);
    const have = newest.recorded.get(level);
    if (!have) {
      errors.push(
        `Version History ${newest.version} records no counts for ${level} (measured ${want.entries} entries, ${want.stories} stories)`
      );
    } else if (have.entries !== want.entries || have.stories !== want.stories) {
      errors.push(
        `Version History ${newest.version} records ${level} as ${have.entries} entries and ${have.stories} stories; the stories measure ${want.entries} and ${want.stories}`
      );
    }
  }
  return errors;
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parseVersion(version) {
  const parts = SEMVER.exec(version ?? "");
  return parts ? parts.slice(1).map(Number) : undefined;
}

export function bumpBetween(base, head) {
  const from = parseVersion(base);
  const to = parseVersion(head);
  if (!(from && to)) {
    return null;
  }
  for (const [index, level] of [Bump.Major, Bump.Minor, Bump.Patch].entries()) {
    if (to[index] !== from[index]) {
      return to[index] > from[index] ? level : null;
    }
  }
  return Bump.None;
}

export function compareInventories(baseStories, headStories) {
  const baseIds = new Map(baseStories.map((story) => [story.id, story]));
  const headIds = new Map(headStories.map((story) => [story.id, story]));
  const baseTitles = new Set(baseStories.map((story) => story.title));
  const headTitles = new Set(headStories.map((story) => story.title));
  return {
    added: headStories.filter((story) => !baseIds.has(story.id)),
    removed: baseStories.filter((story) => !headIds.has(story.id)),
    addedEntries: [...headTitles].filter((title) => !baseTitles.has(title)),
    removedEntries: [...baseTitles].filter((title) => !headTitles.has(title)),
  };
}

const rootOf = (title) => title.split("/")[0];
const MAJOR_ROOT = "Surfaces";
const MINOR_ROOTS = new Set(["Surfaces", "Composites", "Patterns"]);

const isSurface = (title) => rootOf(title) === MAJOR_ROOT;

const pagePath = (title) => title.toLowerCase().split("/").slice(1);

function samePageIn(title, others) {
  const page = pagePath(title);
  return others.some((other) => {
    const candidate = pagePath(other);
    if (page.at(-1) === candidate.at(-1)) {
      return true;
    }
    const [shorter, longer] =
      page.length < candidate.length ? [page, candidate] : [candidate, page];
    return shorter.every((segment, index) => segment === longer[index]);
  });
}

export function requiredBump({
  added,
  removed,
  addedEntries = /** @type {string[]} */ ([]),
  removedEntries = /** @type {string[]} */ ([]),
}) {
  const addedSurfaces = addedEntries.filter(isSurface);
  const removedSurfaces = removedEntries.filter(isSurface);
  if (
    addedSurfaces.some((title) => !samePageIn(title, removedSurfaces)) ||
    removedSurfaces.some((title) => !samePageIn(title, addedSurfaces))
  ) {
    return Bump.Major;
  }
  if (
    [...added, ...removed].some((story) => MINOR_ROOTS.has(rootOf(story.title)))
  ) {
    return Bump.Minor;
  }
  return added.length + removed.length > 0 ? Bump.Patch : Bump.None;
}

export function checkReleaseBump({
  added,
  removed,
  addedEntries = /** @type {string[]} */ ([]),
  removedEntries = /** @type {string[]} */ ([]),
  baseVersion,
  renumberedBaseVersion = /** @type {string | undefined} */ (undefined),
  headVersion,
  newestEntryVersion,
}) {
  const errors = [];
  for (const story of added) {
    if (FROZEN_ROOT.test(story.title)) {
      errors.push(
        `story export \`${story.name}\` is new under the frozen root "${story.title}"; v1.0 takes no new, renamed or retitled stories (TAXONOMY.md, "Lifecycle": deprecated). Put it in the current root.`
      );
    }
  }
  const required = requiredBump({
    added,
    removed,
    addedEntries,
    removedEntries,
  });
  if (required === Bump.None) {
    return errors;
  }
  const actual = bumpBetween(renumberedBaseVersion ?? baseVersion, headVersion);
  const what = `${added.length} story id(s) added and ${removed.length} removed, renamed or retitled`;
  const onBase = renumberedBaseVersion
    ? `${baseVersion} on the base, renumbered ${renumberedBaseVersion}`
    : `${baseVersion} on the base`;
  if (actual === null || actual < required) {
    errors.push(
      `${what} against the merge base, which needs a ${BumpName[required]} bump of ${packageJsonPath} (${onBase}, ${headVersion} here) and its Version History entry (TAXONOMY.md, "Semver": major for a surface added or removed, minor for Composites, Patterns or a surface's states, patch for the rest)`
    );
  } else if (newestEntryVersion !== headVersion) {
    errors.push(
      `${what}, and ${packageJsonPath} is ${headVersion}, but the newest Version History entry is ${newestEntryVersion}`
    );
  }
  return errors;
}

function git(args, cwd = repoRoot) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

const BASE_ENV_VARS = [
  "STORYBOOK_RULES_BASE",
  "CI_DIFF_BASE_REF",
  "SOURCE_GATE_BASE_REF",
];
const DEFAULT_BASE = "origin/main";

export function resolveBase(env = process.env) {
  const candidates = [
    ...BASE_ENV_VARS.map((name) => env[name]).filter(Boolean),
    DEFAULT_BASE,
  ];
  for (const candidate of candidates) {
    try {
      return git(["merge-base", "HEAD", candidate]).trim();
    } catch {}
  }
  return undefined;
}

export function readAtRef(ref, relativePath, cwd = repoRoot) {
  try {
    return git(["show", `${ref}:${relativePath}`], cwd);
  } catch {
    return undefined;
  }
}

export function filesAtRef(ref, dir, cwd = repoRoot) {
  try {
    return git(["ls-tree", "--name-only", `${ref}:${dir}`], cwd)
      .split("\n")
      .filter(Boolean)
      .map((name) => `${dir}/${name}`);
  } catch {
    return [];
  }
}

const storybookMainRelativePath = "apps/storybook/.storybook/main.ts";
const GIT_BATCH_HEADER = /^[0-9a-f]+ blob (\d+)$/;

function readManyAtRef(ref, paths, root) {
  if (paths.length === 0) {
    return [];
  }
  const output = execFileSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: paths.map((file) => `${ref}:${file}\n`).join(""),
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ["pipe", "pipe", "ignore"],
  });
  const texts = [];
  let offset = 0;
  for (const _file of paths) {
    const lineEnd = output.indexOf(10, offset);
    const header = GIT_BATCH_HEADER.exec(
      output.toString("utf8", offset, lineEnd)
    );
    if (!header) {
      texts.push(undefined);
      offset = lineEnd + 1;
      continue;
    }
    const size = Number(header[1]);
    texts.push(output.toString("utf8", lineEnd + 1, lineEnd + 1 + size));
    offset = lineEnd + 1 + size + 1;
  }
  return texts;
}

function storiesOfFiles(files, texts) {
  return files.flatMap((file, index) =>
    texts[index] === undefined ? [] : storiesOfSource(file, texts[index])
  );
}

export function inventoryAtRef(ref, root = repoRoot) {
  const mainText = readAtRef(ref, storybookMainRelativePath, root);
  if (mainText === undefined) {
    return [];
  }
  const collects = storyGlobMatcher(storyConfigPatternsFromText(mainText));
  const files = git(["ls-tree", "-r", "--name-only", ref], root)
    .split("\n")
    .filter((file) => file && collects(file));
  return storiesOfFiles(files, readManyAtRef(ref, files, root));
}

export function inventoryOfWorkingTree(root = repoRoot) {
  const collects = storyGlobMatcher(
    storyConfigPatternsFromText(
      readFileSync(path.join(root, storybookMainRelativePath), "utf8")
    )
  );
  const files = git(
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    root
  )
    .split("\n")
    .filter((file) => file && collects(file));
  const texts = files.map((file) => {
    try {
      return readFileSync(path.join(root, file), "utf8");
    } catch {
      return undefined;
    }
  });
  return storiesOfFiles(files, texts);
}

export function checkReleaseAgainstBase({
  base,
  versionHistoryText,
  packageVersion,
  root = repoRoot,
}) {
  const { added, removed, addedEntries, removedEntries } = compareInventories(
    inventoryAtRef(base, root),
    inventoryOfWorkingTree(root)
  );
  const baseVersion = JSON.parse(
    readAtRef(base, packageJsonPath, root) ?? "{}"
  ).version;
  return checkReleaseBump({
    added,
    removed,
    addedEntries,
    removedEntries,
    baseVersion,
    renumberedBaseVersion: renumberedVersion({
      baseVersion,
      baseVersionHistoryText: readAtRef(base, versionHistoryPath, root),
      versionHistoryText,
    }),
    headVersion: packageVersion,
    newestEntryVersion: newestVersionHistoryEntry(versionHistoryText)?.version,
  });
}

function versionHistoryEntries(text) {
  return (releasesList(parseSource(versionHistoryPath, text))?.elements ?? [])
    .filter((element) => ts.isObjectLiteralExpression(element))
    .map(releaseEntry);
}

function sameRecordedContents(left, right) {
  return (
    left.size === right.size &&
    [...left].every(([level, counts]) => {
      const other = right.get(level);
      return (
        other?.entries === counts.entries && other.stories === counts.stories
      );
    })
  );
}

export function renumberedVersion({
  baseVersion,
  baseVersionHistoryText,
  versionHistoryText,
}) {
  if (!(baseVersion && baseVersionHistoryText)) {
    return undefined;
  }
  const baseEntry = versionHistoryEntries(baseVersionHistoryText).find(
    (entry) => entry.version === baseVersion
  );
  const renumbered = versionHistoryEntries(versionHistoryText).find(
    (entry) => entry.formerly === baseVersion
  );
  return baseEntry &&
    renumbered &&
    renumbered.date === baseEntry.date &&
    sameRecordedContents(renumbered.recorded, baseEntry.recorded)
    ? renumbered.version
    : undefined;
}
