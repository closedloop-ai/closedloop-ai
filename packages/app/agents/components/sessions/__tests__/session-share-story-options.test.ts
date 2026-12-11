// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { SessionShareAudienceState } from "../session-share-audience-indicator";
import audienceIndicatorMeta from "../session-share-audience-indicator.stories";
import { SessionShareAvailability } from "../session-share-entry-point";
import entryPointMeta from "../session-share-entry-point.stories";

describe("session share story controls", () => {
  it("lists every audience state in the audience indicator dropdown", () => {
    expect(audienceIndicatorMeta.argTypes.audience.options).toEqual(
      Object.values(SessionShareAudienceState)
    );
  });

  it("lists every availability in the entry point dropdown", () => {
    expect(entryPointMeta.argTypes.availability.options).toEqual(
      Object.values(SessionShareAvailability)
    );
  });
});
