import { randomUUID } from "node:crypto";
import { log } from "@repo/observability/log";
import type { IOptions } from "sanitize-html";
import sanitizeHtml from "sanitize-html";

const SANITIZE_OPTIONS: IOptions = {
  allowedTags: [
    "p",
    "br",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "strong",
    "em",
    "del",
    "code",
    "pre",
    "blockquote",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "a",
    "img",
    "hr",
    "details",
    "summary",
    "kbd",
    "sub",
    "sup",
  ],
  allowedAttributes: {
    a: ["href", "title"],
    img: ["src", "alt", "title"],
    code: ["class"],
    pre: ["class"],
  },
  allowedSchemesByTag: {
    a: ["http", "https", "mailto"],
    img: ["http", "https"],
  },
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
};

const ALLOWED_TAGS_SET = new Set(
  Array.isArray(SANITIZE_OPTIONS.allowedTags)
    ? SANITIZE_OPTIONS.allowedTags
    : []
);

const CODE_BLOCK_PATTERN = /(`{3,}|~{3,})[^\n]*\n[\s\S]*?\1/g;

const INLINE_CODE_PATTERN = /``(?!`)(.+?)``|`(?!`)([^`\n]+)`/g;

const INDENTED_CODE_PATTERN =
  /(?:^|\n\n)((?:(?: {4}|\t)[^\n]*\n?)+)(?=\n\n|$)/g;

const AUTOLINK_PATTERN =
  /<(https?:\/\/[^\s>]+|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>/g;

const ANGLE_PLACEHOLDER_PATTERN = /<([A-Z0-9]+(?:[_:.][A-Z0-9_.:-]+)+)>/g;

const SELF_CLOSING_COMPONENT_PATTERN =
  /<([A-Z](?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*(?:\.[A-Z](?=[A-Za-z0-9]*[a-z])[A-Za-z0-9]*)*\s*\/)>/g;

const HTML_COMMENT_PATTERN = /<!--[\s\S]*?-->/g;

const BARE_LT_NOT_TAG = /<(?![a-zA-Z/!])/g;
const MID_WORD_LT_PATTERN = /(?<=\w)<(?=[a-z])(?=[^>]*(?:<|$))/gm;

const ARROW_OPERATOR_PATTERN = /=>/g;
const SPACED_GT_OPERATOR_PATTERN = /(?<=\S)\s>\s(?=\S)/g;

const AMP_OR_HTML_TAG = /<[^>]*>|&/g;

const ENTITY_CANDIDATE_PATTERN = /^&#?[a-zA-Z0-9]{0,32};?/;
const ENTITY_CANDIDATE_MAX_LENGTH = 34;

const ENTITY_PROBE_OPTIONS: IOptions = {
  allowedTags: [],
  allowedAttributes: {},
};

const ENTITY_ORACLE_CACHE_LIMIT = 512;
const entityOracleCache = new Map<string, boolean>();

const BLOCKQUOTE_PREFIX_PATTERN = /^(?:>\s?)+/gm;

export function sanitizeDocumentContent(
  content: string | null
): SanitizeResult {
  if (!content) {
    return { content, stripped: [] };
  }

  const placeholderMap = new Map<string, string>();
  const placeholderPrefix = `__SANITIZE_${randomUUID().replaceAll("-", "")}_`;
  let placeholderIndex = 0;

  function placeholder(tag: PlaceholderTag, match: string): string {
    const key = `${placeholderPrefix}${tag}_${placeholderIndex}__`;
    placeholderMap.set(key, match);
    placeholderIndex++;
    return key;
  }

  let placeholderContent = content.replaceAll(CODE_BLOCK_PATTERN, (match) =>
    placeholder(PLACEHOLDER_TAG.Code, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    INLINE_CODE_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.InlineCode, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    INDENTED_CODE_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Indent, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    AUTOLINK_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Autolink, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    ANGLE_PLACEHOLDER_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.AngleBracket, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    SELF_CLOSING_COMPONENT_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Component, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    HTML_COMMENT_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Comment, match)
  );

  placeholderContent = placeholderContent.replaceAll(BARE_LT_NOT_TAG, (match) =>
    placeholder(PLACEHOLDER_TAG.LessThan, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    MID_WORD_LT_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.LessThan, match)
  );

  const ampKey = `${placeholderPrefix}AMP__`;
  placeholderContent = placeholderContent.replaceAll(
    AMP_OR_HTML_TAG,
    (match, offset: number, whole: string) =>
      shouldProtectAmpersand(match, offset, whole) ? ampKey : match
  );

  placeholderContent = placeholderContent.replaceAll(
    ARROW_OPERATOR_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Arrow, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    SPACED_GT_OPERATOR_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.GreaterThan, match)
  );

  placeholderContent = placeholderContent.replaceAll(
    BLOCKQUOTE_PREFIX_PATTERN,
    (match) => placeholder(PLACEHOLDER_TAG.Quote, match)
  );

  const sanitized = sanitizeHtml(placeholderContent, SANITIZE_OPTIONS);

  const restored = restorePlaceholders(
    restoreBareAmpersands(sanitized, ampKey),
    placeholderMap,
    placeholderPrefix
  );

  const stripped = buildStrippedList(placeholderContent, sanitized);

  return { content: restored, stripped };
}

export function sanitizeAndLog(
  content: string | null,
  documentId: string
): string | null {
  try {
    const result = sanitizeDocumentContent(content);

    if (result.stripped.length > 0) {
      log.warn("document.content.sanitized", {
        documentId,
        strippedCount: result.stripped.length,
        stripped: result.stripped,
      });
    }

    return result.content;
  } catch (error) {
    log.error("document.content.sanitize.failed", { documentId, error });
    return content;
  }
}

function buildStrippedList(original: string, sanitized: string): string[] {
  if (original === sanitized) {
    return [];
  }

  const stripped: string[] = [];
  const sanitizedTagCounts = countTagSignatures(sanitized);

  for (const tag of extractOpeningTags(original)) {
    if (!ALLOWED_TAGS_SET.has(tag.tagName)) {
      stripped.push(tag.fullTag);
      continue;
    }

    const count = sanitizedTagCounts.get(tag.signature) ?? 0;
    if (count > 0) {
      sanitizedTagCounts.set(tag.signature, count - 1);
      continue;
    }

    stripped.push(tag.fullTag);
  }

  if (stripped.length === 0) {
    stripped.push("[sanitized content]");
  }

  return stripped;
}

export type SanitizeResult = { content: string | null; stripped: string[] };

type ParsedTag = {
  fullTag: string;
  tagName: string;
  signature: string;
};

const OPENING_TAG_PATTERN = /<([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*?)?\s*\/?>/g;
const ATTRIBUTE_PATTERN =
  /([^\s"'=<>`/]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function extractOpeningTags(html: string): ParsedTag[] {
  const tags: ParsedTag[] = [];

  for (const match of html.matchAll(OPENING_TAG_PATTERN)) {
    const fullTag = match[0];
    const tagName = match[1]?.toLowerCase() ?? "";
    const attributeSource = match[2] ?? "";
    const attributes = Array.from(attributeSource.matchAll(ATTRIBUTE_PATTERN))
      .map((attributeMatch) => {
        const name = attributeMatch[1]?.toLowerCase() ?? "";
        const rawValue =
          attributeMatch[2] ?? attributeMatch[3] ?? attributeMatch[4] ?? "";
        return [name, rawValue] as const;
      })
      .sort(([leftName, leftValue], [rightName, rightValue]) => {
        if (leftName === rightName) {
          return leftValue.localeCompare(rightValue);
        }
        return leftName.localeCompare(rightName);
      });

    const signature = `${tagName}|${attributes
      .map(([name, value]) => `${name}=${value}`)
      .join("|")}`;

    tags.push({ fullTag, tagName, signature });
  }

  return tags;
}

function countTagSignatures(html: string): Map<string, number> {
  const counts = new Map<string, number>();

  for (const tag of extractOpeningTags(html)) {
    counts.set(tag.signature, (counts.get(tag.signature) ?? 0) + 1);
  }

  return counts;
}

function shouldProtectAmpersand(
  match: string,
  offset: number,
  whole: string
): boolean {
  if (match !== "&") {
    return false;
  }
  return !startsEntityReference(
    whole.slice(offset, offset + ENTITY_CANDIDATE_MAX_LENGTH)
  );
}

function startsEntityReference(window: string): boolean {
  const candidate = ENTITY_CANDIDATE_PATTERN.exec(window)?.[0];
  if (candidate === undefined) {
    return false;
  }

  const cached = entityOracleCache.get(candidate);
  if (cached !== undefined) {
    return cached;
  }

  const isReference =
    sanitizeHtml(candidate, ENTITY_PROBE_OPTIONS) !==
    `&amp;${candidate.slice(1)}`;

  if (entityOracleCache.size >= ENTITY_ORACLE_CACHE_LIMIT) {
    entityOracleCache.clear();
  }
  entityOracleCache.set(candidate, isReference);
  return isReference;
}

function restoreBareAmpersands(sanitized: string, ampKey: string): string {
  if (!sanitized.includes(ampKey)) {
    return sanitized;
  }

  return sanitized.replaceAll(ampKey, (_key, offset: number) => {
    const following = sanitized.slice(
      offset + ampKey.length,
      offset + ampKey.length + ENTITY_CANDIDATE_MAX_LENGTH
    );
    return startsEntityReference(`&${following}`) ? "&amp;" : "&";
  });
}

const PLACEHOLDER_TAG = {
  Code: "CODE",
  InlineCode: "ICODE",
  Indent: "INDENT",
  Autolink: "ALINK",
  AngleBracket: "ABRKT",
  Component: "COMPONENT",
  Comment: "COMMENT",
  LessThan: "LT",
  Arrow: "ARROW",
  GreaterThan: "GT",
  Quote: "QUOTE",
} as const;

type PlaceholderTag = (typeof PLACEHOLDER_TAG)[keyof typeof PLACEHOLDER_TAG];

const PLACEHOLDER_KEY_TAIL_SOURCE = String.raw`(?:${Object.values(
  PLACEHOLDER_TAG
).join("|")})_\d+__`;

function restorePlaceholders(
  sanitized: string,
  placeholderMap: ReadonlyMap<string, string>,
  placeholderPrefix: string
): string {
  if (placeholderMap.size === 0) {
    return sanitized;
  }

  const keyPattern = new RegExp(
    `${placeholderPrefix}${PLACEHOLDER_KEY_TAIL_SOURCE}`,
    "g"
  );

  const resolve = (text: string): string =>
    text.replaceAll(keyPattern, (key) => {
      const original = placeholderMap.get(key);
      return original === undefined ? key : resolve(original);
    });

  return resolve(sanitized);
}
