import type {
  AgentComponent,
  AgentComponentDetail,
  AgentComponentFrequency,
  AgentComponentHonestSource,
  AgentComponentListResponse,
  AgentComponentQueryFilters,
  AgentComponentsChange,
} from "@repo/api/src/types/agent-component";
import { SourceType } from "@repo/api/src/types/agent-component";
import {
  type AgentComponentSessionsPage,
  agentComponentInvocationsPageEnvelopeSchema,
  agentComponentSessionsPageEnvelopeSchema,
} from "@repo/api/src/types/agent-component-detail-page";
import type { AgentComponentInvocationReadPage } from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentVersionUsageResponse } from "@repo/api/src/types/agent-component-version-usage";
import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import { resolveLocPerDollar } from "@repo/api/src/utils/loc-per-dollar";
import { z } from "zod";
import { buildSearchParams } from "../../shared/lib/format-utils";
import { resolveComponentAuthors } from "../lib/agent-component-authors";

export type AgentComponentsDataSource = {
  scope: string;
  honorsDateWindow: boolean;
  cancelsInFlightReads?: boolean;
  list(
    filters: AgentComponentQueryFilters
  ): Promise<AgentComponentListResponse>;
  detail(slug: string): Promise<AgentComponentDetail>;
  frequency?(
    slug: string,
    windowDays: number
  ): Promise<AgentComponentFrequency>;
  sessionPage?(
    slug: string,
    cursor: string
  ): Promise<AgentComponentSessionsPage>;
  invocationPage?(
    slug: string,
    cursor: string
  ): Promise<AgentComponentInvocationReadPage>;
  pageData?(
    request: AgentComponentPageDataRequest,
    options?: AgentComponentsReadOptions
  ): Promise<AgentComponentPageDataResult>;
  versionUsage?(
    slug: string,
    versionHashes: readonly string[]
  ): Promise<AgentComponentVersionUsageResponse>;
  subscribe?(onChange: (change: AgentComponentsChange) => void): () => void;
};

type AgentComponentsHttpClient = {
  get<T>(path: string, options?: RequestInit): Promise<T>;
  honorsAbortSignal?: boolean;
};

function withQuery(path: string, filters: Record<string, unknown>): string {
  const qs = buildSearchParams(filters).toString();
  return qs ? `${path}?${qs}` : path;
}

export function adaptAgentComponentToResponse(
  raw: AgentComponent
): AgentComponent {
  return {
    id: raw.id,
    slug: raw.slug,
    name: raw.name,
    kind: raw.kind,
    sourceType: raw.sourceType,
    source: raw.source,
    harness: raw.harness,
    // ISS-14341: the harnesses a `both` row ran in, which the shared harness
    // facet matches on. Omission-preserving: absent means the producer did not
    // report the set, and the facet then keeps its every-harness fallback.
    ...(raw.harnesses ? { harnesses: raw.harnesses } : {}),
    invocations: raw.invocations,
    sessions: raw.sessions,
    ...(raw.packIds ? { packIds: raw.packIds } : {}),
    locPerDollar: resolveLocPerDollar(raw.locPerDollar, raw.klocPerDollar),
    ...(raw.locPerDollarUncoveredOperand
      ? { locPerDollarUncoveredOperand: raw.locPerDollarUncoveredOperand }
      : {}),
    trend: raw.trend,
    collaborators: resolveComponentAuthors(raw),
    computeTargetIds: raw.computeTargetIds,
    firstSeenAt: raw.firstSeenAt,
    lastSeenAt: raw.lastSeenAt,
    ...(raw.lastInvokedAt ? { lastInvokedAt: raw.lastInvokedAt } : {}),
    ...(raw.versionId ? { versionId: raw.versionId } : {}),
    ...(raw.fingerprint ? { fingerprint: raw.fingerprint } : {}),
    ...(raw.versionCount ? { versionCount: raw.versionCount } : {}),
    ...honestSourceEntry(raw.honestSource),
  };
}

export function createHttpAgentComponentsDataSource(
  apiClient: AgentComponentsHttpClient
): AgentComponentsDataSource {
  return {
    scope: "agent-components:http",

    honorsDateWindow: true,

    cancelsInFlightReads: apiClient.honorsAbortSignal ?? true,

    list: async (filters) => {
      const response = await apiClient.get<AgentComponentListResponse>(
        withQuery("/agent-components", filters)
      );
      return {
        items: response.items.map(adaptAgentComponentToResponse),
        total: response.total,
        hasMore: response.hasMore,
      };
    },

    pageData: async (request, options) => {
      const response = await apiClient.get<AgentComponentPageDataResult>(
        withQuery("/agent-components/page-data", pageDataQuery(request)),
        options
      );
      return {
        ...response,
        items: response.items.map(adaptAgentComponentToResponse),
      };
    },

    detail: async (slug) => {
      const raw = await apiClient.get<AgentComponentDetail>(
        `/agent-components/${encodeURIComponent(slug)}`
      );
      return adaptAgentComponentDetailToResponse(raw);
    },
    frequency: async (slug, windowDays) => {
      const response = await apiClient.get<unknown>(
        `/agent-components/${encodeURIComponent(slug)}/frequency?${new URLSearchParams({ windowDays: String(windowDays) })}`
      );
      return parseAgentComponentFrequency(response);
    },

    sessionPage: async (slug, cursor) => {
      const response = await apiClient.get<AgentComponentSessionsPage>(
        `/agent-components/${encodeURIComponent(slug)}/sessions?${new URLSearchParams({ cursor })}`
      );
      agentComponentSessionsPageEnvelopeSchema.parse(response);
      return response;
    },
    invocationPage: async (slug, cursor) => {
      const response = await apiClient.get<AgentComponentInvocationReadPage>(
        `/agent-components/${encodeURIComponent(slug)}/invocations?${new URLSearchParams({ cursor })}`
      );
      agentComponentInvocationsPageEnvelopeSchema.parse(response);
      return response;
    },

    versionUsage: (slug, versionHashes) => {
      const query = new URLSearchParams();
      for (const hash of versionHashes) {
        query.append("version", hash);
      }
      return apiClient.get<AgentComponentVersionUsageResponse>(
        `/agent-components/${encodeURIComponent(slug)}/version-usage?${query.toString()}`
      );
    },
  };
}

export function adaptAgentComponentDetailToResponse(
  raw: AgentComponentDetail
): AgentComponentDetail {
  return {
    ...raw,
    locPerDollar: resolveLocPerDollar(raw.locPerDollar, raw.klocPerDollar),
    locDelta:
      raw.locDelta === undefined ? (raw.klocDelta ?? null) : raw.locDelta,
    mergedPrs: raw.mergedPrs ?? null,
  };
}

function pageDataQuery(
  request: AgentComponentPageDataRequest
): Record<string, unknown> {
  return {
    startDate: request.startDate,
    prevStart: request.prevStart,
    prevEnd: request.prevEnd,
    unwindowedFacetUniverse: request.unwindowedFacetUniverse,
    kinds: request.filters.kinds,
    collaborators: request.filters.collaborators,
    sources: request.filters.sources,
    harnesses: request.filters.harnesses,
    search: request.filters.search,
    sortBy: request.sortBy,
    sortDir: request.sortDir,
    page: request.page,
    pageSize: request.pageSize,
    honestSource: request.honestSource,
    dedupePluginRollups: request.dedupePluginRollups,
  };
}

const VALID_SOURCE_TYPES = new Set<string>(Object.values(SourceType));

function narrowHonestSource(
  raw: AgentComponentHonestSource
): AgentComponentHonestSource | undefined {
  if (raw.sourceType && !VALID_SOURCE_TYPES.has(raw.sourceType)) {
    return undefined;
  }
  return raw;
}

function honestSourceEntry(raw: AgentComponentHonestSource | undefined): {
  honestSource?: AgentComponentHonestSource;
} {
  const narrowed = raw ? narrowHonestSource(raw) : undefined;
  return narrowed ? { honestSource: narrowed } : {};
}

export type AgentComponentsReadOptions = {
  signal?: AbortSignal;
};

const componentFrequencySchema = z.object({
  windowDays: z.number().int().positive(),
  componentKey: z.string().optional(),
  points: z.array(
    z.object({
      day: z.iso.date(),
      invocations: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })
  ),
});

export function parseAgentComponentFrequency(
  value: unknown
): AgentComponentFrequency {
  return componentFrequencySchema.parse(value);
}
