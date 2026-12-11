import { createHash } from "node:crypto";
import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const store = vi.hoisted(() => ({
  versions: [] as Row[],
  components: [] as Row[],
  usages: [] as Row[],
  invocations: [] as Row[],
  definitionVersions: [] as Row[],
  writerLockedOrgs: [] as string[],
}));

vi.mock("@repo/database", async (importOriginal) => {
  const { createTwinSweepDbFake } = await import(
    "@/__tests__/support/agent-components/twin-revision-sweep/service.test-db"
  );
  const db = createTwinSweepDbFake(store);
  const run = <T>(fn: (client: unknown) => T): T => fn(db);
  return {
    ...(await importOriginal<object>()),
    withDb: Object.assign(run, { tx: run }),
  };
});

import { sweepTwinComponentRevisions, TWIN_SWEEP_PAGE_SIZE } from "../service";

const ORG = "00000000-0000-7000-8000-000000000001";
const OTHER_ORG = "00000000-0000-7000-8000-000000000002";
const SKILL = AgentComponentKind.Skill;
const BODY = "# Review\n\nReview carefully.\n";
const WHOLE_FILE = `---\nname: review\ndescription: Review code\n---\n\n${BODY}`;

let nextId = 0;

function sweep(organizationId?: string) {
  return sweepTwinComponentRevisions({
    apply: true,
    ...(organizationId ? { organizationId } : {}),
  });
}

function id(): string {
  nextId += 1;
  return `00000000-0000-7000-9000-${String(nextId).padStart(12, "0")}`;
}

function rawHash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function bodyKey(file: string, kind: string = SKILL): string {
  return embeddedBodyDigest(harnessEmbeddedDefinitionBody(file), kind);
}

function version(overrides: Partial<Row> & { contentHash: string }): Row {
  const row: Row = {
    id: id(),
    organizationId: ORG,
    componentKind: SKILL,
    componentKey: "review",
    source: "",
    content: "",
    usageScopeHash: null,
    definitionVersionId: null,
    definitionVersion: null,
    ...overrides,
  };
  store.versions.push(row);
  return row;
}

function seedTwinPair(
  overrides: { organizationId?: string; componentKey?: string } = {}
) {
  const wholeFile = version({
    ...overrides,
    content: WHOLE_FILE,
    contentHash: rawHash(WHOLE_FILE),
  });
  const twin = version({
    ...overrides,
    content: BODY,
    contentHash: bodyKey(WHOLE_FILE),
  });
  return { wholeFile, twin };
}

function usage(organizationId: string, fields: Row): void {
  store.usages.push({
    id: id(),
    componentKind: SKILL,
    componentVersionHash: null,
    definitionVersionId: null,
    session: { artifact: { organizationId } },
    ...fields,
  });
}

function versionIds(): unknown[] {
  return store.versions.map((row) => row.id);
}

beforeEach(() => {
  nextId = 0;
  for (const rows of Object.values(store)) {
    rows.length = 0;
  }
});

describe("sweepTwinComponentRevisions (ISS-14345)", () => {
  it("deletes an unreferenced whole-file fingerprint twin beside its raw-SHA revision (ISS-14364)", async () => {
    const wholeFile = version({
      content: WHOLE_FILE,
      contentHash: rawHash(WHOLE_FILE),
    });
    version({
      content: WHOLE_FILE,
      contentHash: usageScopeHashForContent(WHOLE_FILE, SKILL) ?? "",
    });

    expect(await sweep()).toMatchObject({
      twins: 1,
      deleted: 1,
      keptUnverifiable: 0,
    });
    expect(versionIds()).toEqual([wholeFile.id]);
  });

  it("retains a whole-file fingerprint twin named by primary inventory even when usage shares its digest", async () => {
    version({ content: WHOLE_FILE, contentHash: rawHash(WHOLE_FILE) });
    const twin = version({
      content: WHOLE_FILE,
      contentHash: usageScopeHashForContent(WHOLE_FILE, SKILL) ?? "",
    });
    store.components.push({
      id: id(),
      organizationId: ORG,
      componentKind: SKILL,
      contentHash: twin.contentHash,
    });
    usage(ORG, { componentVersionHash: twin.contentHash });

    expect(await sweep()).toMatchObject({
      twins: 1,
      deleted: 0,
      keptReferenced: 1,
    });
    expect(versionIds()).toContain(twin.id);
    expect(store.usages).toHaveLength(1);
  });

  it("does not delete a fingerprint-keyed whole-file candidate whose content is truncated or different", async () => {
    version({ content: WHOLE_FILE, contentHash: rawHash(WHOLE_FILE) });
    const twin = version({
      content: WHOLE_FILE.slice(0, 12),
      contentHash: usageScopeHashForContent(WHOLE_FILE, SKILL) ?? "",
    });

    expect(await sweep()).toMatchObject({
      twins: 0,
      deleted: 0,
      keptUnverifiable: 1,
    });
    expect(versionIds()).toContain(twin.id);
  });

  it("keeps counts on the surviving raw revision when deleting a whole-file fingerprint twin", async () => {
    const wholeFile = version({
      content: WHOLE_FILE,
      contentHash: rawHash(WHOLE_FILE),
    });
    const twin = version({
      content: WHOLE_FILE,
      contentHash: usageScopeHashForContent(WHOLE_FILE, SKILL) ?? "",
    });
    usage(ORG, { componentVersionHash: twin.contentHash });
    const originalUsage = { ...store.usages[0] };

    expect(await sweep()).toMatchObject({ twins: 1, deleted: 1 });
    expect(versionIds()).toEqual([wholeFile.id]);
    expect(store.usages).toEqual([originalUsage]);
    expect(usageScopeHashForContent(WHOLE_FILE, SKILL)).toBe(twin.contentHash);
  });

  it("deletes an unreferenced body twin and keeps its whole-file revision", async () => {
    const { wholeFile } = seedTwinPair();

    const result = await sweep();

    expect(result).toEqual({
      scanned: 2,
      twins: 1,
      deleted: 1,
      keptReferenced: 0,
      keptBusy: 0,
      keptUnverifiable: 0,
    });
    expect(versionIds()).toEqual([wholeFile.id]);
  });

  it("finds a twin whose own stored body was truncated, by its key alone", async () => {
    const { wholeFile } = seedTwinPair();
    store.versions[1].content = BODY.slice(0, 6);

    const result = await sweep();

    expect(result.deleted).toBe(1);
    expect(versionIds()).toEqual([wholeFile.id]);
  });

  it("retains a twin a usage row in its org still names, and deletes it once that usage moves", async () => {
    const { twin } = seedTwinPair();
    usage(ORG, { componentVersionHash: twin.contentHash });

    expect(await sweep()).toEqual({
      scanned: 2,
      twins: 1,
      deleted: 0,
      keptReferenced: 1,
      keptBusy: 0,
      keptUnverifiable: 0,
    });
    expect(versionIds()).toContain(twin.id);

    store.usages[0].componentVersionHash = usageScopeHashForContent(
      WHOLE_FILE,
      SKILL
    );
    expect((await sweep()).deleted).toBe(1);
    expect(versionIds()).not.toContain(twin.id);
  });

  it("is not held by another org's usage of the same digest", async () => {
    const { twin } = seedTwinPair();
    usage(OTHER_ORG, { componentVersionHash: twin.contentHash });

    expect((await sweep()).deleted).toBe(1);
    expect(store.usages).toHaveLength(1);
  });

  it("retains a twin a usage row reaches through its definition version link", async () => {
    const { twin } = seedTwinPair();
    const definitionVersionId = id();
    store.definitionVersions.push({
      id: definitionVersionId,
      organizationId: ORG,
      definitionHash: twin.contentHash,
    });
    usage(ORG, { definitionVersionId });

    expect((await sweep()).keptReferenced).toBe(1);
    expect(versionIds()).toContain(twin.id);
  });

  it("retains a twin an invocation of the same component still names", async () => {
    const { twin } = seedTwinPair();
    store.invocations.push({
      id: id(),
      componentKind: SKILL,
      componentKeyNormalized: "review",
      agentComponentId: null,
      agentComponent: null,
      definitionHash: twin.contentHash,
      definitionVersionId: null,
      generation: { session: { artifact: { organizationId: ORG } } },
    });

    expect((await sweep()).keptReferenced).toBe(1);
    expect(versionIds()).toContain(twin.id);
  });

  it("retains a twin an attributed invocation names under a differently cased key", async () => {
    const { twin } = seedTwinPair();
    store.components.push({
      id: "component-1",
      organizationId: ORG,
      componentKind: SKILL,
      componentKey: "Review",
      contentHash: rawHash(WHOLE_FILE),
    });
    store.invocations.push({
      id: id(),
      componentKind: SKILL,
      componentKeyNormalized: "review",
      agentComponentId: "component-1",
      agentComponent: {
        organizationId: ORG,
        componentKind: SKILL,
        componentKey: "Review",
      },
      definitionHash: twin.contentHash,
      definitionVersionId: null,
      generation: { session: { artifact: { organizationId: ORG } } },
    });

    expect((await sweep()).keptReferenced).toBe(1);
  });

  it("retains a twin an attributed invocation names through a null-key inventory row's external id", async () => {
    const { twin } = seedTwinPair({ componentKey: "skill:review" });
    store.components.push({
      id: "component-null-key",
      organizationId: ORG,
      componentKind: SKILL,
      componentKey: null,
      externalComponentId: "skill:review",
      name: "Review",
      contentHash: rawHash(WHOLE_FILE),
    });
    store.invocations.push({
      id: id(),
      componentKind: SKILL,
      componentKeyNormalized: "review",
      agentComponentId: "component-null-key",
      definitionHash: twin.contentHash,
      definitionVersionId: null,
      generation: { session: { artifact: { organizationId: ORG } } },
    });

    expect((await sweep()).keptReferenced).toBe(1);
    expect(versionIds()).toContain(twin.id);
  });

  it("keeps a twin while a reference writer in its org holds the lock, and deletes it on a later run", async () => {
    const { twin } = seedTwinPair();
    store.writerLockedOrgs.push(ORG);

    expect(await sweep()).toMatchObject({ deleted: 0, keptBusy: 1 });
    expect(versionIds()).toContain(twin.id);

    store.writerLockedOrgs.length = 0;
    expect(await sweep()).toMatchObject({ deleted: 1, keptBusy: 0 });
    expect(versionIds()).not.toContain(twin.id);
  });

  it("deletes the twin of a file without frontmatter although the file's own usage names the same digest", async () => {
    const file = "# Plain\n\nNo frontmatter.\n";
    const wholeFile = version({ content: file, contentHash: rawHash(file) });
    const twin = version({ content: file, contentHash: bodyKey(file) });
    expect(twin.contentHash).toBe(usageScopeHashForContent(file, SKILL));
    usage(ORG, { componentVersionHash: twin.contentHash });

    expect((await sweep()).deleted).toBe(1);
    expect(versionIds()).toEqual([wholeFile.id]);
  });

  it("excludes a later page's revision's own usage digest when settling a twin", async () => {
    version({ content: WHOLE_FILE, contentHash: rawHash(WHOLE_FILE) });
    const twin = version({ content: BODY, contentHash: bodyKey(WHOLE_FILE) });
    for (let index = 0; index < (TWIN_SWEEP_PAGE_SIZE - 2) / 2; index += 1) {
      for (const text of [`# A${index}\n`, `# B${index}\n`]) {
        version({
          componentKey: `filler-${index}`,
          content: text,
          contentHash: rawHash(text),
        });
      }
    }
    version({ content: BODY, contentHash: rawHash(BODY) });
    usage(ORG, { componentVersionHash: usageScopeHashForContent(BODY, SKILL) });

    expect((await sweep()).deleted).toBe(1);
    expect(versionIds()).not.toContain(twin.id);
  });

  it("retains a twin an inventory row carries as its primary hash", async () => {
    const { twin } = seedTwinPair();
    store.components.push({
      id: id(),
      organizationId: ORG,
      componentKind: SKILL,
      contentHash: twin.contentHash,
    });

    expect((await sweep()).keptReferenced).toBe(1);
  });

  it("leaves a twin whose whole-file revision cannot be verified (truncated or redacted)", async () => {
    seedTwinPair();
    store.versions[0].content = WHOLE_FILE.slice(0, 20);

    expect(await sweep()).toEqual({
      scanned: 2,
      twins: 0,
      deleted: 0,
      keptReferenced: 0,
      keptBusy: 0,
      keptUnverifiable: 2,
    });
    expect(store.versions).toHaveLength(2);
  });

  it("leaves a body-keyed row whose family has no whole-file revision with that body", async () => {
    version({ content: "# Other\n", contentHash: rawHash("# Other\n") });
    version({ content: BODY, contentHash: bodyKey(WHOLE_FILE) });

    expect((await sweep()).twins).toBe(0);
    expect(store.versions).toHaveLength(2);
  });

  it("never treats a different family's row as a twin", async () => {
    version({ content: WHOLE_FILE, contentHash: rawHash(WHOLE_FILE) });
    version({ content: "# Other\n", contentHash: rawHash("# Other\n") });
    version({
      componentKey: "review-copy",
      content: BODY,
      contentHash: bodyKey(WHOLE_FILE),
    });

    expect((await sweep()).twins).toBe(0);
    expect(store.versions).toHaveLength(3);
  });

  it("previews without deleting anything", async () => {
    seedTwinPair();

    const result = await sweepTwinComponentRevisions({ apply: false });

    expect(result.deleted).toBe(1);
    expect(store.versions).toHaveLength(2);
  });

  it("sweeps only the requested organization", async () => {
    seedTwinPair({ organizationId: OTHER_ORG });

    expect((await sweep(ORG)).twins).toBe(0);
    expect(store.versions).toHaveLength(2);
    expect((await sweep(OTHER_ORG)).deleted).toBe(1);
  });

  it("pages past the first page", async () => {
    const families = Math.ceil(TWIN_SWEEP_PAGE_SIZE / 2) + 1;
    for (let index = 0; index < families; index += 1) {
      seedTwinPair({ componentKey: `review-${index}` });
    }

    const result = await sweep();

    expect(result.scanned).toBe(families * 2);
    expect(result.deleted).toBe(families);
    expect(store.versions).toHaveLength(families);
  });
});
