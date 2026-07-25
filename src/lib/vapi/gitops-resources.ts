import { z } from "zod";
import { agentTools, type AgentToolName } from "../tools";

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
  rag_lookup: [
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
  return {
    type: "function",
    async: false,
    function: {
      name,
      description: selected.description,
      strict: true,
      parameters: jsonSchemaForTool(name),
    },
    messages: toolMessages[name],
  };
}
