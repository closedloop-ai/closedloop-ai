// @vitest-environment node

import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

describe("SidebarProvider SSR purity (FEA-3861)", () => {
  it("server-renders without touching document or window before mount", () => {
    expect(() =>
      renderToString(
        <SidebarProvider defaultOpen>
          <div>content</div>
        </SidebarProvider>
      )
    ).not.toThrow();
  });
});
