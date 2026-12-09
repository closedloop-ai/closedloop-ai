import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type { TranscriptSyncClientError } from "../src/main/transcript/desktop-transcripts-client.js";
import { isLaneWideTranscriptFailure } from "../src/main/transcript-sync/transcript-failure-classification.js";
import {
  type Cell,
  type Lane,
  type Observation,
  registerLaneConformanceGuards,
  StandardClass,
} from "./helpers/sync-classification-standard.js";
import { s3UploadError } from "./helpers/transcript-s3-upload-fixtures.js";

type S3Cell = Cell & {
  readonly rawBody?: string;
  readonly coversUnknownCode?: true;
};

const OWNER_ACCESS_DENIED =
  "ISS-8608, deliberate and permanent — earns no follow-up ticket. Appendix A's normative exception row splits only expiry/timeout vs CONTENT, and AccessDenied is neither: an expired presign and a bucket-policy denial are both conditions of the URL or the bucket, which every row shares, so neither reading is ever attributable to these bytes. The worksheet's 'genuine AccessDenied on a valid presign -> ladder' is its evidence record, not the standard.";

const OWNER_CHECKSUM =
  "ISS-8608, deliberate and permanent — earns no follow-up ticket. The worksheet lumps 'checksum mismatch' in with EntityTooLarge; on a streamed multi-MB body a mismatch is the in-transit corruption signal a re-read fixes, so it cannot be attributed to the bytes we hold. The deterministic malformed digest HEADER is a different failure and is not carried as ITEM either (see the module docstring).";

const S3_PUT_CELLS: readonly S3Cell[] = [
  {
    status: 403,
    code: "ExpiredToken",
    label: "403 ExpiredToken (a slow upload outlived its presign)",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: "SignatureDoesNotMatch",
    label: "403 SignatureDoesNotMatch",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: "RequestTimeTooSkewed",
    label: "403 RequestTimeTooSkewed",
    standard: StandardClass.Environmental,
  },
  {
    status: 403,
    code: "InvalidAccessKeyId",
    label: "403 InvalidAccessKeyId",
    standard: StandardClass.Environmental,
  },
  {
    status: 400,
    code: "RequestTimeout",
    label: "400 RequestTimeout (socket stalled)",
    standard: StandardClass.Environmental,
  },
  {
    status: 400,
    code: "IncompleteBody",
    label: "400 IncompleteBody (socket stalled mid-part)",
    standard: StandardClass.Environmental,
  },
  {
    status: 400,
    code: "EntityTooLarge",
    label: "400 EntityTooLarge (an object S3 will never accept)",
    standard: StandardClass.Item,
  },
  {
    status: 400,
    code: "KeyTooLongError",
    label: "400 KeyTooLongError (a key the desktop composed)",
    standard: StandardClass.Item,
  },
  {
    status: 403,
    code: "AccessDenied",
    label: "403 AccessDenied (worksheet: ladder)",
    standard: StandardClass.Item,
    divergence: {
      observed: StandardClass.Environmental,
      owner: OWNER_ACCESS_DENIED,
    },
  },
  {
    status: 400,
    code: "BadDigest",
    label: "400 BadDigest (worksheet: checksum mismatch -> ladder)",
    standard: StandardClass.Item,
    divergence: {
      observed: StandardClass.Environmental,
      owner: OWNER_CHECKSUM,
    },
  },
  {
    status: 400,
    code: "XAmzContentSHA256Mismatch",
    label:
      "400 XAmzContentSHA256Mismatch (worksheet: checksum mismatch -> ladder)",
    standard: StandardClass.Item,
    divergence: {
      observed: StandardClass.Environmental,
      owner: OWNER_CHECKSUM,
    },
  },
  {
    status: 503,
    code: "SlowDown",
    label: "503 SlowDown (throttle)",
    standard: StandardClass.Environmental,
  },
  {
    status: 404,
    code: "NoSuchUpload",
    label: "404 NoSuchUpload (re-plan path)",
    standard: StandardClass.Environmental,
  },
  {
    status: 409,
    code: "RequestTimeout",
    label:
      "409 carrying an environmental code (STATUS GATE: the refinement is scoped to 400/403)",
    standard: StandardClass.Item,
  },
  {
    status: 413,
    code: "RequestTimeout",
    label: "413 carrying an environmental code (STATUS GATE)",
    standard: StandardClass.Item,
  },
  {
    status: 400,
    code: "SomeFutureS3Code",
    label: "400 with a code no build here declares",
    standard: StandardClass.Environmental,
    coversUnknownCode: true,
  },
  {
    status: 403,
    code: "SomeFutureS3Code",
    label: "403 with a code no build here declares",
    standard: StandardClass.Environmental,
    coversUnknownCode: true,
  },
  {
    status: 400,
    label: "400 with a body that is not XML at all",
    standard: StandardClass.Environmental,
    rawBody: "not xml at all",
    coversUnknownCode: true,
  },
  {
    status: 400,
    label: "400 with an empty body",
    standard: StandardClass.Environmental,
    rawBody: "",
    coversUnknownCode: true,
  },
  {
    status: 400,
    label:
      "400 whose known ITEM code sits in a TRUNCATED envelope (ENVELOPE GATE)",
    standard: StandardClass.Environmental,
    rawBody: "<Error><Code>EntityTooLarge</Code>",
    coversUnknownCode: true,
  },
  {
    status: 400,
    label:
      "400 whose known ITEM code has no <Error> envelope at all (ENVELOPE GATE)",
    standard: StandardClass.Environmental,
    rawBody: "<Code>EntityTooLarge</Code>",
    coversUnknownCode: true,
  },
  {
    status: 418,
    label: "unrecognized status",
    standard: StandardClass.Environmental,
    rawBody: "",
    coversUnknownDefault: true,
  },
];

function s3ErrorBody(cell: S3Cell): string {
  if (cell.rawBody !== undefined) {
    return cell.rawBody;
  }
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${cell.code}</Code><Message>rejected</Message><RequestId>req-1</RequestId></Error>`;
}

async function observeS3PutLane(cell: S3Cell): Promise<Observation> {
  let thrown: TranscriptSyncClientError;
  try {
    thrown = await s3UploadError({
      status: cell.status,
      body: s3ErrorBody(cell),
    });
  } catch (error) {
    return {
      class: StandardClass.Environmental,
      defect: `the upload path did not reach a typed rejection: ${String(error)}`,
    };
  }
  if (thrown.s3Upload !== true) {
    return {
      class: StandardClass.Item,
      defect:
        "the client dropped the upload-arm marker, so no lane could tell this from a control-plane rejection",
    };
  }
  const laneWide = isLaneWideTranscriptFailure(thrown);
  return {
    class: laneWide ? StandardClass.Environmental : StandardClass.Item,
    defect: null,
  };
}

const LANES: readonly Lane<S3Cell>[] = [
  {
    name: "transcript S3 presigned PUT",
    cells: S3_PUT_CELLS,
    observe: observeS3PutLane,
  },
];

describe("PRD-699 Appendix A conformance — S3 presigned PUT", () => {
  registerLaneConformanceGuards(LANES);

  test("an unmapped or unreadable CODE at a refinable status takes the hardwired default", async () => {
    const cells = S3_PUT_CELLS.filter(
      (cell) => cell.coversUnknownCode === true
    );
    assert.ok(
      cells.length > 0,
      "the code-keyed default is unproven without at least one unmapped-code cell"
    );
    for (const cell of cells) {
      const observed = await observeS3PutLane(cell);
      assert.equal(observed.defect, null, cell.label);
      assert.equal(
        observed.class,
        StandardClass.Environmental,
        `${cell.label}: a code this build has never seen must never be guessed as the item's fault`
      );
    }
  });

  test("the ITEM side is what the refinement adds, and it is small on purpose", async () => {
    const itemLabels: string[] = [];
    for (const cell of S3_PUT_CELLS) {
      const observed = await observeS3PutLane(cell);
      if (observed.class === StandardClass.Item) {
        itemLabels.push(cell.label);
      }
    }
    assert.deepEqual(
      itemLabels.sort(),
      [
        "400 EntityTooLarge (an object S3 will never accept)",
        "400 KeyTooLongError (a key the desktop composed)",
        "409 carrying an environmental code (STATUS GATE: the refinement is scoped to 400/403)",
        "413 carrying an environmental code (STATUS GATE)",
      ].sort(),
      "exactly two content codes plus the two gate rows may keep the ladder; anything else is a widening nobody recorded"
    );
  });
});
