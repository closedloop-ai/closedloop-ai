import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createDbHostDurableLogRelay } from "../src/main/database/db-host/db-host-durable-log.js";
import type { DbHostDurableLogResponse } from "../src/main/database/db-host/db-host-protocol.js";
import {
  MAX_PREINIT_BUFFERED_LINES,
  routeDurableLogsToSink,
  writePersistentLog,
} from "../src/main/logging/durable-log-sink.js";

const SCOPE = "preinit-probe";
const OVERFLOW_NOTICE_RE =
  /\[persistent-log] 1 durable line\(s\) exceeded the \d+-line pre-init buffer and were dropped; the \d+ earliest were kept/;

describe("ISS-7882: pre-install durable lines and the buffer cap", () => {
  test("lines written before the relay are replayed, and the overflow is stated", () => {
    const posted: DbHostDurableLogResponse[] = [];

    for (let i = 0; i < MAX_PREINIT_BUFFERED_LINES + 1; i++) {
      writePersistentLog("warn", SCOPE, `pre-install line ${i}`);
    }
    assert.equal(
      posted.length,
      0,
      "nothing can have been relayed yet — the sink does not exist"
    );

    routeDurableLogsToSink(
      createDbHostDurableLogRelay({ post: (m) => posted.push(m) })
    );

    assert.equal(posted.length, MAX_PREINIT_BUFFERED_LINES + 1);
    assert.equal(
      posted[0].line,
      `[${SCOPE}] pre-install line 0`,
      "the buffer keeps the EARLIEST lines, which are the boot record"
    );
    assert.equal(
      posted[MAX_PREINIT_BUFFERED_LINES - 1].line,
      `[${SCOPE}] pre-install line ${MAX_PREINIT_BUFFERED_LINES - 1}`
    );

    const notice = posted.at(-1);
    assert.ok(notice);
    assert.equal(notice.level, "warn");
    assert.match(
      notice.line,
      OVERFLOW_NOTICE_RE,
      "the (cap + 1)-th line is discarded, and the discard is REPORTED — a " +
        "silent drop is the defect this relay exists to end, one size down"
    );
    assert.equal(
      notice.line,
      `[persistent-log] 1 durable line(s) exceeded the ${MAX_PREINIT_BUFFERED_LINES}-line pre-init buffer and were dropped; the ${MAX_PREINIT_BUFFERED_LINES} earliest were kept`,
      "the notice must name both the dropped and kept counts from the buffer"
    );
  });

  test("a line written after the install goes straight through, unbuffered", () => {
    const posted: DbHostDurableLogResponse[] = [];
    routeDurableLogsToSink(
      createDbHostDurableLogRelay({ post: (m) => posted.push(m) })
    );

    writePersistentLog("info", SCOPE, "post-install line");

    assert.deepEqual(
      posted.map((entry) => entry.line),
      [`[${SCOPE}] post-install line`]
    );
  });
});
