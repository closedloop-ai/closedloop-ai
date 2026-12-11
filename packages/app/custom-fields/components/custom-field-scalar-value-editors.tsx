"use client";

import type { CustomFieldValueDetail } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  LabelPosition,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { useUpdateCustomFieldValue } from "@repo/app/custom-fields/hooks/use-custom-fields";
import {
  formatDateForInput,
  formatUtcDateForInput,
  parseDateLocal,
  parseDateUtc,
} from "@repo/app/shared/lib/date-utils";
import { DatePickerPopover } from "@repo/design-system/components/ui/date-picker-popover";
import { InlineEditFeedback } from "@repo/design-system/components/ui/inline-edit-feedback";
import { Input } from "@repo/design-system/components/ui/input";
import {
  CUSTOM_FIELD_DURATION_CODEC,
  CustomFieldValueParseOutcome,
  customFieldScalarCodec,
} from "@repo/lib/custom-fields/custom-field-editor";
import { useEffect, useId, useRef, useState } from "react";
import { useInlineCommit } from "../hooks/use-inline-commit";
import { customFieldValueRejectionMessage } from "../lib/value-rejection-message";
import type { BaseEditorProps } from "./custom-field-editor-props";

type TextFieldEditorProps = BaseEditorProps & {
  value?: CustomFieldValueDetail;
  fieldName: string;
};

export function TextFieldEditor({
  fieldId,
  entityType,
  entityId,
  surface,
  value,
  fieldName,
}: Readonly<TextFieldEditorProps>) {
  const initialText = customFieldScalarCodec(CustomFieldType.Text).toDraft(
    value
  );
  const [text, setText] = useState(initialText);
  const focusedRef = useRef(false);
  const mutation = useUpdateCustomFieldValue(entityType, entityId, surface);
  const inline = useInlineCommit(initialText, setText);

  useEffect(() => {
    if (!focusedRef.current) {
      setText(initialText);
    }
  }, [initialText]);

  const handleBlur = () => {
    focusedRef.current = false;
    if (!inline.shouldWrite()) {
      return;
    }
    const value = text.trim() === "" ? null : text.trim();
    inline.commit(mutation, { fieldId, value }, value ?? "");
  };

  return (
    <Input
      aria-label={fieldName}
      onBlur={handleBlur}
      onChange={(e) => {
        setText(e.target.value);
        inline.markTouched();
      }}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onKeyDown={inline.onKeyDown}
      placeholder="Enter text..."
      value={text}
    />
  );
}

type NumberFieldEditorProps = BaseEditorProps & {
  value?: CustomFieldValueDetail;
  numberFormat: string | null;
  precision: number | null;
  customLabel: string | null;
  customLabelPosition: string | null;
  fieldName: string;
};

function formatNumber(
  value: number,
  format: string | null,
  precision: number | null,
  label: string | null,
  labelPosition: string | null
): string {
  const decimals = precision ?? 2;
  const formatted = value.toFixed(decimals);

  if (format === NumberFormat.Currency) {
    return `$${formatted}`;
  }
  if (format === NumberFormat.Percentage) {
    return `${formatted}%`;
  }
  if (format === NumberFormat.Custom && label) {
    if (labelPosition === LabelPosition.Suffix) {
      return `${formatted} ${label}`;
    }
    return `${label} ${formatted}`;
  }
  return formatted;
}

export function NumberFieldEditor({
  fieldId,
  entityType,
  entityId,
  surface,
  value,
  numberFormat,
  precision,
  customLabel,
  customLabelPosition,
  fieldName,
}: Readonly<NumberFieldEditorProps>) {
  const initialValue = value?.numberValue ?? null;
  const displayValue = value?.displayValue ?? null;
  const initialRaw = customFieldScalarCodec(CustomFieldType.Number).toDraft(
    value
  );
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState(initialRaw);
  const [error, setError] = useState<string | null>(null);
  const mutation = useUpdateCustomFieldValue(entityType, entityId, surface);
  const errorId = `${useId()}-error`;
  const inline = useInlineCommit(initialRaw, (draft) => {
    setRaw(draft);
    setError(null);
  });

  useEffect(() => {
    if (!focused) {
      setRaw(initialRaw);
      setError(null);
    }
  }, [initialRaw, focused]);

  let prefix: string | null = null;
  if (numberFormat === NumberFormat.Currency) {
    prefix = "$";
  } else if (
    numberFormat === NumberFormat.Custom &&
    customLabel &&
    customLabelPosition !== LabelPosition.Suffix
  ) {
    prefix = customLabel;
  }

  let suffix: string | null = null;
  if (numberFormat === NumberFormat.Percentage) {
    suffix = "%";
  } else if (
    numberFormat === NumberFormat.Custom &&
    customLabel &&
    customLabelPosition === LabelPosition.Suffix
  ) {
    suffix = customLabel;
  }

  let displayText = "";
  if (!focused && initialValue !== null) {
    displayText =
      displayValue ??
      formatNumber(
        initialValue,
        numberFormat,
        precision,
        customLabel,
        customLabelPosition
      );
  }

  const handleBlur = () => {
    if (!inline.shouldWrite()) {
      setFocused(false);
      setError(null);
      return;
    }
    const parsed = customFieldScalarCodec(CustomFieldType.Number).parse(raw);
    if (parsed.outcome === CustomFieldValueParseOutcome.Rejected) {
      setError(customFieldValueRejectionMessage(parsed.reason, raw));
      return;
    }

    setFocused(false);
    setError(null);
    inline.commit(
      mutation,
      {
        fieldId,
        value:
          parsed.outcome === CustomFieldValueParseOutcome.Value
            ? parsed.value
            : null,
      },
      raw
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        {prefix && (
          <span className="shrink-0 text-muted-foreground text-sm">
            {prefix}
          </span>
        )}
        <Input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error !== null}
          aria-label={fieldName}
          onBlur={handleBlur}
          onChange={(e) => {
            setRaw(e.target.value);
            setError(null);
            inline.markTouched();
          }}
          onFocus={() => setFocused(true)}
          onKeyDown={inline.onKeyDown}
          placeholder="0"
          type="text"
          value={focused ? raw : displayText}
        />
        {suffix && (
          <span className="shrink-0 text-muted-foreground text-sm">
            {suffix}
          </span>
        )}
      </div>
      {error ? <InlineEditFeedback id={errorId} message={error} /> : null}
    </div>
  );
}

type DurationFieldEditorProps = BaseEditorProps & {
  value?: CustomFieldValueDetail;
  fieldName: string;
};

export function DurationFieldEditor({
  fieldId,
  entityType,
  entityId,
  surface,
  value,
  fieldName,
}: Readonly<DurationFieldEditorProps>) {
  const initialRaw = CUSTOM_FIELD_DURATION_CODEC.toDraft(value);
  const [focused, setFocused] = useState(false);
  const [raw, setRaw] = useState(initialRaw);
  const [error, setError] = useState<string | null>(null);
  const mutation = useUpdateCustomFieldValue(entityType, entityId, surface);
  const errorId = `duration-error-${fieldId}`;
  const inline = useInlineCommit(initialRaw, (draft) => {
    setRaw(draft);
    setError(null);
  });

  useEffect(() => {
    if (!focused) {
      setRaw(initialRaw);
      setError(null);
    }
  }, [initialRaw, focused]);

  const handleBlur = () => {
    if (!inline.shouldWrite()) {
      setFocused(false);
      setError(null);
      return;
    }
    const parsed = CUSTOM_FIELD_DURATION_CODEC.parse(raw);
    if (parsed.outcome === CustomFieldValueParseOutcome.Rejected) {
      setError(customFieldValueRejectionMessage(parsed.reason, raw));
      return;
    }

    setFocused(false);
    setError(null);
    inline.commit(
      mutation,
      {
        fieldId,
        value:
          parsed.outcome === CustomFieldValueParseOutcome.Value
            ? parsed.value
            : null,
      },
      raw
    );
  };

  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error !== null}
        aria-label={fieldName}
        onBlur={handleBlur}
        onChange={(e) => {
          setRaw(e.target.value);
          setError(null);
          inline.markTouched();
        }}
        onFocus={() => setFocused(true)}
        onKeyDown={inline.onKeyDown}
        placeholder="e.g. 1h 12m"
        type="text"
        value={raw}
      />
      {error ? <InlineEditFeedback id={errorId} message={error} /> : null}
    </div>
  );
}

type DateFieldEditorProps = BaseEditorProps & {
  initialValue: Date | null;
};

export function DateFieldEditor({
  fieldId,
  entityType,
  entityId,
  surface,
  initialValue,
}: Readonly<DateFieldEditorProps>) {
  const [date, setDate] = useState<Date | null>(() =>
    calendarDayInLocalZone(initialValue)
  );
  const mutation = useUpdateCustomFieldValue(entityType, entityId, surface);
  const dateKey = initialValue?.getTime() ?? null;
  const inline = useInlineCommit(initialValue?.toISOString() ?? "", (draft) =>
    setDate(draft === "" ? null : calendarDayInLocalZone(new Date(draft)))
  );

  useEffect(() => {
    setDate(
      dateKey === null ? null : calendarDayInLocalZone(new Date(dateKey))
    );
  }, [dateKey]);

  const handleSelect = (selected: Date | null) => {
    setDate(selected);
    const value = selected
      ? parseDateUtc(formatDateForInput(selected)).toISOString()
      : null;
    inline.commit(mutation, { fieldId, value }, value ?? "");
  };

  return (
    <DatePickerPopover
      className="w-full"
      onSelect={handleSelect}
      placeholder="Select date..."
      value={date}
    />
  );
}

function calendarDayInLocalZone(date: Date | null): Date | null {
  return date ? parseDateLocal(formatUtcDateForInput(date)) : null;
}
