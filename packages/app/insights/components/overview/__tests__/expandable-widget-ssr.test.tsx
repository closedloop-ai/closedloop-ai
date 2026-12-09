// @vitest-environment node
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExpandableWidget } from "../expandable-widget";

describe("ExpandableWidget SSR safety (FEA-3700)", () => {
  it("renders on the server without touching document", () => {
    expect(() =>
      renderToString(
        <ExpandableWidget title="Model Usage">
          <div>widget body content</div>
        </ExpandableWidget>
      )
    ).not.toThrow();
  });
});
