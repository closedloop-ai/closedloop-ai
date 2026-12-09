import { conservesAttribution } from "./conservation.ts";
import {
  ATTRIBUTION_PROTOCOL_VERSION,
  Collection,
  EligibilityReason,
  ErrorCode,
  Outcome,
} from "./constants.ts";
import {
  AttributionPageError,
  type DecodedAttributionPage,
  decodeAttributionPage,
  verifyCompleteStage,
} from "./envelope.ts";
import { canonicalJson, inspectJson, parseExactJson } from "./exact-json.ts";
import {
  digestStampedRows,
  rowDigestManifest,
  type Sha256,
} from "./lossless-result.ts";
import { attributionResultV1 } from "./result.ts";
import {
  type AttributionReplyV1,
  acknowledgesOffer,
  compareOffers,
  type OfferIdentityV1,
  offerIdentity,
  stageIsActive,
  stageKey,
} from "./transport.ts";

type Stage = { pages: Map<number, DecodedAttributionPage>; progressAt: number };
type Incumbent = {
  offer: OfferIdentityV1;
  rowManifest: string;
  rows: ReturnType<typeof inspectJson>[];
};
type Published = Awaited<ReturnType<typeof verifyCompleteStage>>;

export class AttributionFixtureService {
  capability = true;
  generation = 0;
  private readonly sha256: Sha256;
  private readonly organizationId: string;
  private readonly senderId: string;
  private readonly sessionId: string;
  private readonly stages = new Map<string, Stage>();
  private readonly archiveGrants = new Set<string>();
  private accepted: Incumbent | undefined;
  private readonly revoked = new Set<string>();
  private readonly resets = new Set<string>();

  constructor(input: {
    sha256: Sha256;
    organizationId: string;
    senderId: string;
    sessionId: string;
  }) {
    this.sha256 = input.sha256;
    this.organizationId = input.organizationId;
    this.sessionId = input.sessionId;
    this.senderId = input.senderId;
  }

  visibleOffer(): OfferIdentityV1 | undefined {
    return this.accepted?.offer;
  }

  reset(operationId: string, revoked?: OfferIdentityV1["stamp"]): void {
    if (!this.resets.has(operationId)) {
      this.resets.add(operationId);
      this.generation += 1;
      this.stages.clear();
      if (revoked) {
        this.revoked.add(releaseKey(revoked));
      }
    }
  }

  setGrant(grant: string, permitted: boolean): void {
    if (permitted) {
      this.archiveGrants.add(grant);
    } else {
      this.archiveGrants.delete(grant);
    }
  }

  async send(bytes: Uint8Array, now: number): Promise<AttributionReplyV1> {
    if (!this.capability) {
      return failure(ErrorCode.UnsupportedProtocol);
    }
    try {
      const page = decodeAttributionPage(bytes);
      return await this.replyToPage(page, now);
    } catch (error) {
      return failure(
        error instanceof AttributionPageError
          ? error.code
          : ErrorCode.InvalidPage
      );
    }
  }

  private async replyToPage(
    page: DecodedAttributionPage,
    now: number
  ): Promise<AttributionReplyV1> {
    const { envelope } = page;
    const offer = offerIdentity.strip().parse(envelope);
    if (
      offer.senderId !== this.senderId ||
      offer.sessionId !== this.sessionId
    ) {
      return failure(ErrorCode.InvalidPage);
    }
    if (
      offer.generation !== this.generation ||
      this.revoked.has(releaseKey(offer.stamp))
    ) {
      return failure(ErrorCode.StaleGeneration, offer);
    }
    if ("grantId" in envelope && !this.archiveGrants.has(envelope.grantId)) {
      return {
        protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
        outcome: Outcome.HistoryDeferred,
        ...offer,
        retryAfterSeconds: 60,
      };
    }
    const early = await this.probe(page, offer);
    if (early) {
      return early;
    }
    return this.stagePage(page, offer, now);
  }

  private async probe(
    page: DecodedAttributionPage,
    offer: OfferIdentityV1
  ): Promise<AttributionReplyV1 | undefined> {
    const rejection = this.currentOfferReply(offer);
    if (rejection) {
      return rejection;
    }
    const accepted = this.accepted;
    if (accepted?.offer.generation !== offer.generation) {
      return undefined;
    }
    if (
      page.envelope.pageIndex === 0 &&
      accepted.offer.rowDigest === offer.rowDigest
    ) {
      const collections = page.envelope.manifest?.collections;
      if (
        page.manifest === undefined ||
        !collections ||
        canonicalJson(rowDigestManifest(page.manifest, collections)) !==
          accepted.rowManifest
      ) {
        return failure(ErrorCode.DigestMismatch, offer);
      }
      const stamp = parseExactJson(
        new TextEncoder().encode(JSON.stringify(offer.stamp))
      );
      if (
        (await digestStampedRows(stamp, offer.rowDigest, this.sha256)) ===
        offer.resultDigest
      ) {
        const late = this.currentOfferReply(offer);
        if (late) {
          return late;
        }
        if (this.accepted !== accepted) {
          return undefined;
        }
        this.accepted = { ...accepted, offer };
        return {
          protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
          outcome: Outcome.StampOnly,
          ...offer,
        };
      }
    }
    return undefined;
  }

  private currentOfferReply(
    offer: OfferIdentityV1
  ): AttributionReplyV1 | undefined {
    if (offer.generation !== this.generation) {
      return failure(ErrorCode.StaleGeneration, offer);
    }
    const accepted = this.accepted;
    if (!accepted || accepted.offer.generation !== offer.generation) {
      return undefined;
    }
    const order = compareOffers(offer, accepted.offer);
    if (order < 0) {
      return {
        protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
        outcome: Outcome.Superseded,
        ...offer,
        acceptedExtentBytes: accepted.offer.extentBytes,
        acceptedInputRevision: accepted.offer.inputRevision,
      };
    }
    if (order === 0) {
      return accepted.offer.resultDigest === offer.resultDigest
        ? {
            protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
            outcome: Outcome.Replayed,
            ...offer,
          }
        : failure(ErrorCode.EqualOrderConflict, offer);
    }
    return undefined;
  }

  private stagePage(
    page: DecodedAttributionPage,
    offer: OfferIdentityV1,
    now: number
  ): AttributionReplyV1 | Promise<AttributionReplyV1> {
    const offerStageKey = stageKey(this.organizationId, offer);
    const priorOfferStage = this.stages.get(offerStageKey);
    const stage =
      priorOfferStage && stageIsActive(priorOfferStage.progressAt, now)
        ? priorOfferStage
        : { pages: new Map(), progressAt: now };
    const index = page.envelope.pageIndex;
    const previous = stage.pages.get(index);
    if (previous && canonicalJson(previous.raw) !== canonicalJson(page.raw)) {
      return failure(ErrorCode.InvalidPage, offer);
    }
    if (!(previous || fitsStage(page, stage))) {
      return failure(ErrorCode.InvalidPage, offer);
    }
    const pages = new Map(stage.pages);
    pages.set(index, page);
    if (pages.size === page.envelope.pageCount) {
      return this.finish(pages, offer, offerStageKey);
    }
    this.stages.set(offerStageKey, {
      pages,
      progressAt: previous ? stage.progressAt : now,
    });
    if (index === 0) {
      return {
        protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
        outcome: Outcome.ContinuePaging,
        ...offer,
      };
    }
    return pending(offer, missingRanges(pages, page.envelope.pageCount));
  }

  private async finish(
    pages: Stage["pages"],
    offer: OfferIdentityV1,
    key: string
  ): Promise<AttributionReplyV1> {
    const completedStageResult = await verifyCompleteStage(
      [...pages.values()],
      this.sha256
    );
    const rows = completedStageResult.ordered.map(({ raw }) =>
      inspectJson(raw)
    );
    if (!validProducerResult(completedStageResult, rows)) {
      return failure(ErrorCode.InvalidPage, offer);
    }
    this.stages.delete(key);
    const late = this.currentOfferReply(offer);
    if (late) {
      return late;
    }
    if (
      !completedStageResult.identity.collections.includes(
        Collection.RequestPricing
      ) &&
      completedStageResult.ordered.some(
        (row) => row.collection === Collection.DailyTotals
      )
    ) {
      return pending(offer, []);
    }
    this.accepted = {
      offer,
      rowManifest: canonicalJson(
        rowDigestManifest(
          completedStageResult.manifest,
          completedStageResult.identity.collections
        )
      ),
      rows,
    };
    return {
      protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
      outcome: Outcome.Accepted,
      ...offer,
    };
  }
}

export function fixtureCanClearOutbox(
  reply: AttributionReplyV1,
  pendingOffer: OfferIdentityV1,
  generation: number
): boolean {
  return acknowledgesOffer(reply, pendingOffer, generation);
}

function releaseKey(stamp: OfferIdentityV1["stamp"]): string {
  return JSON.stringify([stamp.modelVersion, stamp.switchSet]);
}

function validProducerResult(result: Published, rows: unknown[]): boolean {
  const parsed = attributionResultV1.safeParse({
    manifest: inspectJson(result.manifest),
    rows,
  });
  return parsed.success && conservesAttribution(parsed.data);
}

function fitsStage(page: DecodedAttributionPage, stage: Stage): boolean {
  const incomingEnvelope = page.envelope;
  const first = incomingEnvelope.firstRowOrdinal;
  const end = first + page.rows.length;
  return [...stage.pages.values()].every(({ envelope, rows }) => {
    if (
      incomingEnvelope.pageCount !== envelope.pageCount ||
      incomingEnvelope.workClass !== envelope.workClass
    ) {
      return false;
    }
    const priorFirst = envelope.firstRowOrdinal;
    const indexDelta = incomingEnvelope.pageIndex - envelope.pageIndex;
    const gap =
      indexDelta > 0 ? first - (priorFirst + rows.length) : priorFirst - end;
    const missingPages = Math.abs(indexDelta) - 1;
    return missingPages === 0 ? gap === 0 : gap >= missingPages;
  });
}

function pending(
  offer: OfferIdentityV1,
  missingPageRanges: [number, number][]
): AttributionReplyV1 {
  return {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    outcome: Outcome.Pending,
    ...offer,
    missingPageRanges,
    ...(missingPageRanges.length === 0
      ? { reason: EligibilityReason.IncompleteInput }
      : {}),
  };
}

function failure(
  code: (typeof ErrorCode)[keyof typeof ErrorCode],
  offer?: OfferIdentityV1
): AttributionReplyV1 {
  return {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    outcome: Outcome.Error,
    code,
    ...offer,
    ...(code === ErrorCode.Retry ? { retryAfterSeconds: 30 } : {}),
  };
}

function missingRanges(
  pages: Stage["pages"],
  pageCount: number
): [number, number][] {
  const ranges: [number, number][] = [];
  let next = 0;
  for (const index of [...pages.keys()].sort((a, b) => a - b)) {
    if (index > next) {
      ranges.push([next, index]);
    }
    next = index + 1;
  }
  if (next < pageCount) {
    ranges.push([next, pageCount]);
  }
  return ranges;
}
