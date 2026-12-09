import { describe, expect, it } from "vitest";
import { RememberedUniverseStatus } from "../remembered-view-field";
import {
  adopt,
  EMPTY_LINK_MEMORY,
  gesture,
  isListRoute,
  mirrorParams,
  onScreen,
  readLink,
  reset,
  unitProjection,
} from "../remembered-view-policy";
import {
  FIXTURE_DEFAULT_WINDOW,
  FIXTURE_VIEW,
} from "../testing/fixture-declaration";

const NO_LINK = readLink(
  FIXTURE_VIEW,
  new URLSearchParams(),
  EMPTY_LINK_MEMORY
);
const LINKED = new URLSearchParams("layout=owner&folded=Alex");
const STORED = {
  folded: { status: ["done"] },
  layout: "status",
  size: 50,
  tags: ["a", "b"],
  window: "30d",
};

describe("readLink (R1: a link is a one-time view)", () => {
  it("holds a unit the URL names and the surface did not write", () => {
    const link = readLink(FIXTURE_VIEW, LINKED, EMPTY_LINK_MEMORY);
    expect([...link.heldUnits]).toEqual(["layout"]);
    expect(link.values).toEqual({
      folded: { owner: ["Alex"] },
      layout: "owner",
    });
  });

  it("does not hold the surface's own write, nor one a gesture released", () => {
    const projection = unitProjection(FIXTURE_VIEW, "layout", LINKED);
    const own = new Map([["layout", projection]]);
    expect(
      readLink(FIXTURE_VIEW, LINKED, { released: new Map(), selfWritten: own })
        .heldUnits.size
    ).toBe(0);
    expect(
      readLink(FIXTURE_VIEW, LINKED, { released: own, selfWritten: new Map() })
        .heldUnits.size
    ).toBe(0);
  });

  it("holds again when a different link arrives after a release (Back, Forward)", () => {
    const released = new Map([
      ["layout", unitProjection(FIXTURE_VIEW, "layout", LINKED)],
    ]);
    const next = new URLSearchParams("layout=repo");
    const link = readLink(FIXTURE_VIEW, next, {
      released,
      selfWritten: new Map(),
    });
    expect(link.values.layout).toBe("repo");
  });

  it("ignores a link it cannot honour, so the stored view stands", () => {
    const link = readLink(
      FIXTURE_VIEW,
      new URLSearchParams("layout=junk"),
      EMPTY_LINK_MEMORY
    );
    expect(link.heldUnits.size).toBe(0);
  });
});

describe("onScreen (R2: held ?? stored ?? default)", () => {
  it("shows the defaults on a bare route with nothing stored", () => {
    expect(onScreen(FIXTURE_VIEW, { link: NO_LINK, stored: {} })).toEqual(
      FIXTURE_VIEW.defaults
    );
  });

  it("shows what is stored on a bare route", () => {
    expect(onScreen(FIXTURE_VIEW, { link: NO_LINK, stored: STORED })).toEqual(
      STORED
    );
  });

  it("shows a held unit over the stored one, through the unit's overlay", () => {
    const link = readLink(FIXTURE_VIEW, LINKED, EMPTY_LINK_MEMORY);
    const screen = onScreen(FIXTURE_VIEW, { link, stored: STORED });
    expect(screen.layout).toBe("owner");
    expect(screen.folded).toEqual({ owner: ["Alex"], status: ["done"] });
    expect(screen.size).toBe(50);
  });
});

describe("stored values (R5)", () => {
  it("defaults each malformed field alone while the others restore", () => {
    const screen = onScreen(FIXTURE_VIEW, {
      link: NO_LINK,
      stored: { ...STORED, size: "lots", tags: "a" },
    });
    expect(screen.size).toBe(25);
    expect(screen.tags).toEqual([]);
    expect(screen.layout).toBe("status");
    expect(screen.window).toBe("30d");
  });

  it("shows the default for a field Reset cleared", () => {
    const screen = onScreen(FIXTURE_VIEW, {
      link: NO_LINK,
      stored: { ...STORED, layout: null },
    });
    expect(screen.layout).toBe("none");
  });

  it("drops a value missing from a complete universe", () => {
    const complete = {
      tags: {
        members: new Set(["b"]),
        status: RememberedUniverseStatus.Complete,
      },
    };
    expect(
      onScreen(FIXTURE_VIEW, {
        link: NO_LINK,
        stored: STORED,
        universes: complete,
      }).tags
    ).toEqual(["b"]);
    expect(
      onScreen(FIXTURE_VIEW, {
        link: NO_LINK,
        stored: { tags: ["gone"] },
        universes: complete,
      }).tags
    ).toEqual([]);
  });

  it.each([
    RememberedUniverseStatus.Pending,
    RememberedUniverseStatus.Failed,
    RememberedUniverseStatus.Partial,
  ])("applies the stored value as is while the universe is %s", (status) => {
    expect(
      onScreen(FIXTURE_VIEW, {
        link: NO_LINK,
        stored: { tags: ["gone"] },
        universes: { tags: { members: new Set(), status } },
      }).tags
    ).toEqual(["gone"]);
  });
});

describe("gesture (R3 + R8)", () => {
  it("stores the whole touched unit as it appears on screen and releases it", () => {
    const link = readLink(FIXTURE_VIEW, LINKED, EMPTY_LINK_MEMORY);
    const screen = onScreen(FIXTURE_VIEW, { link, stored: STORED });
    const result = gesture(FIXTURE_VIEW, screen, { layout: "repo" });

    expect(result.patch).toEqual({
      folded: { owner: ["Alex"], status: ["done"] },
      layout: "repo",
    });
    expect([...result.units]).toEqual(["layout"]);
    expect(result.screen.layout).toBe("repo");
  });

  it("writes plain values, never a dated envelope (D-06: nothing expires)", () => {
    const result = gesture(FIXTURE_VIEW, FIXTURE_VIEW.defaults, {
      window: "90d",
    });
    expect(result.patch).toEqual({ window: "90d" });
  });
});

describe("adopt (R4 + D-11)", () => {
  it("follows the incoming record and asks for no write", () => {
    const result = adopt(FIXTURE_VIEW, { link: NO_LINK }, STORED);
    expect(result.patch).toEqual({});
    expect(result.screen).toEqual(STORED);
  });

  it("keeps a held unit on screen over an adopted one", () => {
    const link = readLink(FIXTURE_VIEW, LINKED, EMPTY_LINK_MEMORY);
    expect(adopt(FIXTURE_VIEW, { link }, STORED).screen.layout).toBe("owner");
  });
});

describe("reset (R6 + D-05)", () => {
  it("clears exactly the Options-menu fields and releases their units", () => {
    const screen = onScreen(FIXTURE_VIEW, { link: NO_LINK, stored: STORED });
    const result = reset(FIXTURE_VIEW, screen);

    expect(result.patch).toEqual({ folded: null, layout: null, tags: null });
    expect([...result.units].sort()).toEqual(["layout", "tags"]);
    expect(result.screen.layout).toBe("none");
    expect(result.screen.size).toBe(50);
    expect(result.screen.window).toBe("30d");
    expect(FIXTURE_DEFAULT_WINDOW).not.toBe(result.screen.window);
  });
});

describe("isListRoute (D-10)", () => {
  it("matches the route bare or under one org segment, and nothing nested", () => {
    const matches = ["/list", "/acme/list", "/acme/list/1", "/a/b/list", "/x"];
    expect(matches.map((path) => isListRoute(path, "/list"))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});

describe("mirrorParams (D-10)", () => {
  it("writes every linkable unit and reports each one's projection", () => {
    const params = new URLSearchParams("page=2");
    const projections = mirrorParams(FIXTURE_VIEW, STORED, params);

    expect(params.get("page")).toBe("2");
    expect(params.get("layout")).toBe("status");
    expect(params.getAll("folded")).toEqual(["done"]);
    expect(params.get("size")).toBe("50");
    expect(projections.get("layout")).toBe(
      unitProjection(FIXTURE_VIEW, "layout", params)
    );
  });

  it("writes nothing for the defaults, so a reset list keeps a clean URL", () => {
    const params = new URLSearchParams();
    mirrorParams(FIXTURE_VIEW, FIXTURE_VIEW.defaults, params);
    expect(params.toString()).toBe("");
  });

  it("links an override in place of the stored value", () => {
    const params = new URLSearchParams();
    mirrorParams(FIXTURE_VIEW, STORED, params, { size: 100 });
    expect(params.get("size")).toBe("100");
  });
});
