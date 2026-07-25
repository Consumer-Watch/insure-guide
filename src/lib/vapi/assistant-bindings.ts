import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const stageSchema = z.enum(["dev", "prod"]);
export type VapiStage = z.infer<typeof stageSchema>;

const bindingsSchema = z.object({
  assistants: z.object({
    dev: z.string().uuid().optional(),
    prod: z.string().uuid().optional(),
  }),
});

export interface AssistantBindingOptions {
  stage?: string;
  directAssistantId?: string;
  devAssistantId?: string;
  prodAssistantId?: string;
  bindingsFile?: string;
}

export function resolveVapiStage(value?: string): VapiStage {
  return stageSchema.parse(value ?? "dev");
}

export function resolveAssistantId(
  options: AssistantBindingOptions = {}
): string | undefined {
  const stage = resolveVapiStage(options.stage ?? process.env.VAPI_STAGE);
  const direct = options.directAssistantId;
  if (direct) return z.string().uuid().parse(direct);

  const stageSpecific =
    stage === "prod"
      ? options.prodAssistantId ?? process.env.VAPI_PROD_ASSISTANT_ID
      : options.devAssistantId ?? process.env.VAPI_DEV_ASSISTANT_ID;
  if (stageSpecific) return z.string().uuid().parse(stageSpecific);

  const bindingsFile =
    options.bindingsFile ??
    process.env.VAPI_BINDINGS_FILE ??
    "vapi/runtime-bindings.json";

  try {
    const file = readFileSync(resolve(bindingsFile), "utf8");
    return bindingsSchema.parse(JSON.parse(file)).assistants[stage];
  } catch {
    return undefined;
  }
}
