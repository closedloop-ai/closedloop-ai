import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  AutonomyChip,
  HarnessChip,
  ModelChip,
  SESSION_AUTONOMY_CHIP_TEST_ID,
  SESSION_HARNESS_CHIP_TEST_ID,
  SESSION_MODEL_CHIP_TEST_ID,
} from "../session-cell-chips";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

describe("HarnessChip", () => {
  it("renders the harness display name as the pill's whole content", () => {
    render(<HarnessChip harness="claude" />);
    const chip = screen.getByTestId(SESSION_HARNESS_CHIP_TEST_ID);
    expect(chip).toHaveTextContent("Claude");
    expect(chip.querySelector("svg")).toBeNull();
    expect(chip.querySelector("span.rounded-full")).toBeNull();
  });

  it("degrades an unknown harness to its raw string rather than fabricating a label", () => {
    render(<HarnessChip harness="some-new-harness" />);
    expect(screen.getByTestId(SESSION_HARNESS_CHIP_TEST_ID)).toHaveTextContent(
      "some-new-harness"
    );
  });

  it("truncates rather than hard-clipping a long unknown harness", () => {
    render(<HarnessChip harness="a-very-long-unrecognized-harness-id" />);
    const label = screen
      .getByTestId(SESSION_HARNESS_CHIP_TEST_ID)
      .querySelector("span");
    expect(label?.className).toContain("truncate");
  });

  it("stays out of the tab order — it carries no tooltip to reach", () => {
    render(<HarnessChip harness="claude" />);
    expect(
      screen.getByTestId(SESSION_HARNESS_CHIP_TEST_ID).getAttribute("tabindex")
    ).toBeNull();
  });
});

describe("ModelChip", () => {
  it("labels with the model id and explains provider · model in the tooltip", () => {
    render(<ModelChip model="claude-opus-4-8" />);
    expect(screen.getByTestId(SESSION_MODEL_CHIP_TEST_ID)).toHaveTextContent(
      "claude-opus-4-8"
    );
    expect(screen.getByTestId("tooltip-content")).toHaveTextContent(
      "Anthropic · claude-opus-4-8"
    );
  });

  it.each([
    ["claude-sonnet-5", "Anthropic", "text-primary"],
    ["gpt-5.5", "OpenAI", "text-success"],
    ["gemini-3-pro", "Google", "text-info"],
    ["unknown-model-2026", "Model", "text-muted-foreground"],
  ])(
    "attributes %s to %s with the matching dot token",
    (model, provider, dotToken) => {
      render(<ModelChip model={model} />);
      expect(screen.getByTestId("tooltip-content")).toHaveTextContent(
        `${provider} · ${model}`
      );
      const dot = screen
        .getByTestId(SESSION_MODEL_CHIP_TEST_ID)
        .querySelector("span[aria-hidden]");
      expect(dot).not.toBeNull();
      expect(dot?.className).toContain(dotToken);
    }
  );
});

describe("tooltip triggers are keyboard-reachable", () => {
  it.each([
    [SESSION_MODEL_CHIP_TEST_ID, <ModelChip key="m" model="gpt-5.5" />],
    [SESSION_AUTONOMY_CHIP_TEST_ID, <AutonomyChip autonomy={84} key="a" />],
  ])("%s is focusable", (testId, element) => {
    render(element);
    expect(screen.getByTestId(testId).getAttribute("tabindex")).toBe("0");
  });
});

describe("AutonomyChip", () => {
  it.each([
    [84, "High"],
    [50, "Mixed"],
    [12, "Guided"],
  ])(
    "renders score %i as the %s tier pill, score tooltip-only",
    (score, tier) => {
      render(<AutonomyChip autonomy={score} />);
      const chip = screen.getByTestId(SESSION_AUTONOMY_CHIP_TEST_ID);
      expect(chip).toHaveTextContent(tier);
      expect(chip.textContent).not.toContain(String(score));
      expect(screen.getByTestId("tooltip-content")).toHaveTextContent(
        `Autonomy score ${score} of 100`
      );
    }
  );
});

describe("SessionsTable cell wiring (ISS-6005 treatments)", () => {
  it("renders the three pills from a full row, with the score absent from the grid", () => {
    const row = createSessionTableRowFixture({
      autonomy: 84,
      harness: "codex",
      model: "gpt-5.5",
    });
    render(
      <SessionsTable
        items={[row]}
        mode="expanded"
        renderName={(item, className) => (
          <span className={className}>{item.name}</span>
        )}
      />
    );

    expect(screen.getByTestId(SESSION_HARNESS_CHIP_TEST_ID)).toHaveTextContent(
      "Codex"
    );
    const modelChip = screen.getByTestId(SESSION_MODEL_CHIP_TEST_ID);
    expect(modelChip).toHaveTextContent("gpt-5.5");
    const autonomyChip = screen.getByTestId(SESSION_AUTONOMY_CHIP_TEST_ID);
    expect(autonomyChip).toHaveTextContent("High");
    expect(
      within(autonomyChip.parentElement as HTMLElement).queryByText("84")
    ).toBeNull();
  });
});
