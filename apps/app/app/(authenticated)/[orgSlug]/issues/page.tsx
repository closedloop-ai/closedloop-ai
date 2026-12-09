"use client";

import { IssuesIndexView } from "@repo/app/issues/components/issues-index-view";
import { Header } from "../../components/header";

const ISSUES_LABEL = "Issues";

export default function IssuesPage() {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <IssuesIndexView
        nestedRows
        renderHeader={(action) => (
          <Header breadcrumbs={[{ label: ISSUES_LABEL }]}>{action}</Header>
        )}
      />
    </div>
  );
}
