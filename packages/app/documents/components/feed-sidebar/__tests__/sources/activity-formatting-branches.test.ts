import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type { JsonValue } from "@repo/api/src/types/common";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { User } from "@repo/api/src/types/user";
import {
  ATLAS,
  DEPARTED_USER_ID,
  EMILY,
  FRONTEND_TAG,
  JAKE,
  ORION,
  RYAN,
} from "@repo/app/documents/components/artifact-activity/activity-catalog.fixtures";
import { describe, expect, it, vi } from "vitest";
import {
  type ActivityLookups,
  ActivityPartKind,
  describeActivity,
  describeActivityParts,
  resolveActivityActor,
} from "../../sources/activity-formatting";
import {
  ActivityArtifactKind,
  type ActivityDirectory,
  ActivityDirectoryStatus,
} from "../../sources/activity-types";

function ready<T extends { id: string }>(records: T[]): ActivityDirectory<T> {
  return {
    status: ActivityDirectoryStatus.Ready,
    find: (id) => records.find((record) => record.id === id) ?? null,
  };
}

const PENDING: ActivityDirectory<never> = {
  status: ActivityDirectoryStatus.Pending,
  find: () => null,
};
const UNAVAILABLE: ActivityDirectory<never> = {
  status: ActivityDirectoryStatus.Unavailable,
  find: () => null,
};

const USERS = ready<User>([EMILY, JAKE, RYAN]);
const PROJECTS = ready([ATLAS, ORION]);
const TAGS = ready([FRONTEND_TAG]);

function makeEvent(
  overrides: Partial<ArtifactActivityFeedItem>
): ArtifactActivityFeedItem {
  return {
    id: "event:1",
    source: ActivityFeedItemSource.Event,
    action: null,
    actor: { kind: ActivityFeedActorKind.Human, id: EMILY.id },
    before: null,
    after: null,
    payload: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function snapshot(field: string, fieldValue: JsonValue): JsonValue {
  return { field, value: fieldValue };
}

function systemActor(): ArtifactActivityFeedItem["actor"] {
  return { kind: ActivityFeedActorKind.System, id: null };
}

const SESSION_LOOKUPS: ActivityLookups = {
  artifactKind: ActivityArtifactKind.Session,
};

describe("actor resolution with a provider name (ISS-12623)", () => {
  const SHADOW_ID = "shadow-user";
  const EXTERNAL_NAME = "vercel[bot]";

  it.each([
    ["an external human", ActivityFeedActorKind.Human],
    ["an external bot", ActivityFeedActorKind.Agent],
  ])("names %s the directory cannot find", (_label, kind) => {
    expect(
      resolveActivityActor(
        { kind, id: SHADOW_ID, externalName: EXTERNAL_NAME },
        USERS
      )
    ).toEqual({ kind, name: EXTERNAL_NAME, pending: false, user: null });
  });

  it("prefers the mapped org user over the provider name", () => {
    const actor = resolveActivityActor(
      {
        kind: ActivityFeedActorKind.Human,
        id: EMILY.id,
        externalName: EXTERNAL_NAME,
      },
      USERS
    );

    expect(actor.user).toBe(EMILY);
    expect(actor.name).not.toBe(EXTERNAL_NAME);
  });

  it("names an actor with no id, even before the directory settles", () => {
    expect(
      resolveActivityActor(
        {
          kind: ActivityFeedActorKind.Human,
          id: null,
          externalName: EXTERNAL_NAME,
        },
        PENDING
      ).name
    ).toBe(EXTERNAL_NAME);
  });

  it("names a comment row's id-less actor before the directory settles", () => {
    expect(
      resolveActivityActor(
        {
          kind: ActivityFeedActorKind.Human,
          id: "",
          externalName: EXTERNAL_NAME,
        },
        PENDING
      )
    ).toMatchObject({ name: EXTERNAL_NAME, pending: false });
  });

  it("still waits on a pending directory for an id-less comment author with no name", () => {
    expect(
      resolveActivityActor(
        { kind: ActivityFeedActorKind.Human, id: "" },
        PENDING
      )
    ).toMatchObject({ name: null, pending: true });
  });

  it("waits for a pending directory that may still map the id", () => {
    expect(
      resolveActivityActor(
        {
          kind: ActivityFeedActorKind.Human,
          id: SHADOW_ID,
          externalName: EXTERNAL_NAME,
        },
        PENDING
      )
    ).toMatchObject({ name: null, pending: true });
  });

  it("names the actor when the directory is unavailable", () => {
    expect(
      resolveActivityActor(
        {
          kind: ActivityFeedActorKind.Agent,
          id: SHADOW_ID,
          externalName: EXTERNAL_NAME,
        },
        UNAVAILABLE
      ).name
    ).toBe(EXTERNAL_NAME);
  });

  it("gives System no provider name", () => {
    expect(
      resolveActivityActor(
        {
          kind: ActivityFeedActorKind.System,
          id: null,
          externalName: EXTERNAL_NAME,
        },
        USERS
      ).name
    ).toBe("System");
  });

  it.each([
    ["absent", undefined],
    ["blank", "  "],
    ["null", null],
    ["not a string", 7],
  ])(
    "keeps Unknown user when the wire's name is %s",
    (_label, externalName) => {
      const wire = JSON.stringify({
        kind: ActivityFeedActorKind.Human,
        id: SHADOW_ID,
        externalName,
      });

      expect(resolveActivityActor(JSON.parse(wire), USERS).name).toBe(
        "Unknown user"
      );
    }
  );
});

describe("creation rows", () => {
  it("words a Session creation as 'artifact' and colours the status in the session vocabulary", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Creation,
      after: { status: SESSION_STATUS.ACTIVE },
    });

    expect(describeActivity(item, SESSION_LOOKUPS)).toBe(
      "created this artifact Active"
    );
  });
});

describe("creation rows without a snapshot", () => {
  it("states no status when the creation row carries no after snapshot", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Creation,
      after: null,
    });

    expect(describeActivityParts(item).parts).toEqual([
      { kind: ActivityPartKind.Text, text: "created this document" },
    ]);
  });
});

describe("status change rows", () => {
  it("states no status when a side holds an internal id", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: DocumentStatus.Draft,
      after: DEPARTED_USER_ID,
    });

    expect(describeActivity(item)).toBe("changed the status");
  });

  it("states no status when the new value is absent", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: DocumentStatus.Draft,
      after: null,
    });

    expect(describeActivity(item)).toBe("changed the status");
  });

  it("words a first status as 'changed status to'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: null,
      after: IssueStatus.Done,
    });

    expect(describeActivity(item, { documentType: DocumentType.Feature })).toBe(
      "changed status to Done"
    );
  });

  it("shows an unrecognized Document status as its raw value", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: DocumentStatus.Draft,
      after: "SOMETHING_NEW",
    });

    expect(describeActivity(item)).toBe(
      "changed status from Draft to SOMETHING_NEW"
    );
  });

  it("shows an unrecognized Session status as its raw value", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: SESSION_STATUS.ACTIVE,
      after: "mystery",
    });

    expect(describeActivity(item, SESSION_LOOKUPS)).toBe(
      "changed status from Active to mystery"
    );
  });

  it("uses the universal status words when that flag is on, not the legacy ones", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: IssueStatus.Todo,
      after: IssueStatus.InProgress,
    });
    const lookups: ActivityLookups = { documentType: DocumentType.Feature };

    expect(describeActivity(item, lookups)).toBe(
      "changed status from Todo to In Progress"
    );
    expect(describeActivity(item, { ...lookups, universalStatus: true })).toBe(
      "changed status from Todo to In progress"
    );
  });

  it("keeps a Document-only status's colour when the host is an Issue", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: null,
      after: DocumentStatus.Approved,
    });
    const tones = [DocumentType.Feature, DocumentType.Prd, undefined].map(
      (documentType) => {
        const [, status] = describeActivityParts(item, { documentType }).parts;
        return status.kind === ActivityPartKind.Status ? status.tone : null;
      }
    );

    expect(tones[0]).not.toBeNull();
    expect(tones[0]).toBe(tones[1]);
    expect(tones[1]).toBe(tones[2]);
  });

  it("colours an Issue-only status from the Issue vocabulary when the host is a Document", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      before: null,
      after: IssueStatus.Blocked,
    });
    const tones = [DocumentType.Prd, DocumentType.Feature].map(
      (documentType) => {
        const [, status] = describeActivityParts(item, { documentType }).parts;
        return status.kind === ActivityPartKind.Status ? status.tone : null;
      }
    );

    expect(tones[0]).not.toBeNull();
    expect(tones[0]).toBe(tones[1]);
  });

  it("adds no suffix to a System status row on a Session", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.StatusChange,
      actor: systemActor(),
      before: SESSION_STATUS.ACTIVE,
      after: SESSION_STATUS.INACTIVE,
    });

    expect(describeActivityParts(item, SESSION_LOOKUPS).suffix).toBeUndefined();
  });
});

describe("assignment rows", () => {
  const assignee = (id: string | null): JsonValue =>
    id === null ? snapshot("assigneeId", null) : snapshot("assigneeId", id);

  it("names nobody when no user directory was supplied", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      after: snapshot("approverId", JAKE.id),
    });

    expect(describeActivity(item)).toBe("updated the approver");
  });

  it("names nobody when the user directory is unavailable", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      after: JAKE.id,
    });

    expect(describeActivity(item, { users: UNAVAILABLE })).toBe(
      "updated the assignment"
    );
  });

  it("holds each person's place while the directory reads", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: assignee(EMILY.id),
      after: assignee(JAKE.id),
    });
    const { parts } = describeActivityParts(item, { users: PENDING });

    expect(parts.map((part) => part.kind)).toEqual([
      ActivityPartKind.Text,
      ActivityPartKind.Pending,
      ActivityPartKind.Text,
      ActivityPartKind.Pending,
    ]);
    expect(describeActivity(item, { users: PENDING })).toBe(
      "reassigned from … to …"
    );
  });

  it("says 'Unknown user' for an id a settled directory lacks", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      after: assignee(DEPARTED_USER_ID),
    });

    expect(describeActivity(item, { users: USERS })).toBe(
      "assigned Unknown user"
    );
  });

  it("words a removed assignee as 'unassigned'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: assignee(EMILY.id),
      after: assignee(null),
    });

    expect(describeActivity(item, { users: USERS })).toBe(
      "unassigned Emily Carter"
    );
  });

  it("falls back to the generic phrase when an assignee row names no one", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: assignee(null),
      after: assignee(null),
    });

    expect(describeActivity(item, { users: USERS })).toBe(
      "updated the assignee"
    );
  });

  it("words a first approver as 'set X as approver'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: snapshot("approverId", null),
      after: snapshot("approverId", JAKE.id),
    });

    expect(describeActivity(item, { users: USERS })).toBe(
      "set Jake Morrison as approver"
    );
  });

  it("falls back to the generic phrase when an approver is cleared", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: snapshot("approverId", JAKE.id),
      after: snapshot("approverId", null),
    });

    expect(describeActivity(item, { users: USERS })).toBe(
      "updated the approver"
    );
  });

  it("falls back to the generic phrase when an owner is cleared", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.Assignment,
      before: snapshot("ownerUserId", JAKE.id),
      after: snapshot("ownerUserId", null),
    });

    expect(describeActivity(item, { users: USERS })).toBe("updated the owner");
  });
});

describe("tag rows", () => {
  const added = (): Partial<ArtifactActivityFeedItem> => ({
    action: ArtifactActivityAction.FieldChange,
    before: snapshot("tag", null),
    after: snapshot("tag", FRONTEND_TAG.id),
  });

  it("holds the tag's place while the tag directory reads", () => {
    expect(describeActivity(makeEvent(added()), { tags: PENDING })).toBe(
      "added the … tag"
    );
  });

  it("says only that a tag was added when the tag cannot be resolved", () => {
    expect(describeActivity(makeEvent(added()), { tags: UNAVAILABLE })).toBe(
      "added a tag"
    );
  });

  it("says only that a tag was removed when the tag directory is missing", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("tag", FRONTEND_TAG.id),
      after: snapshot("tag", null),
    });

    expect(describeActivity(item)).toBe("removed a tag");
  });

  it("names a removed tag from a settled directory", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("tag", FRONTEND_TAG.id),
      after: snapshot("tag", null),
    });

    expect(describeActivity(item, { tags: TAGS })).toBe(
      "removed the frontend tag"
    );
  });

  it("words a row with a tag on both sides as 'updated the tag'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("tag", FRONTEND_TAG.id),
      after: snapshot("tag", FRONTEND_TAG.id),
    });

    expect(describeActivity(item, { tags: TAGS })).toBe("updated the tag");
  });

  it("marks a batch tag row (no `before` at all) as a bulk update", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: null,
      after: snapshot("tag", FRONTEND_TAG.id),
    });

    expect(describeActivity(item, { tags: TAGS })).toBe(
      "added the frontend tag · bulk update"
    );
  });
});

describe("rename rows", () => {
  it("shows only the new title when there was no old one", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("title", null),
      after: snapshot("title", "Fresh title"),
    });

    expect(describeActivity(item)).toBe("changed the title Fresh title");
  });

  it("names no value when the new title is absent", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("title", "Old"),
      after: snapshot("title", null),
    });

    expect(describeActivity(item)).toBe("changed the title");
  });

  it("words a human Session rename as 'renamed this session'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("name", "Old"),
      after: snapshot("name", "New"),
    });

    expect(describeActivity(item, SESSION_LOOKUPS)).toBe(
      "renamed this session Old → New"
    );
  });

  it("words a human rename of a non-Session as 'renamed this'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("name", "Old"),
      after: snapshot("name", "New"),
    });

    expect(describeActivity(item)).toBe("renamed this Old → New");
  });

  it("states a System-named Session without a value when the name is absent", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      actor: systemActor(),
      before: snapshot("name", null),
      after: snapshot("name", null),
    });

    expect(describeActivity(item, SESSION_LOOKUPS)).toBe(
      "named this session · from desktop sync"
    );
  });
});

describe("due date rows", () => {
  it("words a changed date with both days", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("dueDate", "2026-10-01T00:00:00.000Z"),
      after: snapshot("dueDate", "2026-10-12T00:00:00.000Z"),
    });

    expect(describeActivity(item)).toBe(
      "changed due date from Oct 1, 2026 to Oct 12, 2026"
    );
  });

  it("words a cleared date as 'removed the due date'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("dueDate", "2026-10-01T00:00:00.000Z"),
      after: snapshot("dueDate", null),
    });

    expect(describeActivity(item)).toBe("removed the due date");
  });

  it("names no value when a side is not readable as a date", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("dueDate", null),
      after: snapshot("dueDate", "not a date"),
    });

    expect(describeActivity(item)).toBe("changed the due date");
  });
});

describe("priority rows", () => {
  it("names no priority when a side holds an internal id", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("priority", DEPARTED_USER_ID),
      after: snapshot("priority", Priority.High),
    });

    expect(describeActivity(item)).toBe("updated the priority");
  });

  it("words a removed priority as 'cleared priority'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("priority", Priority.High),
      after: snapshot("priority", null),
    });

    expect(describeActivity(item)).toBe("cleared priority");
  });

  it("words a first priority as 'set priority'", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("priority", null),
      after: snapshot("priority", Priority.Urgent),
    });

    expect(describeActivity(item)).toBe("set priority Urgent");
  });

  it("shows an unrecognized priority as its raw value", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("priority", null),
      after: snapshot("priority", "SIDEWAYS"),
    });

    expect(describeActivity(item)).toBe("set priority SIDEWAYS");
  });

  it("attributes a System priority write on a Session to desktop sync", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      actor: systemActor(),
      before: snapshot("priority", Priority.Low),
      after: snapshot("priority", Priority.High),
    });

    expect(describeActivity(item, SESSION_LOOKUPS)).toBe(
      "changed priority from Low to High · from desktop sync"
    );
  });

  it("adds no suffix to a System priority write on a Document", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      actor: systemActor(),
      before: snapshot("priority", Priority.Low),
      after: snapshot("priority", Priority.High),
    });

    expect(describeActivityParts(item).suffix).toBeUndefined();
  });
});

describe("project move rows", () => {
  const move = (
    before: string | null,
    after: string | null
  ): ArtifactActivityFeedItem =>
    makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("projectId", before),
      after: snapshot("projectId", after),
    });

  it("names no project when no project directory was supplied", () => {
    expect(describeActivity(move(ATLAS.id, ORION.id))).toBe(
      "updated the project"
    );
  });

  it("names no project when the project directory is unavailable", () => {
    expect(
      describeActivity(move(ATLAS.id, ORION.id), { projects: UNAVAILABLE })
    ).toBe("updated the project");
  });

  it("names no project when the project was removed", () => {
    expect(describeActivity(move(ATLAS.id, null), { projects: PROJECTS })).toBe(
      "updated the project"
    );
  });

  it("words a first project as 'moved this to'", () => {
    expect(describeActivity(move(null, ORION.id), { projects: PROJECTS })).toBe(
      "moved this to Orion"
    );
  });

  it("holds both project names' place while the directory reads", () => {
    const { parts } = describeActivityParts(move(ATLAS.id, ORION.id), {
      projects: PENDING,
    });

    expect(parts.map((part) => part.kind)).toEqual([
      ActivityPartKind.Text,
      ActivityPartKind.Pending,
      ActivityPartKind.Text,
      ActivityPartKind.Pending,
    ]);
  });

  it("says 'Unknown project' for an id a settled directory lacks", () => {
    expect(
      describeActivity(move(null, DEPARTED_USER_ID), { projects: PROJECTS })
    ).toBe("moved this to Unknown project");
  });

  it("words a Session move as 'moved this session'", () => {
    expect(
      describeActivity(move(ATLAS.id, ORION.id), {
        ...SESSION_LOOKUPS,
        projects: PROJECTS,
      })
    ).toBe("moved this session from Atlas to Orion");
  });

  it("words a bulk Session move as 'moved this', with the bulk-move suffix", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: {
        field: "projectId",
        value: ATLAS.id,
        surface: ArtifactStatusEditSurface.Bulk,
      },
      after: {
        field: "projectId",
        value: ORION.id,
        surface: ArtifactStatusEditSurface.Bulk,
      },
    });

    expect(
      describeActivity(item, { ...SESSION_LOOKUPS, projects: PROJECTS })
    ).toBe("moved this from Atlas to Orion · bulk move");
  });

  it("attributes a System Session move to desktop sync", () => {
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      actor: systemActor(),
      before: snapshot("projectId", ATLAS.id),
      after: snapshot("projectId", ORION.id),
    });

    expect(
      describeActivity(item, { ...SESSION_LOOKUPS, projects: PROJECTS })
    ).toBe("moved this session from Atlas to Orion · from desktop sync");
  });
});

describe("unknown rows", () => {
  it("falls back to a generic phrase and reports an unknown field once per reporter", () => {
    const onUnknown = vi.fn();
    const item = makeEvent({
      action: ArtifactActivityAction.FieldChange,
      before: snapshot("storyPoints", 3),
      after: snapshot("storyPoints", 5),
    });

    expect(describeActivity(item, { onUnknown })).toBe("updated story points");
    describeActivity(item, { onUnknown });

    expect(onUnknown).toHaveBeenCalledTimes(1);
    expect(onUnknown).toHaveBeenCalledWith("field:storyPoints");
  });

  it("falls back to 'made a change' for an unknown action and reports it", () => {
    const onUnknown = vi.fn();
    const item = makeEvent({ action: "teleport" });

    expect(describeActivity(item, { onUnknown })).toBe("made a change");
    expect(onUnknown).toHaveBeenCalledWith("action:teleport");
  });

  it("falls back to 'updated this artifact' for an unmodelled projection source", () => {
    const onUnknown = vi.fn();
    const item = makeEvent({ source: ActivityFeedItemSource.Comment });

    expect(describeActivity(item, { onUnknown })).toBe("updated this artifact");
    expect(onUnknown).toHaveBeenCalledWith("source:comment");
  });

  it("does not throw when no reporter is supplied", () => {
    const item = makeEvent({ action: "teleport" });

    expect(() => describeActivity(item)).not.toThrow();
  });
});

describe("monitored activity rows", () => {
  const monitored = (after: JsonValue): ArtifactActivityFeedItem =>
    makeEvent({
      action: ArtifactActivityAction.MonitoredActivityRetained,
      after,
    });

  it("names the branch as a code part", () => {
    const description = describeActivityParts(
      monitored({ kind: "branch", branchName: "feat/x" })
    );

    expect(description.parts).toEqual([
      { kind: ActivityPartKind.Text, text: "recorded activity on branch" },
      { kind: ActivityPartKind.Code, text: "feat/x" },
    ]);
    expect(description.suffix).toBe("not linked yet");
  });

  it("names the pull request number", () => {
    expect(
      describeActivity(monitored({ kind: "pull_request", prNumber: 42 }))
    ).toBe("recorded activity on PR #42 · not linked yet");
  });

  it("names nothing when the pull request number is not a number", () => {
    expect(
      describeActivity(monitored({ kind: "pull_request", prNumber: "42" }))
    ).toBe("recorded activity · not linked yet");
  });

  it("names nothing when the snapshot carries no usable evidence", () => {
    expect(describeActivity(monitored(null))).toBe(
      "recorded activity · not linked yet"
    );
  });
});

describe("projection rows", () => {
  const projection = (
    source: ArtifactActivityFeedItem["source"],
    payload: JsonValue | null
  ): ArtifactActivityFeedItem =>
    makeEvent({
      source,
      action: null,
      actor: systemActor(),
      payload,
    });

  it("words a version row without a number as 'edited the document'", () => {
    expect(
      describeActivity(projection(ActivityFeedItemSource.VersionCreated, null))
    ).toBe("edited the document");
  });

  it("shows a version number without a link when the host has no version page", () => {
    const description = describeActivityParts(
      projection(ActivityFeedItemSource.VersionCreated, { version: 3 }),
      { versionHref: () => null }
    );

    expect(description.href).toBeUndefined();
    expect(description.parts[1]).toEqual({
      kind: ActivityPartKind.Value,
      text: "v3",
    });
  });

  it("links a version row to the page the host names", () => {
    const description = describeActivityParts(
      projection(ActivityFeedItemSource.VersionCreated, { version: 3 }),
      { versionHref: (version) => `#v${version}` }
    );

    expect(description.href).toBe("#v3");
  });

  it("names no artifact on a derivation row when the host cannot resolve it", () => {
    const produced = projection(ActivityFeedItemSource.Derivation, {
      direction: "produced",
      relatedArtifactId: DEPARTED_USER_ID,
    });
    const producedFrom = projection(ActivityFeedItemSource.Derivation, {
      direction: "produced_from",
      relatedArtifactId: DEPARTED_USER_ID,
    });

    expect(describeActivity(produced)).toBe("produced a related artifact");
    expect(describeActivity(producedFrom)).toBe(
      "was derived from another artifact"
    );
  });

  it("names no artifact on a derivation row without a payload", () => {
    expect(
      describeActivity(projection(ActivityFeedItemSource.Derivation, null))
    ).toBe("produced a related artifact");
  });

  it("names the related artifact and links it when the host gave a link", () => {
    const item = projection(ActivityFeedItemSource.Derivation, {
      direction: "produced_from",
      relatedArtifactId: DEPARTED_USER_ID,
    });
    const description = describeActivityParts(item, {
      relatedArtifact: () => ({ key: "ISS-1", title: "Parent", href: "#iss" }),
    });

    expect(description.href).toBe("#iss");
    expect(
      describeActivity(item, {
        relatedArtifact: () => ({
          key: "ISS-1",
          title: "Parent",
          href: "#iss",
        }),
      })
    ).toBe("was produced from ISS-1 Parent");
  });

  it("names the related artifact without a link when the host gave none", () => {
    const item = projection(ActivityFeedItemSource.Derivation, {
      direction: "produced",
      relatedArtifactId: DEPARTED_USER_ID,
    });
    const lookups: ActivityLookups = {
      relatedArtifact: () => ({ key: "PRD-9", title: "Child" }),
    };

    expect(describeActivity(item, lookups)).toBe("produced PRD-9 Child");
    expect(describeActivityParts(item, lookups).href).toBeUndefined();
  });
});
