import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { describe, expect, it } from "vitest";
import { EXPECTED_TYPE_TAB_SEGMENTS } from "./type-tab-strip-vocabulary";

const CANONICAL_KIND_VALUES: readonly string[] =
  Object.values(AgentComponentKind);

const ALL_SEGMENT_VALUE = "all";

describe("type-tab strip vocabulary (ISS-6271)", () => {
  it("pins no kind value the canonical AgentComponentKind set has retired", () => {
    const pinnedKindValues = EXPECTED_TYPE_TAB_SEGMENTS.filter(
      (segment) => segment.value !== ALL_SEGMENT_VALUE
    ).map((segment) => segment.value);
    const retired = pinnedKindValues.filter(
      (value) => !CANONICAL_KIND_VALUES.includes(value)
    );

    expect(retired).toEqual([]);
  });
});
