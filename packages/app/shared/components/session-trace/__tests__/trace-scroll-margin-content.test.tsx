import { render } from "@testing-library/react";
import { createRef, type RefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionTrace } from "../trace";
import { sayItem } from "./trace-test-helpers";

const observed: Element[] = [];

class RecordingResizeObserver {
  observe(target: Element) {
    observed.push(target);
  }
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  observed.length = 0;
  vi.unstubAllGlobals();
});

describe("SessionTrace scroll margin", () => {
  it("observes the scroller's content, not only the scroller", () => {
    vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
    const scroller: RefObject<HTMLDivElement | null> = createRef();
    render(
      <div ref={scroller}>
        <div data-testid="content">
          <div>a disclosure above the trace</div>
          <SessionTrace
            items={[sayItem(2, "second turn")]}
            scrollElementRef={scroller}
            virtualize
          />
        </div>
      </div>
    );
    const content = scroller.current?.firstElementChild;
    expect(content).toBeTruthy();
    expect(observed).toContain(scroller.current);
    expect(observed).toContain(content);
  });
});
