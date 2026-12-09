import type { DocumentDetail } from "@repo/api/src/types/document";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentDueDateValue } from "../document-shell-details-values";

const mutateAsync = vi.fn<(variables: unknown) => Promise<unknown>>();

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({ mutateAsync }),
}));

const CHICAGO = "America/Chicago";
const TOKYO = "Asia/Tokyo";
const STORED_DEC_3 = "2026-12-03T00:00:00.000Z";
const STORED_DEC_10 = "2026-12-10T00:00:00.000Z";
const DUE_DATE_TRIGGER_PATTERN = /^Due date:/;
const originalTimeZone = process.env.TZ;

function documentDueOn(iso: string): DocumentDetail {
  return {
    ...createMockDocument({ dueDate: new Date(iso) }),
    latestVersionContent: null,
    version: {
      id: "version-1",
      documentId: "artifact-123",
      version: 1,
      content: "",
      createdById: "user-1",
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    },
  };
}

beforeEach(() => {
  mutateAsync.mockReset();
  mutateAsync.mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  restoreTimeZone(originalTimeZone);
});

describe("Details panel due date keeps the calendar day (ISS-15214)", () => {
  for (const timeZone of [CHICAGO, TOKYO]) {
    it(`shows a stored UTC-midnight due date as that day in ${timeZone}`, () => {
      process.env.TZ = timeZone;

      render(
        <DocumentDueDateValue
          document={documentDueOn(STORED_DEC_10)}
          editable={false}
        />
      );

      expect(screen.getByText("Dec 10, 2026")).toBeInTheDocument();
    });

    it(`saves the picked day as UTC midnight in ${timeZone}`, async () => {
      process.env.TZ = timeZone;
      render(
        <DocumentDueDateValue
          document={documentDueOn(STORED_DEC_3)}
          editable={true}
        />
      );

      fireEvent.click(
        screen.getByRole("button", { name: DUE_DATE_TRIGGER_PATTERN })
      );
      fireEvent.click(
        within(await screen.findByRole("dialog")).getByText("10")
      );

      await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
      expect(mutateAsync.mock.lastCall?.[0]).toMatchObject({
        dueDate: new Date(STORED_DEC_10),
      });
    });
  }
});
