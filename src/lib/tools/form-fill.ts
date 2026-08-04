import { z } from "zod";
import {
  type AnnotatedField,
  annotatedFieldSchema,
  parseCheckboxValue,
  validateFieldValue,
} from "../forms/field-schema";
import {
  createSubmission,
  getFormTemplate,
  getProgress,
  setFieldValues,
} from "../forms/submission-service";
import type { AgentTool } from "./types";

export const fillFieldInputSchema = z.object({
  form_id: z
    .string()
    .uuid()
    .describe("The database form ID returned by searchForm.selectedForm."),
  field_id: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("The stored field_id returned by getFormFields for the selected form."),
  value: z
    .string()
    .max(2_000)
    .describe("The value the caller provided for this form field."),
});

function canonicalChoiceValue(field: AnnotatedField, rawValue: string): string {
  const normalized = rawValue.trim().toLocaleLowerCase();
  const option = field.options?.find(
    (candidate) =>
      candidate.value.toLocaleLowerCase() === normalized ||
      candidate.label.toLocaleLowerCase() === normalized
  );

  if (!option) {
    const allowed = (field.options ?? [])
      .map((candidate) => `${candidate.label} (${candidate.value})`)
      .join(", ");
    throw new Error(
      `Invalid value for ${field.label}. Use one of the stored options: ${allowed}`
    );
  }

  return option.value;
}

function normalizeFieldValue(field: AnnotatedField, rawValue: string): string {
  const value = rawValue.trim();

  if (field.field_type === "radio") {
    return canonicalChoiceValue(field, value);
  }

  if (field.field_type === "checkbox") {
    const values = parseCheckboxValue(value).map((item) =>
      canonicalChoiceValue(field, item)
    );
    return JSON.stringify([...new Set(values)]);
  }

  if (field.field_type === "date" && value) {
    const parsed = z.iso.date().safeParse(value);
    if (!parsed.success) {
      throw new Error(`${field.label} must be provided as YYYY-MM-DD`);
    }
  }

  return value;
}

export const fillFieldTool: AgentTool<typeof fillFieldInputSchema> = {
  description:
    "Save one caller-provided value to a database-backed form draft. The form_id must come from searchForm.selectedForm and field_id from getFormFields. Call once per field, and use the stored option value for choice fields.",
  inputSchema: fillFieldInputSchema,
  execute: async ({ form_id, field_id, value }, context) => {
    if (!context.userId && !context.phoneNumber) {
      throw new Error("Caller identity is unavailable");
    }

    const form = await getFormTemplate(form_id);
    if (form.annotation_status !== "ready") {
      throw new Error("Form template is not ready for submissions");
    }

    const parsedFields = z.array(annotatedFieldSchema).safeParse(form.form_fields);
    if (!parsedFields.success) {
      throw new Error("Stored form field definitions are invalid");
    }

    const field = parsedFields.data.find(
      (candidate) => candidate.field_key === field_id
    );
    if (!field) {
      throw new Error(`Unknown field_id for the selected form: ${field_id}`);
    }

    const normalizedValue = normalizeFieldValue(field, value);
    if (field.required && !normalizedValue) {
      throw new Error(`${field.label} is required and cannot be empty`);
    }
    validateFieldValue(field, normalizedValue);

    const submission = await createSubmission(form_id, {
      userId: context.userId,
      phoneNumber: context.phoneNumber,
    });
    await setFieldValues(form_id, submission.id, {
      [field.field_key]: normalizedValue,
    });
    const progress = await getProgress(form_id, submission.id);

    return {
      result: "saved",
      form_id,
      form_name: form.form_name,
      field_id: field.field_key,
      field_label: field.label,
      value: normalizedValue,
      progress: {
        filled: progress.filled.length,
        total: progress.total,
        required_remaining: progress.required_missing,
      },
    };
  },
};
