import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ArtifactTagAvailability,
  TagColor,
  TagEntityType,
} from "@repo/api/src/types/tag";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import type { FixtureRequestContext } from "@repo/app/shared/storybook/fixture-fetch";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { SESSIONS_TAGS_COLUMN_ID } from "../../../lib/sessions-table-columns";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionTagsCell } from "../session-tags-cell";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const EDIT_TAGS_TRIGGER_PATTERN = /tags for Session One/i;
const TAG_ALPHA_OPTION_PATTERN = /alpha/i;
const TAG_BETA_OPTION_PATTERN = /beta/i;

const TAG_ALPHA = { id: "tag-alpha", name: "alpha", color: TagColor.Blue };
const TAG_BETA = { id: "tag-beta", name: "beta", color: TagColor.Green };
const TAG_GAMMA = { id: "tag-gamma", name: "gamma", color: TagColor.Amber };
const EDIT_TAGS_LABEL = "Edit tags for Session One";

function renderName(row: SessionTableRow, className: string) {
  return <span className={className}>{row.name}</span>;
}

function renderedHeaderIds(): string[] {
  return screen
    .getAllByRole("columnheader")
    .map((cell) => cell.getAttribute("data-column-id"))
    .filter((id): id is string => Boolean(id));
}

function renderStubTags() {
  return <span>tags-seam</span>;
}

function renderTable(props: {
  renderTags?: (row: SessionTableRow) => ReactNode;
}) {
  const row = createSessionTableRowFixture({ status: "Working" });
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <SessionsTable
        items={[row]}
        mode="expanded"
        renderName={renderName}
        {...props}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("the Tags column needs its seam (ISS-8712)", () => {
  it("does not render it when no host wired the seam", () => {
    renderTable({});
    expect(renderedHeaderIds()).not.toContain(SESSIONS_TAGS_COLUMN_ID);
    expect(renderedHeaderIds()).toContain("status");
  });

  it("renders it in the prototype's slot when the seam is wired", () => {
    renderTable({ renderTags: renderStubTags });
    const headers = renderedHeaderIds();
    expect(headers).toContain(SESSIONS_TAGS_COLUMN_ID);
    expect(headers.indexOf(SESSIONS_TAGS_COLUMN_ID)).toBe(
      headers.indexOf("status") + 1
    );
    expect(screen.getByText("tags-seam")).toBeInTheDocument();
  });
});

function renderCell(row: SessionTableRow) {
  return render(
    <AppCoreStoryProviders>
      <SessionTagsCell row={row} />
    </AppCoreStoryProviders>
  );
}

describe("the Tags cell distinguishes unavailable from empty (ISS-8712)", () => {
  it("renders no picker when the producer never loaded the relation", () => {
    const { container } = renderCell(
      createSessionTableRowFixture({ name: "Session One" })
    );
    expect(
      screen.queryByRole("button", { name: EDIT_TAGS_TRIGGER_PATTERN })
    ).not.toBeInTheDocument();
    expect(container.textContent).toContain("—");
  });

  it("omits the unavailable marker when the narrow identity row owns the slot", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <SessionTagsCell
          row={createSessionTableRowFixture({ name: "Session One" })}
          showUnavailable={false}
        />
      </AppCoreStoryProviders>
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("offers the picker for a loaded-but-empty relation", () => {
    renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [],
        tagPermissions: { canApply: true, canRemove: true },
      })
    );
    expect(
      screen.getByRole("button", { name: "Edit tags for Session One" })
    ).toBeInTheDocument();
  });

  it("names every applied tag in text, never by colour alone", () => {
    renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA, TAG_BETA],
        tagPermissions: { canApply: true, canRemove: true },
      })
    );
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(screen.getByText("beta")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: EDIT_TAGS_LABEL })
    ).toBeInTheDocument();
  });

  it("renders the applied chips inside the row's own editor trigger", () => {
    renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA, TAG_BETA],
        tagPermissions: { canApply: true, canRemove: true },
      })
    );
    const trigger = screen.getByRole("button", { name: EDIT_TAGS_LABEL });
    expect(within(trigger).getByText("alpha")).toBeInTheDocument();
    expect(within(trigger).getByText("beta")).toBeInTheDocument();
  });

  it("caps the inline chips and names the overflow rather than growing the row", () => {
    renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA, TAG_BETA, TAG_GAMMA],
        tagPermissions: { canApply: true, canRemove: true },
      })
    );
    const trigger = screen.getByRole("button", { name: EDIT_TAGS_LABEL });
    expect(within(trigger).getByText("+1")).toBeInTheDocument();
    expect(within(trigger).getByText("gamma")).toBeInTheDocument();
  });

  it("renders chips and NO editor when the reader can neither apply nor remove", () => {
    const { container } = renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
        tagPermissions: { canApply: false, canRemove: false },
      })
    );
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(
      container.querySelector("button[data-slot='popover-trigger']")
    ).not.toBeInTheDocument();
  });

  it("offers no remove affordance when the caller may not remove", async () => {
    const user = userEvent.setup();
    renderCellWithTransport(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
        tagPermissions: { canApply: true, canRemove: false },
      }),
      []
    );
    expect(screen.getByText("alpha")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: EDIT_TAGS_LABEL }));

    expect(
      await screen.findByRole("button", { name: TAG_ALPHA_OPTION_PATTERN })
    ).toBeDisabled();
  });

  it("offers the remove affordance when the caller may remove", async () => {
    const user = userEvent.setup();
    renderCellWithTransport(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
        tagPermissions: { canApply: true, canRemove: true },
      }),
      []
    );

    await user.click(screen.getByRole("button", { name: EDIT_TAGS_LABEL }));

    expect(
      await screen.findByRole("button", { name: TAG_ALPHA_OPTION_PATTERN })
    ).toBeEnabled();
  });

  it("treats absent permissions as no grant, not as full access", () => {
    const { container } = renderCell(
      createSessionTableRowFixture({
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
      })
    );
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(
      container.querySelector("button[data-slot='popover-trigger']")
    ).not.toBeInTheDocument();
  });
});

const SESSION_ARTIFACT_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c32";

function renderCellWithTransport(
  row: SessionTableRow,
  captured: FixtureRequestContext[]
) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={[
        { method: "GET", path: "/tags", respond: () => [TAG_ALPHA, TAG_BETA] },
        {
          method: "POST",
          path: "/entity-tags",
          respond: (context) => {
            captured.push(context);
            return { applied: true };
          },
        },
        {
          method: "DELETE",
          path: "/entity-tags",
          respond: (context) => {
            captured.push(context);
            return { removed: true };
          },
        },
      ]}
    >
      <SessionTagsCell row={row} />
    </AppCoreStoryProviders>
  );
}

describe("the Tags cell writes against the row's own Session artifact (ISS-8712)", () => {
  it("applies a tag as an ARTIFACT keyed on the row's artifact id", async () => {
    const captured: FixtureRequestContext[] = [];
    const user = userEvent.setup();
    renderCellWithTransport(
      createSessionTableRowFixture({
        id: SESSION_ARTIFACT_ID,
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [],
        tagPermissions: { canApply: true, canRemove: true },
      }),
      captured
    );

    await user.click(
      screen.getByRole("button", { name: "Edit tags for Session One" })
    );
    await user.click(
      await screen.findByRole("button", { name: TAG_ALPHA_OPTION_PATTERN })
    );

    await waitFor(() => expect(captured).toHaveLength(1));
    expect(captured[0]?.method).toBe("POST");
    expect(captured[0]?.body).toEqual({
      tagId: TAG_ALPHA.id,
      entityType: TagEntityType.Artifact,
      entityId: SESSION_ARTIFACT_ID,
      surface: ArtifactStatusEditSurface.InlineCell,
    });
  });

  it("removes an applied tag against the same artifact id", async () => {
    const captured: FixtureRequestContext[] = [];
    const user = userEvent.setup();
    renderCellWithTransport(
      createSessionTableRowFixture({
        id: SESSION_ARTIFACT_ID,
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
        tagPermissions: { canApply: true, canRemove: true },
      }),
      captured
    );

    await user.click(screen.getByRole("button", { name: EDIT_TAGS_LABEL }));
    await user.click(
      await screen.findByRole("button", { name: TAG_ALPHA_OPTION_PATTERN })
    );

    await waitFor(() => expect(captured).toHaveLength(1));
    expect(captured[0]?.method).toBe("DELETE");
    expect(captured[0]?.searchParams.get("entityId")).toBe(SESSION_ARTIFACT_ID);
    expect(captured[0]?.searchParams.get("entityType")).toBe(
      TagEntityType.Artifact
    );
    expect(captured[0]?.searchParams.get("tagId")).toBe(TAG_ALPHA.id);
  });

  it("issues no write at all when the caller may not apply", () => {
    const captured: FixtureRequestContext[] = [];
    const { container } = renderCellWithTransport(
      createSessionTableRowFixture({
        id: SESSION_ARTIFACT_ID,
        name: "Session One",
        tagAvailability: ArtifactTagAvailability.Available,
        tags: [TAG_ALPHA],
        tagPermissions: { canApply: false, canRemove: false },
      }),
      captured
    );

    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove alpha" })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: EDIT_TAGS_LABEL })
    ).not.toBeInTheDocument();
    expect(
      container.querySelector("button[data-slot='popover-trigger']")
    ).not.toBeInTheDocument();
    expect(screen.queryByText(TAG_BETA_OPTION_PATTERN)).not.toBeInTheDocument();
    expect(captured).toHaveLength(0);
  });
});
