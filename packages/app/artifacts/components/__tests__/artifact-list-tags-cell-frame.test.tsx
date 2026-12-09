import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactListCell } from "../artifact-list-cells";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));

describe("ArtifactListCell tags", () => {
  it("draws no column divider of its own: the grid cell draws it", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <TooltipProvider>
          <ArtifactListCell
            columnId="tags"
            document={createMockDocument({
              tags: [{ id: "tag-1", name: "Design system", color: "purple" }],
            })}
            editHandlers={{}}
          />
        </TooltipProvider>
      </AppCoreStoryProviders>
    );
    expect(container).toHaveTextContent("Design system");
    expect(container.querySelector(".border-l")).toBeNull();
  });
});
