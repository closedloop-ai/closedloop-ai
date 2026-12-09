export const PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS: readonly string[];
export const PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS: readonly string[];
export const PREVIEW_SKIP_OPT_OUT_MARKER: "preview-skip: no";

export function isPreviewSkippableConcurrentIndexSql(sql: string): boolean;
export function containsConcurrentIndexBuild(sql: string): boolean;
