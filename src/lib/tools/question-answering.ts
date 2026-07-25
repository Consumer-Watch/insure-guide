import { z } from "zod";
import { executeRagLookup } from "./rag-lookup";
import type { AgentTool } from "./types";

export const ragLookupInputSchema = z.object({
  query: z
    .string()
    .min(1)
    .describe("The user's natural-language question to search against the knowledge base."),
  match_count: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe("Maximum number of document chunks to return. Defaults to 5."),
  state: z
    .string()
    .optional()
    .describe("Optional US state filter, e.g. dc."),
});

export const ragLookupTool: AgentTool<typeof ragLookupInputSchema> = {
  description:
    "Search the InsureGuide knowledge base for verified healthcare program and policy information. " +
    "Use whenever the caller asks a factual healthcare program, policy, eligibility, or enrollment question.",
  inputSchema: ragLookupInputSchema,
  execute: async ({ query, match_count, state }) =>
    executeRagLookup({
      query,
      matchCount: match_count,
      state,
    }),
};
