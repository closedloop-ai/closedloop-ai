import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { BoundedSlot } from "./support/app-module-ast.js";
import { callPathFrom, parseModuleSource } from "./support/app-module-ast.js";

const LANE_START_CALL = "startAgentSessionSync";
const BOOT_METHOD = "boot";

const WATCHED_WAITS = new Set([
  "whenInitiallyShown",
  "whenInitialRendererMounted",
]);

const BOUNDED_SLOTS: readonly BoundedSlot[] = [
  { wrapper: "scheduleAfterBootAdmission", argumentIndex: 0 },
];

const LANE_OWNER = `
  private startSyncLanesAtBoot(): void {
    this.startAgentSessionSync({});
  }
`;

function appModuleFixture(bootBody: string): string {
  return `
class DesktopApplication {
  async boot(): Promise<void> {
${bootBody}
  }
${LANE_OWNER}
}
`;
}

function laneStartWaits(
  bootBody: string,
  slots: readonly BoundedSlot[] = []
): string[] {
  return callPathFrom(
    LANE_START_CALL,
    WATCHED_WAITS,
    slots,
    parseModuleSource(appModuleFixture(bootBody))
  ).waits;
}

describe("app-module-ast: waits the boot-wiring walk must CATCH", () => {
  test("a preceding sibling await in the same block", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await this.rendererGates.whenInitialRendererMounted();
    this.startSyncLanesAtBoot();`
      ),
      ["whenInitialRendererMounted"],
      "an await of a watched wait in a statement BEFORE the call defers that call; a walk that only inspects ancestors reports nothing and the guard passes while invariant 9 is broken"
    );
  });

  test("a preceding sibling await, several statements back", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await this.rendererGates.whenInitiallyShown();
    this.tray.init();
    this.registerHandlers();
    this.startSyncLanesAtBoot();`
      ),
      ["whenInitiallyShown"]
    );
  });

  test("the ancestor callback shape the walk already caught", () => {
    assert.deepEqual(
      laneStartWaits(
        `    this.desktopWindow.whenInitiallyShown().then(() => {
      this.startSyncLanesAtBoot();
    });`
      ),
      ["whenInitiallyShown"]
    );
  });

  test("a preceding await in the caller's caller, one hop out", () => {
    const source = `
class DesktopApplication {
  async boot(): Promise<void> {
    await this.rendererGates.whenInitialRendererMounted();
    this.startCaptureStack();
  }

  private startCaptureStack(): void {
    this.startSyncLanesAtBoot();
  }
${LANE_OWNER}
}
`;
    const { waits, roots } = callPathFrom(
      LANE_START_CALL,
      WATCHED_WAITS,
      [],
      parseModuleSource(source)
    );

    assert.deepEqual(waits, ["whenInitialRendererMounted"]);
    assert.deepEqual(roots, [BOOT_METHOD]);
  });

  test("a preceding await reached through one variable of indirection", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const mounted = this.rendererGates.whenInitialRendererMounted();
    await mounted;
    this.startSyncLanesAtBoot();`
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("a CALLBACK-position wait reached through one variable of indirection", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const mounted = this.rendererGates.whenInitialRendererMounted();
    void mounted.then(() => {
      this.startSyncLanesAtBoot();
    });`
      ),
      ["whenInitialRendererMounted"],
      "a callback handed to an aliased wait is deferred exactly as one handed to the wait's own call; only the sibling-await branch resolving aliases catches the first and not this"
    );
  });

  test("a preceding await reached through a CHAIN of local bindings", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const gate = this.rendererGates.whenInitialRendererMounted();
    const mounted = gate;
    await mounted;
    this.startSyncLanesAtBoot();`
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("a preceding await whose binding is declared in a NESTED block", () => {
    assert.deepEqual(
      laneStartWaits(
        `    if (this.headless) {
      const mounted = this.rendererGates.whenInitialRendererMounted();
      await mounted;
    }
    this.startSyncLanesAtBoot();`
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("an unbounded wait smuggled into the wrapper's UNBOUNDED argument slot", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await scheduleAfterBootAdmission(
      () => this.other.tick(),
      () => this.desktopWindow.whenInitiallyShown()
    );
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      ["whenInitiallyShown"]
    );
  });

  test("a wait in a SIBLING argument of the awaited call", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await gateOn(
      this.rendererGates.whenInitialRendererMounted(),
      () => this.startSyncLanesAtBoot()
    );`
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("a raw gate in a sibling argument of an UNBOUNDED wrapper", () => {
    assert.deepEqual(
      laneStartWaits(
        `    scheduleAfterSomethingElse(
      () => this.rendererGates.whenInitialRendererMounted(),
      () => this.startSyncLanesAtBoot()
    );`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("a wait in a SIBLING PROPERTY of a shared options object", () => {
    assert.deepEqual(
      laneStartWaits(
        `    schedule({
      gate: () => this.rendererGates.whenInitialRendererMounted(),
      work: () => this.startSyncLanesAtBoot(),
    });`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted"],
      "a wrapper that could await `gate` before invoking `work` defers the lane start exactly as a two-argument wrapper does; scanning only sibling ARGUMENTS reports nothing and the object form bypasses the guard"
    );
  });

  test("an awaited NESTED wrapper names its wait exactly ONCE", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await outer(() =>
      inner(
        this.rendererGates.whenInitialRendererMounted(),
        () => this.startSyncLanesAtBoot()
      )
    );`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted"],
      "the wait is one identifier reached by two arms of the same walk; reporting it twice makes a correct single gate read as two"
    );
  });

  test("two DISTINCT gates both survive the once-per-wait dedupe", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await this.rendererGates.whenInitialRendererMounted();
    await this.desktopWindow.whenInitiallyShown();
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted", "whenInitiallyShown"]
    );
  });

  test("an AWAITED shared options object names its wait exactly ONCE", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await schedule({
      gate: () => this.rendererGates.whenInitialRendererMounted(),
      work: () => this.startSyncLanesAtBoot(),
    });`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("an awaited sibling-arg wrapper names its wait exactly ONCE", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await (gateOn(
      this.rendererGates.whenInitialRendererMounted(),
      () => this.startSyncLanesAtBoot()
    ));`,
        BOUNDED_SLOTS
      ),
      ["whenInitialRendererMounted"]
    );
  });

  test("the SAME alias in both a bounded and an unbounded slot", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const reveal = () => this.desktopWindow.whenInitiallyShown();
    await scheduleAfterBootAdmission(reveal, () => reveal());
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      ["whenInitiallyShown"]
    );
  });

  test("an aliased wait handed to the wrapper's UNBOUNDED slot", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const reveal = () => this.desktopWindow.whenInitiallyShown();
    await scheduleAfterBootAdmission(() => this.other.tick(), reveal);
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      ["whenInitiallyShown"]
    );
  });
});

describe("app-module-ast: shapes the walk must NOT report", () => {
  test("an await that comes AFTER the call defers nothing", () => {
    assert.deepEqual(
      laneStartWaits(
        `    this.startSyncLanesAtBoot();
    await this.rendererGates.whenInitialRendererMounted();`
      ),
      []
    );
  });

  test("an await inside a callback a preceding statement merely DEFINES", () => {
    assert.deepEqual(
      laneStartWaits(
        `    this.registerHandler(async () => {
      await this.rendererGates.whenInitialRendererMounted();
    });
    this.startSyncLanesAtBoot();`
      ),
      []
    );
  });

  test("a preceding wait that is NOT awaited defers nothing", () => {
    assert.deepEqual(
      laneStartWaits(
        `    this.desktopWindow.whenInitiallyShown();
    this.startSyncLanesAtBoot();`
      ),
      []
    );
  });

  test("a local binding that is declared but never awaited defers nothing", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const mounted = this.rendererGates.whenInitialRendererMounted();
    this.register(mounted);
    this.startSyncLanesAtBoot();`
      ),
      []
    );
  });

  test("a same-named local in an UNRELATED block does not resolve", () => {
    const source = `
class DesktopApplication {
  async boot(): Promise<void> {
    const mounted = this.readyFlag;
    await mounted;
    this.startSyncLanesAtBoot();
  }

  private async other(): Promise<void> {
    const mounted = this.rendererGates.whenInitialRendererMounted();
    await mounted;
  }
${LANE_OWNER}
}
`;
    assert.deepEqual(
      callPathFrom(
        LANE_START_CALL,
        WATCHED_WAITS,
        [],
        parseModuleSource(source)
      ).waits,
      []
    );
  });

  test("a binding from a SIBLING block is not in scope and does not resolve", () => {
    assert.deepEqual(
      laneStartWaits(
        `    if (this.headless) {
      const mounted = this.rendererGates.whenInitialRendererMounted();
      this.register(mounted);
    }
    if (this.ready) {
      await mounted;
    }
    this.startSyncLanesAtBoot();`
      ),
      []
    );
  });

  test("an options object handed to no call defers nothing", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const opts = {
      gate: () => this.rendererGates.whenInitialRendererMounted(),
      work: () => this.startSyncLanesAtBoot(),
    };
    this.register(opts);`,
        BOUNDED_SLOTS
      ),
      []
    );
  });

  test("a preceding await handed to the wrapper's BOUNDED slot is exempt", () => {
    assert.deepEqual(
      laneStartWaits(
        `    await scheduleAfterBootAdmission(
      () => this.desktopWindow.whenInitiallyShown(),
      () => this.warmCaches()
    );
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      []
    );
  });

  test("the same bounded slot reached through a hoisted lambda is exempt", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const reveal = () => this.desktopWindow.whenInitiallyShown();
    await scheduleAfterBootAdmission(reveal, () => this.warmCaches());
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      []
    );
  });

  test("a CHAINED alias into the bounded slot is exempt", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const reveal = () => this.desktopWindow.whenInitiallyShown();
    const gate = reveal;
    await scheduleAfterBootAdmission(gate, () => this.warmCaches());
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      []
    );
  });

  test("a binding whose own initializer bounds the wait is exempt", () => {
    assert.deepEqual(
      laneStartWaits(
        `    const reveal = () => scheduleAfterBootAdmission(
      () => this.desktopWindow.whenInitiallyShown(),
      () => this.warmCaches()
    );
    await someWrapper(reveal);
    this.startSyncLanesAtBoot();`,
        BOUNDED_SLOTS
      ),
      []
    );
  });
});
