// @ts-check

const SHARD_SPEC_PATTERN = /^(\d+)\/(\d+)$/;

/**
 * @typedef {object} ShardSpec
 * @property {number} index 1-based shard number
 * @property {number} total Number of shards the suite is split across
 */

/**
 * Parse `NODE_TEST_SHARD`.
 *
 * Unset or empty means UNSHARDED — the release lane, the post-merge validation
 * lane and a local `pnpm test` all run the full suite, and must keep doing so.
 * Anything else that is not a valid shard THROWS rather than falling back to the
 * full suite: a typo'd shard silently running EVERY file on all 3 runners is
 * a 3x cost regression that reports green, and a typo'd shard silently running
 * NONE of them is lost coverage that also reports green.
 *
 * @param {string | undefined | null} raw
 * @returns {ShardSpec | null} `null` when unsharded
 */
export function parseShardSpec(raw) {
  const value = (raw ?? "").trim();
  if (value === "") {
    return null;
  }
  const match = SHARD_SPEC_PATTERN.exec(value);
  if (!match) {
    throw new Error(
      `[run-node-tests] NODE_TEST_SHARD must be "<index>/<total>" (1-based), got ${JSON.stringify(raw)}`
    );
  }
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (total < 1 || index < 1 || index > total) {
    throw new Error(
      `[run-node-tests] NODE_TEST_SHARD ${value} is out of range: index must be 1..total and total must be at least 1`
    );
  }
  return { index, total };
}

/**
 * Take this shard's files out of the full, already-sorted list.
 *
 * @template T
 * @param {readonly T[]} files
 * @param {ShardSpec | null} shard
 * @returns {T[]}
 */
export function selectShard(files, shard) {
  if (shard === null) {
    return [...files];
  }
  return files.filter(
    (_, position) => position % shard.total === shard.index - 1
  );
}
