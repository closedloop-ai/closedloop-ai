import { readFileSync } from "node:fs";
import path from "node:path";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { makeBranchDetail as detail } from "../../__tests__/branch-fixtures";
import { BranchCostToMerge } from "../branch-cost-to-merge";

const BRANCH_DETAIL_CSS = path.resolve(
  import.meta.dirname,
  "../../branch-detail.css"
);

const AT_RULE_RE = /^\s*@(?:import|source)[^;]*;/gm;

const MUTED_FOREGROUND_VAR = "var(--muted-foreground)";

function loadBranchDetailCss(): string {
  return readFileSync(BRANCH_DETAIL_CSS, "utf8").replace(AT_RULE_RE, "");
}

function injectBranchDetailStyles(): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = loadBranchDetailCss();
  document.head.appendChild(style);
  return style;
}

function renderHead() {
  const { container } = render(
    <BranchCostToMerge detail={detail({ estimatedCostUsd: 1.5 })} />
  );
  return {
    title: container.querySelector(".bq-sec-title"),
    count: container.querySelector(".bq-sec-count"),
  };
}

describe("branch-detail section head (.bq-sec-title / .bq-sec-count, FEA-4234)", () => {
  let styleEl: HTMLStyleElement | null = null;

  afterEach(() => {
    styleEl?.remove();
    styleEl = null;
  });

  it("renders the section title as a real heading (semibold, normal case), not the muted uppercase eyebrow", () => {
    styleEl = injectBranchDetailStyles();
    const { title } = renderHead();
    expect(title).not.toBeNull();
    const computed = getComputedStyle(title as Element);
    expect(computed.fontWeight).toBe("600");
    expect(computed.textTransform).not.toBe("uppercase");
    expect(computed.color).not.toBe(MUTED_FOREGROUND_VAR);
  });

  it("renders the section total with the prototype's subordinate count treatment", () => {
    styleEl = injectBranchDetailStyles();
    const { title, count } = renderHead();
    expect(title).not.toBeNull();
    expect(count).not.toBeNull();
    const titleStyle = getComputedStyle(title as Element);
    const countStyle = getComputedStyle(count as Element);
    expect(titleStyle.color).not.toBe(MUTED_FOREGROUND_VAR);
    expect(countStyle.color).toBe(MUTED_FOREGROUND_VAR);
    expect(countStyle.fontSize).toBe("var(--text-xs)");
  });
});
