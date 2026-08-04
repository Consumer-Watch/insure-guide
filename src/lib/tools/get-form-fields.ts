import { z } from "zod";
import { annotatedFieldSchema } from "../forms/field-schema";
import { getFormTemplate } from "../forms/submission-service";
import type { AgentTool } from "./types";

export const getFormFieldsInputSchema = z.object({
  form_id: z
    .string()
    .uuid()
    .describe("The form ID returned by searchForm.selectedForm."),
});

export const getFormFieldsTool: AgentTool<typeof getFormFieldsInputSchema> = {
  description:
    "Get the fillable fields for a selected form. Call this immediately after searchForm returns selectedForm, before asking for or saving any form field value.",
  inputSchema: getFormFieldsInputSchema,
  execute: async ({ form_id }) => {
    const form = await getFormTemplate(form_id);
    const fields = z.array(annotatedFieldSchema).parse(form.form_fields);

    return {
      result: "form_fields_found",
      instruction:
        "Use only these field_id values, labels, descriptions, types, and options when collecting and saving form answers.",
      form: {
        form_id: form.id,
        form_name: form.form_name,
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
  },
};
