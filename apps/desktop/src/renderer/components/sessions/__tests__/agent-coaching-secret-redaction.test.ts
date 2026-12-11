import { describe, expect, it } from "vitest";
import type {
  AnalyticsData,
  EventWithSession,
  WorkflowQueryData,
} from "../../../../shared/agent-db-contract";
import {
  buildAgentCoachingLlmRequest,
  renderAgentCoachingPrompt,
} from "../agent-coaching-llm";
import { buildAgentCoachingTips } from "../agent-coaching-model";
import type { AgentCoachingInput } from "../agent-coaching-types";

const GENERATED_AT = new Date("2026-06-18T12:00:00.000Z");

const SECRET_FAMILIES = [
  { label: "sk_live", secret: "sk_live_SYNTHETIC0000000000000000" },
  {
    label: "ghp (github pat)",
    secret: "ghp_SYNTHETIC0000000000000000000000000",
  },
  {
    label: "github_pat (fine-grained)",
    secret: "github_pat_SYNTHETIC11AAAAAAAAAAAAAAAAAAAAAAAA",
  },
  {
    label: "sk-ant (anthropic)",
    secret: "sk-ant-api03-SYNTHETIC000000000000000000000000000",
  },
  {
    label: "sk-proj (openai)",
    secret: "sk-proj-SYNTHETIC000000000000000000000000",
  },
  { label: "AKIA (aws)", secret: "AKIASYNTHETIC0000000" },
  {
    label: "AIza (google)",
    secret: "AIzaSYNTHETIC00000000000000000000000000",
  },
  {
    label: "xoxb (slack)",
    secret: "xoxb-000000000000-000000000000-SYNTHETICabcdefgh",
  },
  { label: "whsec (stripe webhook)", secret: "whsec_SYNTHETIC00000000000000" },
  {
    label: "ya29 (google oauth access token)",
    secret: "ya29.SYNTHETIC0000000000000000",
  },
  {
    label: "1// (google oauth refresh token)",
    secret: "1//SYNTHETIC00000000000000000000",
  },
  { label: "glpat (gitlab pat)", secret: "glpat-SYNTHETIC0000000000000000" },
  { label: "npm_ (npm token)", secret: "npm_SYNTHETIC0000000000000000" },
  { label: "re_ (resend key)", secret: "re_SYNTHETIC0000000000000000" },
  {
    label: "Authorization header credential",
    secret: "SYNTHETICauthorizationheadertoken0000",
  },
  {
    label: "re_ segmented (resend key)",
    secret: "re_SYNTH0aB_0000000000000000AbC1",
  },
  {
    label: "ghr (github refresh token)",
    secret: "ghr_SYNTHETIC0000000000000000000000000",
  },
  {
    label: "eyJ (bare jwt)",
    secret: "eyJTWU5USEVUSUM.eyJzdWIiOiJTWU5USCJ9.SYNTHETIC0000signature",
  },
  { label: "hf_ (hugging face)", secret: "hf_SYNTHETIC0000000000000000" },
  { label: "gsk_ (groq)", secret: "gsk_SYNTHETIC0000000000000000" },
  {
    label: "SG. (sendgrid)",
    secret: "SG.SYNTHETIC0000000.SYNTHETIC0000000000000000",
  },
  {
    label: "dapi (databricks)",
    secret: "dapi0123456789abcdef0123456789abcdef",
  },
  { label: "figd_ (figma)", secret: "figd_SYNTHETIC0000000000000000" },
  { label: "lin_api_ (linear)", secret: "lin_api_SYNTHETIC0000000000000000" },
  { label: "url userinfo credential", secret: "SYNTHuser:SYNTHpw0000" },
] as const;

const AUTHORIZATION_HEADER_LABEL = "Authorization header credential";
const URL_USERINFO_LABEL = "url userinfo credential";
const URL_USERINFO_HOST = "@db.internal:5432/app";

function leakedPemLabels(payload: string, body: string): string[] {
  return payload.includes(body) ? ["pem private-key body"] : [];
}

function evidenceTextFor(family: (typeof SECRET_FAMILIES)[number]): string {
  if (family.label === AUTHORIZATION_HEADER_LABEL) {
    return `Authorization: Token ${family.secret}`;
  }
  if (family.label === URL_USERINFO_LABEL) {
    return `postgres://${family.secret}${URL_USERINFO_HOST}`;
  }
  return family.secret;
}

const ALL_FAMILIES_EVIDENCE = SECRET_FAMILIES.map(evidenceTextFor).join(" ");

function leakedFamilyLabels(payload: string): string[] {
  return SECRET_FAMILIES.filter((family) =>
    payload.includes(family.secret)
  ).map((family) => family.label);
}

describe("agent coaching outbound payloads redact every shared secret family (ISS-6709)", () => {
  it("scrubs recent-event free text out of the LLM request and its rendered prompt", () => {
    const request = buildAgentCoachingLlmRequest(
      makeInput({ recentEvents: secretBearingEvents() }),
      []
    );

    expect(leakedFamilyLabels(JSON.stringify(request))).toEqual([]);
    expect(leakedFamilyLabels(renderAgentCoachingPrompt(request))).toEqual([]);
  });

  it("scrubs representative repeated commands out of the generated tips", () => {
    const leaked: string[] = [];
    const familiesWithNoEvidenceInOutput: string[] = [];

    for (const family of SECRET_FAMILIES) {
      const serialized = JSON.stringify(
        buildAgentCoachingTips(
          makeInput({ recentEvents: repeatedSecretCommandEvents(family) })
        )
      );
      leaked.push(...leakedFamilyLabels(serialized));
      if (!serialized.includes("[REDACTED:")) {
        familiesWithNoEvidenceInOutput.push(family.label);
      }
    }

    expect(leaked).toEqual([]);
    expect(familiesWithNoEvidenceInOutput).toEqual([]);
  });

  it("scrubs credentials carried in the family-deriving first token from both seedTips and groundedMetrics", () => {
    const leaked: string[] = [];
    const familiesWithNoFamilyEvidence: string[] = [];
    const familiesWithNoSeedEvidence: string[] = [];

    for (const family of SECRET_FAMILIES) {
      const input = makeInput({
        recentEvents: envPrefixSecretCommandEvents(family),
      });
      const seedTips = buildAgentCoachingTips(input);
      const request = buildAgentCoachingLlmRequest(input, seedTips);

      leaked.push(
        ...leakedFamilyLabels(JSON.stringify(request)),
        ...leakedFamilyLabels(renderAgentCoachingPrompt(request))
      );
      if (request.groundedMetrics.repeatedCommandFamilies.length === 0) {
        familiesWithNoFamilyEvidence.push(family.label);
      }
      if (!JSON.stringify(request.seedTips).includes("[REDACTED:")) {
        familiesWithNoSeedEvidence.push(family.label);
      }
    }

    expect(leaked).toEqual([]);
    expect(familiesWithNoFamilyEvidence).toEqual([]);
    expect(familiesWithNoSeedEvidence).toEqual([]);
  });

  it("scrubs the tool name, an unconstrained hook-input string, out of the request and prompt", () => {
    const request = buildAgentCoachingLlmRequest(
      makeInput({ recentEvents: [secretToolNameEvent()] }),
      []
    );
    const prompt = renderAgentCoachingPrompt(request);

    expect(leakedFamilyLabels(JSON.stringify(request))).toEqual([]);
    expect(leakedFamilyLabels(prompt)).toEqual([]);
    expect(prompt).toContain("[REDACTED:");
  });

  it("scrubs a PEM private-key block out of free-text evidence (ISS-6993)", () => {
    const body = "MIIBOgIBAAJBAKj34GkxFhD90vcNLYLI";
    const pem = `-----BEGIN RSA PRIVATE KEY----- ${body} -----END RSA PRIVATE KEY-----`;
    const request = buildAgentCoachingLlmRequest(
      makeInput({
        recentEvents: [
          promptEvent(`use ${pem} to deploy`),
          promptEvent(`use ${pem} to deploy`),
        ],
      }),
      []
    );
    const serialized = JSON.stringify(request);
    const prompt = renderAgentCoachingPrompt(request);

    expect(leakedPemLabels(serialized, body)).toEqual([]);
    expect(leakedPemLabels(prompt, body)).toEqual([]);
    expect(serialized).toContain("[REDACTED:");
  });

  it("leaves evidence with no credential-shaped substring untouched", () => {
    const clean = "pnpm turbo test --filter=desktop then read the failing spec";
    const request = buildAgentCoachingLlmRequest(
      makeInput({ recentEvents: [promptEvent(clean), promptEvent(clean)] }),
      []
    );

    const serialized = JSON.stringify(request);
    expect(serialized).toContain(clean);
    expect(serialized).not.toContain("[REDACTED:");
  });
});

function secretBearingEvents(): EventWithSession[] {
  return [
    {
      agentId: null,
      createdAt: "2026-06-17T00:00:00.000Z",
      data: ALL_FAMILIES_EVIDENCE,
      eventType: "tool_use",
      id: "secret-tool-event",
      sessionId: "session-1",
      sessionName: `Session ${ALL_FAMILIES_EVIDENCE}`,
      summary: ALL_FAMILIES_EVIDENCE,
      toolName: "Bash",
    },
    promptEvent(`deploy with ${ALL_FAMILIES_EVIDENCE}`),
    promptEvent(`deploy with ${ALL_FAMILIES_EVIDENCE}`),
    {
      agentId: null,
      createdAt: "2026-06-17T00:00:00.000Z",
      data: null,
      eventType: "UserMessage",
      id: "secret-frustration-event",
      sessionId: "session-1",
      sessionName: `Session ${ALL_FAMILIES_EVIDENCE}`,
      summary: `STOP this is WRONG again, the key ${ALL_FAMILIES_EVIDENCE} keeps failing!!`,
      toolName: null,
    },
    {
      agentId: null,
      createdAt: "2026-06-17T00:00:00.000Z",
      data: null,
      eventType: "error",
      id: "secret-error-event",
      sessionId: "session-1",
      sessionName: "Session",
      summary: "command failed",
      toolName: null,
    },
  ];
}

function repeatedSecretCommandEvents(
  family: (typeof SECRET_FAMILIES)[number]
): EventWithSession[] {
  const command = `curl -sS -H '${evidenceTextFor(family)}' https://api.example.com/v1/items`;
  return Array.from({ length: 4 }, (_, index) => ({
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "tool_use",
    id: `secret-command-${index}`,
    sessionId: "session-1",
    sessionName: "Session",
    summary: command,
    toolName: "Bash",
  }));
}

function secretToolNameEvent(): EventWithSession {
  return {
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "tool_use",
    id: "secret-tool-name-event",
    sessionId: "session-1",
    sessionName: "Session",
    summary: "ran the deploy step",
    toolName: `mcp__deploy__run ${ALL_FAMILIES_EVIDENCE}`,
  };
}

function firstTokenEvidenceFor(
  family: (typeof SECRET_FAMILIES)[number]
): string {
  if (family.label === AUTHORIZATION_HEADER_LABEL) {
    return `Authorization:${family.secret}`;
  }
  if (family.label === URL_USERINFO_LABEL) {
    return `SYNTHETIC_DATABASE_URL=postgres://${family.secret}${URL_USERINFO_HOST}`;
  }
  return `SYNTHETIC_API_KEY=${family.secret}`;
}

function envPrefixSecretCommandEvents(
  family: (typeof SECRET_FAMILIES)[number]
): EventWithSession[] {
  const command = `${firstTokenEvidenceFor(family)} curl -sS https://api.example.com/v1/items`;
  return Array.from({ length: 4 }, (_, index) => ({
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "tool_use",
    id: `env-prefix-secret-command-${index}`,
    sessionId: "session-1",
    sessionName: "Session",
    summary: command,
    toolName: "Bash",
  }));
}

function promptEvent(text: string): EventWithSession {
  return {
    agentId: null,
    createdAt: "2026-06-17T00:00:00.000Z",
    data: null,
    eventType: "UserPromptSubmit",
    id: `prompt-${text.length}`,
    sessionId: "session-1",
    sessionName: "Session",
    summary: text,
    toolName: null,
  };
}

function makeInput(
  overrides: Partial<AgentCoachingInput> = {}
): AgentCoachingInput {
  return {
    analytics: makeAnalytics(),
    feedback: [],
    generatedAt: GENERATED_AT,
    recentEvents: [],
    skills: [{ invocationCount: 4 }],
    workflow: makeWorkflow(),
    ...overrides,
  };
}

function makeAnalytics(): AnalyticsData {
  return {
    agentsByStatus: [],
    agentsByType: [],
    dailyEvents: [],
    eventsByType: [],
    sessionsByStatus: [],
    tokens: {
      byDay: [],
      byModel: [],
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      totalInputTokens: 120_000,
      totalOutputTokens: 30_000,
      windowDays: 30,
    },
    toolUsage: [{ count: 80, toolName: "Bash" }],
    totalAgents: 20,
    totalEvents: 1000,
    totalSessions: 10,
  };
}

function makeWorkflow(): WorkflowQueryData {
  return {
    effectiveness: [],
    orchestration: {
      compactions: { sessions: 0, total: 0 },
      mainCount: 10,
      outcomes: [],
      sessionCount: 10,
      subagentTypes: [
        { completed: 8, count: 10, errors: 0, subagentType: "general-purpose" },
      ],
    },
    stats: {
      avgCompactions: 0,
      avgDepth: 1,
      avgDurationSec: 100,
      avgSubagents: 1,
      successRate: 0.9,
      totalAgents: 20,
      totalCompactions: 0,
      totalSessions: 10,
      totalSubagents: 12,
    },
  };
}
