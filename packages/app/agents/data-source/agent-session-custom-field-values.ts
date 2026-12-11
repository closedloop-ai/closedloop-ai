import {
  CustomFieldEntityType,
  type CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import { readEntityCustomFieldValues } from "../../custom-fields/lib/read-entity-custom-field-values";

export type AgentSessionCustomFieldValuesRead = {
  customFieldValues?(id: string): Promise<readonly CustomFieldValueDetail[]>;
};

export function httpAgentSessionCustomFieldValuesRead(api: {
  get<T>(path: string): Promise<T>;
}): Required<AgentSessionCustomFieldValuesRead> {
  return {
    customFieldValues: (id) =>
      readEntityCustomFieldValues(api, CustomFieldEntityType.Session, id),
  };
}
