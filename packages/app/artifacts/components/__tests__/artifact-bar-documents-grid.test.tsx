// @vitest-environment jsdom

import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ArtifactBar } from "../artifact-bar";
import { DOCUMENTS_PROTOTYPE_METRICS } from "../artifact-list-model";

afterEach(cleanup);

describe("ISS-13626 AC-1 AC-2 AC-3 AC-4; PRD-798 L-03; ISS-13111 B4 Documents metric grid", () => {
  it("keeps all five cards in the shared scrollable metric track at card width", () => {
    const metrics = DOCUMENTS_PROTOTYPE_METRICS.map((metric) => ({
      ...metric,
      value: 1,
    }));
    const { container } = render(
      <ArtifactBar
        metrics={metrics}
        visibleMetricKeys={new Set(metrics.map((metric) => metric.key))}
      />
    );
    const cards = Array.from(container.querySelectorAll('[data-slot="card"]'));
    expect(cards).toHaveLength(DOCUMENTS_PROTOTYPE_METRICS.length);

    const track = cards[0]?.parentElement;
    expect(track).toHaveClass("flex", "overflow-x-auto");
    for (const [index, card] of cards.entries()) {
      expect(card.parentElement).toBe(track);
      expect(card).toHaveClass(
        "shrink-0",
        "basis-[calc(100%_-_2.5rem)]",
        "md:flex-1",
        "md:basis-auto"
      );
      expect(
        screen.getByText(DOCUMENTS_PROTOTYPE_METRICS[index]?.label ?? "")
      ).toBeInTheDocument();
    }
  });

  it("lets the design-shell band own the inset without changing the metric track", () => {
    const metrics = DOCUMENTS_PROTOTYPE_METRICS.map((metric) => ({
      ...metric,
      value: 1,
    }));
    const { container } = render(
      <ArtifactBar
        inset={false}
        metrics={metrics}
        visibleMetricKeys={new Set(metrics.map((metric) => metric.key))}
      />
    );

    expect(container.firstElementChild).toHaveClass("flex", "overflow-x-auto");
    expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(
      DOCUMENTS_PROTOTYPE_METRICS.length
    );
  });

  it("ISS-14567 skeletons a valueless card while the host read is pending", () => {
    const [counted, pending] = DOCUMENTS_PROTOTYPE_METRICS;
    const metrics = [
      { ...counted, value: 3 },
      { ...pending, value: null },
    ];
    const { container } = render(
      <ArtifactBar
        loading
        metrics={metrics}
        visibleMetricKeys={new Set(metrics.map((metric) => metric.key))}
      />
    );

    const cards = container.querySelectorAll('[data-slot="card"]');
    expect(cards[0]?.querySelector('[data-slot="skeleton"]')).toBeNull();
    expect(cards[1]?.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(
      screen.queryByText(METRIC_CARD_NO_DATA_LABEL)
    ).not.toBeInTheDocument();
  });

  it("returns no empty metric track when all five cards are hidden", () => {
    const metrics = DOCUMENTS_PROTOTYPE_METRICS.map((metric) => ({
      ...metric,
      value: 1,
    }));
    const { container } = render(
      <ArtifactBar metrics={metrics} visibleMetricKeys={new Set()} />
    );

    expect(container.childElementCount).toBe(0);
  });
});
