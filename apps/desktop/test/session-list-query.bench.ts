import {
  baselineP95Of,
  p95Of,
  SessionListBenchHost,
} from "@repo/lib/sessions/__tests__/session-list-bench-baseline.js";
import {
  DESKTOP_STORE_SESSIONS,
  replicateParityRows,
} from "@repo/lib/sessions/__tests__/session-list-parity-bench-scale.js";
import { SESSION_LIST_PARITY_CONFORM_SCENARIO } from "@repo/lib/sessions/__tests__/session-list-parity-conform.js";
import {
  parityCasesOf,
  SessionListParityCaseKind,
} from "@repo/lib/sessions/__tests__/session-list-parity-model.js";
import { afterAll, beforeAll, test, vi } from "vitest";
import { coerceSharedAgentSessionsListRequest } from "../src/main/dashboard/agent-dashboard-ipc-coercion.js";
import { ensureOrgDirectory } from "../src/main/session/org-directory-cache.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import {
  closeParityHost,
  openParityStore,
  PARITY_API_KEY,
  PARITY_API_ORIGIN,
  parityOrgDirectoryResponse,
  parityPayloadOf,
} from "./support/session-list-parity-host.js";

const scenario = SESSION_LIST_PARITY_CONFORM_SCENARIO;
const cases = parityCasesOf(scenario, SessionListParityCaseKind.Conform);

beforeAll(async () => {
  vi.stubGlobal("fetch", parityOrgDirectoryResponse);
  await ensureOrgDirectory({
    getApiOrigin: () => PARITY_API_ORIGIN,
    getApiKey: () => PARITY_API_KEY,
    fetchImpl: parityOrgDirectoryResponse,
  });
});

afterAll(async () => {
  await closeParityHost();
  vi.unstubAllGlobals();
});

test.for(Object.entries(DESKTOP_STORE_SESSIONS))(
  "desktop Sessions list read at the %s store size",
  { timeout: 0 },
  async ([percentile, sessions], { bench }) => {
    const rows = replicateParityRows(scenario.rows, sessions);
    const db = await openParityStore(rows);
    for (const parityCase of cases) {
      const payload = parityPayloadOf(parityCase);
      const request = coerceSharedAgentSessionsListRequest(payload);
      const response = await getSharedAgentSessions(db.syncSource, request);
      const result = await bench(`${percentile} ${parityCase.name}`, () =>
        getSharedAgentSessions(db.syncSource, request)
      ).run({ retainSamples: true });
      const p95Ms = p95Of(result.latency.samples ?? []);
      record({
        host: SessionListBenchHost.Desktop,
        storePercentile: percentile,
        rows: rows.length,
        query: parityCase.name,
        samples: result.latency.samplesCount,
        meanMs: result.latency.mean,
        p50Ms: result.latency.p50,
        p75Ms: result.latency.p75,
        p95Ms,
        baselineP95Ms: baselineP95Of(
          SessionListBenchHost.Desktop,
          percentile,
          parityCase.name
        ),
        p99Ms: result.latency.p99,
        total: response.total,
        pageItems: response.items.length,
        responseBytes: Buffer.byteLength(JSON.stringify(response)),
      });
    }
  }
);

function record(entry: Record<string, unknown>): void {
  console.info(JSON.stringify(entry));
}
