import {
  buildGridTableCardHeaderFields,
  GridEmptyValue,
  GridTableCard,
  GridTableCardHeaderFields,
  isEmptyCellValue,
} from "@closedloop-ai/design-system/components/ui/grid-table-card";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

const HEADER = <span>artifact-cells</span>;

afterEach(() => {
  cleanup();
});

describe("GridTableCard — empty fields are dropped, not stacked", () => {
  it("renders only the fields that have a value", () => {
    render(
      <GridTableCard
        fields={[
          { key: "owner", label: "Owner", value: "Ada Lovelace" },
          { key: "model", label: "Model", value: <GridEmptyValue /> },
          { key: "pr", label: "PR", value: null },
        ]}
        header={HEADER}
      />
    );

    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.queryByText("Model")).not.toBeInTheDocument();
    expect(screen.queryByText("PR")).not.toBeInTheDocument();
  });

  it("renders no field list at all when every field is empty", () => {
    const { container } = render(
      <GridTableCard
        fields={[
          { key: "model", label: "Model", value: <GridEmptyValue /> },
          { key: "pr", label: "PR", value: undefined },
        ]}
        header={HEADER}
      />
    );

    expect(screen.getByText("artifact-cells")).toBeInTheDocument();
    expect(container.querySelector("dl")).toBeNull();
  });

  it("drops a sentinel that carries its own alignment and explanation", () => {
    render(
      <GridTableCard
        fields={[
          {
            key: "cost",
            label: "Cost",
            value: <GridEmptyValue alignEnd title="Not yet computed" />,
          },
        ]}
        header={HEADER}
      />
    );

    expect(screen.queryByText("Cost")).not.toBeInTheDocument();
  });
});

describe("isEmptyCellValue — the sentinel, and only the sentinel", () => {
  it("recognises the shared sentinel however it is configured", () => {
    expect(isEmptyCellValue(<GridEmptyValue />)).toBe(true);
    expect(isEmptyCellValue(<GridEmptyValue alignEnd />)).toBe(true);
    expect(isEmptyCellValue(<GridEmptyValue title="Unavailable" />)).toBe(true);
  });

  it("recognises a cell that renders nothing", () => {
    expect(isEmptyCellValue(null)).toBe(true);
    expect(isEmptyCellValue(undefined)).toBe(true);
  });

  it("does not recognise a look-alike dash a surface rolled itself", () => {
    expect(isEmptyCellValue(<span>—</span>)).toBe(false);
    expect(isEmptyCellValue("—")).toBe(false);
  });

  it("does not treat a real value as empty", () => {
    expect(isEmptyCellValue("Ada Lovelace")).toBe(false);
    expect(isEmptyCellValue(0)).toBe(false);
    expect(isEmptyCellValue(<span>0</span>)).toBe(false);
  });
});

describe("GridTableCardHeaderFields — promoted values are named", () => {
  it("pairs each value with its label as dt/dd", () => {
    const { container } = render(
      <GridTableCardHeaderFields
        fields={[{ key: "type", label: "Type", value: "Tool" }]}
      />
    );

    const term = screen.getByText("Type");
    expect(term.tagName).toBe("DT");
    expect(term.nextElementSibling?.tagName).toBe("DD");
    expect(term.nextElementSibling).toHaveTextContent("Tool");
    expect(container.querySelector("dl")).not.toBeNull();
  });

  it("drops an empty value together with its label", () => {
    const { container } = render(
      <GridTableCardHeaderFields
        fields={[
          { key: "type", label: "Type", value: "Tool" },
          { key: "metric", label: "LOC / $", value: <GridEmptyValue /> },
        ]}
      />
    );

    expect(screen.queryByText("LOC / $")).not.toBeInTheDocument();
    expect(container.querySelector("dl")).not.toBeNull();
    expect(screen.getByText("Type")).toBeInTheDocument();
  });

  it("drops a field with no label, whose value the header could not name", () => {
    const { container } = render(
      <GridTableCardHeaderFields
        fields={[
          { key: "type", label: "Type", value: "Tool" },
          { key: "actions", label: "", value: "menu" },
        ]}
      />
    );

    expect(screen.queryByText("menu")).not.toBeInTheDocument();
    expect(container.querySelectorAll("dt")).toHaveLength(1);
    expect(screen.getByText("Type")).toBeInTheDocument();
  });

  it("renders nothing at all when every field is empty", () => {
    const { container } = render(
      <GridTableCardHeaderFields
        fields={[{ key: "metric", label: "LOC / $", value: null }]}
      />
    );

    expect(container.querySelector("dl")).toBeNull();
    expect(container).toBeEmptyDOMElement();
  });
});

describe("buildGridTableCardHeaderFields — terms come from the columns", () => {
  const COLUMNS = [
    { id: "type", label: "Type" },
    { id: "metric", label: "LOC / $" },
    { id: "harness", label: "Harness" },
  ];

  it("selects the named ids, in the order named, with their column labels", () => {
    const fields = buildGridTableCardHeaderFields(
      COLUMNS,
      ["metric", "type"],
      (columnId: string, item: { id: string }) => `${item.id}:${columnId}`,
      { id: "row-1" }
    );

    expect(fields).toEqual([
      { key: "metric", label: "LOC / $", value: "row-1:metric" },
      { key: "type", label: "Type", value: "row-1:type" },
    ]);
  });

  it("skips an id the surviving column set no longer carries", () => {
    const fields = buildGridTableCardHeaderFields(
      [{ id: "type", label: "Type" }],
      ["type", "metric"],
      () => "value",
      {}
    );

    expect(fields.map((field) => field.key)).toEqual(["type"]);
  });

  it("falls back to cardLabel for a label-less column", () => {
    const fields = buildGridTableCardHeaderFields(
      [{ id: "installed", label: "", cardLabel: "Installed" }],
      ["installed"],
      () => "value",
      {}
    );

    expect(fields[0]?.label).toBe("Installed");
  });
});
