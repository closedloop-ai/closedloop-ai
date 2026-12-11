// @vitest-environment jsdom
import { ArtifactType } from "@repo/api/src/types/artifact";
import type { InboxArtifactTarget } from "@repo/app/inbox/components/inbox-v2-host";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { INBOX_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import InboxPage from "../page";

const embedded = vi.hoisted(() => [] as unknown[]);
const TARGET: InboxArtifactTarget = {
  id: "artifact-1",
  type: ArtifactType.Document,
  title: "Spec",
};

vi.mock("../inbox-artifact-embed", () => ({
  InboxArtifactEmbed: ({ target }: { target: unknown }) => {
    embedded.push(target);
    return null;
  },
}));
vi.mock("@repo/app/inbox/components/inbox-v2-host", () => ({
  InboxV2Host: ({
    renderArtifact,
  }: {
    renderArtifact: (target: InboxArtifactTarget) => ReactNode;
  }) => <div data-testid="first-party-inbox">{renderArtifact(TARGET)}</div>,
}));
vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: () => <header />,
}));

const NOT_FOUND_ERROR = "NEXT_HTTP_ERROR_FALLBACK;404";

function renderInbox(enabledFlags: string[]) {
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <InboxPage />
    </FeatureFlagAdapterProvider>
  );
}

describe("the Inbox route", () => {
  it("answers 404 while the Inbox nav flag is off (ISS-13525)", () => {
    expect(() => renderInbox([])).toThrow(NOT_FOUND_ERROR);
    expect(screen.queryByTestId("first-party-inbox")).toBeNull();
  });

  it("mounts the first-party Inbox with the web artifact screens", () => {
    renderInbox([INBOX_NAV_FEATURE_FLAG_KEY]);

    expect(screen.getByTestId("first-party-inbox")).toBeVisible();
    expect(embedded).toEqual([TARGET]);
  });
});
