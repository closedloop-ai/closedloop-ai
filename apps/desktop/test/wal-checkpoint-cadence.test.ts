import assert from "node:assert/strict";
import { test } from "vitest";
import {
  WAL_TRUNCATE_FRAME_CEILING,
  WAL_TRUNCATE_INTERVAL_MS,
  WAL_TRUNCATE_WRITE_COUNT,
} from "../src/main/database/connection-pragmas.js";
import type { CreateDesktopPrismaOptions } from "../src/main/database/prisma-client.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const noopWrite = () => Promise.resolve();

type CadenceHarness = {
  writeAndSettle: () => Promise<void>;
  close: () => Promise<void>;
};

async function openCadence(
  options: Omit<CreateDesktopPrismaOptions, "onWalMaintenanceSettled">
): Promise<CadenceHarness> {
  let settle: (() => void) | null = null;
  const opened = await openTestPrisma(undefined, {
    ...options,
    onWalMaintenanceSettled: () => {
      const resolve = settle;
      settle = null;
      resolve?.();
    },
  });
  return {
    writeAndSettle: async () => {
      const settled = new Promise<void>((resolve) => {
        settle = resolve;
      });
      await opened.prisma.write(noopWrite);
      await settled;
    },
    close: opened.close,
  };
}

test("a burst of writes inside one interval fires AT MOST once (never per write, never per count-batch)", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => 0,
    probeWalFrames: () => 0,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    const writeCount = WAL_TRUNCATE_WRITE_COUNT * 3;
    for (let i = 0; i < writeCount; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 0);
  } finally {
    await close();
  }
});

test("once the interval elapses AND the write floor is met, exactly one TRUNCATE fires", async () => {
  let truncates = 0;
  let clock = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => clock,
    probeWalFrames: () => 0,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    for (let i = 0; i < WAL_TRUNCATE_WRITE_COUNT; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 0);
    clock = WAL_TRUNCATE_INTERVAL_MS;
    await writeAndSettle();
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});

test("an elapsed interval with FEWER than the write floor HOLDS the reclaim (no TRUNCATE)", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => 0,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    for (let i = 0; i < 3; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 0);
  } finally {
    await close();
  }
});

test("on a HELD interval, a WAL over the ceiling force-fires a TRUNCATE (memory backstop)", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => WAL_TRUNCATE_FRAME_CEILING + 1,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    await writeAndSettle();
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});

test("an interval that HOLDS and then meets the write floor still fires exactly ONE TRUNCATE", async () => {
  let truncates = 0;
  let sizeReads = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => {
      sizeReads += 1;
      return 0;
    },
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    for (let i = 0; i < WAL_TRUNCATE_WRITE_COUNT; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 1);
    assert.ok(sizeReads > 1);
  } finally {
    await close();
  }
});

test("a WAL probe UNDER the ceiling on a held interval does NOT force a TRUNCATE", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => WAL_TRUNCATE_FRAME_CEILING,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    await writeAndSettle();
    assert.equal(truncates, 0);
  } finally {
    await close();
  }
});

test("a THROWN WAL-depth read also falls back to the base timer TRUNCATE", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => {
      throw new Error("stat failed");
    },
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    await writeAndSettle();
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});

test("a WAL that crosses the ceiling later in the SAME interval force-fires without waiting", async () => {
  let truncates = 0;
  let frames = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => frames,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    await writeAndSettle();
    assert.equal(truncates, 0);
    frames = WAL_TRUNCATE_FRAME_CEILING + 1;
    await writeAndSettle();
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});

test("an UNKNOWN WAL depth on a held interval falls back to the base timer TRUNCATE", async () => {
  let truncates = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => WAL_TRUNCATE_INTERVAL_MS,
    probeWalFrames: () => Number.NaN,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    await writeAndSettle();
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});

test("a BACKWARD clock step does not wedge the cadence: the count floor still fires", async () => {
  let truncates = 0;
  let clock = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => clock,
    probeWalFrames: () => 0,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    for (let i = 0; i < WAL_TRUNCATE_WRITE_COUNT; i++) {
      await writeAndSettle();
    }
    clock = WAL_TRUNCATE_INTERVAL_MS;
    await writeAndSettle();
    assert.equal(truncates, 1);
    clock = -(WAL_TRUNCATE_INTERVAL_MS * 10);
    for (let i = 0; i < WAL_TRUNCATE_WRITE_COUNT; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 2);
  } finally {
    await close();
  }
});

test("a BACKWARD clock step does not wedge the WAL-size backstop", async () => {
  let truncates = 0;
  let clock = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => clock,
    probeWalFrames: () => WAL_TRUNCATE_FRAME_CEILING + 1,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    clock = WAL_TRUNCATE_INTERVAL_MS;
    await writeAndSettle();
    assert.equal(truncates, 1);
    clock = -(WAL_TRUNCATE_INTERVAL_MS * 10);
    await writeAndSettle();
    assert.equal(truncates, 2);
  } finally {
    await close();
  }
});

test("after a fire the write counter resets, so the next interval must re-accumulate the floor", async () => {
  let truncates = 0;
  let clock = 0;
  const { writeAndSettle, close } = await openCadence({
    now: () => clock,
    probeWalFrames: () => 0,
    onWalTruncate: () => {
      truncates += 1;
    },
  });
  try {
    for (let i = 0; i < WAL_TRUNCATE_WRITE_COUNT; i++) {
      await writeAndSettle();
    }
    clock = WAL_TRUNCATE_INTERVAL_MS;
    await writeAndSettle();
    assert.equal(truncates, 1);
    clock = WAL_TRUNCATE_INTERVAL_MS * 2;
    for (let i = 0; i < 3; i++) {
      await writeAndSettle();
    }
    assert.equal(truncates, 1);
  } finally {
    await close();
  }
});
