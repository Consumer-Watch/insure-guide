import { z } from "zod";
import { createAdminClient } from "../supabase";
import type { AgentTool } from "./types";

export interface FormSearchRecord {
  id: string;
  form_name: string;
  form_fields: unknown;
  annotation_status: string;
  last_updated_at: string;
  state: string | null;
}

export interface FormSearchRpc {
  (
    functionName: "search_forms",
    args: { search_query: string; filter_state: string | null }
  ): Promise<{ data: FormSearchRecord[] | null; error: unknown }>;
}

export function formatFormSearchResult(form: FormSearchRecord) {
  return {
    form_id: form.id,
    form_name: form.form_name,
    state: form.state,
  };
}

function normalizeState(state: string | undefined): string | null {
  return state?.trim().toUpperCase() || null;
}

export async function searchForms(
  formName: string,
  state?: string,
  rpc: FormSearchRpc = (functionName, args) =>
    createAdminClient().rpc(functionName, args) as unknown as ReturnType<FormSearchRpc>
) {
  const { data, error } = await rpc("search_forms", {
    search_query: formName.trim(),
    filter_state: normalizeState(state),
  });

  if (error) throw error;

  if (!data || data.length === 0) {
    return {
      result: "form_not_found",
      instruction: "No matching form was found. Tell the caller it is unavailable.",
      selectedForm: null,
    };
  }

  return {
    result: "form_found",
    instruction:
      "A matching form was found. Do not say it is unavailable. Call getFormFields with selectedForm.form_id before collecting or saving any field values.",
    selectedForm: formatFormSearchResult(data[0]),
  };
}

export const formSearchInputSchema = z.object({
  form_name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("The form name or partial form name provided by the caller."),
  state: z
    .string()
    .trim()
    .regex(/^[a-zA-Z]{2}$/)
    .optional()
    .describe(
      "Optional two-letter US state or district code, e.g. DC. Provide it whenever the caller's jurisdiction is known."
    ),
});

export const formSearchTool: AgentTool<typeof formSearchInputSchema> = {
  description:
    "Find the best matching stored form by name using order-independent word matching. Include the caller's two-letter state or district code whenever known. Returns one selected form with its ID; call getFormFields next to retrieve its fields.",
  inputSchema: formSearchInputSchema,
  execute: async ({ form_name, state }) => searchForms(form_name, state),
};
