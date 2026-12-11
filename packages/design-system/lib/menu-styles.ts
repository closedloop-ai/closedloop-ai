/**
 * The class strings every Radix menu surface shares, so a dropdown menu and a
 * context menu draw the same panel, items, separators and labels. The popper
 * variables are the ones Radix sets on every menu's positioning wrapper; each
 * menu's own aliases (`--radix-dropdown-menu-*`, `--radix-context-menu-*`) are
 * defined from them.
 */
export const MENU_CONTENT_CLASS_NAME =
  "bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 z-50 max-h-(--radix-popper-available-height) min-w-[8rem] origin-(--radix-popper-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md";

export const MENU_ITEM_CLASS_NAME =
  "focus:!bg-muted focus:text-foreground data-[highlighted]:!bg-muted hover:!bg-muted hover:text-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:hover:!bg-destructive/8 data-[variant=destructive]:focus:!bg-destructive/8 data-[variant=destructive]:data-[highlighted]:!bg-destructive/8 dark:data-[variant=destructive]:hover:!bg-destructive/8 dark:data-[variant=destructive]:focus:!bg-destructive/8 dark:data-[variant=destructive]:data-[highlighted]:!bg-destructive/8 data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:!text-destructive [&_svg:not([class*='text-'])]:text-muted-foreground [&_svg]:transition-colors hover:[&_svg:not([class*='text-'])]:text-current focus:[&_svg:not([class*='text-'])]:text-current data-[highlighted]:[&_svg:not([class*='text-'])]:text-current relative flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const MENU_LABEL_CLASS_NAME =
  "px-2 py-1.5 text-sm font-medium data-[inset]:pl-8";

export const MENU_SEPARATOR_CLASS_NAME = "bg-border -mx-1 my-1 h-px";

// ISS-13758: the available-height cap only keeps a submenu off the window edge
// when Radix also insets it, so the inset is DropdownMenuSubContent's default
// rather than per caller. ContextMenuContent takes the same default.
export const MENU_COLLISION_PADDING = 8;
