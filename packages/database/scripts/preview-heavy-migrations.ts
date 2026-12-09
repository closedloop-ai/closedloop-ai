import {
  containsConcurrentIndexBuild as containsConcurrentIndexBuildCore,
  isPreviewSkippableConcurrentIndexSql as isPreviewSkippableConcurrentIndexSqlCore,
  PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS as previewPlainBuildConcurrentIndexMigrations,
  PREVIEW_SKIP_OPT_OUT_MARKER as previewSkipOptOutMarker,
  PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS as previewSkippableConcurrentIndexMigrations,
} from "./preview-heavy-migrations-core.mjs";

export const PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS =
  previewSkippableConcurrentIndexMigrations;
export const PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS =
  previewPlainBuildConcurrentIndexMigrations;
export const PREVIEW_SKIP_OPT_OUT_MARKER = previewSkipOptOutMarker;
export const isPreviewSkippableConcurrentIndexSql =
  isPreviewSkippableConcurrentIndexSqlCore;
export const containsConcurrentIndexBuild = containsConcurrentIndexBuildCore;

export type PrestampScopeOptions = {
  freshSchema?: boolean;
};

export function migrationsToPrestampForPreview(
  schema: string | null,
  options: PrestampScopeOptions = {}
): readonly string[] {
  if (!schema?.startsWith("preview_")) {
    return [];
  }
  if (options.freshSchema) {
    return [...previewSkippableConcurrentIndexMigrations];
  }
  return [
    ...previewSkippableConcurrentIndexMigrations,
    ...previewPlainBuildConcurrentIndexMigrations,
  ];
}
