import assert from "node:assert/strict";
import { areDataRevisionPolicyPeers } from "@repo/api/src/types/data-revision-policy-pairs";
import { test } from "vitest";
import { dataRevisionFor } from "../src/main/collectors/engine/data-revision.js";

test("the two revisions Desktop stamps are one policy pair to the cloud gate", () => {
  const off = dataRevisionFor({ attributionEvidence: false });
  const on = dataRevisionFor({ attributionEvidence: true });
  assert.notEqual(off, on);
  assert.ok(
    areDataRevisionPolicyPeers(off, on),
    `revisions ${off} and ${on} are not a pair in DATA_REVISION_POLICY_PAIRS, so a policy flip from ${on} to ${off} would be refused as stale.`
  );
});
