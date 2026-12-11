"use client";

import { Checkbox } from "@repo/design-system/components/ui/checkbox";
import { Label } from "@repo/design-system/components/ui/label";
import { cn } from "@repo/design-system/lib/utils";
import { FolderIcon, MessageSquareIcon } from "lucide-react";
import { useId } from "react";

export const DELETION_SCOPE_ITEM_KIND = {
  SESSION: "session",
  DIRECTORY: "directory",
} as const;

export type DeletionScopeItemKind =
  (typeof DELETION_SCOPE_ITEM_KIND)[keyof typeof DELETION_SCOPE_ITEM_KIND];

export type DeletionScopeItem = {
  id: string;
  kind: DeletionScopeItemKind;
  label: string;
  detail?: string;
};

export type DeletionEffect = {
  label: string;
  statement: string;
};

export type DeletionEffects = {
  localCopies: DeletionEffect;
  serverData: DeletionEffect;
  sharedAccess: DeletionEffect;
  futureReupload: DeletionEffect;
};

const DELETION_EFFECT_ORDER = [
  "localCopies",
  "serverData",
  "sharedAccess",
  "futureReupload",
] as const satisfies readonly (keyof DeletionEffects)[];

export type DeletionScopeReviewProps = {
  items: readonly DeletionScopeItem[];
  selectedIds: readonly string[];
  onSelectedIdsChange: (selectedIds: string[]) => void;
  scopeLabel: string;
  effectsLabel: string;
  effects: DeletionEffects;
};

const KIND_ICON = {
  [DELETION_SCOPE_ITEM_KIND.SESSION]: MessageSquareIcon,
  [DELETION_SCOPE_ITEM_KIND.DIRECTORY]: FolderIcon,
} as const;

export function DeletionScopeReview({
  items,
  selectedIds,
  onSelectedIdsChange,
  scopeLabel,
  effectsLabel,
  effects,
  className,
  disabled = false,
}: DeletionScopeReviewProps & {
  className?: string;
  disabled?: boolean;
}) {
  const idPrefix = useId();
  const effectsHeadingId = `${idPrefix}-effects`;
  const selected = new Set(selectedIds);

  const setItemInScope = (itemId: string, inScope: boolean) => {
    onSelectedIdsChange(
      items
        .filter((item) =>
          item.id === itemId ? inScope : selected.has(item.id)
        )
        .map((item) => item.id)
    );
  };

  return (
    <div
      className={cn("space-y-4", className)}
      data-testid="deletion-scope-review"
    >
      <fieldset className="min-w-0 space-y-2" disabled={disabled}>
        <legend className="mb-2 font-medium text-sm">{scopeLabel}</legend>
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
          {items.map((item, index) => {
            const checkboxId = `${idPrefix}-item-${index}`;
            const Icon = KIND_ICON[item.kind];
            return (
              <li
                className="flex items-start gap-2 rounded px-1 py-1.5"
                data-kind={item.kind}
                key={item.id}
              >
                <Checkbox
                  checked={selected.has(item.id)}
                  className="mt-0.5"
                  disabled={disabled}
                  id={checkboxId}
                  onCheckedChange={(checked) =>
                    setItemInScope(item.id, checked === true)
                  }
                />
                <Label
                  className="min-w-0 flex-1 items-start font-normal leading-snug"
                  htmlFor={checkboxId}
                >
                  <Icon
                    aria-hidden="true"
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0">
                    <span className="block break-words">{item.label}</span>
                    {item.detail ? (
                      <span className="block text-muted-foreground text-xs">
                        {item.detail}
                      </span>
                    ) : null}
                  </span>
                </Label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <section aria-labelledby={effectsHeadingId} className="space-y-2">
        <h3 className="font-medium text-sm" id={effectsHeadingId}>
          {effectsLabel}
        </h3>
        <dl className="space-y-2 text-sm">
          {DELETION_EFFECT_ORDER.map((key) => (
            <div data-effect={key} key={key}>
              <dt className="font-medium">{effects[key].label}</dt>
              <dd className="text-muted-foreground">
                {effects[key].statement}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
