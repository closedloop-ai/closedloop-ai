"use client";


import { Button } from "@closedloop-ai/design-system/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@closedloop-ai/design-system/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { Input } from "@closedloop-ai/design-system/components/ui/input";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import { BookmarkIcon, CheckIcon, PlusIcon } from "lucide-react";
import { useId, useState } from "react";
import {
  type TableSavedView,
  TableSavedViewScope,
} from "./table-toolbar-model";

const SAVED_VIEW_SCOPE_SECTIONS: readonly {
  label: string;
  scope: TableSavedViewScope;
}[] = [
  { scope: TableSavedViewScope.Personal, label: "Personal views" },
  { scope: TableSavedViewScope.Team, label: "Team views" },
  { scope: TableSavedViewScope.Project, label: "Project views" },
];

export function TableSavedViewsMenu({
  activeViewId,
  align = "end",
  onApply,
  onSave,
  views,
}: {
  activeViewId: string | null;
  align?: "start" | "center" | "end";
  onApply: (viewId: string) => void;
  onSave: (name: string) => void;
  views: readonly TableSavedView[];
}) {
  const [saveOpen, setSaveOpen] = useState(false);
  const [name, setName] = useState("");
  const nameInputId = useId();
  const activeName = views.find((view) => view.id === activeViewId)?.name;
  const trimmedName = name.trim();

  const closeSaveDialog = () => {
    setName("");
    setSaveOpen(false);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline">
            <BookmarkIcon />
            {activeName ?? "Views"}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-64 p-2">
          {SAVED_VIEW_SCOPE_SECTIONS.map((section, index) => {
            const scopedViews = views.filter(
              (view) => view.scope === section.scope
            );
            if (scopedViews.length === 0) {
              return null;
            }
            return (
              <div key={section.scope}>
                {index > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuLabel className="text-muted-foreground">
                  {section.label}
                </DropdownMenuLabel>
                {scopedViews.map((view) => (
                  <DropdownMenuItem
                    className="gap-2"
                    key={view.id}
                    onSelect={() => onApply(view.id)}
                  >
                    <CheckIcon
                      className={cn(
                        "size-3.5",
                        view.id === activeViewId ? "opacity-100" : "opacity-0"
                      )}
                    />
                    <span className="truncate">{view.name}</span>
                  </DropdownMenuItem>
                ))}
              </div>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setSaveOpen(true)}>
            <PlusIcon />
            Save current view
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        onOpenChange={(open) => (open ? setSaveOpen(true) : closeSaveDialog())}
        open={saveOpen}
      >
        <DialogContent className="gap-0 p-0 sm:max-w-md">
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>Save current view</DialogTitle>
            <DialogDescription>
              Save filters, sorting, grouping, metrics, and columns as a
              personal view.
            </DialogDescription>
          </DialogHeader>
          <div className="px-5 py-5">
            <label className="space-y-2 text-sm" htmlFor={nameInputId}>
              <span className="font-medium">View name</span>
              <Input
                id={nameInputId}
                onChange={(event) => setName(event.target.value)}
                placeholder="My view"
                value={name}
              />
            </label>
          </div>
          <DialogFooter className="border-t px-5 py-3">
            <Button onClick={closeSaveDialog} variant="outline">
              Cancel
            </Button>
            <Button
              disabled={trimmedName.length === 0}
              onClick={() => {
                onSave(trimmedName);
                closeSaveDialog();
              }}
            >
              Save view
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
