import { Hono, type Context } from "hono";
import { ZodError } from "zod";
import { findOrCreateUserProfileByPhone } from "../lib/db/user";
import { createComponentLogger, logError } from "../lib/logger";
import {
  executeAgentTool,
  type AgentToolName,
  type ToolRuntimeContext,
} from "../lib/tools";
import { isAuthorizedVapiRequest } from "../lib/vapi/request-auth";

const log = createComponentLogger("vapi-tools");

export const VAPI_TOOL_API_PATHS = {
  ragLookup: "/rag-lookup",
  searchForm: "/search-form",
  getFormFields: "/get-form-fields",
  fillField: "/fill-field",
} as const satisfies Record<AgentToolName, string>;

export const vapiToolRoutes = new Hono();

function safeToolError(error: unknown): string {
  if (error instanceof ZodError) {
    return "The tool arguments were invalid. Please check the form and field information and try again.";
  }

  if (error instanceof Error) {
    const safePrefixes = [
      "Caller identity is unavailable",
      "Form not found",
      "Form template is not ready",
      "Stored form field definitions are invalid",
      "Unknown field_id",
      "Invalid value",
      "A completed submission already exists",
      "Completed submissions cannot be changed",
    ];
    if (
      safePrefixes.some(
        (prefix) =>
          error.message.startsWith(prefix) ||
          error.message.includes("must be provided as") ||
          error.message.includes("is required and cannot be empty")
      )
    ) {
      return error.message;
    }
  }

  return "The tool could not be completed. Please try again.";
}

function resolvedStaticValue(value: unknown): string | undefined {
  if (typeof value !== "string" || !value || value.includes("{{")) {
    return undefined;
  }
  return value;
}

async function buildRuntimeContext(
  body: Record<string, unknown>
): Promise<ToolRuntimeContext> {
  const phoneNumber = resolvedStaticValue(body._phone_number);
  const callId = resolvedStaticValue(body._call_id);
  let userId: string | undefined;

  if (phoneNumber) {
    const profile = await findOrCreateUserProfileByPhone(phoneNumber);
    userId = profile.id;
  }

  return { userId, phoneNumber, callId };
}

function toolHandler(toolName: AgentToolName) {
  return async (c: Context) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return c.json({ error: "Tool request body must be a JSON object" }, 400);
    }

    const {
      _phone_number: _phoneNumber,
      _call_id: _callId,
      ...toolArguments
    } = body as Record<string, unknown>;

    let context: ToolRuntimeContext = {};
    try {
      context = await buildRuntimeContext(body as Record<string, unknown>);
      const result = await executeAgentTool(toolName, toolArguments, context);
      return c.json(result);
    } catch (error) {
      logError(log, "Vapi REST tool execution failed", error, {
        callId: context.callId,
        userId: context.userId,
        toolName,
      });
      return c.json({ ok: false, error: safeToolError(error) });
    }
  };
}

vapiToolRoutes.use("*", async (c, next) => {
  const expectedToken = process.env.VAPI_WEBHOOK_TOKEN;
  if (!expectedToken) {
    log.error("VAPI_WEBHOOK_TOKEN is not configured");
    return c.json({ error: "Vapi tool authentication is not configured" }, 503);
  }
  if (
    !isAuthorizedVapiRequest(c.req.header("Authorization"), expectedToken)
  ) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

vapiToolRoutes.post(VAPI_TOOL_API_PATHS.ragLookup, toolHandler("ragLookup"));
vapiToolRoutes.post(VAPI_TOOL_API_PATHS.searchForm, toolHandler("searchForm"));
vapiToolRoutes.post(VAPI_TOOL_API_PATHS.getFormFields, toolHandler("getFormFields"));
vapiToolRoutes.post(VAPI_TOOL_API_PATHS.fillField, toolHandler("fillField"));
