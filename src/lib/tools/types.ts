import type { z } from "zod";
import type { ToolRuntimeContext } from "./context";

export interface AgentTool<TSchema extends z.ZodType = z.ZodType> {
  description: string;
  inputSchema: TSchema;
  execute(
    input: z.infer<TSchema>,
    context: ToolRuntimeContext
  ): Promise<unknown>;
}
