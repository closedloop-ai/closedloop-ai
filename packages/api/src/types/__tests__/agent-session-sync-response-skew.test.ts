import { describe, expect, it } from "vitest";
import { desktopAgentSessionsSyncResponseValidator } from "../agent-session";
import { ATTRIBUTION_LEGACY_HEADER } from "../attribution-v1/constants.ts";
import {
  declaresLegacyAttributionProtocol,
  ordinarySyncFixtures,
} from "../attribution-v1/legacy-fixtures.ts";
import { attributionPageV1 } from "../attribution-v1/transport.ts";
import { TokenSourceIdentityAvailability } from "../token-cost-provenance.ts";

describe("desktopAgentSessionsSyncResponseValidator response skew", () => {
  it("declares exactly the current response keys", () => {
    expect(
      Object.keys(desktopAgentSessionsSyncResponseValidator.shape).sort()
    ).toEqual(["acceptedSessionIds", "synced"]);
  });

  it.each([
    ["the legacy whole-batch response", { synced: true }],
    [
      "the request-gated accepted-session response",
      { synced: true, acceptedSessionIds: ["session-1", "session-2"] },
    ],
  ])("accepts %s", (_label, response) => {
    expect(desktopAgentSessionsSyncResponseValidator.parse(response)).toEqual(
      response
    );
  });

  it("rejects an unknown response key instead of accepting newer-server skew", () => {
    const parsed = desktopAgentSessionsSyncResponseValidator.safeParse({
      synced: true,
      futureResponseKey: "newer-server-only",
    });

    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toEqual([
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["futureResponseKey"],
        }),
      ]);
    }
  });
});

it("keeps the installed reply and ordinary token-event exchange separate from attribution capability", () => {
  const { batch, reply, newSenderHeaders, events } = ordinarySyncFixtures;
  expect(desktopAgentSessionsSyncResponseValidator.parse(reply)).toStrictEqual(
    reply
  );
  expect(attributionPageV1.safeParse(batch).success).toBe(false);
  expect(batch.sessions[0]?.tokenEvents).toStrictEqual([
    {
      externalEventId: "fixture-event-original",
      model: "fixture-model",
      createdAt: "2026-12-04T10:00:00Z",
      inputTokens: 10,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Available,
        scheme: "fixture-record-v1",
        sourceRecordIds: ["fixture-original-source"],
      },
    },
  ]);
  expect(
    new Set(Object.values(events).map((event) => event.externalEventId)).size
  ).toBe(3);
  expect(
    declaresLegacyAttributionProtocol(
      newSenderHeaders[ATTRIBUTION_LEGACY_HEADER]
    )
  ).toBe(true);
  expect(
    new Set(
      Object.values(events).flatMap(
        (event) => event.sourceIdentity.sourceRecordIds
      )
    ).size
  ).toBe(3);
  for (const badHeader of [undefined, null, "01", "2", "1, 1"]) {
    expect(declaresLegacyAttributionProtocol(badHeader)).toBe(false);
  }
});
