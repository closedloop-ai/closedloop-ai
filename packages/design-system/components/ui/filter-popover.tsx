"use client";
import { PersonAvatar } from "@closedloop-ai/design-system/components/ui/person-avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { useHeldMenuOptions } from "@closedloop-ai/design-system/hooks/use-held-menu-options";
import { cn } from "@closedloop-ai/design-system/lib/utils";
import {
  CheckIcon,
  ChevronDownIcon,
  ListFilterIcon,
  PlusIcon,
} from "lucide-react";
import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { Popover } from "@closedloop-ai/design-system/components/ui/popover";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  getInitials,
  OptionCount,
  OptionLeadingVisual,
  TagVisual,
} from "./internal/filter-visuals";
import {
  FilterOptionContent,
  FilterRow,
} from "./internal/filter-option-row";
import {
  FilterPanelSearch,
  FilterTextSearch,
  type QuickFilterChip,
  QuickFilterChips,
  SubMenuSearch,
} from "./internal/filter-panel-parts";
import {
  isFilterMenuGroupActive,
  RangeFilterContent,
  RangeSubmenu,
} from "./filter-range-submenu";
import {
  TABLE_DATE_PRESET_LABELS,
  TABLE_FILTER_DEFAULT_LABELS,
  TableDateFilterField,
  TableDatePreset,
  type FilterMenuGroup,
  type FilterRangeGroup,
  type TableFilterLabels,
  type TableFilterDatePresetOption,
  type TableFilterOption,
  type TableFiltersController,
  type TableFiltersViewModel,
} from "./table-filters";
import {
  TableToolbarPopoverContent,
  TableToolbarPopoverTrigger,
} from "./table-toolbar-popover";

export {
  TABLE_FILTER_DEFAULT_LABELS,
  TableDateFilterField,
  TableDatePreset,
  type FilterMenuGroup,
  type TableFilterCategory,
  type TableFiltersState,
  type TableFiltersController,
  type TableFiltersViewModel,
} from "./table-filters";

type FilterPopoverProps<
  TStatus extends string = string,
  TPriority extends string = string,
> = {
  controller: TableFiltersController<TStatus, TPriority>;
  viewModel: TableFiltersViewModel<TStatus, TPriority>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onClear?: () => void;
  textFilter?: TableTextFilter;
  renderRangeSubmenu?: (
    group: FilterRangeGroup,
    clearLabel: string
  ) => ReactNode;
};

export type TableTextFilter = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
};

const DEFAULT_DATE_PRESETS: TableFilterDatePresetOption[] = [
  TableDatePreset.Last24h,
  TableDatePreset.Last7d,
  TableDatePreset.Last30d,
  TableDatePreset.Last3m,
].map((value) => ({
  value,
  label: TABLE_DATE_PRESET_LABELS[value],
}));

export function FilterPopover<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  viewModel,
  textFilter,
  open: controlledOpen,
  onOpenChange,
  onClear,
  renderRangeSubmenu,
}: FilterPopoverProps<TStatus, TPriority>) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (nextOpen: boolean) => {
    setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };
  const labels = useLabels(viewModel.labels);
  const facetFilterCount = viewModel.facetGroups
    ? viewModel.facetGroups.filter(isFilterMenuGroupActive).length
    : controller.activeChips.length;
  const additionalFacetFilterCount =
    viewModel.additionalFacetGroups?.filter(isFilterMenuGroupActive).length ?? 0;
  const filterCount =
    facetFilterCount +
    additionalFacetFilterCount +
    ((textFilter?.value ?? "").length > 0 ? 1 : 0);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <TableToolbarPopoverTrigger
        active={filterCount > 0}
        aria-label={labels.filterButton}
        count={filterCount}
        clearLabel="Clear filters"
        icon={<ListFilterIcon />}
        onClear={onClear}
      >
        {labels.filterButton}
      </TableToolbarPopoverTrigger>
      <TableToolbarPopoverContent
        align="start"
        clearLabel={labels.clear}
        onClear={filterCount > 0 ? onClear : undefined}
        title={labels.filterButton}
      >
        {textFilter ? (
          <FilterPanelSearch
            onChange={textFilter.onChange}
            placeholder={textFilter.placeholder ?? labels.filterSearchPlaceholder}
            value={textFilter.value}
          />
        ) : null}
        <QuickFilterChips
          chips={quickFilterChips(controller, viewModel, labels)}
          heading={QUICK_FILTERS_HEADING}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="justify-start" size="sm" variant="ghost">
              <PlusIcon />
              {labels.addFilter}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52">
            <FilterFieldItems
              controller={controller}
              labels={labels}
              renderRangeSubmenu={renderRangeSubmenu}
              viewModel={viewModel}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </TableToolbarPopoverContent>
    </Popover>
  );
}

export function FilterMenuContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  viewModel,
  textFilter,
  renderRangeSubmenu,
}: FilterPopoverProps<TStatus, TPriority>) {
  const labels = useLabels(viewModel.labels);
  const quickChips = viewModel.facetGroups
    ? []
    : quickFilterChips(controller, viewModel, labels);

  return (
    <DropdownMenuContent align="start" className="w-52">
      {textFilter && (
        <FilterTextSearch
          onChange={textFilter.onChange}
          placeholder={textFilter.placeholder ?? labels.filterSearchPlaceholder}
          value={textFilter.value}
        />
      )}
      {quickChips.length > 0 ? (
        <>
          <DropdownMenuGroup>
            {quickChips.map((chip) => (
              <DropdownMenuItem
                key={chip.id}
                onSelect={(event) => {
                  event.preventDefault();
                  chip.onToggle();
                }}
              >
                {chip.leading}
                <span className={cn(chip.pressed && "font-medium")}>
                  {chip.label}
                </span>
                {chip.pressed && <CheckIcon className="ml-auto size-4" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <FilterFieldItems
        controller={controller}
        labels={labels}
        renderRangeSubmenu={renderRangeSubmenu}
        viewModel={viewModel}
      />
    </DropdownMenuContent>
  );
}

function FilterFieldItems<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  labels,
  renderRangeSubmenu,
  viewModel,
}: Pick<
  FilterPopoverProps<TStatus, TPriority>,
  "controller" | "renderRangeSubmenu" | "viewModel"
> & {
  labels: Required<TableFilterLabels>;
}) {
  const { filters, toggleStatus, togglePriority, toggleTag } = controller;
  const datePresetOptions = viewModel.datePresets ?? DEFAULT_DATE_PRESETS;
  const tagOptions = viewModel.tagOptions ?? [];
  const showTags = viewModel.showTags ?? tagOptions.length > 0;

  if (viewModel.facetGroups) {
    return (
      <DropdownMenuGroup>
        <FacetGroupItems
          clearLabel={labels.clear}
          groups={viewModel.facetGroups}
          renderRangeSubmenu={renderRangeSubmenu}
          searchPlaceholder={labels.filterSearchPlaceholder}
        />
      </DropdownMenuGroup>
    );
  }

  return (
    <>
      <DropdownMenuGroup>
        {!viewModel.hideAssignee && (
          <AssigneeSubmenu
            controller={controller}
            labels={labels}
            viewModel={viewModel}
          />
        )}
        <OptionsSubmenu
          count={filters.statuses.length}
          label={labels.status}
          options={viewModel.statusOptions}
          searchPlaceholder={labels.filterSearchPlaceholder}
          selectedValues={filters.statuses}
          submenuClassName="w-60"
          onToggle={toggleStatus}
        />
        {!viewModel.hidePriority && (
          <OptionsSubmenu
            count={filters.priorities.length}
            label={labels.priority}
            options={viewModel.priorityOptions}
            searchPlaceholder={labels.filterSearchPlaceholder}
            selectedValues={filters.priorities}
            submenuClassName="w-56"
            onToggle={togglePriority}
          />
        )}
        <DatesSubmenu
          controller={controller}
          datePresetOptions={datePresetOptions}
          labels={labels}
        />
        {showTags && (
          <TagsSubmenu
            labels={labels}
            options={tagOptions}
            selectedTagIds={filters.tagIds}
            toggleTag={toggleTag}
          />
        )}
      </DropdownMenuGroup>
      {viewModel.additionalFacetGroups?.length ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <FacetGroupItems
              clearLabel={labels.clear}
              groups={viewModel.additionalFacetGroups}
              renderRangeSubmenu={renderRangeSubmenu}
              searchPlaceholder={labels.filterSearchPlaceholder}
            />
          </DropdownMenuGroup>
        </>
      ) : null}
    </>
  );
}

function FacetGroupItems({
  clearLabel,
  groups,
  renderRangeSubmenu,
  searchPlaceholder,
}: {
  clearLabel: string;
  groups: FilterMenuGroup[];
  renderRangeSubmenu?: FilterPopoverProps["renderRangeSubmenu"];
  searchPlaceholder: string;
}) {
  return groups.map((group) => {
    if (group.kind === "range") {
      if (renderRangeSubmenu) {
        return <Fragment key={group.id}>{renderRangeSubmenu(group, clearLabel)}</Fragment>;
      }
      return (
        <RangeSubmenu clearLabel={clearLabel} group={group} key={group.id} />
      );
    }
    return (
      <OptionsSubmenu
        count={group.selectedValues.length}
        emptyLabel={group.emptyLabel}
        key={group.id}
        label={group.label}
        onSearchChange={group.onSearchChange}
        onToggle={group.onToggle}
        options={group.options}
        searchPlaceholder={searchPlaceholder}
        selectedValues={group.selectedValues}
        submenuClassName={group.submenuClassName ?? "w-60"}
      />
    );
  });
}

export function AssigneeFilterContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({ controller, viewModel }: FilterPopoverProps<TStatus, TPriority>) {
  const labels = useLabels(viewModel.labels);
  const [search, setSearch] = useState("");
  const heldMembers = useHeldMenuOptions(viewModel.teamMembers);
  const filteredMembers = heldMembers.filter((member) =>
    (member.searchText ?? member.label)
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  return (
    <>
      <SubMenuSearch
        onChange={setSearch}
        placeholder={labels.filterSearchPlaceholder}
        value={search}
      />
      {viewModel.teamMembersLoading && (
        <div className="p-4 text-center text-muted-foreground text-sm">
          {labels.loading}
        </div>
      )}
      {viewModel.teamMembersError && (
        <div className="p-4 text-center text-muted-foreground text-sm">
          {labels.loadError}
        </div>
      )}
      {!(viewModel.teamMembersLoading || viewModel.teamMembersError) &&
        filteredMembers.map((member) => {
          const checked = controller.filters.assigneeIds.includes(member.id);
          return (
            <FilterRow
              checked={checked}
              key={member.id}
              onToggle={() => controller.toggleAssignee(member.id)}
            >
              <OptionLeadingVisual option={member} />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  checked && "font-medium"
                )}
              >
                {member.label}
              </span>
              <OptionCount count={member.count} />
            </FilterRow>
          );
        })}
    </>
  );
}

export function StatusFilterContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({ controller, viewModel }: FilterPopoverProps<TStatus, TPriority>) {
  return (
    <OptionsFilterContent
      options={viewModel.statusOptions}
      searchPlaceholder={useLabels(viewModel.labels).filterSearchPlaceholder}
      selectedValues={controller.filters.statuses}
      onToggle={controller.toggleStatus}
    />
  );
}

export function PriorityFilterContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({ controller, viewModel }: FilterPopoverProps<TStatus, TPriority>) {
  return (
    <OptionsFilterContent
      options={viewModel.priorityOptions}
      searchPlaceholder={useLabels(viewModel.labels).filterSearchPlaceholder}
      selectedValues={controller.filters.priorities}
      onToggle={controller.togglePriority}
    />
  );
}

export function DateFilterContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  field = TableDateFilterField.CreatedAt,
  datePresetOptions,
}: {
  controller: TableFiltersController<TStatus, TPriority>;
  field?: TableDateFilterField;
  datePresetOptions?: TableFilterDatePresetOption[];
}) {
  const currentPreset =
    controller.filters.date?.field === field ? controller.filters.date.preset : null;
  const presets = datePresetOptions ?? DEFAULT_DATE_PRESETS;

  return (
    <>
      {presets.map((preset) => {
        const selected = currentPreset === preset.value;
        return (
          <DropdownMenuItem
            key={preset.value}
            onSelect={() => {
              if (currentPreset === preset.value) {
                controller.setDateFilter(null);
                return;
              }
              controller.setDateFilter({
                field,
                preset: preset.value,
              });
            }}
          >
            <span className={cn("flex-1", selected && "font-medium")}>
              {preset.label}
            </span>
            {selected && <CheckIcon className="ml-auto size-4" />}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

export function TagsFilterContent<
  TStatus extends string = string,
  TPriority extends string = string,
>({ controller, viewModel }: FilterPopoverProps<TStatus, TPriority>) {
  return (
    <TagRows
      emptyLabel={useLabels(viewModel.labels).noTags}
      options={viewModel.tagOptions ?? []}
      selectedTagIds={controller.filters.tagIds}
      toggleTag={controller.toggleTag}
    />
  );
}

function OptionsSubmenu<TValue extends string>({
  count,
  emptyLabel,
  label,
  options,
  searchPlaceholder,
  selectedValues,
  submenuClassName,
  onToggle,
  onSearchChange,
}: {
  count: number;
  emptyLabel?: string;
  label: string;
  options: TableFilterOption<TValue>[];
  searchPlaceholder: string;
  selectedValues: TValue[];
  submenuClassName: string;
  onToggle: (value: TValue) => void;
  onSearchChange?: (search: string) => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{label}</span>
        {count > 0 && (
          <span className="text-muted-foreground text-xs">{count}</span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className={submenuClassName}>
          <OptionsFilterContent
            emptyLabel={emptyLabel}
            options={options}
            searchPlaceholder={searchPlaceholder}
            selectedValues={selectedValues}
            onSearchChange={onSearchChange}
            onToggle={onToggle}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

export function OptionsFilterContent<TValue extends string>({
  emptyLabel,
  options,
  searchPlaceholder,
  selectedValues,
  onToggle,
  onSearchChange,
}: {
  emptyLabel?: string;
  options: TableFilterOption<TValue>[];
  searchPlaceholder: string;
  selectedValues: TValue[];
  onToggle: (value: TValue) => void;
  onSearchChange?: (search: string) => void;
}) {
  const [search, setSearch] = useState("");
  const heldOptions = useHeldMenuOptions(options);

  if (options.length === 0 && emptyLabel) {
    return <DropdownMenuItem disabled>{emptyLabel}</DropdownMenuItem>;
  }

  const filteredOptions = heldOptions.filter((option) =>
    (option.searchText ?? option.label).toLowerCase().includes(search.toLowerCase())
  );

  return (
    <>
      <SubMenuSearch
        onChange={(value) => { setSearch(value); onSearchChange?.(value); }}
        placeholder={searchPlaceholder}
        value={search}
      />
      {filteredOptions.map((option, index) => {
        const checked = selectedValues.includes(option.id);
        const previousOption = filteredOptions[index - 1];
        const showSectionLabel =
          option.sectionLabel &&
          option.sectionLabel !== previousOption?.sectionLabel;
        return (
          <Fragment key={option.id}>
            {showSectionLabel && (
              <DropdownMenuLabel className="px-2 pt-2 pb-1 text-muted-foreground text-xs">
                {option.sectionLabel}
              </DropdownMenuLabel>
            )}
            <FilterRow
              checked={checked}
              onToggle={() => onToggle(option.id)}
            >
              <FilterOptionContent checked={checked} option={option} />
              <OptionCount count={option.count} />
            </FilterRow>
          </Fragment>
        );
      })}
    </>
  );
}

export function FilterGroupContent({
  clearLabel = "Clear",
  group,
  searchPlaceholder = "Filter...",
}: {
  clearLabel?: string;
  group: FilterMenuGroup;
  searchPlaceholder?: string;
}) {
  if (group.kind === "range") {
    return <RangeFilterContent clearLabel={clearLabel} group={group} />;
  }
  return (
    <OptionsFilterContent
      emptyLabel={group.emptyLabel}
      options={group.options}
      searchPlaceholder={searchPlaceholder}
      selectedValues={group.selectedValues}
      onSearchChange={group.onSearchChange}
        onToggle={group.onToggle}
    />
  );
}

function AssigneeSubmenu<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  viewModel,
  labels,
}: FilterPopoverProps<TStatus, TPriority> & {
  labels: Required<TableFilterLabels>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{labels.assignee}</span>
        {controller.filters.assigneeIds.length > 0 && (
          <span className="text-muted-foreground text-xs">
            {controller.filters.assigneeIds.length}
          </span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-64">
          <AssigneeFilterContent controller={controller} viewModel={viewModel} />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function DatesSubmenu<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  datePresetOptions,
  labels,
}: {
  controller: TableFiltersController<TStatus, TPriority>;
  datePresetOptions: TableFilterDatePresetOption[];
  labels: Required<TableFilterLabels>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{labels.dates}</span>
        {controller.filters.date && (
          <span className="text-muted-foreground text-xs">1</span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-48">
          <DateFieldSubmenu
            controller={controller}
            datePresetOptions={datePresetOptions}
            field={TableDateFilterField.CreatedAt}
            label={labels.createdDate}
          />
          <DateFieldSubmenu
            controller={controller}
            datePresetOptions={datePresetOptions}
            field={TableDateFilterField.UpdatedAt}
            label={labels.updatedDate}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function DateFieldSubmenu<
  TStatus extends string = string,
  TPriority extends string = string,
>({
  controller,
  datePresetOptions,
  field,
  label,
}: {
  controller: TableFiltersController<TStatus, TPriority>;
  datePresetOptions: TableFilterDatePresetOption[];
  field: TableDateFilterField;
  label: string;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{label}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-44">
          <DateFilterContent
            controller={controller}
            datePresetOptions={datePresetOptions}
            field={field}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function TagsSubmenu({
  labels,
  options,
  selectedTagIds,
  toggleTag,
}: {
  labels: Required<TableFilterLabels>;
  options: TableFilterOption[];
  selectedTagIds: string[];
  toggleTag: (tagId: string) => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <span className="flex-1">{labels.tags}</span>
        {selectedTagIds.length > 0 && (
          <span className="text-muted-foreground text-xs">
            {selectedTagIds.length}
          </span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="w-56">
          <TagRows
            emptyLabel={labels.noTags}
            options={options}
            selectedTagIds={selectedTagIds}
            toggleTag={toggleTag}
          />
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

function useLabels(labels?: TableFilterLabels): Required<TableFilterLabels> {
  return useMemo(
    () => ({
      ...TABLE_FILTER_DEFAULT_LABELS,
      ...labels,
    }),
    [labels]
  );
}


function TagRows({
  emptyLabel,
  options,
  selectedTagIds,
  toggleTag,
}: {
  emptyLabel: string;
  options: TableFilterOption[];
  selectedTagIds: string[];
  toggleTag: (tagId: string) => void;
}) {
  const heldOptions = useHeldMenuOptions(options);

  if (options.length === 0) {
    return <DropdownMenuItem disabled>{emptyLabel}</DropdownMenuItem>;
  }

  return (
    <>
      {heldOptions.map((tag) => (
        <FilterRow
          checked={selectedTagIds.includes(tag.id)}
          key={tag.id}
          onToggle={() => toggleTag(tag.id)}
        >
          <TagVisual option={tag} />
          <span className="min-w-0 flex-1 truncate">{tag.label}</span>
          <OptionCount count={tag.count} />
        </FilterRow>
      ))}
    </>
  );
}

function quickFilterChips<
  TStatus extends string = string,
  TPriority extends string = string,
>(
  controller: TableFiltersController<TStatus, TPriority>,
  viewModel: TableFiltersViewModel<TStatus, TPriority>,
  labels: Required<TableFilterLabels>
): QuickFilterChip[] {
  if (viewModel.facetGroups || viewModel.hideQuickToggles) {
    return [];
  }
  const { filters } = controller;
  const chips: QuickFilterChip[] = [];
  const currentUser = viewModel.currentUser;
  if (!viewModel.hideAssignee && currentUser) {
    chips.push({
      id: "assign-to-me",
      label: labels.assignToMe,
      leading: (
        <PersonAvatar
          avatarUrl={currentUser.avatarUrl}
          className="size-[18px] shrink-0"
          fallbackClassName="text-[9px]"
          initials={getInitials(currentUser.name)}
          name={currentUser.name}
        />
      ),
      onToggle: controller.toggleAssignToMe,
      pressed: filters.assignToMe,
    });
  }
  if (!viewModel.hideCompletedToggle) {
    chips.push({
      id: "hide-completed",
      label: labels.hideCompletedItems,
      onToggle: controller.toggleHideCompletedItems,
      pressed: filters.hideCompletedItems,
    });
  }
  if (!viewModel.hideFavoritesToggle) {
    chips.push({
      id: "favorites-only",
      label: labels.favoritesOnly,
      onToggle: controller.toggleFavoritesOnly,
      pressed: filters.favoritesOnly,
    });
  }
  return chips;
}

const QUICK_FILTERS_HEADING = "Quick filters";
