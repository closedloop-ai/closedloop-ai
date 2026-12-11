import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { ListSurfacePaginationFooter } from "../list-surface-pagination-footer";
import { ProductGridTableListSurface } from "../product-grid-table-v2";

describe("ProductGridTableListSurface retained pagination", () => {
  it("AC-9 gives a new paged consumer stable links through pending, error and retry without retaining another cohort", () => {
    const settled = {
      cohortKey: "another-list:initial",
      phase: "settled" as const,
      page: 0,
      total: 75,
      totalPages: 3,
    };
    const { rerender } = render(<AnotherPagedConsumer {...settled} />);
    const lastPage = screen.getByRole("link", { name: "3" });
    lastPage.focus();

    rerender(
      <AnotherPagedConsumer
        {...settled}
        page={1}
        phase="pending"
        total={0}
        totalPages={2}
      />
    );
    expect(screen.getByRole("link", { name: "3" })).toBe(lastPage);
    expect(lastPage).toHaveFocus();
    expect(lastPage).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status").firstElementChild).toHaveClass(
      "invisible"
    );

    rerender(<AnotherPagedConsumer {...settled} page={1} phase="error" />);
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();

    rerender(
      <AnotherPagedConsumer
        {...settled}
        page={1}
        phase="pending"
        total={0}
        totalPages={2}
      />
    );
    expect(screen.getByRole("link", { name: "3" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<AnotherPagedConsumer {...settled} page={1} />);
    expect(screen.getByRole("status")).toHaveTextContent("26-50 of 75");

    rerender(
      <AnotherPagedConsumer
        cohortKey="another-list:new"
        page={0}
        phase="pending"
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "3" })).toBeNull();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(
      <AnotherPagedConsumer
        cohortKey="another-list:new"
        page={0}
        phase="settled"
        total={25}
        totalPages={1}
      />
    );
    expect(screen.getByRole("link", { name: "1" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("1-25 of 25");
  });

  it("AC-10 does not revive a pager after a settled zero or hidden result", () => {
    const known = {
      cohortKey: "another-list:initial",
      page: 0,
      phase: "settled" as const,
      total: 75,
      totalPages: 3,
    };
    const { rerender } = render(<AnotherPagedConsumer {...known} />);
    expect(screen.getByRole("link", { name: "3" })).toBeVisible();

    rerender(<AnotherPagedConsumer {...known} total={0} totalPages={1} />);
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();
    rerender(
      <AnotherPagedConsumer
        {...known}
        phase="pending"
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();

    rerender(<AnotherPagedConsumer {...known} />);
    expect(screen.getByRole("link", { name: "3" })).toBeVisible();
    rerender(<AnotherPagedConsumer {...known} showPagination={false} />);
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();
    rerender(
      <AnotherPagedConsumer
        {...known}
        phase="pending"
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();
  });

  it("AC-11 clears a later settled unknown total but retains through error and retry", () => {
    const known = {
      cohortKey: "another-list:initial",
      page: 0,
      phase: "settled" as const,
      total: 75,
      totalPages: 3,
    };
    const { rerender } = render(<AnotherPagedConsumer {...known} />);
    expect(screen.getByRole("link", { name: "3" })).toBeVisible();

    rerender(
      <AnotherPagedConsumer
        {...known}
        phase="unknown"
        showPagination
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "3" })).toBeNull();
    rerender(
      <AnotherPagedConsumer
        {...known}
        phase="pending"
        total={0}
        totalPages={1}
      />
    );
    expect(screen.queryByRole("link", { name: "3" })).toBeNull();

    rerender(<AnotherPagedConsumer {...known} />);
    expect(screen.getByRole("link", { name: "3" })).toBeVisible();
    rerender(<AnotherPagedConsumer {...known} phase="error" />);
    expect(screen.queryByRole("navigation", { name: "pagination" })).toBeNull();
    rerender(
      <AnotherPagedConsumer
        {...known}
        phase="pending"
        total={0}
        totalPages={1}
      />
    );
    expect(screen.getByRole("link", { name: "3" })).toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });
});

function AnotherPagedConsumer({
  cohortKey,
  page,
  phase,
  showPagination,
  total,
  totalPages,
}: {
  cohortKey: string;
  page: number;
  phase: "settled" | "pending" | "error" | "unknown";
  showPagination?: boolean;
  total: number;
  totalPages: number;
}) {
  const isPending = phase === "pending";
  return (
    <FeatureFlagAdapterProvider adapter={FEATURE_FLAGS_OFF}>
      <ProductGridTableListSurface
        retainedPagination={{
          cohortKey,
          isKnownTotal: phase === "settled",
          isPending,
          isPlaceholderPage: isPending,
          isReadError: phase === "error",
          pageSize: 25,
          total,
          totalPages,
          showPagination: showPagination ?? (phase === "settled" && total > 0),
          render: (presentation) =>
            presentation.showPagination ? (
              <ListSurfacePaginationFooter
                formatRange={RANGE_READOUT}
                isPlaceholderPage={presentation.isPlaceholderPage}
                isRangeUnsettled={isPending || phase === "unknown"}
                onPageChange={() => undefined}
                page={page}
                pageSize={25}
                rowsOnPage={phase === "settled" ? 25 : 0}
                total={presentation.total}
                totalPages={presentation.totalPages}
              />
            ) : null,
        }}
        table={<div>Another list rows</div>}
        toolbar={<div>Another list toolbar</div>}
      />
    </FeatureFlagAdapterProvider>
  );
}

const FEATURE_FLAGS_OFF = createStaticFeatureFlagAdapter({ enabledFlags: [] });
const RANGE_READOUT = (
  { from, to }: { from: number; to: number },
  total: number
) => `${from}-${to} of ${total}`;
