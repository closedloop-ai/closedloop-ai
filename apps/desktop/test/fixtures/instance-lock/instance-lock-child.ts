import {
  acquireInstanceLock,
  InstanceLockHolderKind,
  InstanceLockOutcome,
} from "../../../src/main/lifecycle/cross-process-instance-lock.js";

// ISS-13456 test child: reports "ready", acquires the lock at argv[2] on the
// parent's "go", reports the outcome, then holds whatever it got until it is
// signalled or the IPC channel closes.
const lockPath = process.argv[2];
const kind =
  process.argv[3] === InstanceLockHolderKind.Desktop
    ? InstanceLockHolderKind.Desktop
    : InstanceLockHolderKind.Daemon;

if (!(lockPath && process.send)) {
  throw new Error("instance-lock-child needs a lock path and an IPC channel");
}
const send = process.send.bind(process);

process.on("message", (message) => {
  if (message !== "go") {
    return;
  }
  const acquisition = acquireInstanceLock({ kind, lockPath });
  if (acquisition.outcome === InstanceLockOutcome.Acquired) {
    send({ outcome: acquisition.outcome, pid: process.pid });
  } else {
    send({
      outcome: acquisition.outcome,
      pid: process.pid,
      holder: acquisition.holder,
    });
  }
});
process.on("disconnect", () => process.exit(0));
send("ready");
