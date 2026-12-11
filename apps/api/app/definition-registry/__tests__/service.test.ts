import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { SourceAccessState, SourceOccurrenceType } from "@repo/database";
import ts from "typescript6";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ensureDefinitionVersion,
  recordDefinitionSourceOccurrence,
  registerDefinitionVersion,
} from "../service";

type Row = Record<string, unknown>;

function keyOf(fields: Row): string {
  return JSON.stringify(
    Object.keys(fields)
      .sort()
      .map((k) => [k, fields[k]])
  );
}

function makeDelegate(uniqueField: string, naturalKeyFields?: string[]) {
  const rows: Row[] = [];
  let seq = 0;
  function nextId(): string {
    seq += 1;
    return `${uniqueField}-${seq}`;
  }
  function naturalKeyOf(source: Row): string {
    if (!naturalKeyFields) {
      return "";
    }
    const picked: Row = {};
    for (const f of naturalKeyFields) {
      picked[f] = source[f] ?? null;
    }
    return keyOf(picked);
  }
  return {
    rows,
    upsert(args: {
      where: Record<string, Row>;
      create: Row;
      update: Row;
      select?: Row;
    }) {
      const natural = args.where[uniqueField];
      if (natural == null) {
        throw new Error(`upsert where must use ${uniqueField}`);
      }
      const k = keyOf(natural);
      const existing = rows.find((r) => r.__key === k);
      if (existing) {
        Object.assign(existing, args.update);
        return Promise.resolve({ id: existing.id });
      }
      const created: Row = { __key: k, id: nextId(), ...args.create };
      rows.push(created);
      return Promise.resolve({ id: created.id });
    },
    findFirst(args: { where: Row }) {
      const target = naturalKeyOf(args.where);
      const hit = rows.find((r) => naturalKeyOf(r) === target);
      return Promise.resolve(hit ? { id: hit.id } : null);
    },
    create(args: { data: Row }) {
      const created: Row = { id: nextId(), ...args.data };
      created.__key = naturalKeyOf(created);
      rows.push(created);
      return Promise.resolve({ id: created.id });
    },
    createMany(args: { data: Row | Row[]; skipDuplicates?: boolean }) {
      const candidates = Array.isArray(args.data) ? args.data : [args.data];
      let count = 0;
      for (const candidate of candidates) {
        const natural = naturalKeyOf(candidate);
        if (
          args.skipDuplicates &&
          rows.some((row) => naturalKeyOf(row) === natural)
        ) {
          continue;
        }
        rows.push({
          __key: natural,
          id: nextId(),
          ...candidate,
        });
        count += 1;
      }
      return Promise.resolve({ count });
    },
    update(args: { where: { id: string }; data: Row }) {
      const hit = rows.find((r) => r.id === args.where.id);
      if (hit) {
        Object.assign(hit, args.data);
      }
      return Promise.resolve({ id: args.where.id });
    },
    updateMany(args: { where: Row; data: Row }) {
      const hits = rows.filter((row) => matchesFakeWhere(row, args.where));
      for (const hit of hits) {
        Object.assign(hit, args.data);
      }
      return Promise.resolve({ count: hits.length });
    },
  };
}

function matchesFakeWhere(row: Row, where: Row): boolean {
  return Object.entries(where).every(([field, predicate]) => {
    const value = row[field];
    if (
      predicate &&
      typeof predicate === "object" &&
      !(predicate instanceof Date)
    ) {
      const bounds = predicate as {
        gt?: Date;
        lt?: Date;
        lte?: Date;
      };
      if (!(value instanceof Date)) {
        return false;
      }
      if (bounds.gt && !(value > bounds.gt)) {
        return false;
      }
      if (bounds.lt && !(value < bounds.lt)) {
        return false;
      }
      if (bounds.lte && !(value <= bounds.lte)) {
        return false;
      }
      return true;
    }
    return value === predicate;
  });
}

const NULL_TARGET_RAW_KEY_FIELDS = [
  "definitionVersionId",
  "occurrenceType",
  "repoFullName",
  "repoPath",
  "repoCommit",
  "localPath",
  "packId",
] as const;

function makeTx() {
  const definitionVersion = makeDelegate("organizationId_definitionHash");
  const sourceOccurrence = makeDelegate(
    "definitionVersionId_occurrenceType_repoFullName_repoPath_repoCommit_computeTargetId_localPath_packId",
    [
      "definitionVersionId",
      "occurrenceType",
      "repoFullName",
      "repoPath",
      "repoCommit",
      "computeTargetId",
      "localPath",
      "packId",
    ]
  );
  const definitionVersionEditor = makeDelegate("definitionVersionId_userId", [
    "definitionVersionId",
    "userId",
  ]);
  const editorStatements: string[] = [];
  let rawSeq = 0;
  function executeRaw(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<number> {
    const sql = strings.join(" ");
    if (sql.includes("definition_version_editors")) {
      editorStatements.push(sql);
      return Promise.resolve(1);
    }
    return executeRawNullTargetOccurrence(...values);
  }
  function executeRawNullTargetOccurrence(
    ...values: unknown[]
  ): Promise<number> {
    const [
      organizationId,
      definitionVersionId,
      occurrenceType,
      accessState,
      repoFullName,
      repoPath,
      repoCommit,
      localPath,
      packId,
      firstSeenAt,
      lastSeenAt,
    ] = values;
    const incoming: Row = {
      organizationId,
      definitionVersionId,
      occurrenceType,
      accessState,
      repoFullName,
      repoPath,
      repoCommit,
      computeTargetId: null,
      localPath,
      packId,
      firstSeenAt,
      lastSeenAt,
    };
    const keyOfNullTarget = (source: Row): string =>
      keyOf(
        Object.fromEntries(
          NULL_TARGET_RAW_KEY_FIELDS.map((f) => [f, source[f] ?? null])
        )
      );
    const target = keyOfNullTarget(incoming);
    const hit = sourceOccurrence.rows.find(
      (r) => r.computeTargetId == null && keyOfNullTarget(r) === target
    );
    if (hit) {
      hit.lastSeenAt = lastSeenAt;
      hit.accessState = accessState;
      return Promise.resolve(1);
    }
    rawSeq += 1;
    sourceOccurrence.rows.push({ id: `raw-occ-${rawSeq}`, ...incoming });
    return Promise.resolve(1);
  }
  return {
    definitionVersion,
    sourceOccurrence,
    definitionVersionEditor,
    editorStatements,
    tx: {
      definitionVersion,
      sourceOccurrence,
      definitionVersionEditor,
      $executeRaw: executeRaw,
    } as never,
  };
}

const ORG_A = "org-a";
const ORG_B = "org-b";
const KIND: AgentComponentKind = "skill";
const TARGET = "target-1";

describe("registerDefinitionVersion", () => {
  let fake: ReturnType<typeof makeTx>;

  beforeEach(() => {
    fake = makeTx();
  });

  it("upserts exactly ONE DefinitionVersion for the same {content, kind, org} (idempotent, bumps lastSeenAt)", async () => {
    const content = "# My Skill\n\nDo the thing.\n";
    const t1 = new Date("2026-01-01T00:00:00.000Z");
    const t2 = new Date("2026-02-01T00:00:00.000Z");

    const id1 = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: ".claude/skills/my-skill/SKILL.md",
      observedAt: t1,
    });
    const id2 = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: ".claude/skills/my-skill/SKILL.md",
      observedAt: t2,
    });

    expect(id1).toBe(id2);
    expect(fake.definitionVersion.rows).toHaveLength(1);
    const row = fake.definitionVersion.rows[0];
    expect(row.firstSeenAt).toEqual(t1);
    expect(row.lastSeenAt).toEqual(t2);
  });

  it("keeps definition and provenance observation windows monotonic when older evidence arrives later", async () => {
    const content = "# Historical Skill\n";
    const older = new Date("2026-01-01T00:00:00.000Z");
    const newer = new Date("2026-03-01T00:00:00.000Z");

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/historical/SKILL.md",
      observedAt: newer,
      accessState: SourceAccessState.accessible,
    });
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/historical/SKILL.md",
      observedAt: older,
      accessState: SourceAccessState.inaccessible,
    });

    expect(fake.definitionVersion.rows[0].firstSeenAt).toEqual(older);
    expect(fake.definitionVersion.rows[0].lastSeenAt).toEqual(newer);
    expect(fake.sourceOccurrence.rows[0].firstSeenAt).toEqual(older);
    expect(fake.sourceOccurrence.rows[0].lastSeenAt).toEqual(newer);
    expect(fake.sourceOccurrence.rows[0].accessState).toBe(
      SourceAccessState.accessible
    );
  });

  it("keeps exact-version identity separate from genuine provenance evidence", async () => {
    const definitionVersionId = await ensureDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: "# Invocation snapshot\n",
      observedAt: new Date("2026-04-01T00:00:00.000Z"),
    });

    expect(fake.definitionVersion.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows).toHaveLength(0);

    await recordDefinitionSourceOccurrence(fake.tx, {
      organizationId: ORG_A,
      definitionVersionId,
      computeTargetId: TARGET,
      installPath: "/captured/SKILL.md",
      observedAt: new Date("2026-04-01T00:00:01.000Z"),
    });

    expect(fake.sourceOccurrence.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows[0].localPath).toBe("/captured/SKILL.md");
  });

  it("produces a SECOND version for a whitespace-only edit (rides Slice-1's exact contract, not the coarse lenient hash)", async () => {
    const base = "# My Skill\nDo it.\n";
    const whitespaceEdit = "#  My Skill\nDo it.\n";

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: base,
    });
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: whitespaceEdit,
    });

    expect(fake.definitionVersion.rows).toHaveLength(2);
    const hashes = fake.definitionVersion.rows.map((r) => r.definitionHash);
    expect(new Set(hashes).size).toBe(2);
  });

  it("upserts ONE SourceOccurrence for a repeated provenance (idempotent rescan, AC-6) and an ADDITIONAL one for a new provenance", async () => {
    const content = "# S\n";

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/a/SKILL.md",
      observedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/a/SKILL.md",
      observedAt: new Date("2026-03-01T00:00:00.000Z"),
    });
    expect(fake.sourceOccurrence.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows[0].lastSeenAt).toEqual(
      new Date("2026-03-01T00:00:00.000Z")
    );

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/b/SKILL.md",
    });
    expect(fake.sourceOccurrence.rows).toHaveLength(2);
    expect(fake.definitionVersion.rows).toHaveLength(1);
  });

  it("defaults occurrenceType to local and accessState to accessible; honors an inaccessible override", async () => {
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: "# S\n",
      computeTargetId: TARGET,
      installPath: "/a/SKILL.md",
    });
    expect(fake.sourceOccurrence.rows[0].occurrenceType).toBe(
      SourceOccurrenceType.local
    );
    expect(fake.sourceOccurrence.rows[0].accessState).toBe(
      SourceAccessState.accessible
    );

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: "# T\n",
      computeTargetId: TARGET,
      installPath: "/t/SKILL.md",
      accessState: SourceAccessState.inaccessible,
    });
    const inacc = fake.sourceOccurrence.rows.find(
      (r) => r.accessState === SourceAccessState.inaccessible
    );
    expect(inacc).toBeDefined();
  });

  it("never passes NULL into an occurrence key participant (coalesces repo*/pack to '' and localPath to '')", async () => {
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content: "# S\n",
      computeTargetId: TARGET,
      installPath: null,
    });
    const occ = fake.sourceOccurrence.rows[0];
    expect(occ.repoFullName).toBe("");
    expect(occ.repoPath).toBe("");
    expect(occ.repoCommit).toBe("");
    expect(occ.packId).toBe("");
    expect(occ.localPath).toBe("");
  });

  it("isolates orgs: identical content in two orgs ⇒ two version rows (same hash, different org), no cross-org collision", async () => {
    const content = "# Shared Skill\n";

    const idA = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
    });
    const idB = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_B,
      componentKind: KIND,
      content,
    });

    expect(idA).not.toBe(idB);
    expect(fake.definitionVersion.rows).toHaveLength(2);
    const orgs = fake.definitionVersion.rows.map((r) => r.organizationId);
    expect(new Set(orgs)).toEqual(new Set([ORG_A, ORG_B]));
    const hashes = fake.definitionVersion.rows.map((r) => r.definitionHash);
    expect(hashes[0]).toBe(hashes[1]);
    for (const row of fake.definitionVersion.rows) {
      expect(row.organizationId).toBeDefined();
    }
  });

  it("produces a definitionHash byte-identical to computeDefinitionHash({frontmatter:'', body:content, kind}) — no local hash (fingerprint-integration)", async () => {
    const content = "# Exact\nbody line\n";
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
    });
    const { definitionHash, normalizerContractVersion } = computeDefinitionHash(
      {
        frontmatter: "",
        body: content,
        kind: KIND,
      }
    );
    const row = fake.definitionVersion.rows[0];
    expect(row.definitionHash).toBe(definitionHash);
    expect(row.normalizerContractVersion).toBe(normalizerContractVersion);
  });

  it("writes a pack SourceOccurrence with occurrenceType=pack + packId when registering a pack member (FEA-3909 — the previously-never-written seam)", async () => {
    const content = "# Pack Skill\n\nreusable.\n";
    const PACK = "pack-1";

    const versionId = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      occurrenceType: SourceOccurrenceType.pack,
      packId: PACK,
    });

    expect(fake.sourceOccurrence.rows).toHaveLength(1);
    const occ = fake.sourceOccurrence.rows[0];
    expect(occ.occurrenceType).toBe(SourceOccurrenceType.pack);
    expect(occ.packId).toBe(PACK);
    expect(occ.definitionVersionId).toBe(versionId);
    expect(occ.computeTargetId).toBeNull();
    expect(occ.repoFullName).toBe("");
    expect(occ.repoPath).toBe("");
    expect(occ.repoCommit).toBe("");
    expect(occ.localPath).toBe("");
  });

  it("carries the SAME DefinitionVersion into multiple packs (many-to-many, PD3): one version row, one pack occurrence per distinct packId — never a copy", async () => {
    const content = "# Shared Component\n\nlives in two packs.\n";

    const idPackA = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      occurrenceType: SourceOccurrenceType.pack,
      packId: "pack-A",
    });
    const idPackB = await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      occurrenceType: SourceOccurrenceType.pack,
      packId: "pack-B",
    });

    expect(idPackA).toBe(idPackB);
    expect(fake.definitionVersion.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows).toHaveLength(2);
    const packIds = fake.sourceOccurrence.rows.map((r) => r.packId).sort();
    expect(packIds).toEqual(["pack-A", "pack-B"]);
    for (const occ of fake.sourceOccurrence.rows) {
      expect(occ.occurrenceType).toBe(SourceOccurrenceType.pack);
      expect(occ.definitionVersionId).toBe(idPackA);
    }
  });

  it("re-registering the SAME pack member (same content + packId) is idempotent: one version, one pack occurrence, lastSeenAt bumped (AC-6)", async () => {
    const content = "# S\n";
    const PACK = "pack-1";
    const t1 = new Date("2026-01-01T00:00:00.000Z");
    const t2 = new Date("2026-05-01T00:00:00.000Z");

    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      occurrenceType: SourceOccurrenceType.pack,
      packId: PACK,
      observedAt: t1,
    });
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      occurrenceType: SourceOccurrenceType.pack,
      packId: PACK,
      observedAt: t2,
    });

    expect(fake.definitionVersion.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows[0].lastSeenAt).toEqual(t2);
  });

  it("dedupes concurrent same-key pack registrations to ONE occurrence via the atomic null-target upsert (no findFirst-then-create race)", async () => {
    const content = "# Concurrent Pack Member\n";
    const PACK = "pack-race";

    await Promise.all([
      registerDefinitionVersion(fake.tx, {
        organizationId: ORG_A,
        componentKind: KIND,
        content,
        occurrenceType: SourceOccurrenceType.pack,
        packId: PACK,
      }),
      registerDefinitionVersion(fake.tx, {
        organizationId: ORG_A,
        componentKind: KIND,
        content,
        occurrenceType: SourceOccurrenceType.pack,
        packId: PACK,
      }),
    ]);

    expect(fake.definitionVersion.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows).toHaveLength(1);
    expect(fake.sourceOccurrence.rows[0].occurrenceType).toBe(
      SourceOccurrenceType.pack
    );
    expect(fake.sourceOccurrence.rows[0].packId).toBe(PACK);
  });

  it("ISS-14298: registering or ensuring a version records no editor, whoever synced the bytes", async () => {
    const content = "# Synced Skill\nbody\n";
    await registerDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
      computeTargetId: TARGET,
      installPath: "/home/u/.claude/skills/synced/SKILL.md",
    });
    await ensureDefinitionVersion(fake.tx, {
      organizationId: ORG_A,
      componentKind: KIND,
      content,
    });

    expect(fake.definitionVersion.rows).toHaveLength(1);
    expect(fake.editorStatements).toEqual([]);
    expect(fake.definitionVersionEditor.rows).toHaveLength(0);
  });

  it("imports the fingerprint from @repo/api/src/definition-fingerprint and never hashes locally (guards against re-implementation)", () => {
    const source = parseServiceModule();
    const imports = collectImports(source);
    const identifiers = collectIdentifiers(source);

    const fingerprintImport = imports.find(
      (entry) =>
        entry.moduleSpecifier === "@repo/api/src/definition-fingerprint"
    );
    expect(fingerprintImport?.names).toContain("computeDefinitionHash");

    expect(imports.map((entry) => entry.moduleSpecifier)).not.toContain(
      "node:crypto"
    );
    expect(identifiers.has("createHash")).toBe(false);
    expect(
      [...identifiers].filter((name) => HASH_PRIMITIVE_PATTERN.test(name))
    ).toEqual([]);
  });
});

type ModuleImport = { moduleSpecifier: string; names: string[] };

function parseServiceModule(): ts.SourceFile {
  const modulePath = join(import.meta.dirname, "..", "service.ts");
  return ts.createSourceFile(
    modulePath,
    readFileSync(modulePath, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
}

function collectImports(source: ts.SourceFile): ModuleImport[] {
  const imports: ModuleImport[] = [];
  for (const statement of source.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier)
      )
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    const names =
      bindings && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : [];
    imports.push({ moduleSpecifier: statement.moduleSpecifier.text, names });
  }
  return imports;
}

function collectIdentifiers(source: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      names.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

const HASH_PRIMITIVE_PATTERN =
  /^(?:sha\d*|md[245]|blake\d*[bs]?\d*|keccak\d*|ripemd\d*)$/i;
