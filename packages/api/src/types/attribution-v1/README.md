# Session attribution v1

The shared entry point is `@repo/api/src/types/agent-session-attribution-v1.ts`. For a browser bundle that only needs constants and read contracts, use `@repo/api/src/types/attribution-v1/constants.ts` and `@repo/api/src/types/attribution-v1/read.ts`. Neither imports the engine, Desktop, database or API runtime. The attribution owners own result semantics. API owners own the authenticated read and pricing adapters. Desktop owners own consent checks, the outbox, recovery and the Local adapter. Session, Branch, Document, Issue, Project and reports use the same authorized share boundary.

This reference implements the boundary described by [ISS-15132](https://app.closedloop.ai/closedloop-ai/documents/ISS-15132), [PLN-2324](https://app.closedloop.ai/closedloop-ai/documents/PLN-2324) and [PRD-863](https://app.closedloop.ai/closedloop-ai/documents/PRD-863). The criteria crosswalk and outstanding evidence are in [verification.md](verification.md).

## Use without a product runtime

Run `pnpm -C packages/api build` from the repository root. Import the emitted ESM from `packages/api/dist/types/agent-session-attribution-v1.js`, or run `node packages/api/scripts/export-attribution-v1.mjs` to get a JSON bundle containing the compatibility manifest, JSON Schemas and synthetic examples. Zod and the JSON Schemas describe the same structural contract. Cross-field invariants such as request and day conservation, manifest agreement and page sequencing also require the executable validators. The standalone engine conformance candidate is a JSON result passed to `attributionProducerResultV1`; serializing a research report does not establish conformance.

For C71, pass the standalone engine's emitted v1 result JSON file to the conformance test.

```sh
node packages/api/scripts/check-attribution-v1-engine.mjs path/to/engine-result.json
```

The test rejects invalid JSON, incorrect collection framing, inconsistent usage totals and any field outside the producer allowlist. Running the suite without an artifact reports **pending engine evidence**. Synthetic fixtures exercise the harness while the engine interface is being finalized.

The producer ships measured facts and uses a strict field allowlist. A compatible result reader keeps original exact JSON independently for digest verification and later decoding. All v1 struct fields are in the generated schemas. Absent optional fields were unobserved or unavailable. A zero represents observed zero. Applicable unknown instants, days and amounts carry null and the corresponding coverage or reason value. V1 introduces no released aliases. Engine stamp changes do not change the wire version.

## Upload and negotiation

Use the installed Desktop authentication for both methods at `/desktop/agent-sessions/attribution/sync`. The GET accepts an opaque continuation cursor and returns negotiated bounds and reset epochs. For POST the authenticated installation must match `senderId`, and organization-scoped lookups authorize the payer and recipients. A successful computation or an ID alone gives no authority. The registration key `agentSessionSyncAttributionV1` must be literally true on the current target. Recheck the target, ordinary eligibility and consent after preparation and immediately before sending or retrying. Metadata, Redacted and Full send the same permitted logical result. Off and unanswered consent yield no offer. The ordinary cursor and retry path remain independent.

POST accepts UTF-8 JSON with identity or gzip encoding. Count content bytes excluding HTTP headers, enforce the negotiated encoded limit before inflation and enforce the plain limit during inflation. The maximums are 262,144 encoded bytes and 524,288 plain bytes. Use a smaller page when either limit is reached. An offer has one immutable layout. Page zero carries the manifest, including when it arrives last. A result with zero rows has one page. All other pages carry rows. The page ranges are half-open offsets into the canonical sequence.

| HTTP | Outcome or error | Client action |
| --- | --- | --- |
| 200 | `pending` | Continue with missing ranges. `incompleteInput` with an empty range list waits for request facts. |
| 200 | `continuePaging` | Send the remaining pages after the first-page probe. |
| 200 | `accepted`, `replayed`, `stampOnly` | Acknowledge exactly the identified outbox result and its current fence. |
| 200 | `superseded` | Retire only the identified obsolete offer using the returned accepted extent and input revision. |
| 200 | `historyDeferred` | Honor the delay. Keep live sync and its retry budget available. |
| 400, 413, 415 | `invalidPage`, `pageTooLarge`, `unsupportedMedia` | Reject before staging. Ordinary token-event JSON on this route is invalid. |
| 422 | `unsupportedProtocol`, `digestMismatch` | Renegotiate the protocol or repair the offered content. |
| 409 | `staleGeneration`, `equalOrderConflict` | Refresh the reset epoch or preserve the incumbent and report a disagreement. |
| 503 | `retry` | Retry the identical result after the delay while the current fence and eligibility still hold. |
| 401, 403 | Existing authentication and authorization failures | Keep foreign session details out of the response. |

The ordinary token-event POST keeps its existing body and strict reply. An engine sender's additional HTTP declaration is `ClosedLoop-Attribution-Protocol: 1`. Missing, malformed and unsupported declarations are undeclared. Only an undeclared applied batch on a payer with an accepted result marks its accepted generation as incomplete once. A fresh complete result clears the marker. Existing transport event identity, model and time survive. New advisor and compaction measurements have distinct stable transport identities. The header grants no authority.

## Exact result and publication

Measure extent in original decompressed bytes consumed across disjoint logical parts. Include complete lines and original delimiters, including invalid complete lines. An unterminated tail contributes only if it is a syntactically complete JSON object at the boundary. Report unread, invalid and truncated input separately. Alternate encodings of a proved copy contribute once.

Each row has a collection, per-collection ordinal and payload. Canonicalization sorts object keys and collection names by unsigned UTF-8 bytes, preserves logical ordinal and nested array order, and emits minimal JSON strings without rewriting their contents. Decimal numbers use exact coefficient/exponent form, with `0` for zero. Duplicate keys and invalid Unicode are invalid. Each frame starts with its eight-byte big-endian UTF-8 length. The row hash covers the ASCII prefix `attribution.rows.v1`, the framed manifest excluding stamp and self-digests, and framed ordered rows. The complete hash covers `attribution.result.v1`, the framed stamp and the raw 32-byte row hash. Layout identity hashes the framed array of ordered page ranges. Unsupported but permitted logical values stay in both canonical hashing and retained bytes.

Stage identity includes the authenticated organization, sender, payer, reset generation, extent, input revision, stamp, both digests and layout. An identical duplicate is safe and does not advance the inactivity deadline. A validated missing page advances it. Expiry occurs exactly at 24 hours of inactivity. Publication verifies the complete page set and both fingerprints. Compare model version, then extent and input revision, including for the first page. Daveth approved newer engine results superseding older results for the same session on December 5 at approximately 4:58 PM CST. Equal precedence and digest replays. Equal precedence with different content preserves the incumbent. A winning release-only probe verifies that the offered stamp plus incumbent row digest produces the offered complete digest.

The write fence `generation` advances on a distinct authorized reset. `acceptedGeneration` identifies a read snapshot and advances at publication. A reset leaves the previous complete result visible, including when its amount is flagged faulty or its source is unavailable. A finished eligible session with readable source can offer the same extent under the new fence. A revoked release, old page, old receipt or stale retained-page read cannot act on the new fence. A valid replacement publishes the headline and split together. Accepted unread original pages permit authorized decode-only catch-up in the same snapshot and epoch. Purge at successful catch-up, owning-session deletion or retention, or 90 days from acceptance, whichever is first. Replays do not renew the deadline.

## Measured usage and priced reads

Daily totals, allocations, reasons, evidence, overhead and reconciliation are required collections and may be observed empty. Branch identity includes the exact ref and repository, even when two repositories have the same ref. Document includes plans. Other is finished work without an eligible beneficiary. Engine Unknown is unresolved evidence. The reserved reader projection for a future recipient kind is separate. Open allocation reason strings survive decoding. When a reader does not recognize the code it supplies its generic reason presentation without rendering the string.

All offered counters are nonnegative safe integers. The class key records model, pricing and service tier when available, and unit kind. Cache writes distinguish 5m, 1h and unknown lifetime. Web search and request fees count events and a fee may exist on a zero-token request. Request details include stable session-scoped identity, full prompt count, effective request time and source. Resolve time from request, nearest earlier usable record, nearest later usable record or independently verified original session creation. With no date evidence the measured values stay undated and cannot enter rate lookup. Usage cells are measured own work, carry or setup within price class, with separate summary, injected and rebuild facts. Both read views sum the same cells. Reconciliation uses distinct engine-only, legacy-only and matched adjustments using nonnegative inputs.

The API prices accepted request detail. A priceable daily-only result waits for reconciled request rows. Keep the prior complete or legacy answer during that wait. With neither, available measured usage may be read with unavailable dollars. Price from the effective request time. Preserve exact USD through calculation. Round the exact headline once to booked micros and independently to displayed cents. Allocate micros through day, request, price class, recipient and usage cell. Allocate displayed cents from exact subamounts. A tie follows first evidenced appearance, then stable session-record order. Ordinary recipients precede Other and Unknown for an otherwise tied cent. Tied displayed days follow UTC day order.

Share requests provide exactly one ID set or filter, a recipient family and half-open UTC bounds. Authorization of every page includes the authenticated scope, caller, requested cohort, time bounds and generation. Reads distinguish measured, unpriced and unfamiliar units, pricing basis and catalog revision, exact USD, booked micros and displayed cents, Other, priced engine Unknown, future recipients and the recorded-event gap. If any contributor lacks joint detail, return totals without either breakdown. An observed zero keeps its measured cell. A Local snapshot can reuse an authorized cached API price only on a matching payer, accepted generation, digest, scope, bounds, basis and catalog revision. Offline and signed-out engine reads otherwise preserve exact measured units or shares and return unavailable dollars. The legacy estimate and even split apply only where the payer has no engine result.

A launch offer contains claim, parent and child IDs. Confirmation is an authorized separate read. Foreign and missing parents produce the same unresolved response. Confirmation, operation receipts and write evidence are separate. Scoped diagnostics carry counts and recognized coarse record signatures. Cross-organization diagnostics are aggregate only. Producer fields exclude transcript text, raw arguments, private names, unauthorized paths, whole-file fingerprints, unapproved source properties and research switches. The approved recorded folder is carried as recorded with its repository. The event enrichment and optional local inputs described by the plan are outside this producer allowlist.

## History recovery

The three versioned POST exchanges under `/desktop/agent-sessions/attribution/history/` use inventory, lease and admission schemas. Bind identity and the active gateway to authentication. Inventory is paged and each device reports unreported, partial or complete coverage. File records use opaque file and part IDs, source-scoped revision, encoding, verified ranges and completeness. Compare overlap only with a verified coordinate mapping or proved identical parts. Disjoint verified archive-only child parts can augment a compressed local parent. Incomparable overlap keeps the incumbent. Cleanup preserves originals.

Recovery requires the same authenticated owner and organization at both ends, current source and destination consent for the actual content, and archive availability. Check at admission, issue, fetch, adoption and publication. Full archive bytes are unauthorized after either end downgrades to Redacted or Metadata. Denied or unavailable recovery yields no URL. On authority loss discard temporary bytes and abort in-flight work where possible.

An upgraded lead needs its own complete applicable inventory and a proved gap for each file. Unreported devices delay only gaps dependent on their evidence. A renewable per-person and organization lease carries a monotonic fence. The rehearsal uses a 20-minute lease renewed every five minutes, inventory pages of 200 candidates, one outstanding file, an initial one-page-per-minute history rate with burst one and up to five minutes of initial jitter. Download URLs expire at the earlier of five minutes or grant expiry. Smaller advertised budgets take precedence. A zero history budget defers new history work and leaves live sync available. An issued grant may finish under unchanged authority and fence. After leadership loss an uncertain fetch or parse stays pending without repetition. A successor can work on independent proved gaps. The API implementation owns persistence and enforcement of those states.


## Compatibility approval

PLN-2324 requires specific operator approval before freezing any of these seven changes.

1. Remove a field or an alias the reader still accepts.
2. Remove a closed-set member or change its meaning.
3. Narrow an existing field or change its meaning or unit.
4. Add a required field or make an optional field required.
5. Delete or edit a released sample.
6. Make an exception to roll-forward.
7. Change the check, ledger format or workflow that enforces this approval list.

Keep released samples readable, preserve field-presence decoding and test any approved additive change against the older reader. Question 14 covers a standing approval process. This contract records no standing approval.
