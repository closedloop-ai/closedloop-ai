// @vitest-environment jsdom
import { DocumentsCreateAction } from "@repo/app/documents/components/index/documents-create-action";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/components/index/document-creation-dialog",
  () => ({
    DocumentCreationDialog: () => null,
  })
);

afterEach(cleanup);

function mount(enabledFlags: readonly string[]) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <DocumentsCreateAction label="Add document" />
    </FeatureFlagAdapterProvider>
  );
}

describe("ISS-13035 Documents create button size", () => {
  it("DOCS-CREATE-1 uses the small header action", () => {
    mount([]);
    const className = screen.getByRole("button", {
      name: "Add document",
    }).className;
    expect(className).toContain("h-8");
    expect(className).not.toContain("h-9");
  });
});
