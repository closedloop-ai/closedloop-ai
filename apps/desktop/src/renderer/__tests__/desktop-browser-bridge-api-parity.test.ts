import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, expect, it, vi } from "vitest";
import { selectReadOnlyDesktopApi } from "../desktop-browser-bridge-projection";
import { createHostApiStub } from "./desktop-browser-bridge-harness";

const DESKTOP_API_TYPES = join(
  dirname(fileURLToPath(import.meta.url)),
  "../types/desktop-api.d.ts"
);

const NOT_MIRRORED = new Map<string, string>([
  ["recordSessionAnalysisAgreement", "write"],
  ["exportOtelTelemetry", "write: telemetry egress"],
  ["captureSurfaceAnalytics", "write: analytics event"],
  ["reimportAgentSessions", "write: starts an import"],
  ["confirmDesktopSignIn", "write: sign-in step"],
  ["createBootstrapOrganization", "write"],
  ["realtime", "subscription surface, not a read"],
  ["forceArchiveTranscript", "write: queues an upload"],
  ["saveTranscript", "write: opens a native file save"],
  ["setFeatureFlagOverrides", "write: Dev Tools overrides"],
  ["reportDesktopReplayRecording", "write: replay upload"],
  ["dismissExistingUserPrompt", "write"],
  ["agentSessionsApi.cancelRead", "write: cancels a read"],
  ["agentSessionsApi.updatePriority", "write: scheduling hint"],
  ["branchesApi.updatePriority", "write: scheduling hint"],
  ["getOnboardingLocalState", "exposes local onboarding state"],
  ["getAgentMonitorData", "exposes agent monitor data"],
  ["agentSessionsApi.componentScopeVersion", "exposes data"],
  ["db.getAgentComponentFrequency", "exposes data"],
  ["db.getAgentComponentsPageData", "exposes data"],
  ["db.getAgentComponentVersionUsage", "exposes data"],
  ["db.inspectAgentComponentInstall", "exposes local definition files"],
  ["db.installAgentComponentRevision", "write: installs a definition file"],
  ["getSettingsLocalDevice", "exposes device settings"],
  [
    "getMainCheckedFeatureFlags",
    "feeds only the Dev Mode overlay (desktop-dev-mode-provider.tsx), which gates no screen",
  ],
  [
    "onMainCheckedFeatureFlagsChanged",
    "subscription for the Dev Mode overlay only, which gates no screen",
  ],
  ["getExistingUserResolution", "exposes user sync state"],
  ["onExistingUserResolutionChanged", "exposes user sync state"],
]);

const OPAQUE_MEMBERS = new Set(["realtime", "reportDesktopReplayRecording"]);

const MIRRORED_FUNCTIONS = [
  "agentSessionsApi.analytics",
  "agentSessionsApi.detail",
  "agentSessionsApi.eventsPage",
  "agentSessionsApi.invocationTree",
  "agentSessionsApi.list",
  "agentSessionsApi.listGroups",
  "agentSessionsApi.listPage",
  "agentSessionsApi.pageData",
  "agentSessionsApi.usage",
  "branchesApi.analytics",
  "branchesApi.detail",
  "branchesApi.list",
  "branchesApi.trace",
  "branchesApi.usage",
  "cancelTranscriptPrepare",
  "cloudApiFetch",
  "db.getAgentHierarchy",
  "db.getAgents",
  "db.getAnalytics",
  "db.getDashboardSummary",
  "db.getEventCountByType",
  "db.getEventFeed",
  "db.getEvents",
  "db.getEventsWithSession",
  "db.getInsights",
  "db.getKanbanPages",
  "db.getPrList",
  "db.getPrSessions",
  "db.getPrStats",
  "db.getSession",
  "db.getSessionDetails",
  "db.getSessions",
  "db.getSessionsPage",
  "db.getSessionsWithDetails",
  "db.getTokenAnalytics",
  "getAllFlags",
  "getDesktopAuthState",
  "getDesktopFeatureFlags",
  "getDesktopIdentity",
  "getE2eSeededFeatureFlags",
  "getGitHubIntegrationStatus",
  "getRuntimeStatus",
  "getSettings",
  "getSyncConsentRecord",
  "onDbChanged",
  "onDesktopAuthStateChanged",
  "onFlagsChanged",
  "onSyncConsentRecordChanged",
  "prepareTranscript",
];

type ApiMember = { path: string; optional: boolean };

describe("bridge projection covers every optional DesktopApi member (ISS-14026)", () => {
  const members = desktopApiMembers();
  const optional = members.filter((m) => m.optional).map((m) => m.path);
  const mirrored = mirroredFunctions(hostWithEveryMember(members));

  it("finds the members this test reasons about", () => {
    expect(optional).toContain("getE2eSeededFeatureFlags");
    expect(optional).toContain("agentSessionsApi.eventsPage");
    expect(optional.length).toBeGreaterThan(30);
  });

  it("mirrors exactly the pinned set of functions", () => {
    expect(mirrored).toEqual(MIRRORED_FUNCTIONS);
  });

  it("classifies every optional member as mirrored or deliberately not mirrored", () => {
    expect(unclassified(optional, mirrored)).toEqual([]);
  });

  it("fails for a new optional member nobody classified", () => {
    expect(unclassified([...optional, "futureMember"], mirrored)).toEqual([
      "futureMember",
    ]);
  });

  it("keeps no stale exclusion for a member that is mirrored or gone", () => {
    const stale = [...NOT_MIRRORED.keys()].filter(
      (path) => mirrored.includes(path) || !optional.includes(path)
    );
    expect(stale).toEqual([]);
  });

  it("keeps every excluded member, writes included, off the bridge", () => {
    expect(mirrored.filter((path) => NOT_MIRRORED.has(path))).toEqual([]);
  });

  it.each(["getDesktopFeatureFlags", "getE2eSeededFeatureFlags"])(
    "reaches %s through the projection and keeps it off older hosts",
    async (name) => {
      const assignment = { userId: "u", resolved: true, flags: { a: true } };
      const read = vi.fn(() => Promise.resolve(assignment));
      const selected = selectReadOnlyDesktopApi(
        createHostApiStub({
          [name]: read,
          getDesktopAuthState: () =>
            Promise.resolve({ status: "authenticated", userId: "u" }),
        })
      );
      await expect(callRead(selected, name)).resolves.toEqual(assignment);
      expect(read).toHaveBeenCalledTimes(1);
      expect(
        Object.hasOwn(selectReadOnlyDesktopApi(createHostApiStub()), name)
      ).toBe(false);
    }
  );

  it.each([
    ["signed out", { status: "signed_out", userId: null }],
    ["still loading", { status: "loading", userId: null }],
    ["another account", { status: "authenticated", userId: "someone-else" }],
  ])(
    "blanks the assignment's userId (the install's node_uuid) when %s, keeping its flags",
    async (_label, auth) => {
      const selected = selectReadOnlyDesktopApi(
        createHostApiStub({
          getDesktopFeatureFlags: () =>
            Promise.resolve({
              userId: "node-uuid",
              resolved: true,
              flags: { a: true },
            }),
          getDesktopAuthState: () => Promise.resolve(auth),
        })
      );
      await expect(
        callRead(selected, "getDesktopFeatureFlags")
      ).resolves.toEqual({ userId: "", resolved: true, flags: { a: true } });
    }
  );

  it("blanks the userId when the auth state cannot be read, so the renderer fails closed", async () => {
    const selected = selectReadOnlyDesktopApi(
      createHostApiStub({
        getDesktopFeatureFlags: () =>
          Promise.resolve({ userId: "u", resolved: true, flags: {} }),
        getDesktopAuthState: () => Promise.reject(new Error("no auth")),
      })
    );
    await expect(
      callRead(selected, "getDesktopFeatureFlags")
    ).resolves.toMatchObject({ userId: "" });
  });

  it("leaves a reply with no userId as it is, so the renderer still reads it as malformed", async () => {
    const selected = selectReadOnlyDesktopApi(
      createHostApiStub({
        getDesktopFeatureFlags: () =>
          Promise.resolve({ resolved: true, flags: { a: true } }),
        getDesktopAuthState: () =>
          Promise.resolve({ status: "signed_out", userId: null }),
      })
    );
    await expect(callRead(selected, "getDesktopFeatureFlags")).resolves.toEqual(
      { resolved: true, flags: { a: true } }
    );
  });

  it("passes a non-record flag reply through untouched", async () => {
    const selected = selectReadOnlyDesktopApi(
      createHostApiStub({ getDesktopFeatureFlags: () => Promise.resolve(null) })
    );
    await expect(
      callRead(selected, "getDesktopFeatureFlags")
    ).resolves.toBeNull();
  });

  it("keeps the Dev Mode flag reads off the bridge", () => {
    const selected = selectReadOnlyDesktopApi(
      createHostApiStub({
        getMainCheckedFeatureFlags: () => Promise.resolve([]),
        onMainCheckedFeatureFlagsChanged: () => () => undefined,
      })
    );
    expect(Object.hasOwn(selected, "getMainCheckedFeatureFlags")).toBe(false);
    expect(Object.hasOwn(selected, "onMainCheckedFeatureFlagsChanged")).toBe(
      false
    );
  });
});

describe("the DesktopApi parser fails loudly on a member form it does not handle", () => {
  it.each([
    [
      "an inline optional group",
      "type DesktopApi = { group?: { a: () => void } };",
    ],
    ["an index signature", "type DesktopApi = { [key: string]: () => void };"],
    ["a named-type member", "type DesktopApi = { named: SomeApi };"],
    ["an intersection root", "type DesktopApi = { a: () => void } & Other;"],
  ])("throws for %s", (_label, source) => {
    expect(() => membersOf(source)).toThrow("Unhandled DesktopApi member");
  });

  it("records an optional method signature as an optional member", () => {
    expect(membersOf("type DesktopApi = { read?(): void };")).toEqual([
      { path: "read", optional: true },
    ]);
  });
});

function unclassified(paths: readonly string[], mirrored: readonly string[]) {
  return paths.filter(
    (path) => !(mirrored.includes(path) || NOT_MIRRORED.has(path))
  );
}

function desktopApiMembers(): ApiMember[] {
  return membersOf(readFileSync(DESKTOP_API_TYPES, "utf8"));
}

function membersOf(source: string): ApiMember[] {
  const file = ts.createSourceFile(
    DESKTOP_API_TYPES,
    source,
    ts.ScriptTarget.Latest,
    true
  );
  const members: ApiMember[] = [];
  let found = false;
  file.forEachChild((node) => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === "DesktopApi") {
      found = true;
      collect(node.type, "", members);
    }
  });
  if (!found) {
    throw new Error("Unhandled DesktopApi member: no DesktopApi type alias");
  }
  return members;
}

function collect(type: ts.TypeNode, prefix: string, members: ApiMember[]) {
  if (!ts.isTypeLiteralNode(type)) {
    throw new Error(
      `Unhandled DesktopApi member: ${ts.SyntaxKind[type.kind]} root`
    );
  }
  for (const member of type.members) {
    const name = member.name?.getText();
    if (name === undefined) {
      throw new Error(
        `Unhandled DesktopApi member: ${ts.SyntaxKind[member.kind]}`
      );
    }
    const path = prefix ? `${prefix}.${name}` : name;
    if (ts.isMethodSignature(member)) {
      members.push({ path, optional: member.questionToken !== undefined });
    } else if (ts.isPropertySignature(member)) {
      collectProperty(member, path, members);
    } else {
      throw new Error(
        `Unhandled DesktopApi member: ${ts.SyntaxKind[member.kind]} ${path}`
      );
    }
  }
}

function collectProperty(
  member: ts.PropertySignature,
  path: string,
  members: ApiMember[]
): void {
  const optional = member.questionToken !== undefined;
  const type = member.type;
  if (type && ts.isTypeLiteralNode(type)) {
    if (optional) {
      throw new Error(`Unhandled DesktopApi member: optional group ${path}`);
    }
    collect(type, path, members);
    return;
  }
  const handled =
    type !== undefined &&
    (ts.isFunctionTypeNode(type) ||
      ts.isUnionTypeNode(type) ||
      type.kind === ts.SyntaxKind.NumberKeyword ||
      OPAQUE_MEMBERS.has(path));
  if (!handled) {
    throw new Error(
      `Unhandled DesktopApi member: ${type ? ts.SyntaxKind[type.kind] : "untyped"} ${path}`
    );
  }
  members.push({ path, optional });
}

function hostWithEveryMember(members: readonly ApiMember[]) {
  const host = createHostApiStub();
  for (const { path } of members) {
    const segments = path.split(".");
    let target: Record<string, unknown> = host;
    for (const segment of segments.slice(0, -1)) {
      const existing = target[segment];
      const next: Record<string, unknown> = isRecord(existing) ? existing : {};
      target[segment] = next;
      target = next;
    }
    const leaf = segments.at(-1) ?? path;
    if (!Object.hasOwn(target, leaf)) {
      target[leaf] = () => Promise.resolve(undefined);
    }
  }
  return host;
}

function mirroredFunctions(host: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (value: unknown, prefix: string) => {
    if (!isRecord(value)) {
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof child === "function") {
        out.push(path);
      } else if (typeof child === "object" && child !== null) {
        walk(child, path);
      }
    }
  };
  walk(selectReadOnlyDesktopApi(host), "");
  return out.sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function callRead(selected: object, name: string): Promise<unknown> {
  const read: unknown = Reflect.get(selected, name);
  if (typeof read !== "function") {
    throw new Error(`${name} is not mirrored as a function`);
  }
  return Promise.resolve(Reflect.apply(read, selected, []));
}
