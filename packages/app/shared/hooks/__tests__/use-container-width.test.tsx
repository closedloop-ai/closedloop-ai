import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import { render, screen } from "@testing-library/react";
import type { CSSProperties } from "react";
import { afterEach, describe, expect, it } from "vitest";

const ZERO_CONTAINER_WIDTH_PX = 0;

const DEFAULT_CONTAINER_WIDTH_PX = 1024;

const PROBE_PADDING_X_PX = 12;

function Probe({ style }: { style?: CSSProperties }) {
  const { ref, width, measured } = useContainerWidth<HTMLDivElement>();
  return (
    <div ref={ref} style={style}>
      <span data-testid="width">{width}</span>
      <span data-testid="measured">{String(measured)}</span>
    </div>
  );
}

function stubBorderBoxWidthPx(widthPx: number): () => void {
  const previous = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "getBoundingClientRect"
  );
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: () => ({ width: widthPx, height: 0 }) as DOMRect,
  });
  return () => {
    if (previous) {
      Object.defineProperty(
        HTMLElement.prototype,
        "getBoundingClientRect",
        previous
      );
      return;
    }
    Reflect.deleteProperty(HTMLElement.prototype, "getBoundingClientRect");
  };
}

function ConditionalProbe({
  attached,
  nodeKey,
}: {
  attached: boolean;
  nodeKey?: string;
}) {
  const { ref, width, measured } = useContainerWidth<HTMLDivElement>();
  return (
    <div>
      {attached ? <div key={nodeKey} ref={ref} /> : null}
      <span data-testid="width">{width}</span>
      <span data-testid="measured">{String(measured)}</span>
    </div>
  );
}

function removeResizeObserver(): () => void {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Reflect.deleteProperty(globalThis, "ResizeObserver");
  return () => {
    if (previous) {
      Object.defineProperty(globalThis, "ResizeObserver", previous);
    }
  };
}

function readProbe() {
  return {
    width: Number(screen.getByTestId("width").textContent),
    measured: screen.getByTestId("measured").textContent,
  };
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("useContainerWidth measured contract (ISS-4889)", () => {
  it("reports a real measurement once the container is observed", () => {
    restoreContainerWidth = stubContainerWidthPx(1108);

    render(<Probe />);

    expect(readProbe()).toEqual({ width: 1108, measured: "true" });
  });

  it("does not call a zero box a measurement, and does not report its width either", () => {
    restoreContainerWidth = stubContainerWidthPx(ZERO_CONTAINER_WIDTH_PX);

    render(<Probe />);

    expect(readProbe()).toEqual({
      width: DEFAULT_CONTAINER_WIDTH_PX,
      measured: "false",
    });
  });

  it("seeds the CONTENT box, the same box the observer reports, not the border box", () => {
    const restoreRect = stubBorderBoxWidthPx(
      1108 + PROBE_PADDING_X_PX + PROBE_PADDING_X_PX
    );
    const restoreObserver = removeResizeObserver();
    restoreContainerWidth = () => {
      restoreObserver();
      restoreRect();
    };

    render(
      <Probe
        style={{
          paddingLeft: PROBE_PADDING_X_PX,
          paddingRight: PROBE_PADDING_X_PX,
        }}
      />
    );

    expect(readProbe()).toEqual({ width: 1108, measured: "true" });
  });

  it("observes a container attached AFTER the first commit", () => {
    restoreContainerWidth = stubContainerWidthPx(1108);

    const { rerender } = render(<ConditionalProbe attached={false} />);

    expect(readProbe()).toEqual({
      width: DEFAULT_CONTAINER_WIDTH_PX,
      measured: "false",
    });

    rerender(<ConditionalProbe attached />);

    expect(readProbe()).toEqual({ width: 1108, measured: "true" });
  });

  it("re-measures when the observed container is replaced by a different node", () => {
    const restoreFirst = stubContainerWidthPx(1108);
    const { rerender } = render(<ConditionalProbe attached nodeKey="first" />);
    expect(readProbe()).toEqual({ width: 1108, measured: "true" });

    restoreFirst();
    restoreContainerWidth = stubContainerWidthPx(640);
    rerender(<ConditionalProbe attached nodeKey="second" />);

    expect(readProbe()).toEqual({ width: 640, measured: "true" });
  });

  it("stays unmeasured where there is no ResizeObserver at all", () => {
    restoreContainerWidth = removeResizeObserver();

    render(<Probe />);

    expect(readProbe()).toEqual({
      width: DEFAULT_CONTAINER_WIDTH_PX,
      measured: "false",
    });
  });
});
