import { Priority } from "@closedloop-ai/loops-api/common";
import { DocumentStatus, IssueStatus } from "@closedloop-ai/loops-api/document";
import {
  DocumentStatusBadge,
  IssuePriorityBadge,
  IssueStatusBadge,
  StatusBadge,
} from "@repo/app/shared/components/status-badge";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { PRIORITY_LABEL_UNKNOWN } from "@repo/design-system/lib/vocabulary/priority-order";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  cleanup();
});

const SKEWED_MEMBER = "BLOCKER";

describe("StatusBadge", () => {
  const colorMap = {
    open: "bg-success/10 text-success",
    closed: "bg-muted text-muted-foreground",
  };

  it("renders the raw status text using the matching color entry", () => {
    render(<StatusBadge colorMap={colorMap} status="open" />);
    const badge = screen.getByText("open");
    expect(badge.className).toContain("bg-success/10");
  });

  it("falls back to the caller's defaultStyle for an unknown status", () => {
    render(
      <StatusBadge
        colorMap={colorMap}
        defaultStyle="bg-warning/10"
        status="pending-review"
      />
    );
    const badge = screen.getByText("pending-review");
    expect(badge.className).toContain("bg-warning/10");
    expect(badge.className).not.toContain("bg-success/10");
  });

  it("falls back to the color map's first entry when no defaultStyle is given", () => {
    render(<StatusBadge colorMap={colorMap} status="unknown-status" />);
    const badge = screen.getByText("unknown-status");
    expect(badge.className).toContain("bg-success/10");
  });

  it("merges a caller-supplied className", () => {
    render(
      <StatusBadge className="extra-class" colorMap={colorMap} status="open" />
    );
    expect(screen.getByText("open").className).toContain("extra-class");
  });
});

describe("DocumentStatusBadge", () => {
  const cases: [DocumentStatus, string, string][] = [
    [DocumentStatus.Draft, "Draft", "bg-muted"],
    [DocumentStatus.InReview, "In Review", "bg-info/10"],
    [DocumentStatus.ChangesRequested, "Changes Requested", "bg-warning/10"],
    [DocumentStatus.Approved, "Approved", "bg-success/10"],
    [DocumentStatus.Executed, "Executed", "bg-success/10"],
    [DocumentStatus.Obsolete, "Obsolete", "bg-muted"],
  ];

  for (const [status, label, colorUtility] of cases) {
    it(`renders ${status} as "${label}"`, () => {
      render(<DocumentStatusBadge status={status} />);
      const badge = screen.getByText(label);
      expect(badge.className).toContain(colorUtility);
    });
  }
});

describe("IssueStatusBadge", () => {
  const cases: [IssueStatus, string, string][] = [
    [IssueStatus.Triage, "Triage", "bg-ai/10"],
    [IssueStatus.Backlog, "Backlog", "bg-muted"],
    [IssueStatus.Todo, "Todo", "bg-warning/10"],
    [IssueStatus.InProgress, "In Progress", "bg-info/10"],
    [IssueStatus.InReview, "In Review", "bg-info/10"],
    [IssueStatus.Blocked, "Blocked", "bg-destructive/10"],
    [IssueStatus.Done, "Done", "bg-success/10"],
    [IssueStatus.Canceled, "Canceled", "bg-muted"],
  ];

  for (const [status, label, colorUtility] of cases) {
    it(`renders ${status} as "${label}"`, () => {
      render(<IssueStatusBadge status={status} />);
      const badge = screen.getByText(label);
      expect(badge.className).toContain(colorUtility);
    });
  }
});

describe("IssuePriorityBadge (ISS-9307 champion)", () => {
  for (const priority of [
    Priority.Low,
    Priority.Medium,
    Priority.High,
    Priority.Urgent,
  ]) {
    it(`renders ${priority} as "${PRIORITY_LABELS[priority]}" through the champion mark`, () => {
      const { container } = render(<IssuePriorityBadge priority={priority} />);
      expect(screen.getByText(PRIORITY_LABELS[priority])).toBeTruthy();
      expect(
        container.querySelector('[data-slot="artifact-priority"]')
      ).not.toBeNull();
    });
  }

  it("names a member this build does not know, rather than an empty pill", () => {
    render(<IssuePriorityBadge priority={SKEWED_MEMBER as Priority} />);
    expect(screen.getByText(PRIORITY_LABEL_UNKNOWN)).toBeTruthy();
  });

  it("tells High and Urgent apart, which the forked tone map could not", () => {
    const high = render(<IssuePriorityBadge priority={Priority.High} />);
    const highTone =
      high.container.querySelector('[data-slot="priority-badge"]')?.className ??
      "";
    cleanup();
    const urgent = render(<IssuePriorityBadge priority={Priority.Urgent} />);
    const urgentTone =
      urgent.container.querySelector('[data-slot="priority-badge"]')
        ?.className ?? "";
    expect(highTone).not.toBe("");
    expect(urgentTone).not.toBe("");
    expect(highTone).not.toBe(urgentTone);
  });
});
