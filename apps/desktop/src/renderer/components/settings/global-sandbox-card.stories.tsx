import type { SandboxInspectResult } from "../../types/desktop-api";
import { GlobalSandboxSection } from "./global-sandbox-card";

const SETTLED_SANDBOX = "/workspace/current";
const RISKY_SANDBOX = "/";
const MISSING_SANDBOX = "/workspace/gone";
const GIT_REPO_SANDBOX = "/workspace/one-repo";

type SandboxApiScenario = {
  inspect: (path: string) => SandboxInspectResult;
};

const meta = {
  title: "Composites v1.0/Desktop Shell/Global Sandbox Card",
  tags: ["deprecated"],
  component: GlobalSandboxSection,
  parameters: {
    layout: "centered",
  },
};

export default meta;

export const Settled = {
  render: () => renderScenario(SETTLED_SANDBOX, healthyScenario()),
};

export const NotSet = {
  render: () => renderScenario("", healthyScenario()),
};

export const Loading = {
  render: () => renderScenario(null, healthyScenario()),
};

export const RiskyRoot = {
  render: () =>
    renderScenario(RISKY_SANDBOX, {
      inspect: (path) => ({
        ...baseInspect(path),
        isRisky: true,
      }),
    }),
};

export const MissingDirectory = {
  render: () =>
    renderScenario(MISSING_SANDBOX, {
      inspect: (path) => ({
        ...baseInspect(path),
        exists: false,
      }),
    }),
};

export const GitRepoHint = {
  render: () =>
    renderScenario(GIT_REPO_SANDBOX, {
      inspect: (path) => ({
        ...baseInspect(path),
        isGitRepo: true,
        suggestedPath: "/workspace",
      }),
    }),
};

function baseInspect(path: string): SandboxInspectResult {
  return {
    path,
    isGitRepo: false,
    suggestedPath: undefined,
    isRisky: false,
    exists: true,
  };
}

function healthyScenario(): SandboxApiScenario {
  return { inspect: baseInspect };
}

function installDesktopApiFixture(scenario: SandboxApiScenario): void {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      inspectSandboxPath: (path: string) =>
        Promise.resolve(scenario.inspect(path)),
      pickSandboxDirectory: () => Promise.resolve(null),
      updateSettings: (patch: Record<string, unknown>) =>
        Promise.resolve({ ...patch, savedConfigs: [] }),
    },
  });
}

function renderScenario(
  storedSandbox: string | null,
  scenario: SandboxApiScenario
) {
  installDesktopApiFixture(scenario);
  const settings =
    storedSandbox === null ? null : { sandboxBaseDirectory: storedSandbox };
  return (
    <div className="w-[28rem] rounded-xl border bg-card p-4">
      <GlobalSandboxSection
        onSettingsChange={() => undefined}
        settings={settings}
      />
    </div>
  );
}
