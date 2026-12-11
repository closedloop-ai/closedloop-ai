/**
 * ISS-14805: Storybook story ids derived from a CSF `*.stories.tsx` source
 * text, so a session that writes a story file (and a branch whose patches add
 * one) can reference the story the same way it references an ISS, PRD or
 * branch (Marisol Ashgrove, 2026-11-26: "We should be extracting these just like
 * a link to an ISS or PRD or branch").
 *
 * `sanitize`, `storyNameFromExport` and `toId` reproduce Storybook's own CSF
 * helpers as pinned in this repo (`storybook@10.6.4`,
 * `dist/_browser-chunks/chunk-NULBREPZ.js`: `toStartCaseStr`, `sanitize`,
 * `sanitizeSafe`, `toId`), where a story's id is
 * `toId(meta.id ?? meta.title, storyNameFromExport(exportName))`.
 *
 * Pure and dependency-free: no Zod, no I/O.
 */

const STORYBOOK_SANITIZE_CHARS =
  /[ ’–—―′¿'`~!@#$%^&*()_|+\-=?;:'",.<>{}[\]\\/]/gi;
const DASH_RUNS = /-+/g;
const LEADING_DASHES = /^-+/;
const TRAILING_DASHES = /-+$/;
const UNDERSCORES = /_/g;
const DASHES = /-/g;
const DOTS = /\./g;
const UPPER_BEFORE_LOWER = /([^\n])([A-Z])([a-z])/g;
const LOWER_BEFORE_UPPER = /([a-z])([A-Z])/g;
const LETTER_BEFORE_DIGIT = /([a-z])([0-9])/gi;
const DIGIT_BEFORE_LETTER = /([0-9])([a-z])/gi;
const WORD_START = /(\s|^)(\w)/g;
const SPACE_RUNS = / +/g;
// The id shape `storybookStoryIdSchema` accepts. Storybook's `sanitize` keeps
// non-ASCII letters, which that schema rejects, so such an id is not derived.
const DERIVABLE_STORY_ID =
  /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/;

const EXPORT_DEFAULT_IDENTIFIER =
  /^\s*export\s+default\s+([A-Za-z_$][\w$]*)\s*;?\s*$/m;
const EXPORT_DEFAULT_OBJECT = /^\s*export\s+default\s+\{/m;
const NAMED_EXPORT =
  /^export\s+(?:const|let|var|function)\s+([A-Za-z_$][\w$]*)/gm;
const WHITESPACE = /\s/;
const META_KEY = /^([A-Za-z_$][\w$]*|"[^"]*"|'[^']*')\s*:/;
const PLAIN_STRING_LITERAL = /^(["'])((?:(?!\1)[^\\\n])*)\1|^`([^`$\\]*)`/;

/** Storybook's `sanitize` (csf-utils). */
export function sanitizeStorybookIdPart(value: string): string {
  return value
    .toLowerCase()
    .replace(STORYBOOK_SANITIZE_CHARS, "-")
    .replace(DASH_RUNS, "-")
    .replace(LEADING_DASHES, "")
    .replace(TRAILING_DASHES, "");
}

/** Storybook's `storyNameFromExport` (`toStartCaseStr`). */
export function storybookStoryNameFromExport(exportName: string): string {
  return exportName
    .replace(UNDERSCORES, " ")
    .replace(DASHES, " ")
    .replace(DOTS, " ")
    .replace(UPPER_BEFORE_LOWER, (_m, a, b, c) => `${a} ${b}${c}`)
    .replace(LOWER_BEFORE_UPPER, (_m, a, b) => `${a} ${b}`)
    .replace(LETTER_BEFORE_DIGIT, (_m, a, b) => `${a} ${b}`)
    .replace(DIGIT_BEFORE_LETTER, (_m, a, b) => `${a} ${b}`)
    .replace(WORD_START, (_m, a, b) => `${a}${b.toUpperCase()}`)
    .replace(SPACE_RUNS, " ")
    .trim();
}

/**
 * Storybook's `toId(kind, name)`, or null where Storybook's `sanitizeSafe`
 * would throw (a part with no alphanumeric character) or the id falls outside
 * the shape `storybookStoryIdSchema` accepts.
 */
export function storybookStoryIdFromParts(
  kind: string,
  storyName: string
): string | null {
  const kindPart = sanitizeStorybookIdPart(kind);
  const namePart = sanitizeStorybookIdPart(storyName);
  if (kindPart === "" || namePart === "") {
    return null;
  }
  const id = `${kindPart}--${namePart}`;
  return DERIVABLE_STORY_ID.test(id) ? id : null;
}

/**
 * The story ids a CSF source text declares, in export order. Empty when they
 * are not derivable from the text alone: no default-export meta object
 * literal, a `title`/`id` that is not a plain string literal (Storybook would
 * then auto-title from the file path, which the text does not carry), or an
 * `includeStories`/`excludeStories` filter.
 */
export function storybookStoryIdsFromCsfSource(source: string): string[] {
  const meta = findDefaultExportMeta(source);
  if (meta === null) {
    return [];
  }
  const keys = topLevelObjectKeys(meta.body);
  if (keys.has("includeStories") || keys.has("excludeStories")) {
    return [];
  }
  const kind = metaKind(keys);
  if (kind === null) {
    return [];
  }
  const ids: string[] = [];
  for (const match of blankStringsAndComments(source).matchAll(NAMED_EXPORT)) {
    const exportName = match[1];
    if (exportName === meta.binding || exportName === "__namedExportsOrder") {
      continue;
    }
    const id = storybookStoryIdFromParts(
      kind,
      storybookStoryNameFromExport(exportName)
    );
    if (id !== null && !ids.includes(id)) {
      ids.push(id);
    }
  }
  return ids;
}

type MetaObject = { binding: string | null; body: string };
type MetaValue = { literal: string | null };

function metaKind(keys: ReadonlyMap<string, MetaValue>): string | null {
  const id = keys.get("id");
  if (id !== undefined) {
    return id.literal;
  }
  return keys.get("title")?.literal ?? null;
}

function findDefaultExportMeta(source: string): MetaObject | null {
  const inline = EXPORT_DEFAULT_OBJECT.exec(source);
  if (inline) {
    const open = source.indexOf("{", inline.index);
    const body = balancedObjectBody(source, open);
    return body === null ? null : { binding: null, body };
  }
  const named = EXPORT_DEFAULT_IDENTIFIER.exec(source);
  if (!named) {
    return null;
  }
  const binding = named[1];
  const declaration = new RegExp(
    String.raw`^(?:export\s+)?(?:const|let|var)\s+${escapeRegExp(binding)}\b[^=\n]*=\s*\{`,
    "m"
  ).exec(source);
  if (!declaration) {
    return null;
  }
  const open = declaration.index + declaration[0].length - 1;
  const body = balancedObjectBody(source, open);
  return body === null ? null : { binding, body };
}

/** The text between the `{` at `open` and its matching `}`, skipping strings and comments. */
function balancedObjectBody(source: string, open: number): string | null {
  let depth = 0;
  let index = open;
  while (index < source.length) {
    const skipped = skipStringOrComment(source, index);
    if (skipped === null) {
      return null;
    }
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    const char = source[index];
    if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) {
        return source.slice(open + 1, index);
      }
    }
    index++;
  }
  return null;
}

/**
 * The index just past a string or comment starting at `index`, `index` itself
 * when none starts there, or null when one never closes.
 */
function skipStringOrComment(source: string, index: number): number | null {
  const char = source[index];
  if (char === '"' || char === "'" || char === "`") {
    return skipQuoted(source, index, char);
  }
  if (char === "/" && source[index + 1] === "/") {
    const end = source.indexOf("\n", index);
    return end === -1 ? source.length : end;
  }
  if (char === "/" && source[index + 1] === "*") {
    const end = source.indexOf("*/", index + 2);
    return end === -1 ? null : end + 2;
  }
  return index;
}

function skipQuoted(
  source: string,
  start: number,
  quote: string
): number | null {
  let index = start + 1;
  while (index < source.length) {
    const char = source[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === quote) {
      return index + 1;
    }
    index++;
  }
  return null;
}

/**
 * The keys of an object literal body at its own top level, each with its
 * value when that value is a plain string literal (no interpolation, no
 * escapes) and null otherwise. A spread makes every key unknowable, so it
 * yields the `id` key with no literal, which blocks derivation.
 */
function topLevelObjectKeys(body: string): Map<string, MetaValue> {
  const keys = new Map<string, MetaValue>();
  let depth = 0;
  let index = 0;
  let atEntryStart = true;
  while (index < body.length) {
    const skipped = skipStringOrComment(body, index);
    if (skipped === null) {
      break;
    }
    if (
      depth === 0 &&
      atEntryStart &&
      (skipped === index || QUOTE_CHARS.has(body[index]))
    ) {
      const consumed = readEntry(body, index, keys);
      if (consumed > index) {
        index = consumed;
        atEntryStart = false;
        continue;
      }
    }
    if (skipped !== index) {
      index = skipped;
      continue;
    }
    const step = scanStep(body[index], depth, atEntryStart);
    depth = step.depth;
    atEntryStart = step.atEntryStart;
    index++;
  }
  return keys;
}

const OPENERS = new Set(["{", "[", "("]);
const CLOSERS = new Set(["}", "]", ")"]);

function scanStep(
  char: string,
  depth: number,
  atEntryStart: boolean
): { depth: number; atEntryStart: boolean } {
  if (OPENERS.has(char)) {
    return { depth: depth + 1, atEntryStart };
  }
  if (CLOSERS.has(char)) {
    return { depth: depth - 1, atEntryStart };
  }
  if (char === "," && depth === 0) {
    return { depth, atEntryStart: true };
  }
  return { depth, atEntryStart: atEntryStart && WHITESPACE.test(char) };
}

/** Read one `key: value` or spread entry at `index`; returns the index after the key. */
function readEntry(
  body: string,
  index: number,
  keys: Map<string, MetaValue>
): number {
  if (body.startsWith("...", index)) {
    keys.set("id", { literal: null });
    return index + 3;
  }
  const keyMatch = META_KEY.exec(body.slice(index));
  if (!keyMatch) {
    return index;
  }
  const rawKey = keyMatch[1];
  // Not `key`: the date-revival guard indexes contract-root locals by name, and
  // a local `key` is reached from route payloads (endpoint-date-revival-covered).
  const metaKey =
    rawKey.startsWith('"') || rawKey.startsWith("'")
      ? rawKey.slice(1, -1)
      : rawKey;
  const afterKey = index + keyMatch[0].length;
  const valueText = body.slice(afterKey).trimStart();
  const literalMatch = PLAIN_STRING_LITERAL.exec(valueText);
  const literal = literalMatch ? (literalMatch[2] ?? literalMatch[3]) : null;
  const isWholeValue =
    literalMatch !== null &&
    isValueEnd(valueText.slice(literalMatch[0].length));
  keys.set(metaKey, { literal: isWholeValue ? literal : null });
  return afterKey;
}

const VALUE_END = /^\s*(?:,|$|\/\/|\/\*)/;

function isValueEnd(rest: string): boolean {
  return VALUE_END.test(rest);
}

function escapeRegExp(value: string): string {
  return value.replace(REGEXP_SPECIAL_CHARS, String.raw`\$&`);
}

const REGEXP_SPECIAL_CHARS = /[.*+?^${}()|[\]\\]/g;

const QUOTE_CHARS = new Set(['"', "'"]);

/**
 * `source` with every string and comment replaced by spaces (newlines kept),
 * so an `export const` inside one is not read as a story export. An
 * unterminated string or comment blanks the rest of the text.
 */
function blankStringsAndComments(source: string): string {
  let blanked = "";
  let index = 0;
  while (index < source.length) {
    const skipped = skipStringOrComment(source, index) ?? source.length;
    if (skipped === index) {
      blanked += source[index];
      index++;
      continue;
    }
    blanked += source.slice(index, skipped).replace(NON_NEWLINE, " ");
    index = skipped;
  }
  return blanked;
}

const NON_NEWLINE = /[^\n]/g;
