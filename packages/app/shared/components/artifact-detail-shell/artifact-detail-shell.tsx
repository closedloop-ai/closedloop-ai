"use client";

import {
  ARTIFACT_DETAIL_TAB_LABELS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import {
  UnderlineTabsList,
  UnderlineTabsTrigger,
} from "@repo/design-system/components/ui/primitives/underline-tabs";
import { Tabs, TabsContent } from "@repo/design-system/components/ui/tabs";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import {
  CircleAlertIcon,
  CircleDashedIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useArtifactDetailContentTab } from "./artifact-detail-content-only";

export const ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS = "max-w-[1648px]";

export const ArtifactDetailTabStateKind = {
  Unsupported: "unsupported",
  Partial: "partial",
  Stale: "stale",
} as const;
export type ArtifactDetailTabStateKind =
  (typeof ArtifactDetailTabStateKind)[keyof typeof ArtifactDetailTabStateKind];

export const ArtifactDetailNoticeTone = {
  Warning: "warning",
  Error: "error",
} as const;
export type ArtifactDetailNoticeTone =
  (typeof ArtifactDetailNoticeTone)[keyof typeof ArtifactDetailNoticeTone];

export type ArtifactDetailTabState =
  | {
      description: ReactNode;
      kind: typeof ArtifactDetailTabStateKind.Unsupported;
      title: string;
    }
  | {
      action?: { label: string; onSelect: () => void };
      description?: ReactNode;
      kind:
        | typeof ArtifactDetailTabStateKind.Partial
        | typeof ArtifactDetailTabStateKind.Stale;
      title: string;
      tone: ArtifactDetailNoticeTone;
    };

export function resolveArtifactDetailTab<Tab extends ArtifactDetailTab>(
  activeTab: ArtifactDetailTab,
  tabs: readonly Tab[]
): Tab | undefined {
  return tabs.find((tab) => tab === activeTab) ?? tabs[0];
}

export type ArtifactDetailShellProps<Tab extends ArtifactDetailTab> = {
  activeTab: ArtifactDetailTab;
  comments?: ReactNode;
  headerActions?: ReactNode;
  headerActionsTabs?: readonly Tab[];
  headerEnd?: ReactNode;
  headerEyebrow?: ReactNode;
  headerTitle?: string;
  headerTitleAdornment?: ReactNode;
  headerSubtitle?: string;
  belowTabs?: ReactNode;
  onActiveTabChange: (tab: Tab) => void;
  panels: Readonly<Record<Tab, ReactNode>>;
  keepMountedTabs?: readonly Tab[];
  onActivePanelReady?: (tab: Tab) => void;
  tabLabels?: Readonly<Partial<Record<Tab, string>>>;
  tabListLabel?: string;
  tabStates?: Readonly<Partial<Record<Tab, ArtifactDetailTabState>>>;
  tabs: readonly Tab[];
};

export function ArtifactDetailShell<Tab extends ArtifactDetailTab>({
  activeTab,
  belowTabs,
  comments,
  headerActions,
  headerActionsTabs,
  headerEnd,
  headerEyebrow,
  headerSubtitle,
  headerTitle,
  headerTitleAdornment,
  keepMountedTabs,
  onActivePanelReady,
  onActiveTabChange,
  panels,
  tabLabels,
  tabListLabel = "Artifact detail sections",
  tabStates,
  tabs,
}: ArtifactDetailShellProps<Tab>) {
  const contentTab = useArtifactDetailContentTab();
  const contentOnly = contentTab !== null;
  const shownTab = resolveArtifactDetailTab(contentTab ?? activeTab, tabs);
  const activeTriggerRef = useRef<HTMLButtonElement>(null);
  const previousTabRef = useRef(shownTab);
  const viewportElementRef = useRef<HTMLDivElement>(null);
  const {
    ref: measureViewport,
    width: viewportWidth,
    measured: viewportMeasured,
  } = useContainerWidth<HTMLDivElement>();
  const {
    ref: tabListRef,
    width: tabListWidth,
    measured: tabListMeasured,
  } = useContainerWidth<HTMLDivElement>();
  const viewportRef = useCallback(
    (element: HTMLDivElement | null) => {
      viewportElementRef.current = element;
      measureViewport(element);
    },
    [measureViewport]
  );
  useLayoutEffect(() => {
    if (previousTabRef.current !== shownTab) {
      activeTriggerRef.current?.focus({ preventScroll: true });
    }
    previousTabRef.current = shownTab;
    if (viewportMeasured && tabListMeasured && tabListWidth > viewportWidth) {
      revealTabInViewport(viewportElementRef.current, activeTriggerRef.current);
    }
  }, [
    shownTab,
    viewportWidth,
    tabListWidth,
    viewportMeasured,
    tabListMeasured,
  ]);
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<Tab>>(
    () => new Set(shownTab ? [shownTab] : [])
  );
  if (shownTab && !visitedTabs.has(shownTab)) {
    setVisitedTabs(new Set([...visitedTabs, shownTab]));
  }
  const actionTabs: readonly ArtifactDetailTab[] = headerActionsTabs ?? [
    ArtifactDetailTab.Artifact,
  ];
  const showHeaderActions =
    shownTab !== undefined && actionTabs.includes(shownTab);

  return (
    <Tabs
      className="relative min-h-0 flex-1 flex-row gap-0"
      data-slot="artifact-detail-shell"
      onValueChange={(value) => {
        const next = tabs.find((tab) => tab === value);
        if (next) {
          onActiveTabChange(next);
        }
      }}
      value={shownTab ?? ""}
    >
      <section className="flex min-w-0 flex-1 flex-col">
        {contentOnly ? null : (
          <ArtifactDetailIdentity
            eyebrow={headerEyebrow}
            subtitle={headerSubtitle}
            title={headerTitle}
            titleAdornment={headerTitleAdornment}
          />
        )}
        {contentOnly ? null : (
          <div className="flex min-h-12 shrink-0 flex-wrap items-end justify-between gap-x-3 gap-y-1 border-b px-4">
            <div
              className="-mx-1 min-w-0 basis-full scroll-p-1 overflow-x-auto p-1 sm:flex-1 sm:basis-auto"
              data-slot="artifact-detail-tabs-viewport"
              ref={viewportRef}
            >
              <UnderlineTabsList
                aria-label={tabListLabel}
                className="w-max min-w-full border-b-0 px-0 pt-0"
                ref={tabListRef}
              >
                {tabs.map((value) => (
                  <UnderlineTabsTrigger
                    className="h-10 px-3 py-0 text-sm"
                    key={value}
                    ref={value === shownTab ? activeTriggerRef : undefined}
                    value={value}
                  >
                    {tabLabels?.[value] ?? ARTIFACT_DETAIL_TAB_LABELS[value]}
                  </UnderlineTabsTrigger>
                ))}
              </UnderlineTabsList>
            </div>
            <div className="mb-2 flex min-w-0 flex-wrap items-center justify-end gap-2">
              {showHeaderActions ? headerActions : null}
              {headerEnd}
            </div>
          </div>
        )}
        {belowTabs && !contentOnly ? (
          <div
            className="shrink-0 border-b px-4 py-2"
            data-slot="artifact-detail-below-tabs"
          >
            {belowTabs}
          </div>
        ) : null}

        {tabs.map((value) => {
          const selected = value === shownTab;
          const mounted =
            selected ||
            (visitedTabs.has(value) &&
              keepMountedTabs?.includes(value) === true);
          return (
            <TabsContent
              className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
              forceMount={mounted ? true : undefined}
              hidden={!selected}
              key={value}
              value={value}
            >
              {mounted ? (
                <ArtifactDetailTabBody
                  onReady={onActivePanelReady}
                  selected={selected}
                  state={tabStates?.[value]}
                  tab={value}
                >
                  {panels[value]}
                </ArtifactDetailTabBody>
              ) : null}
            </TabsContent>
          );
        })}
      </section>

      {contentOnly ? null : comments}
    </Tabs>
  );
}

function ArtifactDetailTabBody<Tab extends ArtifactDetailTab>({
  children,
  onReady,
  selected,
  state,
  tab,
}: {
  children: ReactNode;
  onReady?: (tab: Tab) => void;
  selected: boolean;
  state: ArtifactDetailTabState | undefined;
  tab: Tab;
}) {
  useEffect(() => {
    if (selected) {
      onReady?.(tab);
    }
  }, [onReady, selected, tab]);
  if (state?.kind === ArtifactDetailTabStateKind.Unsupported) {
    return (
      <div
        className="flex min-h-0 flex-1 items-center justify-center p-6"
        data-artifact-tab-state={state.kind}
      >
        <div className="flex max-w-sm flex-col items-center gap-2 text-center">
          <CircleDashedIcon
            aria-hidden="true"
            className="size-6 text-muted-foreground"
          />
          <p className="font-medium text-sm">{state.title}</p>
          <p className="text-muted-foreground text-sm">{state.description}</p>
        </div>
      </div>
    );
  }
  if (state) {
    const NoticeIcon =
      state.tone === ArtifactDetailNoticeTone.Error
        ? CircleAlertIcon
        : TriangleAlertIcon;
    return (
      <>
        <Alert
          className="mx-4 mt-4 w-auto shrink-0"
          data-artifact-tab-state={state.kind}
          variant={state.tone}
        >
          <NoticeIcon aria-hidden="true" />
          <AlertTitle>{state.title}</AlertTitle>
          {state.description || state.action ? (
            <AlertDescription>
              {state.description}
              {state.action ? (
                <Button
                  className="mt-2"
                  onClick={state.action.onSelect}
                  size="sm"
                  variant="outline"
                >
                  {state.action.label}
                </Button>
              ) : null}
            </AlertDescription>
          ) : null}
        </Alert>
        {children}
      </>
    );
  }
  return children;
}

function ArtifactDetailIdentity({
  eyebrow,
  subtitle,
  title,
  titleAdornment,
}: {
  eyebrow: ReactNode;
  subtitle: string | undefined;
  title: string | undefined;
  titleAdornment: ReactNode;
}) {
  const hasTitleLine = Boolean(title || titleAdornment);
  if (!(eyebrow || hasTitleLine || subtitle)) {
    return null;
  }
  return (
    <div
      className="flex min-w-0 shrink-0 flex-col gap-1 px-4 pt-4 pb-3"
      data-slot="artifact-detail-identity"
    >
      {eyebrow ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground text-xs uppercase tracking-wide">
          {eyebrow}
        </div>
      ) : null}
      {hasTitleLine ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          {title ? (
            <p className="min-w-0 break-words font-semibold text-2xl tracking-tight">
              {title}
            </p>
          ) : null}
          {titleAdornment}
        </div>
      ) : null}
      {subtitle ? (
        <span
          className="truncate text-muted-foreground text-xs"
          title={subtitle}
        >
          {subtitle}
        </span>
      ) : null}
    </div>
  );
}

function revealTabInViewport(
  viewport: HTMLDivElement | null,
  trigger: HTMLButtonElement | null
) {
  if (!(viewport && trigger) || viewport.clientWidth === 0) {
    return;
  }
  const viewportBounds = viewport.getBoundingClientRect();
  const triggerBounds = trigger.getBoundingClientRect();
  const style = globalThis.getComputedStyle(viewport);
  const left =
    viewportBounds.left +
    viewport.clientLeft +
    (Number.parseFloat(style.scrollPaddingLeft) || 0);
  const right =
    viewportBounds.left +
    viewport.clientLeft +
    viewport.clientWidth -
    (Number.parseFloat(style.scrollPaddingRight) || 0);
  if (triggerBounds.left < left) {
    viewport.scrollLeft += triggerBounds.left - left;
  } else if (triggerBounds.right > right) {
    viewport.scrollLeft += triggerBounds.right - right;
  }
}
