import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { GitHubConnectAction } from "../../../github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "../../../github/lib/github-connect-copy";
import type { GitHubConnectTarget } from "../../../github/lib/github-connect-target";
import { GatedMetricIndicatorVariant } from "../../../shared/components/gated-metric-indicator";
import { ConnectGitHubIndicator } from "../connect-github-indicator";

const EXPLANATION_RE = /light up this metric/i;
const CONNECT_GITHUB_RE = /connect (?:to )?github/i;
const CONNECT_HREF = "/api/integrations/github";

describe("ConnectGitHubIndicator", () => {
  it("renders the connect explanation with no GitHub/data dependency", () => {
    render(<ConnectGitHubIndicator />);
    expect(screen.getByText(EXPLANATION_RE)).toBeInTheDocument();
  });

  it("renders no CTA button when no connect target is given (informational only)", () => {
    render(<ConnectGitHubIndicator />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("fires the target's handler when the CTA button is clicked", () => {
    const onConnect = vi.fn();
    render(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, onConnect }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: CONNECT_GITHUB_RE }));

    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("renders a native link CTA for an href target", () => {
    renderWithNavigation(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, href: CONNECT_HREF }}
      />
    );

    expect(
      screen.getByRole("link", { name: CONNECT_GITHUB_RE })
    ).toHaveAttribute("href", CONNECT_HREF);
  });

  it("renders no inert link when the target owns a handler (FEA-3280)", () => {
    const onConnect = vi.fn();
    renderWithNavigation(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, onConnect }}
      />
    );

    expect(
      screen.queryByRole("link", { name: CONNECT_GITHUB_RE })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: CONNECT_GITHUB_RE }));

    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it("refuses an href and a handler on the same target at compile time (FEA-3280)", () => {
    const bothShapes = {
      action: GitHubConnectAction.Connect,
      href: CONNECT_HREF,
      onConnect: () => undefined,
    };
    // @ts-expect-error — a connect target carries an href OR a handler, never
    const target: GitHubConnectTarget = bothShapes;

    expect(target.action).toBe(GitHubConnectAction.Connect);
  });

  it.each(Object.values(GitHubConnectAction))(
    "labels the CTA and explanation from the copy map for %s",
    (action) => {
      const copy = GITHUB_CONNECT_COPY[action];
      render(
        <ConnectGitHubIndicator connect={{ action, onConnect: vi.fn() }} />
      );

      expect(
        screen.getByRole("button", { name: copy.ctaLabel })
      ).toBeInTheDocument();
      expect(screen.getByText(copy.gatedMetricExplanation)).toBeInTheDocument();
    }
  );

  it("defaults to the first-time connect action with no target", () => {
    render(<ConnectGitHubIndicator />);

    expect(
      screen.getByText(
        GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation
      )
    ).toBeInTheDocument();
  });

  it("keeps compact layout narrow-card friendly", () => {
    const { container, rerender } = render(<ConnectGitHubIndicator />);
    const centered = (container.firstChild as HTMLElement).className;
    expect(centered).toContain("flex-col");
    expect(centered).toContain("items-center");
    expect(centered).toContain("text-center");

    rerender(
      <ConnectGitHubIndicator variant={GatedMetricIndicatorVariant.Card} />
    );
    const card = (container.firstChild as HTMLElement).className;
    expect(card).toContain("items-start");
    expect(card).not.toContain("text-center");
  });

  it("renders the card's inline ask, not the gated-metric sentence (ISS-11476)", () => {
    const copy = GITHUB_CONNECT_COPY[GitHubConnectAction.Connect];
    const cardLabel = copy.cardCtaLabel ?? copy.ctaLabel;
    const { container } = render(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, onConnect: vi.fn() }}
        variant={GatedMetricIndicatorVariant.Card}
        withSupportingCopy
      />
    );

    expect(screen.getByRole("button", { name: cardLabel })).toBeInTheDocument();
    expect(container.textContent).toBe(
      `${cardLabel} ${copy.cardSupportingCopy}`
    );
    expect(screen.queryByText(copy.gatedMetricExplanation)).toBeNull();
    expect(container.querySelector("svg")).toBeNull();
  });

  it("keeps the dashboard's supporting sentence off a card that did not ask for it", () => {
    const copy = GITHUB_CONNECT_COPY[GitHubConnectAction.Connect];
    const { container } = render(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, onConnect: vi.fn() }}
        variant={GatedMetricIndicatorVariant.Card}
      />
    );

    expect(container.textContent).toBe(copy.cardCtaLabel ?? copy.ctaLabel);
  });

  it("words a card's ask for the action it performs", () => {
    const copy = GITHUB_CONNECT_COPY[GitHubConnectAction.Reconnect];
    const { container } = render(
      <ConnectGitHubIndicator
        connect={{
          action: GitHubConnectAction.Reconnect,
          onConnect: vi.fn(),
        }}
        variant={GatedMetricIndicatorVariant.Card}
        withSupportingCopy
      />
    );

    expect(
      screen.getByRole("button", { name: copy.ctaLabel })
    ).toBeInTheDocument();
    expect(container.textContent).toBe(copy.ctaLabel);
  });

  it("degrades a card with no connect target to the explanation and no control", () => {
    render(
      <ConnectGitHubIndicator variant={GatedMetricIndicatorVariant.Card} />
    );

    expect(
      screen.getByText(
        GITHUB_CONNECT_COPY[GitHubConnectAction.Connect].gatedMetricExplanation
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the explanation on a placement with no label beside it", () => {
    const copy = GITHUB_CONNECT_COPY[GitHubConnectAction.Connect];
    render(
      <ConnectGitHubIndicator
        connect={{ action: GitHubConnectAction.Connect, onConnect: vi.fn() }}
        variant={GatedMetricIndicatorVariant.Centered}
      />
    );

    expect(screen.getByText(copy.gatedMetricExplanation)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: copy.ctaLabel })
    ).toBeInTheDocument();
  });
});

function renderWithNavigation(children: ReactNode) {
  const memory = createMemoryNavigation();
  return render(
    <NavigationProvider adapter={memory.adapter}>{children}</NavigationProvider>
  );
}
