import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const READER_POOL_SIZE = 2;
const EVERY_CONNECTION = READER_POOL_SIZE + 1;
const READ_ONE = "SELECT 1 AS n";

const TICK_MS = 5;
const PASS_TIMEOUT_MS = 5000;
const NO_PASS_WINDOW_MS = 250;

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  for (const close of closers.splice(0)) {
    await close();
  }
});

test("a shrink pass runs its statement on the writer and every reader", async () => {
  const passes: number[] = [];
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: READER_POOL_SIZE,
    idleShrinkIntervalMs: 60_000,
    onShrinkMemory: (shrunk) => passes.push(shrunk),
  });
  closers.push(close);

  await prisma.shrinkMemory();

  assert.deepEqual(passes, [EVERY_CONNECTION]);

  const rows = await prisma.read((r) =>
    r.$queryRawUnsafe<{ n: number }[]>(READ_ONE)
  );
  assert.equal(Number(rows[0]?.n), 1);
  const written = await prisma.write((client) =>
    client.$queryRawUnsafe<{ n: number }[]>(READ_ONE)
  );
  assert.equal(Number(written[0]?.n), 1);
});

test("a pass skips a reader with a read in flight and takes it on the next one", async () => {
  const passes: number[] = [];
  let releaseRead: (() => void) | undefined;
  const readHeld = new Promise<void>((resolve) => {
    releaseRead = resolve;
  });
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: READER_POOL_SIZE,
    idleShrinkIntervalMs: 60_000,
    onShrinkMemory: (shrunk) => passes.push(shrunk),
  });
  closers.push(close);

  const inFlight = prisma.read(async (r) => {
    await readHeld;
    return r.$queryRawUnsafe<{ n: number }[]>(READ_ONE);
  });

  await prisma.shrinkMemory();
  assert.deepEqual(
    passes,
    [EVERY_CONNECTION - 1],
    "the busy reader must be skipped, not shrunk under its own read"
  );

  releaseRead?.();
  await inFlight;

  await prisma.shrinkMemory();
  assert.deepEqual(passes[1], EVERY_CONNECTION);
});

test("a pass skips the writer while a `prisma.client` read is in flight", async () => {
  const passes: number[] = [];
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: READER_POOL_SIZE,
    idleShrinkIntervalMs: 60_000,
    onShrinkMemory: (shrunk) => passes.push(shrunk),
  });
  closers.push(close);

  const inFlight = prisma.client.$queryRawUnsafe<{ n: number }[]>(READ_ONE);
  const pass = prisma.shrinkMemory();
  await pass;

  assert.deepEqual(
    passes,
    [EVERY_CONNECTION - 1],
    "the writer must be skipped, not shrunk under a `prisma.client` read"
  );

  const rows = await inFlight;
  assert.equal(Number(rows[0]?.n), 1);

  await prisma.shrinkMemory();
  assert.equal(passes[1], EVERY_CONNECTION);
});

test("overlapping shrink calls join one pass", async () => {
  const passes: number[] = [];
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: READER_POOL_SIZE,
    idleShrinkIntervalMs: 60_000,
    onShrinkMemory: (shrunk) => passes.push(shrunk),
  });
  closers.push(close);

  const first = prisma.shrinkMemory();
  const second = prisma.shrinkMemory();
  await Promise.all([first, second]);

  assert.deepEqual(
    passes,
    [EVERY_CONNECTION],
    "two overlapping calls must run one pass, not two"
  );
  assert.equal(first, second, "the second call must join the running pass");
});

test("the idle timer shrinks once per quiet stretch and re-arms on activity", async () => {
  let clock = 0;
  let passes = 0;
  let onPass: (() => void) | undefined;
  const { prisma, close } = await openTestPrisma(createWriteQueue(), {
    readerPoolSize: READER_POOL_SIZE,
    idleShrinkIntervalMs: TICK_MS,
    now: () => clock,
    onShrinkMemory: () => {
      passes += 1;
      onPass?.();
    },
  });
  closers.push(close);

  const nextPass = (): Promise<void> =>
    new Promise<void>((resolve) => {
      onPass = resolve;
    });

  assert.equal(
    await passFiredWithinWindow(nextPass()),
    false,
    "a pass fired before the store had been idle for the interval"
  );
  assert.equal(passes, 0);

  const first = nextPass();
  clock += TICK_MS;
  await withTimeout(first, "no idle shrink pass observed");
  assert.equal(passes, 1);

  clock += TICK_MS * 100;
  assert.equal(
    await passFiredWithinWindow(nextPass()),
    false,
    "a second pass fired with no activity since the first"
  );
  assert.equal(passes, 1);

  const second = nextPass();
  await prisma.read((r) => r.$queryRawUnsafe<{ n: number }[]>(READ_ONE));
  clock += TICK_MS;
  await withTimeout(second, "no shrink pass after the gate re-armed");
  assert.equal(passes, 2);

  const third = nextPass();
  await prisma.client.$queryRawUnsafe<{ n: number }[]>(READ_ONE);
  clock += TICK_MS;
  await withTimeout(third, "no shrink pass after `prisma.client` activity");
  assert.equal(passes, 3);
});

function withTimeout(promise: Promise<void>, message: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${message} within ${PASS_TIMEOUT_MS}ms`)),
      PASS_TIMEOUT_MS
    );
  });
  return Promise.race([promise, bound]).finally(() => clearTimeout(timer));
}

async function passFiredWithinWindow(pass: Promise<void>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const quietWindow = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), NO_PASS_WINDOW_MS);
  });
  try {
    return await Promise.race([pass.then(() => true), quietWindow]);
  } finally {
    clearTimeout(timer);
  }
}
