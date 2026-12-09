import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { artifactFavoriteKeys } from "@repo/app/documents/hooks/artifact-favorite-keys";
import { FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import type { DocumentRowItem } from "./document-row";
import { DocumentRow } from "./document-row";

/**
 * ISS-8692 — how the artifact table draws a session that FAILED.
 *
 * It used to draw the document-phase "Won't do" mark: a neutral X, the same
 * glyph a closed pull request gets one row above, announcing a deliberate
 * decision not to do the work. A run that crashed did not decide anything. The
 * `failed` status icon is the danger-toned BOLT — its own glyph, not the
 * `--warning` exclamation Blocked and Changes requested draw (ISS-6801
 * decision-maker, 2026-09-01) — and its own accessible name is the word the
 * row's caption already uses.
 */
const FAILED_SESSION: DocumentRowItem = {
  kind: "session",
  data: makeRawArtifact(ArtifactType.Session, {
    id: "ses-failed",
    name: "Nightly refactor run",
    status: SESSION_STATUS.ERROR,
  }),
};

const FAILED_CAPTION = `${ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Canceled]}, ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionFailed]}`;

const meta = {
  title: "Primitives v1.0/Feedback & Status/Session Status Icon",
  component: DocumentRow,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: {
      enabledFlags: [FAILED_SESSION_STATUS_ICON_FEATURE_FLAG_KEY],
      queryData: [[artifactFavoriteKeys.list(), []]],
    },
  },
  args: { item: FAILED_SESSION, visibleColumns: [] },
} satisfies Meta<typeof DocumentRow>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FailedSessionGridRow: Story = {
  tags: ["!test"],
  render: (args) => (
    <div style={{ width: GRID_WIDTH }}>
      <DocumentRow {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await assertFailedMark(canvasElement);
  },
};

export const FailedSessionGridRowFlagOff: Story = {
  parameters: {
    appCore: {
      enabledFlags: [],
      queryData: [[artifactFavoriteKeys.list(), []]],
    },
  },
  render: (args) => (
    <div style={{ width: GRID_WIDTH }}>
      <DocumentRow {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const icon = within(canvasElement).getByRole("img", {
      name: FAILED_CAPTION,
    });
    await expect(icon.querySelector(DANGER_FILL_SELECTOR)).toBeNull();
  },
};

const GRID_WIDTH = 900;

const DANGER_FILL_SELECTOR = '[fill="var(--destructive)"]';

async function assertFailedMark(canvasElement: HTMLElement) {
  const icon = within(canvasElement).getByRole("img", { name: FAILED_CAPTION });
  await expect(icon.querySelector(DANGER_FILL_SELECTOR)).not.toBeNull();
}
