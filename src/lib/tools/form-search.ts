import { z } from "zod";
import { annotatedFieldSchema } from "../forms/field-schema";
import { createAdminClient } from "../supabase";
import type { AgentTool } from "./types";

interface FormSearchRecord {
  id: string;
  form_name: string;
  form_fields: unknown;
  annotation_status: string;
  last_updated_at: string;
}

export function formatFormSearchResult(form: FormSearchRecord) {
  const fields = z.array(annotatedFieldSchema).parse(form.form_fields);
  return {
    form_id: form.id,
    form_name: form.form_name,
    metadata: {
      status: form.annotation_status,
      last_updated_at: form.last_updated_at,
    },
    fields: fields.map((field) => ({
      field_id: field.field_key,
      label: field.label,
      description: field.description,
      required: field.required,
      type: field.field_type,
      options: field.options?.map(({ value, label }) => ({ value, label })),
    })),
  };
}

export async function searchForms(formName: string) {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("forms")
    .select("id, form_name, form_fields, annotation_status, last_updated_at")
    .eq("annotation_status", "ready")
    .ilike("form_name", `%${formName.trim()}%`)
    .order("last_updated_at", { ascending: false });

  if (error) throw error;

  if (!data || data.length === 0) {
    return { found: false, match_count: 0, forms: [] };
  }

  return {
    found: true,
    match_count: data.length,
    forms: data.map((form) => formatFormSearchResult(form)),
  };
}

export const formSearchInputSchema = z.object({
  form_name: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("The form name or partial form name provided by the caller."),
});

export const formSearchTool: AgentTool<typeof formSearchInputSchema> = {
  description:
    "Search the forms stored in the database by name. Returns matching form IDs and their stored field definitions, including field IDs and caller-facing labels. Use this before filling any form.",
  inputSchema: formSearchInputSchema,
  execute: async ({ form_name }) => searchForms(form_name),
};
