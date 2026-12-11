import { IssuesIndexView } from "@repo/app/issues/components/issues-index-view";

export function IssuesView() {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <IssuesIndexView nestedRows />
    </div>
  );
}
