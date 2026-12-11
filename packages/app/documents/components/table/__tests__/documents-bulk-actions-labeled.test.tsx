// @vitest-environment jsdom

import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DocumentsBulkActions } from "../documents-bulk-actions";
import { DocumentsSelectionBar } from "../documents-selection-bar";

const ROWS = [makeArtifact({ id: "doc-1" }), makeArtifact({ id: "doc-2" })];

describe("DocumentsBulkActions on the labeled bar", () => {
  it.each(["Change Status", "Change Priority"])(
    "draws %s as its labeled button",
    (label) => {
      render(
        <AppCoreStoryProviders>
          <TooltipProvider>
            <DocumentsBulkActions
              onClear={vi.fn()}
              onRetain={vi.fn()}
              rowIds={ROWS.map((row) => row.id)}
              selectedRows={ROWS}
            />
          </TooltipProvider>
        </AppCoreStoryProviders>
      );

      expect(screen.getByRole("button", { name: label })).toHaveTextContent(
        label
      );
    }
  );
});

describe("DocumentsSelectionBar with the rail flag off", () => {
  it.each(["Change Status", "Change Priority"])(
    "draws %s as its labeled button",
    (label) => {
      render(
        <AppCoreStoryProviders>
          <TooltipProvider>
            <DocumentsSelectionBar
              canBulkDelete
              canBulkMove
              canMerge={false}
              canUseDocumentActions
              onBulkDelete={vi.fn()}
              onBulkMove={vi.fn()}
              onClear={vi.fn()}
              onMerge={vi.fn()}
              onRetain={vi.fn()}
              selectedIds={ROWS.map((row) => row.id)}
              selectedRows={ROWS}
            />
          </TooltipProvider>
        </AppCoreStoryProviders>
      );

      expect(screen.getByRole("button", { name: label })).toHaveTextContent(
        label
      );
    }
  );
});
