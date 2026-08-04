import { z } from "zod";
import { agentTools, type AgentToolName } from "../tools";
import { createVapiApiRequestTarget } from "./agent-config";

function jsonSchemaForTool(name: AgentToolName): Record<string, unknown> {
  const schema = z.toJSONSchema(agentTools[name].inputSchema, {
    target: "draft-7",
    unrepresentable: "throw",
  }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

const toolMessages: Record<
  AgentToolName,
  Array<Record<string, unknown>>
> = {
  ragLookup: [
    {
      type: "request-start",
      blocking: false,
      content: "Let me check the current information for you.",
    },
    {
      type: "request-response-delayed",
      timingMilliseconds: 4_000,
      content: "I'm still checking that information.",
    },
  ],
  searchForm: [
    {
      type: "request-start",
      blocking: false,
      content: "Let me find that form.",
    },
  ],
  getFormFields: [
    {
      type: "request-start",
      blocking: false,
      content: "Let me pull up the fields for that form.",
    },
  ],
  fillField: [
    {
      type: "request-start",
      blocking: false,
      content: "I'll save that answer now.",
    },
  ],
};

export function createVapiToolResource(name: AgentToolName) {
  const selected = agentTools[name];
  const target = createVapiApiRequestTarget(name);
  return {
    type: "apiRequest",
    method: "POST",
    url: target.url,
    timeoutSeconds: 20,
    credentialId: target.credentialId,
    body: jsonSchemaForTool(name),
    parameters: [
      { key: "_phone_number", value: "{{ customer.number }}" },
      { key: "_call_id", value: "{{ call.id }}" },
    ],
    function: {
      name,
      description: selected.description,
    },
    messages: toolMessages[name],
  };
}
