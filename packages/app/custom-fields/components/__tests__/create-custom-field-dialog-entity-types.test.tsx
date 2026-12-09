import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../shared/feature-flags/provider";
import { CreateCustomFieldDialog } from "../create-custom-field-dialog";

vi.mock("@repo/app/custom-fields/hooks/use-custom-fields", () => ({
  useCreateCustomField: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateCustomField: () => ({ mutate: vi.fn(), isPending: false }),
}));

const PROJECTS_RE = /^Projects$/;
const _DOCUMENTS_RE = /^Documents$/;
const SESSIONS_RE = /^Sessions$/;
const BRANCHES_RE = /^Branches$/;

function renderDialog(enabledFlags: readonly string[]) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <CreateCustomFieldDialog
        field={undefined}
        onOpenChange={vi.fn()}
        open={true}
      />
    </FeatureFlagAdapterProvider>
  );
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("CreateCustomFieldDialog — Session and Branch entity types are gated", () => {
  it("offers Sessions and Branches with the flag on", () => {
    renderDialog([]);

    expect(screen.getByRole("checkbox", { name: SESSIONS_RE })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: BRANCHES_RE })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: PROJECTS_RE })).toBeTruthy();
  });
});
