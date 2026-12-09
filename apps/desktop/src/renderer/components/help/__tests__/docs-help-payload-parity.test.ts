import {
  DOCS_HELP_SEARCH_FAILED_DETAIL as SEARCH_FAILED_DETAIL,
  DOCS_HELP_SEARCH_FAILED_TITLE as SEARCH_FAILED_TITLE,
} from "@repo/app/help/lib/docs-help-labels";
import type {
  DocsHelpHeading as SurfaceHeading,
  DocsHelpMatchField as SurfaceMatchField,
  DocsHelpNavGroup as SurfaceNavGroup,
  DocsHelpNavPage as SurfaceNavPage,
  DocsHelpPage as SurfacePage,
  DocsHelpSearchHit as SurfaceSearchHit,
} from "@repo/app/help/lib/docs-help-payload";
import { DOCS_HELP_VIEW_ONLINE_LABEL as SURFACE_VIEW_ONLINE_LABEL } from "@repo/app/help/lib/docs-help-payload";
import { describe, expect, it } from "vitest";
import {
  DOCS_HELP_VIEW_ONLINE_LABEL as WIRE_VIEW_ONLINE_LABEL,
  type DocsHelpHeading as WireHeading,
  type DocsHelpMatchField as WireMatchField,
  type DocsHelpNavGroup as WireNavGroup,
  type DocsHelpNavPage as WireNavPage,
  type DocsHelpPage as WirePage,
  type DocsHelpSearchHit as WireSearchHit,
} from "../../../../shared/docs-help-contract";

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

const HEADING_MATCHES: Equals<WireHeading, SurfaceHeading> = true;
const PAGE_MATCHES: Equals<WirePage, SurfacePage> = true;
const NAV_PAGE_MATCHES: Equals<WireNavPage, SurfaceNavPage> = true;
const NAV_GROUP_MATCHES: Equals<WireNavGroup, SurfaceNavGroup> = true;
const SEARCH_HIT_MATCHES: Equals<WireSearchHit, SurfaceSearchHit> = true;
const MATCH_FIELD_MATCHES: Equals<WireMatchField, SurfaceMatchField> = true;

describe("desktop docs-help payload parity", () => {
  it("references the type-level parity declarations", () => {
    expect([
      HEADING_MATCHES,
      PAGE_MATCHES,
      NAV_PAGE_MATCHES,
      NAV_GROUP_MATCHES,
      SEARCH_HIT_MATCHES,
      MATCH_FIELD_MATCHES,
    ]).toEqual([true, true, true, true, true, true]);
  });

  it("gives the failed-search state one spelling across both surfaces", () => {
    expect(SEARCH_FAILED_TITLE).toBe("Couldn't search the docs.");
    expect(SEARCH_FAILED_DETAIL).toBe(
      "This is on our end, not a problem with your query."
    );
  });

  it("gives the docs escape hatch one spelling on both sides", () => {
    expect(WIRE_VIEW_ONLINE_LABEL).toBe("View online");
    expect(SURFACE_VIEW_ONLINE_LABEL).toBe("View online");
  });
});
