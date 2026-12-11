import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";
import { showUpToDateNotice } from "../src/main/update/up-to-date-notice.js";

const RUNNING_VERSION = "1.4.212";

describe("showUpToDateNotice (ISS-14765)", () => {
  it("shows one dialog with the approved message, the running version and one OK button", async () => {
    const answered = { response: 0 };
    const showMessageBox = vi.fn((_options: unknown) =>
      Promise.resolve(answered)
    );

    const result = await showUpToDateNotice({
      getVersion: () => RUNNING_VERSION,
      showMessageBox,
    });

    assert.deepEqual(showMessageBox.mock.calls, [
      [
        {
          message: "You're up to date",
          detail: "Closedloop 1.4.212 is the latest version.",
          buttons: ["OK"],
        },
      ],
    ]);
    assert.equal(result, answered);
  });

  it("hands a dialog failure to its caller rather than swallowing it", async () => {
    const failure = new Error("dialog gone");

    await assert.rejects(
      showUpToDateNotice({
        getVersion: () => RUNNING_VERSION,
        showMessageBox: () => Promise.reject(failure),
      }),
      failure
    );
  });
});
