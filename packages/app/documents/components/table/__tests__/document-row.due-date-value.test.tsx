import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

import { DocumentStatus } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import {
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

const CHICAGO = "America/Chicago";
const TOKYO = "Asia/Tokyo";
const STORED_DUE_DATE = "2026-12-10T00:00:00.000Z";
const STORED_UPDATED_AT = "2026-12-07T17:27:00.000Z";
const DUE_DATE_LABEL = "Dec 10, 2026";
const DAY_BEFORE_LABEL = "Dec 9, 2026";
const UPDATED_AT_LABEL = "Dec 7, 2026";
const DUE_DATE_TRIGGER_PATTERN = /^Due date:/;
const ROW_QUERY_KEY = ["due-date-value-test", "row"] as const;
const originalTimeZone = process.env.TZ;

function approvedPrdRow(dueDate: Date | null): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({
      dueDate,
      status: DocumentStatus.Approved,
      updatedAt: new Date(STORED_UPDATED_AT),
    }),
  };
}

function renderDueDateColumn(
  item: DocumentRowItem,
  handlers: RowEditHandlers = {}
) {
  return render(
    <DocumentRow
      editHandlers={handlers}
      item={item}
      visibleColumns={[Col.DueDate]}
    />
  );
}

function CachedDocumentDueDateRow({
  persist,
}: Readonly<{ persist: (id: string, dueDate: Date | null) => string | null }>) {
  const queryClient = useQueryClient();
  const { data } = useQuery<DocumentRowData>({
    queryKey: ROW_QUERY_KEY,
    queryFn: () => Promise.reject(new Error("seeded only")),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const mutation = useMutation({
    mutationFn: ({ id, dueDate }: { id: string; dueDate: Date | null }) =>
      Promise.resolve(persist(id, dueDate)),
    onSuccess: (savedIso) => {
      queryClient.setQueryData<DocumentRowData>(ROW_QUERY_KEY, (row) =>
        row ? { ...row, dueDate: savedIso ? new Date(savedIso) : null } : row
      );
    },
  });
  if (!data) {
    return null;
  }
  return (
    <DocumentRow
      editHandlers={{
        onUpdateDueDate: (id, dueDate) => mutation.mutateAsync({ id, dueDate }),
      }}
      item={{ kind: "document", data }}
      visibleColumns={[Col.DueDate]}
    />
  );
}

function renderCachedRow(
  row: DocumentRowData,
  persist: (id: string, dueDate: Date | null) => string | null
) {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(ROW_QUERY_KEY, row);
  return render(
    <QueryClientProvider client={queryClient}>
      <CachedDocumentDueDateRow persist={persist} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  restoreTimeZone(originalTimeZone);
});

describe("DueDateCell — a document row renders its dueDate as a calendar day (ISS-15214)", () => {
  it("shows a stored UTC-midnight due date as that day in America/Chicago, not the day before", () => {
    process.env.TZ = CHICAGO;

    renderDueDateColumn(approvedPrdRow(new Date(STORED_DUE_DATE)));

    expect(screen.getByText(DUE_DATE_LABEL)).toBeInTheDocument();
    expect(screen.queryByText(DAY_BEFORE_LABEL)).not.toBeInTheDocument();
  });

  it("shows the same day in Asia/Tokyo, without shifting forward", () => {
    process.env.TZ = TOKYO;

    renderDueDateColumn(approvedPrdRow(new Date(STORED_DUE_DATE)));

    expect(screen.getByText(DUE_DATE_LABEL)).toBeInTheDocument();
  });

  it("shows an APPROVED PRD's dueDate, not its updatedAt", () => {
    process.env.TZ = CHICAGO;

    renderDueDateColumn(approvedPrdRow(new Date(STORED_DUE_DATE)), {
      onUpdateDueDate: vi.fn(),
    });

    expect(
      screen.getByRole("button", { name: DUE_DATE_TRIGGER_PATTERN })
    ).toHaveAccessibleName(`Due date: ${DUE_DATE_LABEL}`);
    expect(screen.queryByText(UPDATED_AT_LABEL)).not.toBeInTheDocument();
  });

  it("stays empty when dueDate is null, even though updatedAt is set", () => {
    process.env.TZ = CHICAGO;

    renderDueDateColumn(approvedPrdRow(null), { onUpdateDueDate: vi.fn() });

    expect(screen.queryByText(UPDATED_AT_LABEL)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Set Due date" })
    ).toBeInTheDocument();
  });

  it("still shows a project row's targetDate in America/Chicago", () => {
    process.env.TZ = CHICAGO;

    renderDueDateColumn({
      kind: "project",
      data: makeProject({ targetDate: new Date(2026, 11, 10) }),
    });

    expect(screen.getByText(DUE_DATE_LABEL)).toBeInTheDocument();
  });
});

describe("DueDateCell — an edit round-trips the calendar day in America/Chicago (ISS-15214)", () => {
  it("saves the picked day as UTC midnight and redisplays it, before and after a reload", async () => {
    process.env.TZ = CHICAGO;
    const server = new Map<string, string | null>();
    const persist = vi.fn((id: string, dueDate: Date | null) => {
      const savedIso = dueDate ? dueDate.toJSON() : null;
      server.set(id, savedIso);
      return savedIso;
    });
    const row = makeArtifact({
      dueDate: new Date("2026-12-03T00:00:00.000Z"),
      status: DocumentStatus.Approved,
    });
    const first = renderCachedRow(row, persist);

    fireEvent.click(
      screen.getByRole("button", { name: DUE_DATE_TRIGGER_PATTERN })
    );
    fireEvent.click(within(await screen.findByRole("dialog")).getByText("10"));

    expect(
      await screen.findByRole("button", { name: `Due date: ${DUE_DATE_LABEL}` })
    ).toBeInTheDocument();
    expect(persist).toHaveBeenCalledOnce();
    expect(server.get(row.id)).toBe(STORED_DUE_DATE);
    first.unmount();

    const reloadedIso = server.get(row.id);
    renderCachedRow(
      { ...row, dueDate: reloadedIso ? new Date(reloadedIso) : null },
      vi.fn(() => null)
    );

    expect(
      screen.getByRole("button", { name: DUE_DATE_TRIGGER_PATTERN })
    ).toHaveAccessibleName(`Due date: ${DUE_DATE_LABEL}`);
  });
});
