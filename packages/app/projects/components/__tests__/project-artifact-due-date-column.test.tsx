import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { DUE_DATE_LABEL } from "@repo/app/shared/lib/due-date-label";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  artifact,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const CHICAGO = "America/Chicago";
const TOKYO = "Asia/Tokyo";
const STORED_DEC_3 = "2026-12-03T00:00:00.000Z";
const STORED_DEC_10 = "2026-12-10T00:00:00.000Z";
const DEC_3_TRIGGER = `${DUE_DATE_LABEL}: Dec 3, 2026`;
const DEC_10_TRIGGER = `${DUE_DATE_LABEL}: Dec 10, 2026`;
const originalTimeZone = process.env.TZ;
let restoreWidth: () => void = () => undefined;

function treeWithFirstDue(iso: string | null): ProjectTreeDetailsResponse {
  return {
    ...tree,
    nodes: [
      {
        root: {
          ...artifact(firstId, "First"),
          dueDate: iso ? new Date(iso) : null,
        },
        children: [],
      },
      { root: artifact(secondId, "Second"), children: [] },
    ],
  };
}

function mountWithFirstDue(iso: string | null) {
  mocks.realView = true;
  return mount("group=none", treeWithFirstDue(iso));
}

beforeEach(() => {
  resetProjectArtifactListMocks();
  restoreWidth = stubContainerWidthPx(1280);
});

afterEach(() => {
  restoreWidth();
  cleanup();
  restoreTimeZone(originalTimeZone);
});

describe("project table Due date column (ISS-15214)", () => {
  for (const timeZone of [CHICAGO, TOKYO]) {
    it(`shows a stored UTC-midnight dueDate as that calendar day in ${timeZone}`, async () => {
      process.env.TZ = timeZone;

      mountWithFirstDue(STORED_DEC_10);

      expect(
        await screen.findByRole("button", { name: DEC_10_TRIGGER })
      ).toBeInTheDocument();
      expect(
        screen.getByRole("columnheader", { name: DUE_DATE_LABEL })
      ).toBeInTheDocument();
    });
  }

  it("shows the existing empty state for a null dueDate", async () => {
    process.env.TZ = CHICAGO;

    mountWithFirstDue(null);

    expect(
      await screen.findAllByRole("button", { name: `Set ${DUE_DATE_LABEL}` })
    ).toHaveLength(2);
  });

  it("saves a picked day as UTC midnight through the document update and redisplays it after a reload, in America/Chicago", async () => {
    process.env.TZ = CHICAGO;
    const first = mountWithFirstDue(STORED_DEC_3);

    fireEvent.click(await screen.findByRole("button", { name: DEC_3_TRIGGER }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByText("10"));

    await waitFor(() => expect(mocks.updateAsync).toHaveBeenCalledTimes(1));
    expect(mocks.updateAsync.mock.lastCall?.[0]).toMatchObject({
      id: firstId,
      dueDate: new Date(STORED_DEC_10),
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    expect(
      await screen.findByRole("button", { name: DEC_10_TRIGGER })
    ).toBeInTheDocument();
    first.unmount();

    mountWithFirstDue(STORED_DEC_10);

    expect(
      await screen.findByRole("button", { name: DEC_10_TRIGGER })
    ).toBeInTheDocument();
  });
});
