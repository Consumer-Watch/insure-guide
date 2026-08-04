import { fillFieldTool } from "./form-fill";
import { formSearchTool } from "./form-search";
import { getFormFieldsTool } from "./get-form-fields";
import { ragLookupTool } from "./question-answering";
import type { ToolRuntimeContext } from "./context";
import type { AgentTool } from "./types";

export const agentTools = {
  ragLookup: ragLookupTool,
  fillField: fillFieldTool,
  getFormFields: getFormFieldsTool,
  searchForm: formSearchTool,
} as const;

export type AgentToolName = keyof typeof agentTools;

export const AGENT_TOOL_NAMES = Object.freeze(
  Object.keys(agentTools) as AgentToolName[]
);

export function isAgentToolName(value: string): value is AgentToolName {
  return Object.hasOwn(agentTools, value);
}

export async function executeAgentTool(
  name: AgentToolName,
  rawInput: unknown,
  context: ToolRuntimeContext
): Promise<unknown> {
  const selected = agentTools[name] as AgentTool;
  const input = selected.inputSchema.parse(rawInput);
  return selected.execute(input, context);
}

export type AgentTools = typeof agentTools;

export type { AgentTool } from "./types";
export type { ToolRuntimeContext } from "./context";
