import { ApiError } from "@logistics/api-client";
import type {
  CreateReportingDefinitionInput,
  ReportingDefinition,
  ReportingDefinitionGroupBy,
  ReportingDefinitionSource,
} from "@logistics/contracts";

export const DEFINITION_SOURCES: readonly ReportingDefinitionSource[] = [
  "summary",
  "operations",
  "kpi",
];

export const DEFINITION_GROUP_BYS: Record<
  ReportingDefinitionSource,
  readonly ReportingDefinitionGroupBy[]
> = {
  summary: ["customer", "route", "day"],
  operations: ["warehouse", "customer", "day"],
  kpi: ["warehouse", "customer", "day"],
};

export const DEFAULT_DEFINITION_GROUP_BY: Record<
  ReportingDefinitionSource,
  ReportingDefinitionGroupBy
> = {
  summary: "customer",
  operations: "warehouse",
  kpi: "warehouse",
};

export const SOURCE_LABEL_KEYS: Record<ReportingDefinitionSource, string> = {
  summary: "reporting.definitionSource.summary",
  operations: "reporting.definitionSource.operations",
  kpi: "reporting.definitionSource.kpi",
};

export const GROUP_BY_LABEL_KEYS: Record<ReportingDefinitionGroupBy, string> = {
  customer: "reporting.groupCustomer",
  route: "reporting.groupRoute",
  day: "reporting.groupDay",
  warehouse: "reporting.groupWarehouse",
};

export function groupByOptionsFor(
  source: ReportingDefinitionSource,
): readonly ReportingDefinitionGroupBy[] {
  return DEFINITION_GROUP_BYS[source];
}

export function defaultGroupByFor(source: ReportingDefinitionSource): ReportingDefinitionGroupBy {
  return DEFAULT_DEFINITION_GROUP_BY[source];
}

export interface DefinitionDraft {
  name: string;
  description: string;
  source: ReportingDefinitionSource;
  groupBy: ReportingDefinitionGroupBy;
}

export type DefinitionDraftError = "nameRequired" | "nameTooLong" | "descriptionTooLong";

export function emptyDefinitionDraft(): DefinitionDraft {
  return {
    name: "",
    description: "",
    source: "summary",
    groupBy: DEFAULT_DEFINITION_GROUP_BY.summary,
  };
}

export function definitionDraftFrom(definition: ReportingDefinition): DefinitionDraft {
  return {
    name: definition.name,
    description: definition.description ?? "",
    source: definition.source,
    groupBy: definition.groupBy,
  };
}

export function applyDefinitionSource(
  draft: DefinitionDraft,
  source: ReportingDefinitionSource,
): DefinitionDraft {
  return { ...draft, source, groupBy: defaultGroupByFor(source) };
}

export function validateDefinitionDraft(draft: DefinitionDraft): DefinitionDraftError | null {
  const name = draft.name.trim();
  if (!name) return "nameRequired";
  if (name.length > 100) return "nameTooLong";
  if (draft.description.trim().length > 500) return "descriptionTooLong";
  return null;
}

export function toCreateDefinitionInput(
  draft: DefinitionDraft,
): CreateReportingDefinitionInput {
  const description = draft.description.trim();
  return {
    name: draft.name.trim(),
    description: description ? description : null,
    source: draft.source,
    groupBy: draft.groupBy,
  };
}

export function isDefinitionConflict(error: unknown): boolean {
  return error instanceof ApiError && error.code === "CONFLICT";
}
