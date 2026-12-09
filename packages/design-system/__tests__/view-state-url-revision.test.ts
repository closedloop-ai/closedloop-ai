import {
  applyLinkedViewRevision,
  LinkedViewOutcome,
  readLinkedViewRevision,
  VIEW_REVISION_PARAM,
  writeViewRevisionParam,
} from "@closedloop-ai/design-system/lib/view-state-url-revision";
import { beforeEach, describe, expect, it } from "vitest";

const CURRENT_REVISION = 2;

function renameStateToStatus(params: URLSearchParams, from: number): void {
  migrateCalls.push({ from });
  const legacy = params.getAll("state");
  if (legacy.length === 0) {
    return;
  }
  params.delete("state");
  for (const value of legacy) {
    params.append("status", value);
  }
}

let migrateCalls: { from: number }[] = [];

function spec(migrate = renameStateToStatus) {
  return { current: CURRENT_REVISION, migrate };
}

describe("readLinkedViewRevision", () => {
  it("reads a link that states no revision as legacy rather than as corrupt", () => {
    expect(readLinkedViewRevision(new URLSearchParams("status=open"))).toBe(0);
  });

  it("reads the revision a link states", () => {
    expect(
      readLinkedViewRevision(new URLSearchParams(`${VIEW_REVISION_PARAM}=3`))
    ).toBe(3);
  });

  it("answers null for a stated revision that is not one", () => {
    for (const raw of [
      "banana",
      "-1",
      "1.5",
      "",
      "0x10",
      "1e3",
      "+7",
      " 3 ",
      "Infinity",
    ]) {
      expect(
        readLinkedViewRevision(
          new URLSearchParams(`${VIEW_REVISION_PARAM}=${raw}`)
        )
      ).toBeNull();
    }
  });
});

describe("applyLinkedViewRevision", () => {
  beforeEach(() => {
    migrateCalls = [];
  });

  it("migrates a legacy link and stamps it with this build's revision", () => {
    const params = new URLSearchParams("state=open&state=merged&page=2");

    expect(applyLinkedViewRevision(params, spec())).toBe(
      LinkedViewOutcome.Current
    );

    expect(params.getAll("status")).toEqual(["open", "merged"]);
    expect(params.getAll("state")).toEqual([]);
    expect(params.get("page")).toBe("2");
    expect(params.get(VIEW_REVISION_PARAM)).toBe(String(CURRENT_REVISION));
    expect(migrateCalls).toEqual([{ from: 0 }]);
  });

  it("reports a link from a newer build apart from a current one, and leaves it exactly as it arrived", () => {
    const params = new URLSearchParams(
      `${VIEW_REVISION_PARAM}=7&flavour=spicy`
    );

    expect(applyLinkedViewRevision(params, spec())).toBe(
      LinkedViewOutcome.Newer
    );

    expect(params.get(VIEW_REVISION_PARAM)).toBe("7");
    expect(params.get("flavour")).toBe("spicy");
    expect(migrateCalls).toEqual([]);
  });

  it("refuses a link whose stated revision is unreadable, without touching it", () => {
    const params = new URLSearchParams(
      `${VIEW_REVISION_PARAM}=banana&state=open`
    );

    expect(applyLinkedViewRevision(params, spec())).toBe(
      LinkedViewOutcome.Refused
    );

    expect(params.getAll("state")).toEqual(["open"]);
    expect(params.getAll("status")).toEqual([]);
    expect(params.get(VIEW_REVISION_PARAM)).toBe("banana");
    expect(migrateCalls).toEqual([]);
  });

  it("refuses a link that states two revisions, rather than migrating it as the first", () => {
    const params = new URLSearchParams(
      `${VIEW_REVISION_PARAM}=0&${VIEW_REVISION_PARAM}=7&state=open`
    );

    expect(applyLinkedViewRevision(params, spec())).toBe(
      LinkedViewOutcome.Refused
    );

    expect(params.getAll(VIEW_REVISION_PARAM)).toEqual(["0", "7"]);
    expect(params.getAll("state")).toEqual(["open"]);
    expect(migrateCalls).toEqual([]);
  });

  it("rewinds a link whose migration throws part way through, rather than leaving it half-migrated", () => {
    const params = new URLSearchParams("state=open&state=merged&page=2");

    expect(
      applyLinkedViewRevision(
        params,
        spec((migrating) => {
          migrating.delete("state");
          migrating.append("status", "open");
          throw new Error("unreadable link");
        })
      )
    ).toBe(LinkedViewOutcome.Refused);

    expect(params.toString()).toBe("state=open&state=merged&page=2");
  });

  it("runs no migration for a link already at this build's revision", () => {
    const params = new URLSearchParams(
      `${VIEW_REVISION_PARAM}=${CURRENT_REVISION}&status=open`
    );

    expect(applyLinkedViewRevision(params, spec())).toBe(
      LinkedViewOutcome.Current
    );

    expect(migrateCalls).toEqual([]);
    expect(params.getAll("status")).toEqual(["open"]);
  });
});

describe("writeViewRevisionParam", () => {
  it("omits the param at the legacy revision so a default link stays clean", () => {
    const params = new URLSearchParams("status=open");

    writeViewRevisionParam(params, 0);

    expect(params.toString()).toBe("status=open");
  });

  it("writes the revision once a surface has revised its model", () => {
    const params = new URLSearchParams("status=open");

    writeViewRevisionParam(params, 3);

    expect(params.get(VIEW_REVISION_PARAM)).toBe("3");
  });

  it("replaces a previously stated revision rather than appending a second", () => {
    const params = new URLSearchParams(`${VIEW_REVISION_PARAM}=1`);

    writeViewRevisionParam(params, 3);

    expect(params.getAll(VIEW_REVISION_PARAM)).toEqual(["3"]);
  });
});
