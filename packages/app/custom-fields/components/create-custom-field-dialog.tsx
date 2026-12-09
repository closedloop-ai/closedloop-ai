"use client";

import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
  LabelPosition,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import {
  useCreateCustomField,
  useUpdateCustomField,
} from "@repo/app/custom-fields/hooks/use-custom-fields";
import { Button } from "@repo/design-system/components/ui/button";
import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@repo/design-system/components/ui/form";
import { Input } from "@repo/design-system/components/ui/input";
import { Label } from "@repo/design-system/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/design-system/components/ui/select";
import { Switch } from "@repo/design-system/components/ui/switch";
import { Textarea } from "@repo/design-system/components/ui/textarea";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import z from "zod";
import {
  CREATABLE_FIELD_TYPES,
  ENTITY_TYPE_LABELS,
  FIELD_TYPE_LABELS,
} from "./constants";
import { EnumOptionBuilder } from "./enum-option-builder";
import { NumberFormatConfig } from "./number-format-config";

const formSchema = z.object({
  name: z.string().min(1, { message: "Name is required" }),
  description: z.string().optional(),
  fieldType: z.enum(CustomFieldType),
  numberFormat: z.enum(NumberFormat).optional(),
  precision: z.number().optional(),
  currencyCode: z.string().optional(),
  customLabel: z.string().optional(),
  customLabelPosition: z.enum(LabelPosition).optional(),
  enumOptions: z
    .array(
      z.object({
        name: z.string(),
        color: z.string().optional(),
        enabled: z.boolean().optional(),
        sortOrder: z.number().optional(),
      })
    )
    .optional(),
  entityTypes: z.array(z.enum(CustomFieldEntityType)),
  showInTable: z.boolean(),
  isSearchable: z.boolean(),
  isSortable: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;

export type CreateCustomFieldDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  field?: CustomFieldWithOptions;
};

function getSubmitLabel(isPending: boolean, isEditMode: boolean): string {
  if (isPending) {
    return isEditMode ? "Saving..." : "Creating...";
  }
  return isEditMode ? "Save changes" : "Create field";
}

export function CreateCustomFieldDialog({
  open,
  onOpenChange,
  field,
}: Readonly<CreateCustomFieldDialogProps>) {
  const isEditMode = Boolean(field);
  const createCustomField = useCreateCustomField();
  const updateCustomField = useUpdateCustomField();

  const form = useForm<FormValues>({
    resolver: standardSchemaResolver(formSchema),
    defaultValues: {
      name: "",
      description: "",
      fieldType: CustomFieldType.Text,
      numberFormat: NumberFormat.None,
      precision: 0,
      currencyCode: "",
      customLabel: "",
      customLabelPosition: LabelPosition.Prefix,
      enumOptions: [],
      entityTypes: [],
      showInTable: false,
      isSearchable: false,
      isSortable: false,
    },
  });

  useEffect(() => {
    if (open && field) {
      form.reset({
        name: field.name,
        description: field.description ?? "",
        fieldType: field.fieldType,
        numberFormat: field.numberFormat ?? NumberFormat.None,
        precision: field.precision ?? 0,
        currencyCode: field.currencyCode ?? "",
        customLabel: field.customLabel ?? "",
        customLabelPosition: field.customLabelPosition ?? LabelPosition.Prefix,
        enumOptions: [],
        entityTypes: field.entityTypes ?? [],
        showInTable: field.showInTable ?? false,
        isSearchable: field.isSearchable ?? false,
        isSortable: field.isSortable ?? false,
      });
    } else if (open) {
      form.reset({
        name: "",
        description: "",
        fieldType: CustomFieldType.Text,
        numberFormat: NumberFormat.None,
        precision: 0,
        currencyCode: "",
        customLabel: "",
        customLabelPosition: LabelPosition.Prefix,
        enumOptions: [],
        entityTypes: [],
        showInTable: false,
        isSearchable: false,
        isSortable: false,
      });
    }
  }, [open, field, form]);

  const fieldType = form.watch("fieldType");
  const isNumberType = fieldType === CustomFieldType.Number;
  const isEnumType =
    fieldType === CustomFieldType.Enum ||
    fieldType === CustomFieldType.MultiEnum;

  const isPending = createCustomField.isPending || updateCustomField.isPending;

  const onSubmit = (values: FormValues) => {
    if (isEditMode && field) {
      updateCustomField.mutate(
        buildUpdatePayload(field.id, values, isNumberType),
        {
          onSuccess: () => onOpenChange(false),
        }
      );
    } else {
      createCustomField.mutate(
        buildCreatePayload(values, isNumberType, isEnumType),
        { onSuccess: () => onOpenChange(false) }
      );
    }
  };

  const title = isEditMode ? "Edit custom field" : "Create custom field";
  const submitLabel = getSubmitLabel(isPending, isEditMode);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)}>
            <FormField
              control={form.control}
              name="name"
              render={({ field: formField }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g. Priority" {...formField} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field: formField }) => (
                <FormItem>
                  <FormLabel>Description</FormLabel>
                  <FormControl>
                    <Textarea
                      placeholder="Optional description"
                      rows={2}
                      {...formField}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="fieldType"
              render={({ field: formField }) => (
                <FormItem>
                  <FormLabel>Type</FormLabel>
                  <Select
                    disabled={isEditMode}
                    onValueChange={formField.onChange}
                    value={formField.value}
                  >
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select field type" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {CREATABLE_FIELD_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {FIELD_TYPE_LABELS[type]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {isNumberType && <NumberFormatConfig control={form.control} />}

            {isEnumType && (
              <div className="space-y-2">
                <Label>Options</Label>
                {isEditMode && field ? (
                  <EnumOptionBuilder fieldId={field.id} />
                ) : (
                  <FormField
                    control={form.control}
                    name="enumOptions"
                    render={({ field: formField }) => (
                      <EnumOptionBuilder
                        onChange={formField.onChange}
                        value={formField.value ?? []}
                      />
                    )}
                  />
                )}
              </div>
            )}

            <EntityTypeSelector control={form.control} />

            <DisplayConfigSection control={form.control} />

            <DialogFooter>
              <Button
                onClick={() => onOpenChange(false)}
                type="button"
                variant="outline"
              >
                Cancel
              </Button>
              <Button disabled={isPending} type="submit">
                {submitLabel}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function EntityTypeSelector({
  control,
}: {
  control: ReturnType<typeof useForm<FormValues>>["control"];
}) {
  const offeredEntityTypes = Object.values(CustomFieldEntityType).filter(
    (_entityType) => true
  );

  return (
    <FormField
      control={control}
      name="entityTypes"
      render={({ field: formField }) => (
        <FormItem>
          <FormLabel>Applies to</FormLabel>
          <div className="flex flex-col gap-3">
            {offeredEntityTypes.map((entityType) => {
              const checked = (formField.value ?? []).includes(entityType);
              const checkboxId = `entity-type-${entityType}`;
              return (
                <div className="flex items-center gap-2" key={entityType}>
                  <Checkbox
                    checked={checked}
                    id={checkboxId}
                    onCheckedChange={(on) => {
                      const current = formField.value ?? [];
                      if (on === true) {
                        formField.onChange([...current, entityType]);
                      } else {
                        formField.onChange(
                          current.filter((t: string) => t !== entityType)
                        );
                      }
                    }}
                  />
                  <Label className="font-normal" htmlFor={checkboxId}>
                    {ENTITY_TYPE_LABELS[entityType]}
                  </Label>
                </div>
              );
            })}
          </div>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

const DISPLAY_TOGGLES = [
  {
    name: "showInTable",
    id: "display-show-in-table",
    label: "Show in table views",
  },
  { name: "isSearchable", id: "display-searchable", label: "Searchable" },
  { name: "isSortable", id: "display-sortable", label: "Sortable" },
] as const;

function DisplayConfigSection({
  control,
}: {
  control: ReturnType<typeof useForm<FormValues>>["control"];
}) {
  return (
    <fieldset className="space-y-3">
      <legend className="font-medium text-sm">Display options</legend>
      {DISPLAY_TOGGLES.map((toggle) => (
        <FormField
          control={control}
          key={toggle.id}
          name={toggle.name}
          render={({ field: formField }) => (
            <div className="flex items-center gap-2">
              <Switch
                checked={Boolean(formField.value)}
                id={toggle.id}
                onCheckedChange={formField.onChange}
              />
              <Label className="font-normal" htmlFor={toggle.id}>
                {toggle.label}
              </Label>
            </div>
          )}
        />
      ))}
    </fieldset>
  );
}

function buildCreatePayload(
  values: FormValues,
  isNumberType: boolean,
  isEnumType: boolean
) {
  const isCurrency =
    isNumberType && values.numberFormat === NumberFormat.Currency;
  const isCustomLabel =
    isNumberType && values.numberFormat === NumberFormat.Custom;

  return {
    name: values.name,
    description: values.description || undefined,
    fieldType: values.fieldType,
    numberFormat: isNumberType ? values.numberFormat : undefined,
    precision: isNumberType ? values.precision : undefined,
    currencyCode: isCurrency ? values.currencyCode : undefined,
    customLabel: isCustomLabel ? values.customLabel : undefined,
    customLabelPosition: isCustomLabel ? values.customLabelPosition : undefined,
    enumOptions: isEnumType ? values.enumOptions : undefined,
    entityTypes: values.entityTypes,
    showInTable: values.showInTable,
    isSearchable: values.isSearchable,
    isSortable: values.isSortable,
  };
}

function buildUpdatePayload(
  fieldId: string,
  values: FormValues,
  isNumberType: boolean
) {
  const isCurrency =
    isNumberType && values.numberFormat === NumberFormat.Currency;
  const isCustomLabel =
    isNumberType && values.numberFormat === NumberFormat.Custom;

  return {
    id: fieldId,
    name: values.name,
    description: values.description || undefined,
    numberFormat: isNumberType ? values.numberFormat : undefined,
    precision: isNumberType ? values.precision : undefined,
    currencyCode: isCurrency ? values.currencyCode : undefined,
    customLabel: isCustomLabel ? values.customLabel : undefined,
    customLabelPosition: isCustomLabel ? values.customLabelPosition : undefined,
    entityTypes: values.entityTypes,
    showInTable: values.showInTable,
    isSearchable: values.isSearchable,
    isSortable: values.isSortable,
  };
}
