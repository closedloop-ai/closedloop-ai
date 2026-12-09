import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import { render, waitFor } from "@testing-library/react";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const COLLAPSED_CHEVRON_CLASS = "-rotate-90";
const PERSIST_KEY = "test:sidebar-collapsible:open";

function labsSection() {
  return (
    <SidebarProvider>
      <SidebarCollapsibleSection
        defaultOpen
        persistenceKey={PERSIST_KEY}
        title="Labs"
      >
        <div>labs content</div>
      </SidebarCollapsibleSection>
    </SidebarProvider>
  );
}

describe("SidebarCollapsibleSection SSR/hydration safety (FEA-4125 follow-up)", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  afterEach(() => {
    globalThis.localStorage.clear();
  });

  it("hydrates SSR markup without a recoverable error when a differing collapsed state is persisted", async () => {
    globalThis.localStorage.setItem(PERSIST_KEY, "false");

    const serverHtml = renderToString(labsSection());
    expect(serverHtml).not.toContain(COLLAPSED_CHEVRON_CLASS);

    const container = document.createElement("div");
    container.innerHTML = serverHtml;
    document.body.appendChild(container);

    const recoverableErrors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot> | undefined;
    // biome-ignore lint/suspicious/useAwait: act's async form requires an async callback even when the body is sync.
    await act(async () => {
      root = hydrateRoot(container, labsSection(), {
        onRecoverableError: (error) => {
          recoverableErrors.push(error);
        },
      });
    });

    expect(recoverableErrors).toEqual([]);

    await waitFor(() =>
      expect(container.innerHTML).toContain(COLLAPSED_CHEVRON_CLASS)
    );

    // biome-ignore lint/suspicious/useAwait: act's async form requires an async callback even when the body is sync.
    await act(async () => {
      root?.unmount();
    });
    container.remove();
  });

  it("applies the persisted collapsed state after mount", async () => {
    globalThis.localStorage.setItem(PERSIST_KEY, "false");

    const { container } = render(labsSection());

    await waitFor(() =>
      expect(container.innerHTML).toContain(COLLAPSED_CHEVRON_CLASS)
    );
  });
});
