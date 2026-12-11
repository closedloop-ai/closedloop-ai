import { tsImport } from "tsx/esm/api";
import ts from "typescript6";

const { createWorkingTreeSource, scanFlagKeys, WEB_FLAG_SOURCE_ROOTS } =
  await tsImport(
    "../../../scripts/lint/posthog-flag-registration-scan.ts",
    import.meta.url
  );

const COMMENT_DELIMITERS = /^\/\/\s*|^\/\*+\s*|\s*\*+\/$/g;
const PREVIEW_REASON = /^Preview:\s*`?([\w.:-]+)`?\s+is off in production\b/;

function commentTexts(sourceFile) {
  const { text } = sourceFile;
  const positions = [
    ...sourceFile.statements.map((statement) => statement.pos),
    sourceFile.endOfFileToken.pos,
  ];
  return positions.flatMap((position) =>
    (ts.getLeadingCommentRanges(text, position) ?? []).map((range) => ({
      text: text.slice(range.pos, range.end),
      pos: range.pos,
    }))
  );
}

/**
 * Every `Preview: <flag key> is off in production` comment between a story
 * file's top-level statements, as `{ key, line }`.
 */
export function previewReasons(sourceFile) {
  const reasons = [];
  for (const { text, pos } of commentTexts(sourceFile)) {
    const body = text.replace(COMMENT_DELIMITERS, "").trim();
    const key = PREVIEW_REASON.exec(body)?.[1];
    if (key !== undefined) {
      reasons.push({
        key,
        line: sourceFile.getLineAndCharacterOfPosition(pos).line + 1,
      });
    }
  }
  return reasons;
}

const realTreeKeys = new Map();

export function definedFlagKeys(root, createSource) {
  if (createSource !== undefined) {
    return flagKeysOf(createSource(root, WEB_FLAG_SOURCE_ROOTS));
  }
  let keys = realTreeKeys.get(root);
  if (keys === undefined) {
    keys = flagKeysOf(createWorkingTreeSource(root, WEB_FLAG_SOURCE_ROOTS));
    realTreeKeys.set(root, keys);
  }
  return new Set(keys);
}

function flagKeysOf(source) {
  const { declarations } = scanFlagKeys(source);
  return new Set(declarations.map((declaration) => declaration.key));
}
