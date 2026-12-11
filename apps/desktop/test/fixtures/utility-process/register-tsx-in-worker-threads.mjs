/**
 * Loaded with `--import` after `tsx` when a worker entry runs from source
 * (ISS-13453). `tsx`'s own `--import` does not take effect inside a
 * `node:worker_threads` thread, and `db-host-worker` runs its store on one
 * (`db-store-worker`), so the thread registers `tsx` itself.
 */
import { isMainThread } from "node:worker_threads";
import { register } from "tsx/esm/api";

if (!isMainThread) {
  register();
}
