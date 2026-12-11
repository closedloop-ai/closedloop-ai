# ISS-15132 verification

The ticket's source-to-criterion mapping is included below. Entries marked partial distinguish what the fixture proves from what requires a broader compatibility or integrated check.

| Criterion | Evidence |
| --- | --- |
| C1 | Emitted import smoke and browser bundle. |
| C2 | Logical digest test, page reversal and gzip. |
| C3 | Capability and consent matrices. |
| C4 | Breakdown fixture, observed zero and matching control totals. |
| C5 | Independent Session and Branch Local fixtures. |
| C6 | Strict page and fixture-service acceptance. |
| C7 | Installed response test with ordinary request fixture. |
| C8 | Endpoint manifest and wire schemas. |
| C9 | Ordinary body negative on the attribution route. |
| C10 | Partial fixture evidence. Invalid index/version and producer privacy negatives. |
| C11 | Manifest and contract reference. |
| C12 | Daily result golden. |
| C13 | Missing-detail read fixture. |
| C14 | Present-zero read fixture. |
| C15 | Two repositories with the same Branch ref. |
| C16 | Strict manifest and row schemas exclude generic event enrichment. |
| C17 | Producer privacy canaries and allowed recorded folder. |
| C18 | Claim fixture and separate confirmed response. |
| C19 | JSON export and manifest inventory. |
| C20 | Paged request goldens, including cache lifetimes. |
| C21 | Zero-token fee request. |
| C22 | Allocation joint cell fixture with measured roles. |
| C23 | Partial fixture evidence. Request, recipient and day conservation tests. |
| C24 | Safe count and contradictory-aggregate tests. |
| C25 | 110-to-100 reconciliation fixture with both matched adjustments. |
| C26 | Exact additive numeric digest vectors. |
| C27 | Stamp-only digest vector and fixture-service reply. |
| C28 | Partial fixture evidence. Plain, gzip, split and unread extent vectors. |
| C29 | Layout and sender isolation fixtures. |
| C30 | Duplicate-only staging boundary. |
| C31 | Extent, revision and release ordering. |
| C32 | Replay and equal-order conflict fixtures. |
| C33 | Strict reply schema and fixture-service outcomes. |
| C34 | Superseded fixture and explicit offer echo. |
| C35 | Partial fixture evidence. Offer identity helper and reset/outbox fixtures. |
| C36 | Reset epoch and kept-page fence. |
| C37 | Finished result reoffer using the previous source extent. |
| C38 | Retained complete fixture-service result across reset. |
| C39 | Separate reply, error, eligibility and allocation vocabularies. |
| C40 | Invalid page ordinal, index and version fixtures. |
| C41 | Ordinary sender header and strict installed reply test. |
| C42 | Partial fixture evidence. Independent eligibility fixture, ordinary cursor contract in reference. |
| C43 | Partial fixture evidence. Synthetic original, advisor and compaction event controls. |
| C44 | Three permitted consent fixtures. |
| C45 | Off and unanswered consent negatives. |
| C46 | Eligibility lost before send control. |
| C47 | Partial fixture evidence. Additive raw-result reader and public schema fixtures. |
| C48 | 90-day retained-read boundary, deletion, catch-up and reset. |
| C49 | Partial fixture evidence. Open reason and reserved-value projections. |
| C50 | Separate reader and egress controls, public schema exclusions. |
| C51 | Sizing evidence in this record. |
| C52 | Partial fixture evidence. Measured and cached Local read fixture matrix. |
| C53 | Partial fixture evidence. Equivalent Local and Cloud priced examples. |
| C54 | Partial fixture evidence. Daily-only pending, previous snapshot retained by contract. |
| C55 | Undated usable measured request fixture. |
| C56 | Partial fixture evidence. Exact money and deterministic tie controls. |
| C57 | Request round trip for each read scope. |
| C58 | Partial fixture evidence. Legacy, engine and mixed read fixtures. |
| C59 | Missing and foreign parent pair. |
| C60 | Confirmed launch vs receipt negative. |
| C61 | Partial fixture evidence. Compressed parent, archive-only child and incomparable overlap examples. |
| C62 | Archive authority, download and downgrade matrix. |
| C63 | Fenced takeover and independent-gap fixture-service simulation. |
| C64 | Partial fixture evidence. Stopped history and authorized in-flight fixture controls. |
| C65 | Partial fixture evidence. Scoped Diagnostics fixture and strict negative canaries. |
| C66 | Own sessions and aggregate-only diagnostics fixtures. |
| C67 | Approval or conformance gate. Phase 0 review or explicit parallel-start approval pending. |
| C68 | Approval or conformance gate. Cross-track boundary owner approvals and final wiring pending. |
| C69 | Partial fixture evidence. Fixture-only suites and emitted ESM smoke. |
| C70 | Ownership record in compatibility reference. |
| C71 | Build `@repo/attribution-engine`. Run `node packages/attribution-engine/dist/cli.js emit-v1 claude <session-id> <transcript.jsonl>` and give the emitted JSON to `node packages/api/scripts/check-attribution-v1-engine.mjs <artifact-path>`. The verifier skips by name when no artifact is supplied and fails on producer allowlist violations. |
| C72 | Approval or conformance gate. Additive version; breaking-change authorization rules retained. |
| C73 | Authorized additive reader example. |

## Criteria coverage

| Source obligation ID | Criterion IDs |
| - | - |
| `C01` | C6, C8, C9 |
| `C02` | C6, C8, C9, C10, C39 |
| `C03` | C11, C12, C15, C16, C18 |
| `C04` | C2, C26, C27, C28, C29, C30, C31, C32, C33, C34, C35, C36, C37, C38 |
| `C05` | C3, C7, C41, C42, C43 |
| `C07` | C10, C24, C40, C47, C48, C50 |
| `C08` | C4, C5, C13, C14, C52, C53, C54, C55, C56, C58 |
| `C09` | C15, C18, C53, C57, C58, C59, C60 |
| `C10` | C61, C62, C63, C64 |
| `C11` | C67, C68, C69 |
| `C12` | C1, C70, C71 |
| `C13` | C3, C17, C44, C45, C46 |
| `C14` | C19, C68, C69 |
| `C15` | C25 |
| `C16` | C49, C50, C59 |
| `C17` | C27, C31, C32, C33, C34, C35 |
| `DEC173` | C4, C13, C14, C22, C23 |
| `PRD-wire-source` | C1, C70 |
| `R16` | C12, C20, C21, C22, C23, C54, C55 |
| `R17-schema` | C7, C47, C72, C73 |
| `R18-wire` | C10, C26, C47, C48, C49 |
| `R26-read` | C4, C13, C14, C52, C57, C58 |
| `R35-wire` | C61, C62, C63, C64 |
| `R39-wire` | C17, C44, C45, C50, C65 |
| `BP10` | C11, C12, C16, C20, C22, C23, C25 |
| `BP12` | C7, C39, C41, C42 |
| `BP13` | C51 |
| `BP26` | C19, C67, C68, C69 |
| `BP59` | C1, C70, C71, C72, C73 |
| `BP63` | C65, C66 |
| `BP68` | C67, C68 |
| `BP-handoff-1` | C11 |
| `BP-handoff-2` | C31, C32, C34 |
| `BP-handoff-6` | C18, C19 |
| `RV-01` | C56 |
| `RV-02` | C58 |
| `RV-06` | C54 |
| `RV-07` | C55 |
| `RV-11` | C28 |
| `RV-15` | C2, C26 |
| `RV-17` | C29, C30, C40 |
| `RV-18` | C36, C37, C38 |
| `RV-20` | C41, C43 |
| `RV-22` | C64 |
| `RV-23` | C3, C42 |
| `RV-35` | C59 |
| `RV-53` | C61 |
| `RFC-C1` | C11, C12, C15, C17, C18, C25 |
| `RFC-C2` | C20, C21, C23, C24 |
| `RFC-C3` | C2, C27, C33, C35, C39 |
| `RFC-C4` | C4, C13, C14, C22, C52, C57, C60 |
| `RFC-C5` | C3, C39, C44, C45, C46, C49 |
| `RFC-C6` | C5, C53 |
| `PRD-D44` | C1, C70, C72, C73 |
| `PRD-D47` | C47 |
| `PRD-Q5` | C31 |
| `PRD-Q76` | C17 |
| `PRD-Q77` | C44, C45 |
| `PRD-Q32` | C65, C66 |
| `PRD-O2` | C11, C16 |
| `PRD-O22` | C5, C52 |
| `PRD-O27` | C61 |
| `PRD-O30` | C63, C64 |

## Authorized dispositions

The December 4 decisions recorded in PLN-2324 control reset visibility and reoffer, disconnected Session and Branch pricing, daily-only staging, undated requests, deterministic rounding, verified mixed-source recovery, current consent and same-owner archive authority, leadership and pacing, and the 90-day unread-page window. API pricing and the separate strict endpoint preserve installed ordinary sync. Unknown allocation reasons use the generic presentation and remain recoverable. Research switches and verified branch writes from other sessions stay outside the contract.

Question 13 governs consumer work before Phase 0 approval, Question 14 governs future breaking-change approval and Question 15 governs the proposed event metadata. They remain open. Contract preparation can proceed under the December 4 approval. Daveth's December 5 ruling at approximately 4:58 PM CST advances the contracts and Desktop integration independently of the 70% accuracy gate. The gate remains relevant to the later display rollout. C71 exercises the producer allowlist with a V1 artifact emitted by the standalone M13 engine CLI. The CLI and Desktop worker use the same engine-owned V1 adapter. The research report format remains private.

## Sizing

See [sizing.md](sizing.md) for C51. It measures a synthetic fixture and carries forward the plan's representative baseline.

## Completion evidence

Fixture conformance is runnable without a product runtime. Read the test files alongside this record for the exact assertions. Actual editor and cost screen integration, the final engine result and persisted API behavior are owned by ISS-15133 and ISS-15134. Cross-track approvals and integrated validation need their own evidence.


## Validation

The V1 contract and installed-reply suites cover the shared API package. The pinned M13 suite covers the engine. The Desktop publication suite drives the engine, V1 projection, page builder and upload client together, including an installed server without the attribution endpoint. The PR test plan records the combined-tree lane results.
