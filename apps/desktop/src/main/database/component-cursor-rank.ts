import { COMPONENT_CURSOR_RANK_FLOOR } from "../../shared/component-cursor-rank-floor.js";
import { readZoneLessAsUtc, toCanonicalIso, validIso } from "./db-helpers.js";
import {
  canonicalRankingKeySql,
  isCanonicalUtcTimestamp,
} from "./session-timestamp-form.js";

const HOUR_24_RE = /^\d{4}-\d{2}-\d{2}T24:/;

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

const SQLITE_T_FORM_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;

export function componentCursorCanonicalRankSql(col: string): string {
  return `COALESCE(${canonicalRankingKeySql(col)}, '${COMPONENT_CURSOR_RANK_FLOOR}')`;
}

export function componentCursorRank(stored: string | null): string {
  if (stored === null || HOUR_24_RE.test(stored)) {
    return COMPONENT_CURSOR_RANK_FLOOR;
  }
  if (isCanonicalUtcTimestamp(stored)) {
    return validIso(stored) === null ? COMPONENT_CURSOR_RANK_FLOOR : stored;
  }
  if (!(SQLITE_T_FORM_RE.test(stored) || DATE_ONLY_RE.test(stored))) {
    return COMPONENT_CURSOR_RANK_FLOOR;
  }
  const readable = readZoneLessAsUtc(stored);
  return validIso(readable) === null
    ? COMPONENT_CURSOR_RANK_FLOOR
    : toCanonicalIso(readable);
}

export function isUnreadableComponentCursorValue(
  stored: string | null
): boolean {
  return (
    stored !== null &&
    componentCursorRank(stored) === COMPONENT_CURSOR_RANK_FLOOR
  );
}
