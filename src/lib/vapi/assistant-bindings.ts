import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const bindingsSchema = z.object({
  assistants: z.object({
    main: z.string().uuid().optional(),
  }),
});

export interface AssistantBindingOptions {
  directAssistantId?: string;
  bindingsFile?: string;
}

export function resolveAssistantId(
  options: AssistantBindingOptions = {}
): string | undefined {
  const direct =
    options.directAssistantId ?? process.env.VAPI_ASSISTANT_ID;
  if (direct) return z.string().uuid().parse(direct);

  const bindingsFile =
    options.bindingsFile ??
    process.env.VAPI_BINDINGS_FILE ??
    "vapi/runtime-bindings.json";

  try {
    const file = readFileSync(resolve(bindingsFile), "utf8");
    return bindingsSchema.parse(JSON.parse(file)).assistants.main;
  } catch {
    return undefined;
  }
}
