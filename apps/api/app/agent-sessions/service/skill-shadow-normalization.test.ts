import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationKind,
  AgentComponentInvocationSyncAckState,
} from "@repo/api/src/types/agent-component-invocation";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  tx: vi.fn(),
  ensureDefinitionVersion: vi.fn(),
  recordDefinitionSourceOccurrence: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@repo/database", () => {
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) => ({
    strings: [...strings],
    values,
  });
  const withDb = Object.assign(vi.fn(), { tx: mocks.tx });
  return {
    Prisma: { sql },
    SourceAccessState: { accessible: "accessible" },
    SourceOccurrenceType: {
      local: "local",
      repository: "repository",
      pack: "pack",
    },
    withDb,
  };
});

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError },
}));

vi.mock("@/app/definition-registry/service", () => ({
  ensureDefinitionVersion: mocks.ensureDefinitionVersion,
  recordDefinitionSourceOccurrence: mocks.recordDefinitionSourceOccurrence,
}));

import {
  buildItem,
  buildPart,
  COMPUTE_TARGET_ID,
  installStatefulDb as installStatefulDbStore,
  ORGANIZATION_ID,
  resolutionUpdatesFrom,
} from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import { agentComponentInvocationsService } from "./component-invocations";

const SKILL_COMPONENT_ID = "44444444-4444-4444-8444-444444444444";
const COMMAND_COMPONENT_ID = "55555555-5555-4555-8555-555555555555";

const reviewSkillComponent = {
  id: SKILL_COMPONENT_ID,
  componentKind: AgentComponentKind.Skill,
  componentKey: "review",
  externalComponentId: "external-skill-review",
  resolvedState: ComponentResolvedState.Resolved,
  content: null,
};

const deployCommandComponent = {
  id: COMMAND_COMPONENT_ID,
  componentKind: AgentComponentKind.Command,
  componentKey: "/deploy",
  externalComponentId: "external-command-deploy",
  resolvedState: ComponentResolvedState.Resolved,
  content: "---\nname: deploy\n---\nShip it.",
};

const unresolvedDeployCommandWithContent = {
  id: COMMAND_COMPONENT_ID,
  componentKind: AgentComponentKind.Command,
  componentKey: "/deploy",
  externalComponentId: "external-command-deploy",
  resolvedState: ComponentResolvedState.Unresolved,
  content: "---\nname: deploy\n---\nShip it.",
};

const unresolvedDeployCommandWithoutContent = {
  id: COMMAND_COMPONENT_ID,
  componentKind: AgentComponentKind.Command,
  componentKey: "/deploy",
  externalComponentId: "external-command-deploy",
  resolvedState: ComponentResolvedState.Unresolved,
  content: null,
};

const deploySkillComponent = {
  id: "66666666-6666-4666-8666-666666666666",
  componentKind: AgentComponentKind.Skill,
  componentKey: "deploy",
  externalComponentId: "external-skill-deploy",
  resolvedState: ComponentResolvedState.Resolved,
  content: null,
};

function installStatefulDb(
  input?: Parameters<typeof installStatefulDbStore>[1]
) {
  return installStatefulDbStore(mocks.tx, input);
}

function ingest(part: ReturnType<typeof buildPart>) {
  return agentComponentInvocationsService.ingestPart({
    organizationId: ORGANIZATION_ID,
    computeTargetId: COMPUTE_TARGET_ID,
    part,
  });
}

function slashCommandItem(
  overrides: Parameters<typeof buildItem>[0] = {}
): ReturnType<typeof buildItem> {
  return buildItem({
    kind: AgentComponentInvocationKind.Command,
    componentKey: "/review",
    normalizedName: "/review",
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ensureDefinitionVersion.mockResolvedValue("definition-version-1");
  mocks.recordDefinitionSourceOccurrence.mockResolvedValue(
    "source-occurrence-1"
  );
});

describe("ISS-4923 — skill-shadowed phantom command invocations", () => {
  it("activates the generation and re-points the phantom onto the resolved skill", async () => {
    const phantom = slashCommandItem();
    const { db } = installStatefulDb({ components: [reviewSkillComponent] });

    const result = await ingest(buildPart({ allItems: [phantom] }));

    expect(result).toEqual({
      ok: true,
      value: { state: AgentComponentInvocationSyncAckState.Activated },
    });
    expect(
      resolutionUpdatesFrom(db.agentComponentInvocation.createMany)
    ).toEqual([
      expect.objectContaining({
        agentComponentId: SKILL_COMPONENT_ID,
        componentKey: "review",
        componentKind: AgentComponentKind.Skill,
        normalizedName: "review",
      }),
    ]);
  });

  it("leaves a genuine command untouched when a RESOLVED command owns the slash key", async () => {
    const genuine = slashCommandItem({
      componentKey: "/deploy",
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({
      components: [deployCommandComponent, deploySkillComponent],
    });

    const result = await ingest(buildPart({ allItems: [genuine] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(genuine.kind);
    expect(update.componentKey).toBe(genuine.componentKey);
    expect(update.normalizedName).toBe(genuine.normalizedName);
    expect(update.agentComponentId).toBe(COMMAND_COMPONENT_ID);
  });

  it("leaves a genuine command untouched when its inventory row carries definition text but has not resolved yet", async () => {
    const genuine = slashCommandItem({
      componentKey: "/deploy",
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({
      components: [unresolvedDeployCommandWithContent, deploySkillComponent],
    });

    const result = await ingest(buildPart({ allItems: [genuine] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(genuine.kind);
    expect(update.componentKey).toBe(genuine.componentKey);
    expect(update.normalizedName).toBe(genuine.normalizedName);
  });

  it("still normalizes when the unresolved command row carries NO definition text", async () => {
    const phantom = slashCommandItem({
      componentKey: "/deploy",
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({
      components: [unresolvedDeployCommandWithoutContent, deploySkillComponent],
    });

    const result = await ingest(buildPart({ allItems: [phantom] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(AgentComponentKind.Skill);
    expect(update.componentKey).toBe("deploy");
  });

  it("leaves a genuine command untouched when the invocation carries its own definition CONTENT and no command row exists yet", async () => {
    const genuine = slashCommandItem({
      componentKey: "/deploy",
      definitionContent: "---\nname: deploy\n---\nShip it.",
      definitionFormat: "markdown",
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({ components: [deploySkillComponent] });

    const result = await ingest(buildPart({ allItems: [genuine] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(genuine.kind);
    expect(update.componentKey).toBe(genuine.componentKey);
    expect(update.normalizedName).toBe(genuine.normalizedName);
  });

  it("leaves a genuine command untouched when the invocation carries only a definition HASH", async () => {
    const genuine = slashCommandItem({
      componentKey: "/deploy",
      definitionHash: "a".repeat(64),
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({ components: [deploySkillComponent] });

    const result = await ingest(buildPart({ allItems: [genuine] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(genuine.kind);
    expect(update.componentKey).toBe(genuine.componentKey);
  });

  it("leaves a slash command untouched when no skill shadows it", async () => {
    const genuine = slashCommandItem({
      componentKey: "/deploy",
      normalizedName: "/deploy",
    });
    const { db } = installStatefulDb({ components: [] });

    const result = await ingest(buildPart({ allItems: [genuine] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(genuine.kind);
    expect(update.componentKey).toBe(genuine.componentKey);
    expect(update.agentComponentId).toBeNull();
  });

  it("preserves a normalized name the producer already resolved past the slash key", async () => {
    const phantom = slashCommandItem({ normalizedName: "namespace:review" });
    const { db } = installStatefulDb({ components: [reviewSkillComponent] });

    const result = await ingest(buildPart({ allItems: [phantom] }));

    expect(result.ok).toBe(true);
    const [update] = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(update.componentKind).toBe(AgentComponentKind.Skill);
    expect(update.componentKey).toBe("review");
    expect(update.normalizedName).toBe(phantom.normalizedName);
  });

  it("does not touch a non-shadowed sibling in the same generation", async () => {
    const phantom = slashCommandItem({
      externalInvocationId: "invocation-phantom",
      sequence: 0,
    });
    const realSkill = buildItem({
      externalInvocationId: "invocation-skill",
      kind: AgentComponentInvocationKind.Skill,
      componentKey: "review",
      normalizedName: "review",
      sequence: 1,
    });
    const { db } = installStatefulDb({ components: [reviewSkillComponent] });

    const result = await ingest(buildPart({ allItems: [phantom, realSkill] }));

    expect(result.ok).toBe(true);
    const updates = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    );
    expect(updates).toHaveLength(2);
    expect(updates).toEqual([
      expect.objectContaining({
        externalInvocationId: phantom.externalInvocationId,
        agentComponentId: SKILL_COMPONENT_ID,
        componentKey: "review",
        componentKind: AgentComponentKind.Skill,
      }),
      expect.objectContaining({
        externalInvocationId: realSkill.externalInvocationId,
        componentKey: realSkill.componentKey,
        componentKind: realSkill.kind,
        normalizedName: realSkill.normalizedName,
      }),
    ]);
  });

  it("normalizes a multipart generation only once every part has landed", async () => {
    const phantom = slashCommandItem({
      externalInvocationId: "invocation-phantom",
      sequence: 0,
    });
    const second = buildItem({
      externalInvocationId: "invocation-skill",
      kind: AgentComponentInvocationKind.Skill,
      componentKey: "review",
      normalizedName: "review",
      sequence: 1,
    });
    const allItems = [phantom, second];
    const { db } = installStatefulDb({ components: [reviewSkillComponent] });

    const staged = await ingest(
      buildPart({ allItems, items: [phantom], partIndex: 0, partCount: 2 })
    );
    expect(staged).toEqual({
      ok: true,
      value: { state: AgentComponentInvocationSyncAckState.Staged },
    });
    expect(
      resolutionUpdatesFrom(db.agentComponentInvocation.createMany)
    ).toEqual([]);

    const activated = await ingest(
      buildPart({ allItems, items: [second], partIndex: 1, partCount: 2 })
    );

    expect(activated).toEqual({
      ok: true,
      value: { state: AgentComponentInvocationSyncAckState.Activated },
    });
    const rewritten = resolutionUpdatesFrom(
      db.agentComponentInvocation.createMany
    ).filter(
      (update: { externalInvocationId?: string }) =>
        update.externalInvocationId === phantom.externalInvocationId
    );
    expect(rewritten).toEqual([
      expect.objectContaining({
        agentComponentId: SKILL_COMPONENT_ID,
        attributionStatus: expect.any(String),
        componentKey: "review",
        componentKind: AgentComponentKind.Skill,
      }),
    ]);
  });

  it("degrades to a NULL component link when the skill is installed at more than one scope", async () => {
    const phantom = slashCommandItem();
    const { db } = installStatefulDb({
      components: [
        reviewSkillComponent,
        { ...reviewSkillComponent, id: "77777777-7777-4777-8777-777777777777" },
      ],
    });

    const result = await ingest(buildPart({ allItems: [phantom] }));

    expect(result.ok).toBe(true);
    expect(
      resolutionUpdatesFrom(db.agentComponentInvocation.createMany)
    ).toEqual([
      expect.objectContaining({
        agentComponentId: null,
        attributionStatus: AgentComponentInvocationAttributionStatus.Ambiguous,
        componentKey: "review",
        componentKind: AgentComponentKind.Skill,
      }),
    ]);
  });
});
