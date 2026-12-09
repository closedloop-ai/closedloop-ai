import {
  LaneGiveUpSource,
  SyncLane,
  SyncReason,
} from "@closedloop-ai/telemetry-contract/sync";
import { describe, expect, it } from "vitest";
import {
  LANE_RUN_POLICY,
  laneGateGiveUpSource,
  laneRunResumesHold,
  readLaneRunRecord,
} from "../src/main/sync/lane-run-policy.js";
import { LaneGiveUpStampDefect } from "../src/shared/lane-give-up.js";

const NOW_MS = Date.parse("2026-08-03T12:00:00.000Z");
const MINUTE_MS = 60_000;
const OPENED_MS = NOW_MS - 30 * 60 * MINUTE_MS;
const GAVE_UP_MS = NOW_MS - 60 * MINUTE_MS;
const OPENED_AT = new Date(OPENED_MS).toISOString();
const GAVE_UP_AT = new Date(GAVE_UP_MS).toISOString();

describe("readLaneRunRecord: a well-formed row", () => {
  it("reads all four columns back as the run the lane holds", () => {
    const read = readLaneRunRecord(
      {
        laneStalledSince: OPENED_AT,
        laneGaveUpAt: GAVE_UP_AT,
        laneGaveUpReason: SyncReason.IngestionFailed,
        laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
      },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.origin.atMs).toBe(OPENED_MS);
    expect(read.giveUp.atMs).toBe(GAVE_UP_MS);
    expect(read.reason).toBe(SyncReason.IngestionFailed);
    expect(read.source).toBe(LaneGiveUpSource.EnvironmentalGate);
  });

  it("reads an EMPTY row as a lane with no run and nothing to attach to one", () => {
    const read = readLaneRunRecord({}, SyncLane.ComponentInventory, NOW_MS);

    expect(read.origin.atMs).toBe(null);
    expect(read.giveUp.atMs).toBe(null);
    expect(read.origin.defect).toBe(null);
    expect(read.giveUp.defect).toBe(null);
    expect(read.reason).toBe(null);
    expect(read.source).toBe(null);
  });
});

describe("readLaneRunRecord: D6, a bad value degrades its own field", () => {
  it("adopts NO origin from an unreadable one, and still reads the give-up", () => {
    const read = readLaneRunRecord(
      { laneStalledSince: "not-a-date", laneGaveUpAt: GAVE_UP_AT },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.origin.atMs).toBe(null);
    expect(read.origin.defect).toBe(LaneGiveUpStampDefect.Unreadable);
    expect(read.giveUp.atMs).toBe(GAVE_UP_MS);
  });

  it("CLAMPS a future instant and keeps what the column holds, so the row can be repaired", () => {
    const futureMs = NOW_MS + 90 * 24 * 60 * MINUTE_MS;
    const read = readLaneRunRecord(
      {
        laneStalledSince: new Date(futureMs).toISOString(),
        laneGaveUpAt: new Date(futureMs).toISOString(),
      },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.origin.atMs).toBe(NOW_MS);
    expect(read.origin.storedMs).toBe(futureMs);
    expect(read.origin.defect).toBe(LaneGiveUpStampDefect.Future);
    expect(read.giveUp.atMs).toBe(NOW_MS);
    expect(read.giveUp.defect).toBe(LaneGiveUpStampDefect.Future);
  });

  it.each(["0", "2000", "2026-08-03"])(
    "refuses %j as an instant rather than letting `Date.parse` invent one",
    (corrupt) => {
      const read = readLaneRunRecord(
        { laneStalledSince: corrupt, laneGaveUpAt: corrupt },
        SyncLane.ComponentInventory,
        NOW_MS
      );

      expect(read.origin.atMs).toBe(null);
      expect(read.origin.defect).toBe(LaneGiveUpStampDefect.Unreadable);
      expect(read.giveUp.atMs).toBe(null);
      expect(read.giveUp.defect).toBe(LaneGiveUpStampDefect.Unreadable);
    }
  );

  it("drops an UNKNOWN reason rather than passing a newer build's word through", () => {
    const read = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT, laneGaveUpReason: "quantum_flux" },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.reason).toBe(null);
    expect(read.giveUp.atMs).toBe(GAVE_UP_MS);
  });

  it("drops `lane_gave_up` as a CAUSE, because it is the outcome's own name", () => {
    const read = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT, laneGaveUpReason: SyncReason.LaneGaveUp },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.reason).toBe(null);
  });

  it("forces the reason and producer to null when there is no give-up to attach them to", () => {
    const read = readLaneRunRecord(
      {
        laneStalledSince: OPENED_AT,
        laneGaveUpAt: "not-a-date",
        laneGaveUpReason: SyncReason.IngestionFailed,
        laneGaveUpSource: LaneGiveUpSource.EnvironmentalGate,
      },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(read.giveUp.atMs).toBe(null);
    expect(read.reason).toBe(null);
    expect(read.source).toBe(null);
    expect(read.origin.atMs).toBe(OPENED_MS);
  });
});

describe("readLaneRunRecord: D3, a stamp with no recorded producer", () => {
  it("resolves a NULL producer to the only one that lane had", () => {
    const component = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT },
      SyncLane.ComponentInventory,
      NOW_MS
    );
    const session = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT },
      SyncLane.SessionMetadata,
      NOW_MS
    );

    expect(component.source).toBe(LaneGiveUpSource.EnvironmentalGate);
    expect(session.source).toBe(LaneGiveUpSource.RowCeiling);
  });

  it("resolves an UNRECOGNISED producer to NONE, not to the lane's legacy answer", () => {
    const component = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT, laneGaveUpSource: "some_future_producer" },
      SyncLane.ComponentInventory,
      NOW_MS
    );

    expect(component.source).toBe(null);
    expect(
      laneRunResumesHold(SyncLane.ComponentInventory, component.source)
    ).toBe(false);
    expect(component.giveUp.atMs).toBe(GAVE_UP_MS);
  });

  it("adopts NO producer for a lane that writes no give-up", () => {
    const read = readLaneRunRecord(
      { laneGaveUpAt: GAVE_UP_AT },
      SyncLane.TraceComments,
      NOW_MS
    );

    expect(read.source).toBe(null);
  });
});

describe("LANE_RUN_POLICY: who may resume a hold", () => {
  it("resumes a GATE give-up into the lane gate on both gate-backed lanes", () => {
    expect(
      laneRunResumesHold(
        SyncLane.ComponentInventory,
        LaneGiveUpSource.EnvironmentalGate
      )
    ).toBe(true);
    expect(
      laneRunResumesHold(
        SyncLane.SessionMetadata,
        LaneGiveUpSource.EnvironmentalGate
      )
    ).toBe(true);
  });

  it("answers NO for a row-ceiling give-up on the session lane (ISS-10043)", () => {
    expect(
      laneRunResumesHold(SyncLane.SessionMetadata, LaneGiveUpSource.RowCeiling)
    ).toBe(false);
    expect(
      LANE_RUN_POLICY[SyncLane.SessionMetadata][LaneGiveUpSource.RowCeiling]
        .produces
    ).toBe(true);
  });

  it("resumes nothing for a give-up whose producer could not be resolved", () => {
    expect(laneRunResumesHold(SyncLane.SessionMetadata, null)).toBe(false);
  });

  it("attributes a GATE give-up only on a lane that produces one", () => {
    expect(laneGateGiveUpSource(SyncLane.ComponentInventory)).toBe(
      LaneGiveUpSource.EnvironmentalGate
    );
    expect(laneGateGiveUpSource(SyncLane.TraceComments)).toBe(null);
  });
});
