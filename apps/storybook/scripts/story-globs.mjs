import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";

export const storybookDir = path.join(import.meta.dirname, "..", ".storybook");
export const storybookMainPath = path.join(storybookDir, "main.ts");

const braceGroupSuffixRegex = /@\(([^)]+)\)$/;
const plainExtensionSuffixRegex = /\.([A-Za-z0-9]+)$/;
const globMetaCharacterRegex = /[*?[\]{}@]/;
const regexSpecialCharacterRegex = /[.+^${}()|[\]\\]/g;
const singleStarRegex = /\*/g;
const questionMarkRegex = /\?/g;
const storyInfix = ".stories.";

export function storyGlobs(mainPath = storybookMainPath) {
  const globs = [];

  for (const pattern of storyConfigPatterns(mainPath)) {
    const absolute = path.resolve(path.dirname(mainPath), pattern);
    if (!path.basename(absolute).includes(storyInfix)) {
      continue;
    }
    globs.push({
      dirSegments: path.dirname(absolute).split(path.sep),
      extensions: globExtensions(absolute, mainPath),
    });
  }

  if (globs.length === 0) {
    throw new Error(
      `no \`*${storyInfix}*\` glob found in the \`stories\` array of ${mainPath} — the story collectors have nothing to derive their extension set from`
    );
  }

  return globs;
}

export function storyFileExtensions(mainPath = storybookMainPath) {
  const extensions = new Set();
  for (const glob of storyGlobs(mainPath)) {
    for (const extension of glob.extensions) {
      extensions.add(extension);
    }
  }
  return [...extensions].sort();
}

export function storyExtensionsForDirectory(
  dirPath,
  mainPath = storybookMainPath
) {
  const dirSegments = path.resolve(dirPath).split(path.sep);
  const extensions = new Set();

  for (const glob of storyGlobs(mainPath)) {
    if (globCanIndexUnder(dirSegments, glob.dirSegments)) {
      for (const extension of glob.extensions) {
        extensions.add(extension);
      }
    }
  }

  if (extensions.size === 0) {
    throw new Error(
      `${dirSegments.join(path.sep)} is under no story glob in ${mainPath} — Storybook indexes nothing there, so collecting stories from it would catalog stories that never render`
    );
  }

  return [...extensions].sort();
}

export function storyFileSuffixPattern(extensions) {
  if (extensions.length === 0) {
    throw new Error(
      "refusing to build a story-file pattern from an empty extension set — it would match nothing and report a clean run"
    );
  }
  return new RegExp(`\\.stories\\.(?:${extensions.join("|")})$`);
}

export function storyConfigPatterns(mainPath = storybookMainPath) {
  return storyConfigPatternsFromText(readFileSync(mainPath, "utf8"), mainPath);
}

export function storyConfigPatternsFromText(
  text,
  mainPath = storybookMainPath
) {
  const source = ts.createSourceFile(
    mainPath,
    text,
    ts.ScriptTarget.Latest,
    true
  );
  const patterns = [];

  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "stories" &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const element of node.initializer.elements) {
        patterns.push(storyEntryPath(element, mainPath));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return patterns;
}

function storyEntryPath(element, mainPath) {
  if (ts.isStringLiteral(element)) {
    return element.text;
  }
  if (ts.isObjectLiteralExpression(element)) {
    const read = (key) => {
      for (const property of element.properties) {
        if (
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === key &&
          ts.isStringLiteral(property.initializer)
        ) {
          return property.initializer.text;
        }
      }
      return "";
    };
    return path.posix.join(read("directory"), read("files"));
  }
  throw new Error(
    `cannot resolve a story root from \`stories\` entry \`${element.getText()}\` ` +
      `in ${mainPath} — the sweep's glob parity cannot be verified`
  );
}

function globExtensions(absolutePattern, mainPath) {
  const braceMatch = braceGroupSuffixRegex.exec(absolutePattern);
  if (braceMatch) {
    return braceMatch[1].split("|");
  }

  const plainMatch = plainExtensionSuffixRegex.exec(absolutePattern);
  if (plainMatch) {
    return [plainMatch[1]];
  }

  throw new Error(
    `story glob \`${absolutePattern}\` in ${mainPath} ends in no extension — the story collectors cannot tell what it indexes`
  );
}

function segmentMatches(patternSegment, segment) {
  if (!globMetaCharacterRegex.test(patternSegment)) {
    return patternSegment === segment;
  }
  const source = patternSegment
    .replace(regexSpecialCharacterRegex, "\\$&")
    .replace(singleStarRegex, "[^/]*")
    .replace(questionMarkRegex, ".");
  return new RegExp(`^${source}$`).test(segment);
}

function globCanIndexUnder(dirSegments, patternSegments) {
  if (dirSegments.length === 0) {
    return true;
  }
  if (patternSegments.length === 0) {
    return false;
  }

  const [patternSegment, ...restPattern] = patternSegments;
  if (patternSegment === "**") {
    return (
      globCanIndexUnder(dirSegments, restPattern) ||
      globCanIndexUnder(dirSegments.slice(1), patternSegments)
    );
  }

  return (
    segmentMatches(patternSegment, dirSegments[0]) &&
    globCanIndexUnder(dirSegments.slice(1), restPattern)
  );
}

const storyDoubleStarSlash = "**/";
const storyExtglobOpen = "@(";

function globToRegExp(pattern) {
  let source = "";
  let index = 0;
  while (index < pattern.length) {
    if (pattern.startsWith(storyDoubleStarSlash, index)) {
      source += "(?:.*/)?";
      index += storyDoubleStarSlash.length;
    } else if (pattern.startsWith("**", index)) {
      source += ".*";
      index += 2;
    } else if (pattern.startsWith(storyExtglobOpen, index)) {
      source += "(?:";
      index += storyExtglobOpen.length;
    } else {
      const character = pattern[index];
      if (character === "*") {
        source += "[^/]*";
      } else if (character === "?") {
        source += "[^/]";
      } else if (character === ")" || character === "|") {
        source += character;
      } else {
        source += character.replace(regexSpecialCharacterRegex, "\\$&");
      }
      index += 1;
    }
  }
  return new RegExp(`^${source}$`);
}

export function storyGlobMatcher(
  patterns,
  configDir = "apps/storybook/.storybook"
) {
  const expressions = patterns
    .filter((pattern) => path.posix.basename(pattern).includes(storyInfix))
    .map((pattern) =>
      globToRegExp(path.posix.normalize(path.posix.join(configDir, pattern)))
    );
  return (repoRelativePath) =>
    expressions.some((expression) => expression.test(repoRelativePath));
}
