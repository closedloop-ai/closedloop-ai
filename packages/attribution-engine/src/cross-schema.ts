export const schema = `
PRAGMA temp_store=FILE;
CREATE TABLE capture (
  ordinal INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, through INTEGER, gap INTEGER NOT NULL, payer TEXT NOT NULL
);
CREATE TABLE scope_edge (
  capture INTEGER, node INTEGER, kind TEXT, artifact TEXT, weight INTEGER
);
CREATE INDEX scope_capture ON scope_edge(capture, node);
CREATE TABLE touched_path (
  capture INTEGER, node INTEGER, path TEXT, at INTEGER, writes INTEGER, artifact TEXT
);
CREATE INDEX path_from ON touched_path(capture, node);
CREATE INDEX path_match ON touched_path(path, writes, at);
CREATE TABLE fingerprint (
  capture INTEGER, node INTEGER, role TEXT, hash TEXT, at INTEGER, path TEXT,
  lo INTEGER, hi INTEGER, size INTEGER, artifact TEXT
);
CREATE TABLE launch_claim (
  capture INTEGER, node INTEGER, child TEXT, called INTEGER, returned INTEGER, parent TEXT,
  parent_process INTEGER, appearance INTEGER, native_agent INTEGER NOT NULL
);
CREATE INDEX launch_from ON launch_claim(capture);
CREATE INDEX launch_child ON launch_claim(child);
CREATE TABLE launch_step (
  capture INTEGER, node INTEGER, tool_use TEXT, thread TEXT, at INTEGER, ended INTEGER, parent_process INTEGER
);
CREATE INDEX launch_step_thread ON launch_step(thread, tool_use);
CREATE TABLE command_launch (
  capture INTEGER, node INTEGER, tool_use TEXT, thread TEXT, at INTEGER, ended INTEGER, parent_process INTEGER
);
CREATE INDEX command_launch_thread ON command_launch(thread, tool_use);
CREATE TABLE starts (
  capture INTEGER, thread TEXT, process INTEGER, parent TEXT, at INTEGER, launch_id TEXT, launch_parent TEXT,
  launch_parent_at INTEGER, command_launch TEXT, command_parent TEXT, stamp_at INTEGER, stamp_parent TEXT,
  stamp_parent_at INTEGER
);
CREATE INDEX start_from ON starts(capture);
CREATE INDEX start_thread ON starts(thread);
`;

export const transfers = `
CREATE INDEX IF NOT EXISTS fingerprint_match ON fingerprint(hash, role, at);
CREATE TEMP TABLE first_seen AS
  SELECT capture.payer, f.hash, MIN(f.at) at
  FROM fingerprint f JOIN capture ON capture.ordinal = f.capture
  WHERE f.role = 'source' GROUP BY capture.payer, f.hash;
CREATE TEMP TABLE origin AS
  SELECT first.payer, f.hash, MIN(f.capture) capture, MIN(f.node) node
  FROM first_seen first
  JOIN fingerprint f ON f.hash = first.hash AND f.role = 'source' AND f.at = first.at
  JOIN capture owner ON owner.ordinal = f.capture AND owner.payer = first.payer
  WHERE NOT EXISTS (
    SELECT 1 FROM fingerprint prior
    JOIN capture owner ON owner.ordinal = prior.capture AND owner.payer = first.payer
    WHERE prior.hash = f.hash AND prior.role = 'prior' AND prior.at <= f.at
  )
  GROUP BY first.payer, f.hash
  HAVING COUNT(DISTINCT printf('%d:%d', f.capture, f.node)) = 1;
CREATE INDEX origin_hash ON origin(hash);
CREATE TEMP TABLE pairs AS
  SELECT DISTINCT source.capture sc, source.node sn, sink.capture dc, sink.node dn,
    source.lo sl, source.hi sh, sink.lo dl, sink.hi dh,
    MIN(source.size, sink.size) bytes, source.path IS NOT NULL AND source.path = sink.path same_path,
    sink.artifact
  FROM origin
  JOIN fingerprint source ON source.hash = origin.hash AND source.capture = origin.capture
    AND source.node = origin.node AND source.role = 'source'
  JOIN fingerprint sink ON sink.hash = source.hash AND sink.role = 'sink'
  JOIN capture owner ON owner.ordinal = sink.capture AND owner.payer = origin.payer
  WHERE source.capture <> sink.capture AND source.at < sink.at AND sink.at <= source.at + 2592000000;
CREATE INDEX pair_start ON pairs(sc, sn, dc, dn, sl, dl);
CREATE TABLE transfer AS
  SELECT sc, sn, dc, dn, artifact, MAX(bytes) weight FROM pairs
  WHERE same_path AND bytes >= 128 GROUP BY sc, sn, dc, dn, artifact
  UNION ALL
  SELECT p.sc, p.sn, p.dc, p.dn, p.artifact, MAX(p.bytes + q.bytes) weight
  FROM pairs p JOIN pairs q ON p.sc = q.sc AND p.sn = q.sn AND p.dc = q.dc AND p.dn = q.dn
  WHERE p.sh <= q.sl AND p.dh <= q.dl AND p.bytes + q.bytes >= 192
  GROUP BY p.sc, p.sn, p.dc, p.dn, p.artifact;
CREATE INDEX transfer_src ON transfer(sc, sn);
DROP TABLE pairs;
DROP TABLE origin;
DROP TABLE first_seen;
`;

export function materializeLaunches(paying: boolean): string {
  const table = paying ? "payer_launch_pair" : "launch_pair";
  const owned = (parent: string, child: string, verifiedNativeAgent = false) =>
    paying
      ? `AND (${verifiedNativeAgent ? "claim.native_agent = 1 OR " : ""}EXISTS (
      SELECT 1 FROM capture owner JOIN capture dependent ON dependent.payer = owner.payer
      WHERE owner.ordinal = ${parent} AND dependent.ordinal = ${child}
    ))`
      : "";
  return `
CREATE TABLE ${table} AS
WITH pairs AS (
  SELECT claim.capture src, claim.node sn, start.capture dst, start.process,
    claim.parent_process, claim.appearance, start.at child_at, 0 proof
  FROM launch_claim claim JOIN starts start ON start.thread = claim.child
  WHERE claim.capture <> start.capture ${owned("claim.capture", "start.capture", true)}
    AND start.at BETWEEN claim.called - 1000 AND claim.returned + 600000
    AND (start.parent IS NULL OR start.parent = claim.parent)
  UNION ALL
  SELECT step.capture src, step.node sn, start.capture dst, start.process,
    step.parent_process, NULL, start.at, 0 proof
  FROM launch_step step JOIN starts start ON start.launch_id = step.tool_use AND start.parent = step.thread
  WHERE step.capture <> start.capture ${owned("step.capture", "start.capture")}
    AND start.at >= step.at - 1000
  UNION ALL
  SELECT step.capture src, step.node sn, start.capture dst, start.process,
    step.parent_process, NULL, start.at, 2 proof
  FROM command_launch step JOIN starts start
    ON start.command_launch = step.tool_use AND start.command_parent = step.thread
  WHERE step.capture <> start.capture ${owned("step.capture", "start.capture")}
    AND start.at BETWEEN step.at - 1000 AND COALESCE(step.ended, step.at + 600000)
    AND (start.parent IS NULL OR start.parent = step.thread)
),
unique_pairs AS (
  SELECT src, sn, dst, process, parent_process, MIN(appearance) appearance, MIN(child_at) child_at, MAX(proof) proof
  FROM pairs GROUP BY src, sn, dst, process, parent_process
),
matched AS (
  SELECT *, COUNT(*) OVER (PARTITION BY dst, process) candidates FROM unique_pairs
),
hook_parent AS (
  SELECT child.capture dst, child.process, child.at, parent.capture src, parent.process parent_process,
    ROW_NUMBER() OVER (PARTITION BY child.capture, child.process ORDER BY parent.at DESC, parent.capture, parent.process DESC) rank
  FROM starts child JOIN starts parent ON child.launch_parent = parent.thread
  WHERE child.capture <> parent.capture ${owned("parent.capture", "child.capture")}
    AND parent.at <= child.at
    AND (child.launch_parent_at IS NULL OR child.launch_parent_at = parent.at)
),
hook_calls AS (
  SELECT parent.src, parent.dst, parent.process, parent.parent_process, MIN(parent.at) child_at,
    CASE COUNT(step.node)
      WHEN 0 THEN CASE
        WHEN MAX(coverage.gap) = 0 AND MAX(coverage.through) >= MAX(parent.at)
          AND NOT EXISTS (SELECT 1 FROM launch_step possible
            WHERE possible.capture = parent.src AND possible.parent_process = parent.parent_process)
        THEN -1 ELSE -2 END
      WHEN 1 THEN MAX(step.node)
      ELSE -2
    END sn
  FROM hook_parent parent JOIN capture coverage ON coverage.ordinal = parent.src
  LEFT JOIN launch_step step ON step.capture = parent.src AND step.parent_process = parent.parent_process
    AND parent.at BETWEEN step.at AND step.ended
  WHERE parent.rank = 1
  GROUP BY parent.src, parent.dst, parent.process, parent.parent_process
),
stamp_calls AS (
  SELECT DISTINCT step.capture src, step.node sn, child.capture dst, child.process, step.parent_process,
    step.ended, child.at
  FROM starts child JOIN launch_step step ON child.stamp_parent = step.thread
  WHERE child.capture <> step.capture ${owned("step.capture", "child.capture")}
    /* Build plan D11 bounds stamp look-back to five seconds at one-second resolution. */
    AND step.at BETWEEN child.stamp_at - 5000 AND child.stamp_at + 999
    AND step.at <= child.at
    AND (step.ended IS NULL OR step.ended >= child.stamp_at)
    AND (child.parent IS NULL OR child.parent = step.thread)
    AND (child.stamp_parent_at IS NULL OR EXISTS (
      SELECT 1 FROM starts origin
      WHERE origin.capture = step.capture AND origin.process = step.parent_process
        AND origin.at = child.stamp_parent_at
    ))
    AND NOT EXISTS (SELECT 1 FROM matched WHERE matched.dst = child.capture AND matched.process = child.process)
    AND NOT EXISTS (SELECT 1 FROM hook_calls WHERE hook_calls.dst = child.capture AND hook_calls.process = child.process)
),
stamp_proof AS (
  SELECT dst, process FROM stamp_calls GROUP BY dst, process
  HAVING COUNT(DISTINCT printf('%d:%d', src, parent_process)) = 1
    AND MIN(CASE WHEN ended >= at THEN 1 ELSE 0 END) = 1
),
combined AS (
  SELECT src, sn, dst, process, parent_process, appearance, child_at, proof FROM matched WHERE candidates = 1
  UNION ALL
  SELECT src, sn, dst, process, parent_process, NULL, child_at, 1 proof FROM hook_calls hook
  WHERE NOT EXISTS (SELECT 1 FROM matched WHERE matched.dst = hook.dst AND matched.process = hook.process)
  UNION ALL
  SELECT src, sn, calls.dst, calls.process, calls.parent_process, NULL, calls.at, 3 proof FROM stamp_calls calls
    JOIN stamp_proof proved ON calls.dst = proved.dst AND calls.process = proved.process
)
SELECT src, sn, dst, process, parent_process, appearance, child_at, proof FROM combined;
CREATE INDEX ${table}_source ON ${table}(src);
CREATE INDEX ${table}_destination ON ${table}(dst);
`;
}

export function launchPairs(paying: boolean): string {
  return `
SELECT src, sn, dst, process, parent_process, proof FROM ${paying ? "payer_launch_pair" : "launch_pair"}
WHERE src = ? OR dst = ?
ORDER BY src, sn, appearance IS NULL, appearance, child_at, dst, process
`;
}

export const pathPairs = `
SELECT source.node sn, sink.node dn, sink.capture dst, sink.artifact
FROM touched_path source JOIN touched_path sink ON source.path = sink.path
WHERE source.capture = ? AND source.capture <> sink.capture AND source.at < sink.at
  AND (source.writes = 1 OR sink.writes = 1) AND sink.artifact IS NOT NULL
ORDER BY source.node, sink.at, sink.capture, sink.node
`;
