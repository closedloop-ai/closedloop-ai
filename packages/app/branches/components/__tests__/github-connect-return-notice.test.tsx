import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  GitHubConnectReturnNotice,
  GitHubConnectReturnVariant,
} from "../github-connect-return-notice";

const RAW_EMERALD_UTILITIES = [
  "bg-emerald-50",
  "border-emerald-200",
  "text-emerald-900",
];
const RAW_RED_UTILITIES = ["bg-red-50", "border-red-200", "text-red-900"];

describe("GitHubConnectReturnNotice (FEA-4067)", () => {
  it("renders the connected state through the DS Alert success tokens", () => {
    render(
      <GitHubConnectReturnNotice status={GitHubConnectReturnStatus.Connected} />
    );

    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent(
      "GitHub is connected. Branch data is refreshing."
    );
    expect(alert.className).toContain("bg-success/12");
    expect(alert.className).toContain("border-success/30");
    for (const utility of RAW_EMERALD_UTILITIES) {
      expect(alert.className).not.toContain(utility);
    }
  });

  it("announces the passive connected confirmation politely, not assertively", () => {
    render(
      <GitHubConnectReturnNotice status={GitHubConnectReturnStatus.Connected} />
    );

    const alert = screen.getByRole("status");
    expect(alert).toHaveAttribute("aria-live", "polite");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the error state through the DS Alert destructive tokens", () => {
    render(
      <GitHubConnectReturnNotice status={GitHubConnectReturnStatus.Error} />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "GitHub did not connect. Local branch data is still available."
    );
    expect(alert.className).toContain("bg-destructive/12");
    expect(alert.className).toContain("border-destructive/30");
    for (const utility of RAW_RED_UTILITIES) {
      expect(alert.className).not.toContain(utility);
    }
  });

  it("puts the copy in Alert's content column via AlertDescription", () => {
    render(
      <GitHubConnectReturnNotice status={GitHubConnectReturnStatus.Error} />
    );

    const description = screen
      .getByRole("alert")
      .querySelector('[data-slot="alert-description"]');
    expect(description).not.toBeNull();
    expect(description).toHaveTextContent(
      "GitHub did not connect. Local branch data is still available."
    );
  });

  it("renders the detail-variant chrome without changing the copy", () => {
    render(
      <GitHubConnectReturnNotice
        status={GitHubConnectReturnStatus.Connected}
        variant={GitHubConnectReturnVariant.Detail}
      />
    );

    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent(
      "GitHub is connected. Branch data is refreshing."
    );
    expect(alert.className).toContain("rounded-none");
    expect(alert.className).toContain("border-x-0");
    expect(alert.className).toContain("bg-success/12");
  });

  it("renders the detail-variant error state through destructive tokens", () => {
    render(
      <GitHubConnectReturnNotice
        status={GitHubConnectReturnStatus.Error}
        variant={GitHubConnectReturnVariant.Detail}
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "GitHub did not connect. Local branch data is still available."
    );
    expect(alert.className).toContain("bg-destructive/12");
    for (const utility of RAW_RED_UTILITIES) {
      expect(alert.className).not.toContain(utility);
    }
  });

  it("renders nothing for a missing or unrecognized status", () => {
    const { container, rerender } = render(
      <GitHubConnectReturnNotice status={null} />
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(container).toBeEmptyDOMElement();

    rerender(<GitHubConnectReturnNotice status="pending" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
