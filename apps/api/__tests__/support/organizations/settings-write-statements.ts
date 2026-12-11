import type { RenderedSqlStatement } from "@/__tests__/support/organizations/render-settings-sql";

export const SETTINGS_WRITE_STATEMENT_COUNT = 2;

export type OrganizationSettingsWriteStatements = {
  readonly settings: RenderedSqlStatement;
  readonly stamp: RenderedSqlStatement;
};

export function organizationSettingsWriteStatements(
  calls: readonly (readonly unknown[])[]
): OrganizationSettingsWriteStatements {
  if (calls.length !== SETTINGS_WRITE_STATEMENT_COUNT) {
    throw new Error(
      `expected ${SETTINGS_WRITE_STATEMENT_COUNT} settings-write statements, captured ${calls.length}`
    );
  }
  const [settingsCall, stampCall] = calls;
  const [strings, ...values] = stampCall;
  const segments = [...(strings as readonly string[])];
  return {
    settings: settingsCall[0] as RenderedSqlStatement,
    stamp: { strings: segments, text: segments.join("?"), values },
  };
}
