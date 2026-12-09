"use client";

import { ConfirmationDialog } from "@repo/app/shared/components/confirmation-dialog";
import { capitalize } from "@repo/app/shared/lib/capitalize";
import type { MutationToastOptions } from "@repo/app/shared/query/query-client";
import { Button } from "@repo/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { cn } from "@repo/design-system/lib/utils";
import { RichTextEditor, type TiptapEditor } from "@repo/rich-text";
import { RichTextToolbar } from "@repo/rich-text/rich-text-toolbar";
import {
  ChevronRightIcon,
  ExpandIcon,
  LoaderIcon,
  PaperclipIcon,
  ShrinkIcon,
  XIcon,
} from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  type ArtifactCreationFieldValues,
  type ArtifactCreationSchema,
  CreationFieldPlacement,
  type CreationFieldValue,
  missingRequiredCreationFields,
} from "./artifact-creation-schema";
import { CreateMoreSwitch, CreationField } from "./creation-controls";
import {
  type CreateFailureAccount,
  CreationFailureAlert,
} from "./creation-failure";
import { CreationOverflowFields } from "./creation-overflow-fields";
import { useCreationDraftDirty } from "./use-creation-draft-dirty";

export const SUPPRESS_CREATION_ERROR_TOAST: MutationToastOptions = {
  suppressDefaultErrorToast: true,
};

const RETRY_SUBMIT_LABEL = "Try again";

const DISCARD_DESCRIPTION = "What you entered will be lost.";
const DISCARD_KEEP_LABEL = "Keep editing";
const DISCARD_LABEL = "Discard";

export type ArtifactCreationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schema: ArtifactCreationSchema;
  values: ArtifactCreationFieldValues;
  onValueChange?: (fieldId: string, value: CreationFieldValue) => void;
  title: string;
  onTitleChange: (title: string) => void;
  body: string;
  onBodyChange: (body: string) => void;
  onSubmit: () => void;
  identity?: ReactNode;
  headerActions?: ReactNode;
  attachments?: {
    names: readonly string[];
    onChange: (names: string[]) => void;
  };
  createMore?: {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
  };
  canSubmit?: boolean;
  submitting?: boolean;
  submitLabel?: string;
  failure?: CreateFailureAccount | null;
  confirmDiscard?: boolean;
  dirtyValues?: ArtifactCreationFieldValues;
  resetDirtyBaselineVersion?: number;
  onReset?: () => void;
  defaultExpanded?: boolean;
};

export function ArtifactCreationDialog({
  attachments,
  body,
  canSubmit = true,
  createMore,
  confirmDiscard = false,
  defaultExpanded = false,
  dirtyValues,
  failure,
  headerActions,
  identity,
  onBodyChange,
  onOpenChange,
  onReset,
  onSubmit,
  onTitleChange,
  onValueChange = ignoreValueChange,
  open,
  resetDirtyBaselineVersion = 0,
  schema,
  submitLabel,
  submitting = false,
  title,
  values,
}: Readonly<ArtifactCreationDialogProps>) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  // ISS-14493 IL-7: required fields stay neutral until a submit is attempted,
  // per draft: a Create more reset bumps the version and starts neutral again.
  const [attemptedVersion, setAttemptedVersion] = useState<number | null>(null);
  const submitAttempted = attemptedVersion === resetDirtyBaselineVersion;
  const titleRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const failureId = useId();
  const attachmentRef = useRef<HTMLInputElement>(null);
  const noun = schema.noun;
  const missing = missingRequiredCreationFields(schema, values);
  const submittable =
    canSubmit && !submitting && title.trim() !== "" && missing.length === 0;
  const dirty = useCreationDraftDirty({
    attachments: attachments?.names,
    body,
    fields: dirtyValues ?? values,
    open,
    resetVersion: resetDirtyBaselineVersion,
    title,
  });
  const byPlacement = (placement: CreationFieldPlacement) =>
    schema.fields.filter((field) => field.placement === placement);
  const headerFields = byPlacement(CreationFieldPlacement.Header);
  const propertyFields = byPlacement(CreationFieldPlacement.Property);
  const overflowFields = byPlacement(CreationFieldPlacement.Overflow);

  useEffect(() => {
    if (!open) {
      setExpanded(defaultExpanded);
      setAttemptedVersion(null);
    }
  }, [defaultExpanded, open]);

  const close = () => {
    onReset?.();
    onOpenChange(false);
  };

  const requestClose = () => {
    if (submitting) {
      return;
    }
    if (confirmDiscard && dirty) {
      setConfirmingDiscard(true);
      return;
    }
    close();
  };

  const submit = () => {
    if (submittable) {
      onSubmit();
      return;
    }
    setAttemptedVersion(resetDirtyBaselineVersion);
  };

  const submitFromBody = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <>
      <Dialog
        onOpenChange={(nextOpen) => {
          if (nextOpen) {
            onOpenChange(true);
          } else {
            requestClose();
          }
        }}
        open={open}
      >
        <DialogContent
          className={cn(
            "flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 transition-[width,height,max-width] duration-200",
            "max-sm:h-[calc(100dvh-1rem)] max-sm:max-h-[calc(100dvh-1rem)] max-sm:w-[calc(100vw-1rem)]",
            expanded
              ? "h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] sm:max-w-[calc(100vw-2rem)]"
              : "sm:min-h-[520px] sm:max-w-4xl"
          )}
          onCloseAutoFocus={(event) => {
            const target = restoreFocusRef.current;
            restoreFocusRef.current = null;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const active = titleRef.current?.ownerDocument.activeElement;
            restoreFocusRef.current =
              active instanceof HTMLElement ? active : null;
            titleRef.current?.focus();
          }}
          showCloseButton={false}
        >
          <DialogTitle className="sr-only">Create {noun}</DialogTitle>
          <DialogDescription className="sr-only">
            {schema.description}
          </DialogDescription>

          <header className="flex h-14 shrink-0 items-center gap-2 px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2 font-medium text-sm">
              {identity}
              {headerFields.map((field, index) => (
                <Fragment key={field.id}>
                  {index > 0 || identity ? (
                    <ChevronRightIcon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  ) : null}
                  <CreationField
                    className="min-w-0 shrink"
                    field={field}
                    onValueChange={onValueChange}
                    showMissing={submitAttempted}
                    value={values[field.id]}
                  />
                </Fragment>
              ))}
            </div>
            {headerActions}
            <Button
              aria-label={expanded ? "Collapse creator" : "Expand creator"}
              className="max-sm:hidden"
              onClick={() => setExpanded((current) => !current)}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              {expanded ? <ShrinkIcon /> : <ExpandIcon />}
            </Button>
            <Button
              aria-label="Close creator"
              disabled={submitting}
              onClick={requestClose}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <XIcon />
            </Button>
          </header>

          <div
            className={cn(
              "min-h-0 flex-1 px-6 pt-3 pb-4 sm:px-8",
              expanded ? "flex flex-col overflow-hidden" : "overflow-y-auto"
            )}
          >
            {failure ? (
              <div className="mb-4">
                <CreationFailureAlert failure={failure} id={failureId} />
              </div>
            ) : null}
            <input
              aria-describedby={failure ? failureId : undefined}
              aria-label={`${capitalize(noun)} title`}
              className="w-full bg-transparent font-semibold text-2xl outline-none placeholder:text-muted-foreground/60"
              onChange={(event) => onTitleChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  submit();
                }
              }}
              placeholder={`${capitalize(noun)} title`}
              readOnly={submitting}
              ref={titleRef}
              value={title}
            />
            <CreationDescription
              body={body}
              expanded={expanded}
              noun={noun}
              onBodyChange={onBodyChange}
              onKeyDown={submitFromBody}
              readOnly={submitting}
            />
            {attachments && attachments.names.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {attachments.names.map((name) => (
                  <span
                    className="rounded-md border bg-muted/40 px-2 py-1 text-xs"
                    key={name}
                  >
                    {name}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <footer className="shrink-0 px-5 pb-5 sm:px-8">
            <div className="flex flex-wrap items-center gap-2">
              {propertyFields.map((field) => (
                <CreationField
                  field={field}
                  key={field.id}
                  onValueChange={onValueChange}
                  showMissing={submitAttempted}
                  value={values[field.id]}
                />
              ))}
              {overflowFields.length > 0 ? (
                <CreationOverflowFields
                  fields={overflowFields}
                  onValueChange={onValueChange}
                  showMissing={submitAttempted}
                  values={values}
                />
              ) : null}
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              {attachments ? (
                <>
                  <input
                    className="hidden"
                    multiple
                    onChange={(event) =>
                      attachments.onChange(
                        Array.from(event.target.files ?? []).map(
                          (file) => file.name
                        )
                      )
                    }
                    ref={attachmentRef}
                    type="file"
                  />
                  <Button
                    aria-label="Attach files"
                    className="rounded-md"
                    onClick={() => attachmentRef.current?.click()}
                    size="icon"
                    type="button"
                    variant="outline"
                  >
                    <PaperclipIcon />
                  </Button>
                </>
              ) : null}
              <div className="ml-auto flex items-center gap-2">
                {createMore ? (
                  <CreateMoreSwitch
                    checked={createMore.checked}
                    onCheckedChange={createMore.onCheckedChange}
                  />
                ) : null}
                {/* ISS-14493 IL-7, Daveth Oakhurst 2026-11-24 ("option 2"): a
                    click on the held Create is a submit attempt that marks the
                    missing required fields, so it is held with `aria-disabled`
                    rather than `disabled`; only an in-flight create disables it. */}
                <Button
                  aria-disabled={!submittable}
                  className="aria-disabled:opacity-50"
                  disabled={submitting}
                  onClick={submit}
                  type="button"
                >
                  {submitting ? (
                    <>
                      <LoaderIcon className="size-4 animate-spin" />
                      Creating...
                    </>
                  ) : (
                    (submitLabel ??
                    (failure ? RETRY_SUBMIT_LABEL : `Create ${noun}`))
                  )}
                </Button>
              </div>
            </div>
          </footer>
        </DialogContent>
      </Dialog>
      {confirmDiscard ? (
        <ConfirmationDialog
          cancelLabel={DISCARD_KEEP_LABEL}
          confirmLabel={DISCARD_LABEL}
          description={DISCARD_DESCRIPTION}
          onConfirm={() => {
            setConfirmingDiscard(false);
            close();
          }}
          onOpenChange={setConfirmingDiscard}
          open={confirmingDiscard}
          title={`Discard this ${noun}?`}
          variant="destructive"
        />
      ) : null}
    </>
  );
}

function ignoreValueChange(): void {}

function CreationDescription({
  body,
  expanded,
  noun,
  onBodyChange,
  onKeyDown,
  readOnly,
}: Readonly<{
  body: string;
  expanded: boolean;
  noun: string;
  onBodyChange: (body: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  readOnly: boolean;
}>) {
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  return (
    <div
      className={cn(
        "group relative mt-4",
        expanded ? "flex min-h-0 flex-1 flex-col" : "min-h-44"
      )}
    >
      <RichTextToolbar
        className="mb-2 border-0 bg-transparent p-0"
        editor={editor}
        onPasteMarkdown={onBodyChange}
        readOnly={readOnly}
      />
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Cmd/Ctrl+Enter from the editor inside submits, as the title's Enter does */}
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: see above */}
      <div
        className={cn(
          "flex text-base leading-7",
          expanded ? "min-h-0 flex-1" : "min-h-40"
        )}
        onKeyDown={onKeyDown}
      >
        <RichTextEditor
          ariaLabel={`${capitalize(noun)} description`}
          className="min-h-40 w-full px-0 pt-0 pb-0"
          externalToolbar
          onChange={onBodyChange}
          onEditorReady={setEditor}
          placeholder={`Add ${noun} description…`}
          readOnly={readOnly}
          scrollMode="outer"
          skeletonClassName="min-h-40 w-full"
          value={body}
        />
      </div>
    </div>
  );
}
