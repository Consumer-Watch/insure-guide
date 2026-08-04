import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { AGENT_TOOL_NAMES } from "../../src/lib/tools";
import {
  createVapiAssistantResource,
  VAPI_SYSTEM_PROMPT,
} from "../../src/lib/vapi/agent-config";
import { createVapiToolResource } from "../../src/lib/vapi/gitops-resources";

const remote = Bun.argv.includes("--remote");
const section = Bun.argv.includes("--prompt")
  ? "prompt"
  : Bun.argv.includes("--tools")
    ? "tools"
    : Bun.argv.includes("--assistant")
      ? "assistant"
      : "all";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function configuredAssistantId(): string {
  const direct = process.env.VAPI_ASSISTANT_ID?.trim();
  if (direct) return z.string().uuid().parse(direct);

  const bindings = z
    .object({
      assistants: z.object({
        main: z.string().uuid(),
      }),
    })
    .parse(
      JSON.parse(
        readFileSync(resolve("vapi/runtime-bindings.json"), "utf8")
      )
    );
  return bindings.assistants.main;
}

async function vapiGet(
  path: string,
  token: string
): Promise<Record<string, unknown>> {
  const baseUrl = process.env.VAPI_BASE_URL ?? "https://api.vapi.ai";
  const response = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`Vapi API ${response.status}: ${await response.text()}`);
  }
  return response.json() as Promise<Record<string, unknown>>;
}

function printView(document: {
  source: string;
  assistant: Record<string, unknown>;
  attachedTools: unknown;
  warnings?: string[];
}): void {
  let output: unknown = document;
  if (section === "assistant") output = document.assistant;
  if (section === "tools") output = document.attachedTools;
  if (section === "prompt") {
    const model = z
      .object({
        messages: z.array(z.unknown()).default([]),
      })
      .passthrough()
      .parse(document.assistant.model);
    output = model.messages;
  }
  console.log(JSON.stringify(output, null, 2));
}

if (!remote) {
  const attachedTools = Object.fromEntries(
    AGENT_TOOL_NAMES.map((name) => [name, createVapiToolResource(name)])
  );
  if (section === "tools") {
    console.log(JSON.stringify(attachedTools, null, 2));
    process.exit(0);
  }
  if (section === "prompt") {
    console.log(
      JSON.stringify(
        [{ role: "system", content: VAPI_SYSTEM_PROMPT }],
        null,
        2
      )
    );
    process.exit(0);
  }
  const warnings: string[] = [];
  if (!process.env.VAPI_PUBLIC_BASE_URL?.trim()) {
    process.env.VAPI_PUBLIC_BASE_URL =
      "https://vapi-public-base-url-required.invalid";
    warnings.push(
      "VAPI_PUBLIC_BASE_URL is unset; the displayed server URL is a placeholder."
    );
  }
  const assistant = createVapiAssistantResource();
  printView({
    source: "local-code",
    assistant,
    attachedTools,
    warnings,
  });
  process.exit(0);
}

const token = required("VAPI_API_KEY");
const assistantId = configuredAssistantId();
const assistant = await vapiGet(`/assistant/${assistantId}`, token);
const model = z
  .object({
    toolIds: z.array(z.string().uuid()).default([]),
    tools: z.array(z.unknown()).optional(),
  })
  .passthrough()
  .parse(assistant.model);
const savedTools = await Promise.all(
  model.toolIds.map((id) => vapiGet(`/tool/${id}`, token))
);

printView({
  source: "remote-vapi",
  assistant,
  attachedTools: {
    saved: savedTools,
    inline: model.tools ?? [],
  },
});
