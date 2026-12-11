import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import type { SessionsCustomFieldsController } from "@repo/app/agents/components/sessions/sessions-list-custom-fields";
import { useSessionsCustomFieldsController } from "@repo/app/agents/hooks/use-sessions-custom-fields-controller";
import { useMemo } from "react";
import { withoutCustomFieldDefinitionWrites } from "../../shared/without-custom-field-definition-writes";

export function useDesktopSessionsCustomFieldsController(
  hasCustomFieldOperands: boolean,
  items: readonly AgentSessionListItem[]
): SessionsCustomFieldsController | undefined {
  const controller = useSessionsCustomFieldsController(items, {
    enabled: hasCustomFieldOperands,
  });
  return useMemo(
    () =>
      controller ? withoutCustomFieldDefinitionWrites(controller) : undefined,
    [controller]
  );
}
