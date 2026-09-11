import type { Capabilities, WorkspaceCurrency } from "../../domain/model.js";
import {
  dataInvalid,
  isRecord,
  requireNonemptyString,
  requireRecord,
  requireString,
} from "./shared.js";
import type { WorkspaceNormalization } from "./types.js";

export function normalizeWorkspace(
  raw: unknown,
  expectedWorkspaceId: string,
): WorkspaceNormalization {
  const source = requireRecord(raw);
  const idValue = source.id;
  let id = expectedWorkspaceId;
  if (idValue !== undefined) {
    id = requireNonemptyString(idValue);
    if (id !== expectedWorkspaceId) {
      return dataInvalid();
    }
  }

  const name = requireNonemptyString(source.name);
  if (
    !Array.isArray(source.features) ||
    !source.features.every((feature) => typeof feature === "string")
  ) {
    return dataInvalid();
  }

  const rawCurrencies = source.currencies;
  if (rawCurrencies !== undefined && !Array.isArray(rawCurrencies)) {
    return dataInvalid();
  }
  const currencies: WorkspaceCurrency[] = [];
  if (Array.isArray(rawCurrencies)) {
    for (const currency of rawCurrencies) {
      if (!isRecord(currency)) {
        return dataInvalid();
      }
      if (
        currency.isDefault !== undefined &&
        typeof currency.isDefault !== "boolean"
      ) {
        return dataInvalid();
      }
      const code =
        currency.code === undefined || currency.code === null
          ? ""
          : requireString(currency.code);
      currencies.push({ code, isDefault: currency.isDefault === true });
    }
  }

  return {
    workspace: { id, name, currencies },
    capabilities: {
      approvals: source.features.includes("APPROVAL"),
      expenses: source.features.includes("EXPENSES"),
    },
  };
}
