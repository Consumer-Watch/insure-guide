import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { AGENT_TOOL_NAMES } from "../../src/lib/tools";
import { resolveVapiStage } from "../../src/lib/vapi/assistant-bindings";

const bindingsSchema = z.object({
  assistants: z.object({
    dev: z.string().uuid().optional(),
    prod: z.string().uuid().optional(),
  }),
});

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const apiKey = required("VAPI_API_KEY");
const stage = resolveVapiStage(process.env.VAPI_STAGE);
const baseUrl = process.env.VAPI_BASE_URL ?? "https://api.vapi.ai";
const bindings = bindingsSchema.parse(
  JSON.parse(readFileSync(resolve("vapi/runtime-bindings.json"), "utf8"))
);
const assistantId =
  (stage === "prod"
    ? process.env.VAPI_PROD_ASSISTANT_ID
    : process.env.VAPI_DEV_ASSISTANT_ID) ?? bindings.assistants[stage];

if (!assistantId) {
  throw new Error(`No ${stage} assistant binding is available`);
}

async function vapiGet(path: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    throw new Error(`Vapi API ${response.status}: ${await response.text()}`);
  }
  return response.json() as Promise<Record<string, unknown>>;
}

const assistant = await vapiGet(`/assistant/${assistantId}`);
const model = z
  .object({ toolIds: z.array(z.string().uuid()) })
  .passthrough()
  .parse(assistant.model);
const remoteToolNames = await Promise.all(
  model.toolIds.map(async (id) => {
    const remote = await vapiGet(`/tool/${id}`);
    return z
      .object({
        function: z.object({ name: z.string() }).passthrough(),
      })
      .passthrough()
      .parse(remote).function.name;
  })
);

const expected = [...AGENT_TOOL_NAMES].sort();
const actual = [...remoteToolNames].sort();
if (JSON.stringify(expected) !== JSON.stringify(actual)) {
  throw new Error(
    `Deployed Vapi tools differ from src/lib/tools/index.ts. Expected ${expected.join(", ")}, received ${actual.join(", ")}`
  );
}

const publicBaseUrl =
  stage === "prod"
    ? process.env.VAPI_PROD_PUBLIC_BASE_URL?.trim() ||
      process.env.VAPI_PUBLIC_BASE_URL?.trim()
    : process.env.VAPI_DEV_PUBLIC_BASE_URL?.trim() ||
      process.env.VAPI_PUBLIC_BASE_URL?.trim();
if (publicBaseUrl) {
  const health = await fetch(
    `${publicBaseUrl.replace(/\/$/, "")}/health`
  );
  if (!health.ok) {
    throw new Error(`Hono health check failed with ${health.status}`);
  }
}

console.log(
  JSON.stringify(
    {
      status: "ok",
      stage,
      assistantId,
      tools: actual,
      backendChecked: Boolean(publicBaseUrl),
    },
    null,
    2
  )
);
