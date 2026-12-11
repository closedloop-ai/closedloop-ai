import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  DEMOTED_HEADING_ATTRIBUTE,
  ThirdPartyHeadingScope,
} from "../third-party-heading-scope";

const EmbeddedAccountUi = () => (
  <div>
    <h1>Account</h1>
    <h1>Profile details</h1>
  </div>
);

const SettingsPageShell = ({ children }: { children: React.ReactNode }) => (
  <div>
    <h1>Settings</h1>
    {children}
  </div>
);

describe("ThirdPartyHeadingScope", () => {
  it("leaves the page with exactly one level-1 heading, and it is the page's own", async () => {
    render(
      <SettingsPageShell>
        <ThirdPartyHeadingScope>
          <EmbeddedAccountUi />
        </ThirdPartyHeadingScope>
      </SettingsPageShell>
    );

    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)
      ).toEqual(["Settings"]);
    });
  });

  it("exposes the embed's headings one level below the page heading", async () => {
    render(
      <SettingsPageShell>
        <ThirdPartyHeadingScope>
          <EmbeddedAccountUi />
        </ThirdPartyHeadingScope>
      </SettingsPageShell>
    );

    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
      ).toEqual(["Account", "Profile details"]);
    });
  });

  it("demotes headings the embed mounts AFTER the scope has mounted", async () => {
    const { container } = render(
      <ThirdPartyHeadingScope>
        <div data-testid="embed-root" />
      </ThirdPartyHeadingScope>
    );
    await waitFor(() =>
      expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0)
    );

    const embedRoot = screen.getByTestId("embed-root");
    const late = container.ownerDocument.createElement("h1");
    late.textContent = "Security";
    embedRoot.append(late);

    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
      ).toEqual(["Security"]);
    });
    expect(screen.queryAllByRole("heading", { level: 1 })).toHaveLength(0);
  });

  it("honours an explicit level so a nested embed does not skip one", async () => {
    render(
      <ThirdPartyHeadingScope level={3}>
        <EmbeddedAccountUi />
      </ThirdPartyHeadingScope>
    );

    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)
      ).toEqual(["Account", "Profile details"]);
    });
    expect(screen.queryAllByRole("heading", { level: 2 })).toHaveLength(0);
  });

  it("re-exposes already-demoted headings when the requested level changes", async () => {
    const { rerender } = render(
      <ThirdPartyHeadingScope level={2}>
        <EmbeddedAccountUi />
      </ThirdPartyHeadingScope>
    );
    await waitFor(() =>
      expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(2)
    );

    rerender(
      <ThirdPartyHeadingScope level={3}>
        <EmbeddedAccountUi />
      </ThirdPartyHeadingScope>
    );

    await waitFor(() => {
      expect(
        screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)
      ).toEqual(["Account", "Profile details"]);
    });
    expect(screen.queryAllByRole("heading", { level: 2 })).toHaveLength(0);
  });

  it("marks each heading once, so the observer's re-entrant passes are idempotent", async () => {
    const { container } = render(
      <ThirdPartyHeadingScope>
        <EmbeddedAccountUi />
      </ThirdPartyHeadingScope>
    );

    await waitFor(() =>
      expect(
        container.querySelectorAll(`[${DEMOTED_HEADING_ATTRIBUTE}]`)
      ).toHaveLength(2)
    );
  });

  it("leaves headings outside the scope alone", async () => {
    render(
      <SettingsPageShell>
        <ThirdPartyHeadingScope>
          <EmbeddedAccountUi />
        </ThirdPartyHeadingScope>
      </SettingsPageShell>
    );

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 1, name: "Settings" })
      ).not.toHaveAttribute(DEMOTED_HEADING_ATTRIBUTE)
    );
  });
});
