import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const MIGRATION =
  "20261125070000_iss13293_token_event_source_identity_key_statistics";
const STATISTICS = "agent_session_token_events_identity_keys_stat";
const TABLE = "agent_session_token_events";

describe("token event source_identity key statistics (ISS-13293)", () => {
  it("declares one statistics object over both extracted keys", () => {
    const created = statementsMatching("CREATE STATISTICS");

    expect(created).toHaveLength(1);
    expect(created[0]).toContain(`CREATE STATISTICS "${STATISTICS}"`);
    expect(created[0]).toContain(`FROM "${TABLE}"`);
    expect(created[0]).toContain(`"source_identity" ->> 'availability'`);
    expect(created[0]).toContain(`"source_identity" ->> 'scheme'`);
  });

  it("collects the object in the same migration", () => {
    const analyzed = statementsMatching("ANALYZE");

    expect(analyzed).toHaveLength(1);
    expect(analyzed[0]).toBe(`ANALYZE "${TABLE}"`);
  });
});

function statementsMatching(clause: string): string[] {
  return migrationDdl(MIGRATION)
    .split(";")
    .map((statement) => statement.trim())
    .filter((statement) => statement.toUpperCase().startsWith(clause));
}
