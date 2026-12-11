"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

type ListReadErrorAlertProps = {
  title: string;
  description?: string;
  action?: ReactNode;
};

export function ListReadErrorAlert({
  title,
  description,
  action,
}: Readonly<ListReadErrorAlertProps>): ReactNode {
  return (
    <Alert variant="error">
      <TriangleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="flex flex-col items-start gap-3">
        {description}
        {action}
      </AlertDescription>
    </Alert>
  );
}
