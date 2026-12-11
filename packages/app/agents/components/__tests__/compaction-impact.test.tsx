import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkflowCompactionImpactData } from "@repo/app/agents/lib/session-types";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import { CompactionImpact } from "../compaction-impact";

const COMPONENT_PATH = join(import.meta.dirname, "..", "compaction-impact.tsx");

const data: WorkflowCompactionImpactData = {
  totalCompactions: 74,
  tokensRecovered: 12_500,
  sessionsWithCompactions: 3,
  totalSessions: 8,
  perSession: [
    { sessionId: "session-a", compactions: 40 },
    { sessionId: "session-b", compactions: 34 },
  ],
};

function importedModuleSpecifiers(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const specifiers: string[] = [];
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      specifiers.push(statement.moduleSpecifier.text);
    }
  }
  return specifiers;
}

function importedNames(path: string): Set<string> {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const names = new Set<string>();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

describe("CompactionImpact source imports (FEA-3967 migration guard)", () => {
  it("imports the canonical MetricCard", () => {
    const specifiers = importedModuleSpecifiers(COMPONENT_PATH);
    const names = importedNames(COMPONENT_PATH);

    expect(names.has("MetricCard")).toBe(true);
    expect(
      specifiers.some((spec) => spec.endsWith("/primitives/metric-card"))
    ).toBe(true);
  });

  it("does not reintroduce the retired WorkflowStatTile", () => {
    const specifiers = importedModuleSpecifiers(COMPONENT_PATH);
    const names = importedNames(COMPONENT_PATH);

    expect(names.has("WorkflowStatTile")).toBe(false);
    expect(specifiers.some((spec) => spec.includes("workflow-stat-tile"))).toBe(
      false
    );
  });
});

describe("CompactionImpact render", () => {
  it("routes label, value, and caption into the MetricCard slots", () => {
    render(<CompactionImpact data={data} />);

    const totalLabel = screen.getByText("Total compactions");
    const totalCard = totalLabel.closest("[data-slot='card']");
    expect(totalCard).not.toBeNull();
    expect(
      totalCard?.querySelector("[data-slot='card-title']")?.textContent
    ).toContain("74");

    expect(
      totalCard?.querySelector("[data-slot='card-content']")?.textContent
    ).toContain("3 of 8 sessions compacted");

    expect(screen.getByText("Recovered tokens")).toBeInTheDocument();
  });

  it("renders the plain compaction count in full digits, not compact notation", () => {
    render(<CompactionImpact data={{ ...data, totalCompactions: 1400 }} />);

    const card = screen
      .getByText("Total compactions")
      .closest("[data-slot='card']");
    const value = card?.querySelector("[data-slot='card-title']")?.textContent;
    expect(value).toContain("1,400");
    expect(value).not.toContain("1.4K");
  });

  it("keeps the enclosing Section heading", () => {
    render(<CompactionImpact data={data} />);

    expect(screen.getByText("Compaction impact")).toBeInTheDocument();
  });
});

describe("CompactionImpact under metric-card-hide-unavailable", () => {
  it("keeps both cards for a real zero", () => {
    renderGated({ ...data, totalCompactions: 0, tokensRecovered: 0 });

    expect(screen.getByText("Total compactions")).toBeInTheDocument();
    expect(screen.getByText("Recovered tokens")).toBeInTheDocument();
    const card = screen
      .getByText("Total compactions")
      .closest("[data-slot='card']");
    expect(
      card?.querySelector("[data-slot='card-title']")?.textContent
    ).toContain("0");
  });

  it("retires only the absent card and keeps its rowmate", () => {
    renderGated(withAbsent({ totalCompactions: null }));

    expect(screen.queryByText("Total compactions")).not.toBeInTheDocument();
    expect(screen.getByText("Recovered tokens")).toBeInTheDocument();
  });

  it("retires the absent Recovered tokens card, not a formatted zero", () => {
    renderGated(withAbsent({ tokensRecovered: null }));

    expect(screen.queryByText("Recovered tokens")).not.toBeInTheDocument();
    expect(screen.getByText("Total compactions")).toBeInTheDocument();
  });

  it("keeps the whole row when both counts are absent", () => {
    renderGated(withAbsent({ totalCompactions: null, tokensRecovered: null }));

    expect(screen.getByText("Total compactions")).toBeInTheDocument();
    expect(screen.getByText("Recovered tokens")).toBeInTheDocument();
    expect(screen.getByText("Compaction impact")).toBeInTheDocument();
    expect(screen.getByText("session-a")).toBeInTheDocument();
  });
});

function renderGated(impact: WorkflowCompactionImpactData) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <CompactionImpact data={impact} />
    </FeatureFlagAdapterProvider>
  );
}

type WireCompactionImpact = Omit<
  WorkflowCompactionImpactData,
  "totalCompactions" | "tokensRecovered"
> & {
  totalCompactions: number | null;
  tokensRecovered: number | null;
};

function withAbsent(
  over: Partial<WireCompactionImpact>
): WorkflowCompactionImpactData {
  const wire: WireCompactionImpact = { ...data, ...over };
  return wire as WorkflowCompactionImpactData;
}
