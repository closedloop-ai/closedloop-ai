import { act, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStatusColumnContentWidth } from "../use-status-column-content-width";

function Table({ labels }: { labels: string[] }) {
  const root = useRef<HTMLDivElement>(null);
  const width = useStatusColumnContentWidth(root);
  return (
    <div data-testid="table" data-width={width} ref={root}>
      <table>
        <tbody>
          {labels.map((label) => (
            <tr key={label}>
              <td
                data-column-id="status"
                // biome-ignore lint/a11y/noRedundantRoles: exercise the production grid cell selector.
                role="cell"
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  borderLeftStyle: "solid",
                  borderLeftWidth: 1,
                }}
              >
                <span>{label}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

afterEach(() => vi.restoreAllMocks());

describe("Status column content fit", () => {
  it("uses the largest displayed badge plus cell padding and updates when rows change", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        return new DOMRect(
          0,
          0,
          this.textContent === "In progress · Running" ? 180 : 96,
          24
        );
      }
    );
    const { rerender } = render(
      <Table labels={["Done · Completed", "In progress · Running"]} />
    );
    expect(screen.getByTestId("table")).toHaveAttribute("data-width", "205");
    act(() => rerender(<Table labels={["Done · Completed"]} />));
    expect(screen.getByTestId("table")).toHaveAttribute("data-width", "121");
  });

  it("sizes to a badge the cell is already clipping, not to the clipped box", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      () => new DOMRect(0, 0, CLIPPED_BOX_PX, 24)
    );
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(
      function (this: Element) {
        return this.tagName === "SPAN" ? UNCLIPPED_CONTENT_PX : 0;
      }
    );

    render(<Table labels={["In progress · Running"]} />);

    expect(screen.getByTestId("table")).toHaveAttribute("data-width", "205");
  });

  it("reads each cell's style once per measure, not once per observed cell", () => {
    const labels = Array.from(
      { length: ROW_COUNT },
      (_, index) => `Row ${index}`
    );
    const styleReads = vi.spyOn(globalThis, "getComputedStyle");

    render(<Table labels={labels} />);

    expect(styleReads.mock.calls.length).toBeLessThanOrEqual(2 * ROW_COUNT);
  });
});

const ROW_COUNT = 20;

const CLIPPED_BOX_PX = 96;
const UNCLIPPED_CONTENT_PX = 180;
