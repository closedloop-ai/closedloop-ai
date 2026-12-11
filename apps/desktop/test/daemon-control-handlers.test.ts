import { describe, expect, it, vi } from "vitest";
import { createDaemonCaptureSlot } from "../src/daemon/daemon-capture.js";
import { createDaemonControlHandler } from "../src/daemon/daemon-control-handlers.js";
import {
  DaemonControlCommand,
  type DaemonControlRequest,
  type DaemonStatus,
} from "../src/daemon/daemon-control-protocol.js";
import type { AgentCaptureCore } from "../src/main/dashboard/agent-capture-core.js";

const Effect = {
  CloudOn: "cloud-on",
  CloudOff: "cloud-off",
  CollectionHeld: "collection-held",
  CollectionReleased: "collection-released",
  ImportPaused: "import-paused",
  ImportResumed: "import-resumed",
  SessionReloaded: "session-reloaded",
  ShutdownRequested: "shutdown-requested",
  PauseMarked: "pause-marked",
  PauseMarkCleared: "pause-mark-cleared",
} as const;
type Effect = (typeof Effect)[keyof typeof Effect];

describe("daemon control verbs", () => {
  it("pause disconnects the cloud and holds collection", async () => {
    const world = openWorld({ signedIn: true });

    await world.send({ command: DaemonControlCommand.Pause });

    expect(world.effects).toEqual([
      Effect.ImportPaused,
      Effect.PauseMarked,
      Effect.CloudOff,
      Effect.CollectionHeld,
    ]);
    expect(world.slot.importPaused).toBe(true);
  });

  it("resume releases collection and connects the cloud", async () => {
    const world = openWorld({ signedIn: true });
    await world.send({ command: DaemonControlCommand.Pause });
    world.effects.length = 0;

    await world.send({ command: DaemonControlCommand.Resume });

    expect(world.effects).toEqual([
      Effect.ImportResumed,
      Effect.CollectionReleased,
      Effect.CloudOn,
      Effect.PauseMarkCleared,
    ]);
    expect(world.slot.importPaused).toBe(false);
  });

  it("sign-in resumes once the reloaded session is signed in", async () => {
    const world = openWorld({ signedIn: true });

    await world.send({ command: DaemonControlCommand.ReloadSession });

    expect(world.effects).toEqual([
      Effect.SessionReloaded,
      Effect.ImportResumed,
      Effect.CollectionReleased,
      Effect.CloudOn,
      Effect.PauseMarkCleared,
    ]);
  });

  it("a reload that finds no session connects nothing", async () => {
    const world = openWorld({ signedIn: false });

    await world.send({ command: DaemonControlCommand.ReloadSession });

    expect(world.effects).toEqual([Effect.SessionReloaded]);
  });

  it("sign-out disconnects the cloud before the daemon stops", async () => {
    const world = openWorld({ signedIn: true });

    await world.send({ command: DaemonControlCommand.Shutdown });

    expect(world.effects).toEqual([
      Effect.PauseMarkCleared,
      Effect.CloudOff,
      Effect.ShutdownRequested,
    ]);
  });

  it("a pause before the core opens is kept for it", async () => {
    const world = openWorld({ signedIn: true, coreOpen: false });

    await world.send({ command: DaemonControlCommand.Pause });

    expect(world.slot.importPaused).toBe(true);
    expect(world.effects).toEqual([Effect.PauseMarked, Effect.CloudOff]);
  });
});

function openWorld(options: { signedIn: boolean; coreOpen?: boolean }) {
  const effects: Effect[] = [];
  const slot = createDaemonCaptureSlot();
  const core = {
    setImportPaused: (paused: boolean) => {
      effects.push(paused ? Effect.ImportPaused : Effect.ImportResumed);
    },
    setCollectionHeld: async (held: boolean) => {
      await Promise.resolve();
      effects.push(held ? Effect.CollectionHeld : Effect.CollectionReleased);
    },
  };
  if (options.coreOpen !== false) {
    slot.core = core as unknown as AgentCaptureCore;
  }
  const handle = createDaemonControlHandler({
    settings: { recordSessionAnalysisAgreement: vi.fn() },
    slot,
    pauseMarker: {
      set: () => {
        effects.push(Effect.PauseMarked);
      },
      clear: () => {
        effects.push(Effect.PauseMarkCleared);
      },
    },
    lanes: {
      applyConsent: vi.fn(),
      setCloudConnection: (enabled) => {
        effects.push(enabled ? Effect.CloudOn : Effect.CloudOff);
      },
    },
    isSignedIn: () => options.signedIn,
    reconcileConsent: vi.fn(),
    reloadSession: async () => {
      await Promise.resolve();
      effects.push(Effect.SessionReloaded);
    },
    requestShutdown: () => {
      effects.push(Effect.ShutdownRequested);
    },
    readStatus: () => ({}) as DaemonStatus,
  });
  return {
    effects,
    slot,
    send: (request: DaemonControlRequest) => handle(request),
  };
}
