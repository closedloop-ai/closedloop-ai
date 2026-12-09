"use client";

import { formatUtcDateTime } from "@repo/app/shared/lib/date-utils";
import { formatCost } from "@repo/app/shared/lib/format-utils";
import { MetadataSection } from "@repo/design-system/components/ui/metadata-panel";
import type { ReactNode } from "react";
import {
  type RecognitionEvidence,
  type ReportData,
  resolveAccount,
  treatmentLabels,
} from "./report-model";

export function ProjectRecognitionEvidence({
  records,
  renderArtifact,
}: {
  records: RecognitionEvidence[];
  renderArtifact: (id: string) => ReactNode;
}) {
  if (records.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        Recognition evidence unavailable. No capitalization window has been
        inferred.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {records.map((record) => (
        <div className="space-y-4" key={record.id}>
          <div className="space-y-1">
            <h3 className="font-medium text-sm">
              Project-stage recognition evidence
            </h3>
            <p className="text-muted-foreground text-xs">
              {record.id} · {record.policyBasis} · Company policy effective{" "}
              {record.policyEffectiveFrom}
            </p>
          </div>
          <dl className="space-y-3">
            <EvidenceFact label="Component" value={record.component} />
            <EvidenceFact
              label="Intended function"
              value={record.intendedFunction}
            />
            <EvidenceFact
              label="Internal-use scope basis"
              value={record.scopeBasis}
            />
          </dl>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <EvidenceFact
              label="Preliminary project stage complete"
              value={record.preliminaryCompletedAt}
            />
            <EvidenceFact
              label="Management authorized"
              value={record.managementAuthorizedAt}
            />
            <EvidenceFact
              label="Funding committed"
              value={record.fundingCommittedAt}
            />
            <EvidenceFact
              label="Probable completion assessed"
              value={record.probableCompletionAssessedAt}
            />
            <EvidenceFact
              label="Completion and intended use probable"
              value={probabilityLabel(record.probableCompletion)}
            />
            <EvidenceFact
              label="Performance requirements established"
              value={record.performanceRequirementsAt}
            />
            <EvidenceFact
              label="Application development began"
              value={record.applicationDevelopmentStartedAt}
            />
            <EvidenceFact
              label="Recorded capitalization start"
              value={record.capitalizationStartAt}
            />
            <EvidenceFact
              label="Substantial testing complete"
              value={record.substantialTestingCompletedAt}
            />
            <EvidenceFact
              label="Ready for intended use"
              value={record.readyForUseAt}
            />
            <EvidenceFact
              label="Recorded capitalization end"
              value={record.capitalizationEndAt}
            />
            <EvidenceFact label="Finance approver" value={record.approvedBy} />
            <EvidenceFact
              label="Recognition record approved"
              value={record.approvedAt}
            />
          </dl>
          <p className="text-muted-foreground text-xs">
            This is finance's recorded project window. Preliminary-stage
            completion, authorization and committed funding, probable completion
            and intended use are supported separately. Capitalization ceases no
            later than substantial completion and readiness for intended use,
            including completion of substantial testing. Activity labels and
            token counts do not establish recognition.
          </p>
          <div className="flex flex-wrap gap-2">
            {record.artifactIds.map((id) => (
              <span key={id}>{renderArtifact(id)}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TurnAccountingEvidence({
  data,
  turnId,
  renderArtifact,
}: {
  data: ReportData;
  turnId: string;
  renderArtifact: (id: string) => ReactNode;
}) {
  const classification = data.activityClassifications.find(
    (record) => record.turnId === turnId
  );
  const attribution = data.costAttributions.find(
    (record) => record.turnId === turnId
  );
  const review = data.financeReviews.find((record) => record.turnId === turnId);
  const recognition = data.recognitionEvidence.filter(
    (record) => record.id === review?.recognitionEvidenceId
  );
  return (
    <div className="space-y-6">
      <MetadataSection>
        <h3 className="font-medium text-sm">Activity classification record</h3>
        {classification ? (
          <dl className="grid grid-cols-2 gap-3">
            <EvidenceFact label="Classification ID" value={classification.id} />
            <EvidenceFact
              label="Classified by"
              value={classification.classifiedBy}
            />
            <EvidenceFact
              label="Classified on"
              value={classification.classifiedAt}
            />
            <EvidenceFact
              label="Activity / code"
              value={`${classification.phase} / ${classification.activityCode}`}
            />
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">
            Not connected. No classification record has been inferred.
          </p>
        )}
      </MetadataSection>
      <MetadataSection separator>
        <h3 className="font-medium text-sm">Cost attribution record</h3>
        {attribution ? (
          <>
            <dl className="grid grid-cols-2 gap-3">
              <EvidenceFact label="Attribution ID" value={attribution.id} />
              <EvidenceFact
                label="Attributed by"
                value={attribution.attributedBy}
              />
              <EvidenceFact
                label="Attributed on"
                value={attribution.attributedAt}
              />
              <EvidenceFact
                label="Cost incurred at"
                value={attribution.incurredAt}
              />
              <EvidenceFact
                label="Direct cost"
                value={formatCost(attribution.costCents / 100)}
              />
              <EvidenceFact
                label="Vendor billing record"
                value={attribution.billingId}
              />
              <EvidenceFact
                label="Arrangement"
                value={attribution.arrangement}
              />
              <EvidenceFact label="Project ID" value={attribution.projectId} />
            </dl>
            <p className="text-sm">{attribution.method}</p>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Not connected. Direct project cost attribution has not been
            recorded.
          </p>
        )}
      </MetadataSection>
      <MetadataSection separator>
        <h3 className="font-medium text-sm">Finance treatment review</h3>
        {review ? (
          <>
            <dl className="grid grid-cols-2 gap-3">
              <EvidenceFact label="Review ID" value={review.id} />
              <EvidenceFact
                label="Finance reviewer"
                value={review.reviewedBy}
              />
              <EvidenceFact label="Reviewed on" value={review.reviewedAt} />
              <EvidenceFact
                label="Recorded treatment"
                value={treatmentLabels[review.treatment]}
              />
              <EvidenceFact
                label="Linked classification"
                value={review.classificationId}
              />
              <EvidenceFact
                label="Linked cost attribution"
                value={review.costAttributionId}
              />
              <EvidenceFact
                label="Linked recognition evidence"
                value={review.recognitionEvidenceId}
              />
            </dl>
            <p className="text-sm">{review.rationale}</p>
            <div className="flex flex-wrap gap-2">
              {review.artifactIds.map((id) => (
                <span key={id}>{renderArtifact(id)}</span>
              ))}
            </div>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            Not connected. No finance treatment decision has been inferred.
          </p>
        )}
      </MetadataSection>
      <MetadataSection separator>
        <ProjectRecognitionEvidence
          records={recognition}
          renderArtifact={renderArtifact}
        />
      </MetadataSection>
      <MetadataSection separator>
        <h3 className="font-medium text-sm">Account mappings</h3>
        {accountMapping(data, turnId)}
      </MetadataSection>
    </div>
  );
}

function EvidenceFact({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-1 break-words text-sm tabular-nums">
        {value === null ? "Not evidenced" : dateValue(value)}
      </dd>
    </div>
  );
}
function probabilityLabel(value: boolean | null): string {
  if (value === null) {
    return "Not evidenced";
  }
  return value ? "Yes, recorded assessment" : "No, recorded assessment";
}

function dateValue(value: string): string {
  if (datePattern.test(value)) {
    return formatUtcDateTime(value);
  }
  return value;
}
function accountMapping(data: ReportData, turnId: string): ReactNode {
  const turn = data.activities.find((activity) => activity.turnId === turnId);
  const mapping = turn ? resolveAccount(data, turn) : undefined;
  if (!mapping) {
    return (
      <p className="text-muted-foreground text-sm">
        Not connected. No accounting code has been assigned.
      </p>
    );
  }
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      <EvidenceFact
        label="GL account"
        value={`${mapping.accountCode} · ${mapping.accountName}`}
      />
      <EvidenceFact label="Mapping version" value={mapping.version} />
      <EvidenceFact
        label="Effective from"
        value={formatUtcDateTime(mapping.effectiveFrom)}
      />
      <EvidenceFact
        label="Effective through"
        value={
          mapping.effectiveTo
            ? formatUtcDateTime(mapping.effectiveTo)
            : "Current"
        }
      />
    </dl>
  );
}
const datePattern = /^\d{4}-\d{2}-\d{2}(?:T|$)/;
