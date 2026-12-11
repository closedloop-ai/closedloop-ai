import { expect, it, vi } from "vitest";
import { bootstrapAgentDashboardRuntime } from "../src/main/dashboard/agent-dashboard-runtime-bootstrap.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import { bootstrapDeps } from "./agent-dashboard-bootstrap-fixture.js";

const createRuntime = vi.hoisted(() => vi.fn());
vi.mock(
  "../src/main/dashboard/agent-dashboard-design-system-runtime.js",
  () => ({
    createAgentDashboardDesignSystemRuntime: createRuntime,
  })
);
vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/attribution-evidence-resend-bootstrap" },
}));

it("wires the resend state to the settings store", async () => {
  createRuntime.mockResolvedValue({ opened: true });
  const deps = bootstrapDeps();
  const settings = { enqueued: false };
  deps.settingsStore = {
    ...deps.settingsStore,
    getAttributionEvidenceResendEnqueued: () => settings.enqueued,
    setAttributionEvidenceResendEnqueued: () => {
      settings.enqueued = true;
    },
  } as typeof deps.settingsStore;
  expect(await bootstrapAgentDashboardRuntime(deps)).toMatchObject({
    ok: true,
  });
  const options = createRuntime.mock
    .calls[0]?.[0] as AgentDashboardDesignSystemRuntimeOptions;
  const state = options.attributionEvidenceResendState;

  expect(state?.readEnqueued()).toBe(false);
  state?.markEnqueued();
  expect(settings.enqueued).toBe(true);
});
