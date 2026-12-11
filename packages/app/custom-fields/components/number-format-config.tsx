"use client";

import { LabelPosition, NumberFormat } from "@repo/api/src/types/custom-field";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import {
  RadioGroup,
  RadioGroupItem,
} from "@repo/design-system/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import type { Control, FieldValues, Path } from "react-hook-form";
import { Controller, useFormContext, useWatch } from "react-hook-form";
import { useFeatureFlagEnabledOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY } from "../../shared/lib/custom-field-feature-flags";

const PRECISION_OPTIONS = [0, 1, 2, 3, 4, 5, 6] as const;

export type NumberFormatConfigProps<T extends FieldValues = FieldValues> = {
  control?: Control<T>;
};

export function NumberFormatConfig<T extends FieldValues = FieldValues>({
  control: controlProp,
}: Readonly<NumberFormatConfigProps<T>>) {
  const formContext = useFormContext<T>();
  const control = controlProp ?? formContext?.control;
  const durationFormatEnabled = useFeatureFlagEnabledOptional(
    CUSTOM_FIELD_DURATION_FORMAT_FEATURE_FLAG_KEY
  );

  const numberFormat = useWatch({
    control,
    name: "numberFormat" as Path<T>,
  }) as string | undefined;

  return (
    <div className="space-y-4">
      <Controller
        control={control}
        name={"numberFormat" as Path<T>}
        render={({ field }) => (
          <fieldset className="space-y-2">
            <legend className="font-medium text-sm">Number format</legend>
            <RadioGroup
              className="flex flex-col gap-2"
              onValueChange={field.onChange}
              value={field.value as string}
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem id="format-none" value={NumberFormat.None} />
                <Label htmlFor="format-none">None</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="format-currency"
                  value={NumberFormat.Currency}
                />
                <Label htmlFor="format-currency">Currency</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="format-percentage"
                  value={NumberFormat.Percentage}
                />
                <Label htmlFor="format-percentage">Percentage</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem
                  id="format-custom"
                  value={NumberFormat.Custom}
                />
                <Label htmlFor="format-custom">Custom</Label>
              </div>
              {durationFormatEnabled && (
                <div className="flex items-center gap-2">
                  <RadioGroupItem
                    id="format-duration"
                    value={NumberFormat.Duration}
                  />
                  <Label htmlFor="format-duration">Duration</Label>
                </div>
              )}
            </RadioGroup>
          </fieldset>
        )}
      />

      {numberFormat === NumberFormat.Currency && (
        <Controller
          control={control}
          name={"currencyCode" as Path<T>}
          render={({ field }) => (
            <div className="space-y-2">
              <Label htmlFor="currency-code">Currency code</Label>
              <Input
                id="currency-code"
                maxLength={3}
                onBlur={field.onBlur}
                onChange={field.onChange}
                placeholder="USD"
                value={(field.value as string) ?? ""}
              />
            </div>
          )}
        />
      )}

      {numberFormat === NumberFormat.Custom && (
        <div className="space-y-4">
          <Controller
            control={control}
            name={"customLabel" as Path<T>}
            render={({ field }) => (
              <div className="space-y-2">
                <Label htmlFor="custom-label">Custom label</Label>
                <Input
                  id="custom-label"
                  onBlur={field.onBlur}
                  onChange={field.onChange}
                  placeholder="e.g. pts"
                  value={(field.value as string) ?? ""}
                />
              </div>
            )}
          />
          <Controller
            control={control}
            name={"customLabelPosition" as Path<T>}
            render={({ field }) => (
              <div className="space-y-2">
                <Label htmlFor="label-position" id="label-position-label">
                  Label position
                </Label>
                <Select
                  onValueChange={field.onChange}
                  value={(field.value as string) ?? LabelPosition.Prefix}
                >
                  <SelectTrigger
                    aria-labelledby="label-position-label"
                    className="w-full"
                    id="label-position"
                  >
                    <SelectValue placeholder="Select position" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={LabelPosition.Prefix}>Prefix</SelectItem>
                    <SelectItem value={LabelPosition.Suffix}>Suffix</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          />
        </div>
      )}

      {numberFormat === NumberFormat.Duration && (
        <p className="text-muted-foreground text-sm">
          Type a span like &quot;1h 12m&quot;, &quot;3d 4h&quot;, or
          &quot;90s&quot; — a bare number is read as seconds.
        </p>
      )}

      {numberFormat !== NumberFormat.Duration && (
        <Controller
          control={control}
          name={"precision" as Path<T>}
          render={({ field }) => (
            <div className="space-y-2">
              <Label htmlFor="decimal-precision" id="decimal-precision-label">
                Decimal precision
              </Label>
              <Select
                onValueChange={(val) => field.onChange(Number(val))}
                value={String(field.value ?? 0)}
              >
                <SelectTrigger
                  aria-labelledby="decimal-precision-label"
                  className="w-full"
                  id="decimal-precision"
                >
                  <SelectValue placeholder="Select precision" />
                </SelectTrigger>
                <SelectContent>
                  {PRECISION_OPTIONS.map((p) => (
                    <SelectItem key={p} value={String(p)}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        />
      )}
    </div>
  );
}
