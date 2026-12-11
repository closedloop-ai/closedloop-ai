"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { DatePickerPopover } from "@repo/design-system/components/ui/date-picker-popover";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/design-system/components/ui/popover";
import { cn } from "@repo/design-system/lib/utils";
import { CalendarIcon, LockIcon, PencilIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  ArtifactDetailSection,
  DetailTable,
  DetailTableRow,
  DetailTagsEditor,
  InlineFieldTextEditor,
  OwnerEditor,
  useDetailsEditIndicator,
} from "../components/artifact-detail-sections";
import { LinkedArtifactGroupsTable } from "../components/artifact-linked-artifacts-table";
import {
  DETAILS_SECTION_TITLES,
  type DetailsConfig,
  type DetailsField,
  type DetailsFieldValue,
  type DetailsPriorityEditor,
  DetailsReadOnlyKind,
  type DetailsReadOnlyReason,
  type DetailsRowValue,
  DetailsSectionId,
  isDetailsValueEmpty,
} from "./details-design-model";
import { DETAILS_EMPTY_VALUE, FieldValue } from "./details-field-value";

export function DetailsSections({
  config,
  priorityEditor,
}: {
  config: DetailsConfig;
  priorityEditor: DetailsPriorityEditor;
}) {
  const [accepted, setAccepted] = useState<
    Readonly<Record<string, DetailsFieldValue>>
  >({});
  const rows = (fields: readonly DetailsField[]) =>
    fields.map((field) => (
      <DetailsRow
        errorLabel={config.saveErrorLabel}
        field={field}
        key={field.id}
        onAccepted={(next) =>
          setAccepted((current) => ({ ...current, [field.id]: next }))
        }
        priorityEditor={priorityEditor}
        readOnlyName={config.readOnlyName}
        value={accepted[field.id] ?? field.value}
      />
    ));
  const core = config.core.filter(isDetailsFieldDrawn);
  const customFields = config.customFields.filter(isDetailsFieldDrawn);
  const linkRows = config.linkRows.filter(isDetailsFieldDrawn);
  const linked = config.linked.filter((group) => group.rows.length > 0);
  const hasLinks =
    linkRows.length > 0 ||
    linked.length > 0 ||
    Boolean(config.linkedUnavailable);

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-5 pb-10">
      <div data-details-section={DetailsSectionId.Core}>
        <DetailTable>{rows(core)}</DetailTable>
      </div>
      {customFields.length > 0 ? (
        <div data-details-section={DetailsSectionId.CustomFields}>
          <ArtifactDetailSection
            title={DETAILS_SECTION_TITLES[DetailsSectionId.CustomFields]}
          >
            <DetailTable>{rows(customFields)}</DetailTable>
          </ArtifactDetailSection>
        </div>
      ) : null}
      {hasLinks ? (
        <div data-details-section={DetailsSectionId.Links}>
          <ArtifactDetailSection
            title={DETAILS_SECTION_TITLES[DetailsSectionId.Links]}
          >
            {linkRows.length > 0 ? (
              <DetailTable>{rows(linkRows)}</DetailTable>
            ) : null}
            {config.linkedUnavailable ? (
              <p className="px-4 py-3 text-muted-foreground text-sm">
                {config.linkedUnavailable}
              </p>
            ) : null}
            {!config.linkedUnavailable && linked.length > 0 ? (
              <LinkedArtifactGroupsTable groups={linked} />
            ) : null}
          </ArtifactDetailSection>
        </div>
      ) : null}
    </div>
  );
}

export function isDetailsFieldDrawn(field: DetailsField): boolean {
  if (field.edit.mode !== "read-only") {
    return true;
  }
  if (field.value.kind === "self-saving") {
    return !field.value.empty;
  }
  if (field.edit.reason?.kind !== DetailsReadOnlyKind.NotEditable) {
    return true;
  }
  return !isDetailsValueEmpty(field.value);
}

export type DetailsRowProps = {
  errorLabel: string;
  field: DetailsField;
  readOnlyName: DetailsConfig["readOnlyName"];
  onAccepted: (next: DetailsFieldValue) => void;
  priorityEditor: DetailsPriorityEditor;
  value: DetailsRowValue;
};

function DetailsRow(props: DetailsRowProps) {
  return <UngatedRow {...props} />;
}

export function useDetailsRowLabel(field: Pick<DetailsField, "label">) {
  return field.label;
}

function UngatedRow(props: DetailsRowProps) {
  const { field, readOnlyName } = props;
  const label = useDetailsRowLabel(field);
  const reasonId = useId();
  const reason = detailsReadOnlyWording(field);
  return (
    <DetailTableRow
      label={label}
      value={
        <div
          aria-describedby={reason ? reasonId : undefined}
          className="group/value flex min-w-0 items-center gap-1"
          data-details-field={field.id}
        >
          <DetailsFieldCell {...props} />
          {reason ? (
            <>
              <span className="sr-only" id={reasonId}>
                {reason.text}
              </span>
              <ReadOnlyLock
                name={readOnlyName(label, reason.text)}
                reason={reason}
              />
            </>
          ) : null}
        </div>
      }
    />
  );
}

export function DetailsFieldCell(props: DetailsRowProps) {
  const { field, value } = props;
  if (value.kind !== "self-saving") {
    return <SavingFieldCell {...props} value={value} />;
  }
  return field.edit.mode === "self-saving" ? (
    <span className={cn("min-w-0", value.fill && "flex-1")}>
      {value.render(true)}
    </span>
  ) : (
    <FieldValue value={value} />
  );
}

function SavingFieldCell({
  errorLabel,
  field,
  onAccepted,
  priorityEditor,
  value,
}: DetailsRowProps & { value: DetailsFieldValue }) {
  const [failed, setFailed] = useState(false);
  const writes = useRef({ confirmed: 0, latest: 0, pending: 0 });
  const confirmedValue = useRef(value);
  const indicator = useDetailsEditIndicator();
  if (field.edit.mode !== "editable") {
    return <FieldValue value={value} />;
  }
  const { onSave } = field.edit;
  const save = async (next: DetailsFieldValue) => {
    setFailed(false);
    await onSave(next);
    onAccepted(next);
  };
  const saveOrSay = (next: DetailsFieldValue) =>
    save(next).catch((error: unknown) => {
      setFailed(true);
      throw error;
    });
  const saveOptimistically = (next: DetailsFieldValue) => {
    const track = writes.current;
    if (track.pending === 0) {
      confirmedValue.current = value;
    }
    track.latest += 1;
    track.pending += 1;
    const write = track.latest;
    setFailed(false);
    onAccepted(next);
    onSave(next).then(
      () => {
        track.pending -= 1;
        if (write > track.confirmed) {
          track.confirmed = write;
          confirmedValue.current = next;
        }
      },
      () => {
        track.pending -= 1;
        if (write === track.latest) {
          onAccepted(confirmedValue.current);
          setFailed(true);
        }
      }
    );
  };
  const failure = failed ? (
    <span className="text-destructive text-xs" role="alert">
      {errorLabel}
    </span>
  ) : null;

  switch (value.kind) {
    case "priority":
      return (
        <>
          <EditablePriority
            Editor={priorityEditor}
            onSave={saveOrSay}
            value={value}
          />
          {failure}
        </>
      );
    case "status":
      return value.allowedTargets ? (
        <>
          <EditableStatus
            label={field.label}
            onSave={saveOrSay}
            value={value}
          />
          {failure}
        </>
      ) : (
        <FieldValue value={value} />
      );
    case "text":
      return (
        <InlineFieldTextEditor
          emptyLabel={DETAILS_EMPTY_VALUE}
          errorLabel={errorLabel}
          label={field.label}
          monospace={value.mono}
          onChange={(next) => save({ ...value, text: next })}
          value={value.text}
        />
      );
    case "person":
      return (
        <>
          <OwnerEditor
            label={field.label.toLowerCase()}
            onChange={(name) => saveOptimistically({ ...value, name })}
            people={value.choices}
            value={value.name}
          />
          {failure}
        </>
      );
    case "tags":
      return (
        <>
          <DetailTagsEditor
            emptyLabel={
              <span className="text-muted-foreground">
                {DETAILS_EMPTY_VALUE}
              </span>
            }
            onChange={(tags) => saveOptimistically({ ...value, tags })}
            tags={value.tags}
          />
          {failure}
        </>
      );
    case "date":
      return (
        <>
          <DatePickerPopover
            onSelect={(date) =>
              saveOptimistically({
                ...value,
                date: date ? isoDay(date) : null,
              })
            }
            trigger={
              <button
                aria-label={`Edit ${field.label.toLowerCase()}`}
                className="group flex items-center gap-2 rounded-md px-1 py-1 text-left text-sm hover:bg-muted/60"
                type="button"
              >
                <CalendarIcon className="size-4 text-muted-foreground" />
                <span className={cn(!value.date && "text-muted-foreground")}>
                  {value.date ?? DETAILS_EMPTY_VALUE}
                </span>
                {indicator.pencil ? (
                  <PencilIcon className="size-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                ) : null}
              </button>
            }
            value={value.date ? new Date(`${value.date}T00:00:00`) : null}
          />
          {failure}
        </>
      );
    default:
      return <FieldValue value={value} />;
  }
}

function isoDay(date: Date) {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

type PriorityValue = Extract<DetailsFieldValue, { kind: "priority" }>;
type StatusValue = Extract<DetailsFieldValue, { kind: "status" }>;

function EditablePriority({
  Editor,
  onSave,
  value,
}: {
  Editor: DetailsPriorityEditor;
  onSave: (next: DetailsFieldValue) => Promise<void>;
  value: PriorityValue;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Editor
      mutationActivity={saving}
      onSelect={async (next) => {
        setSaving(true);
        try {
          await onSave({ ...value, priority: next });
        } catch {
        } finally {
          setSaving(false);
        }
      }}
      priority={value.priority}
      support={value.support}
    />
  );
}

function EditableStatus({
  label,
  onSave,
  value,
}: {
  label: string;
  onSave: (next: DetailsFieldValue) => Promise<void>;
  value: StatusValue;
}) {
  return (
    <ArtifactStatus
      ariaLabel={label}
      capability={{
        allowedTargets: value.allowedTargets ?? [],
        editable: true,
      }}
      onCommit={(commit) => {
        onSave({
          ...value,
          view: artifactStatusView(
            value.view.artifactId,
            value.view.vocabulary,
            commit.to
          ),
        }).catch(() => {});
      }}
      surface={ArtifactStatusEditSurface.Detail}
      variant={ArtifactStatusVariant.Editor}
      view={value.view}
    />
  );
}

export type DetailsReadOnlyWording = Extract<
  DetailsReadOnlyReason,
  { text: string }
>;

export function detailsReadOnlyWording(
  field: DetailsField
): DetailsReadOnlyWording | null {
  if (field.edit.mode !== "read-only" || field.edit.reason === undefined) {
    return null;
  }
  const { reason } = field.edit;
  return reason.text === undefined ? null : { ...reason, text: reason.text };
}

function ReadOnlyLock({
  name,
  reason,
}: {
  name: string;
  reason: DetailsReadOnlyWording;
}) {
  const situational = reason.kind !== DetailsReadOnlyKind.NotEditable;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={name}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/value:opacity-100 aria-expanded:opacity-100 [@media(pointer:coarse)]:opacity-60"
          tabIndex={situational ? undefined : -1}
          type="button"
        >
          <LockIcon aria-hidden="true" className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-xs p-2 text-xs">
        {reason.text}
      </PopoverContent>
    </Popover>
  );
}
