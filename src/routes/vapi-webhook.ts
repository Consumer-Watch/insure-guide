import type { Context } from "hono";
import { z, ZodError } from "zod";
import { saveConversationHistory } from "../lib/db/conversation";
import {
  findOrCreateUserProfileByPhone,
  formatProfileForPrompt,
  getUserProfileById,
} from "../lib/db/user";
import { getLongTermMemory } from "../lib/memory/conversation-memory";
import { createComponentLogger, logError } from "../lib/logger";
import {
  executeAgentTool,
  isAgentToolName,
  type ToolRuntimeContext,
} from "../lib/tools";
import { resolveAssistantId } from "../lib/vapi/assistant-bindings";
import { isAuthorizedVapiRequest } from "../lib/vapi/request-auth";

const log = createComponentLogger("vapi-webhook");

const callSchema = z
  .object({
    id: z.string().nullish(),
    orgId: z.string().nullish(),
    assistantId: z.string().nullish(),
    phoneNumberId: z.string().nullish(),
    status: z.string().nullish(),
    type: z.string().nullish(),
    customer: z
      .object({ number: z.string().nullish() })
      .passthrough()
      .nullish(),
    phoneNumber: z
      .object({ number: z.string().nullish() })
      .passthrough()
      .nullish(),
    analysis: z
      .object({ summary: z.string().nullish() })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const transcriptMessageSchema = z
  .object({
    role: z.string(),
    content: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough();

const toolCallSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    arguments: z.unknown().optional(),
    parameters: z.unknown().optional(),
  })
  .passthrough();

const vapiMessageSchema = z
  .object({
    type: z.string().min(1),
    timestamp: z.number().optional(),
    status: z.string().nullish(),
    startedAt: z.string().optional(),
    endedAt: z.string().optional(),
    cost: z.number().optional(),
    call: callSchema.optional(),
    customer: z
      .object({
        number: z.string().optional(),
        metadata: z.object({ user_id: z.string().optional() }).passthrough().optional(),
      })
      .passthrough()
      .optional(),
    user_data: z.object({ user_id: z.string().optional() }).passthrough().optional(),
    toolCallList: z.array(toolCallSchema).optional(),
    artifact: z
      .object({
        messages: z.array(transcriptMessageSchema).optional(),
        transcript: z.string().optional(),
      })
      .passthrough()
      .optional(),
    analysis: z.object({ summary: z.string().optional() }).passthrough().optional(),
    endedReason: z.string().optional(),
    inboundPhoneCallDebuggingArtifacts: z
      .object({
        error: z.string().nullish(),
        assistantRequestError: z.string().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

const vapiPayloadSchema = z.object({
  message: vapiMessageSchema,
});

type VapiMessage = z.infer<typeof vapiMessageSchema>;

function extractPhone(message: VapiMessage): string | undefined {
  return (
    message.customer?.number ??
    message.call?.customer?.number ??
    message.call?.phoneNumber?.number
  );
}

function extractUserId(message: VapiMessage): string | undefined {
  return message.user_data?.user_id ?? message.customer?.metadata?.user_id;
}

async function withDeadline<T>(
  operation: Promise<T>,
  timeoutMs: number
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Operation exceeded ${timeoutMs}ms deadline`)),
      timeoutMs
    );
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolveRuntimeContext(
  message: VapiMessage
): Promise<ToolRuntimeContext> {
  const phoneNumber = extractPhone(message);
  let userId = extractUserId(message);

  if (phoneNumber) {
    const profile = await findOrCreateUserProfileByPhone(phoneNumber);
    userId = profile.id;
  }

  return {
    userId,
    phoneNumber,
    callId: message.call?.id,
  };
}

function parseToolArguments(value: unknown): unknown {
  if (typeof value !== "string") return value ?? {};
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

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

async function handleToolCalls(message: VapiMessage) {
  const toolCalls = message.toolCallList ?? [];
  if (toolCalls.length === 0) {
    return {
      error: "tool-calls message did not include toolCallList",
      status: 400 as const,
    };
  }

  let context: ToolRuntimeContext;
  try {
    context = await resolveRuntimeContext(message);
  } catch (error) {
    logError(log, "Vapi caller context resolution failed", error, {
      callId: message.call?.id,
    });
    return {
      results: toolCalls.map((toolCall) => ({
        toolCallId: toolCall.id,
        result: {
          ok: false,
          error: "Caller context could not be loaded. Please try again.",
        },
      })),
    };
  }
  const results: Array<{
    toolCallId: string;
    result: unknown;
  }> = [];

  for (const toolCall of toolCalls) {
    if (!isAgentToolName(toolCall.name)) {
      results.push({
        toolCallId: toolCall.id,
        result: {
          ok: false,
          error: `Unknown tool: ${toolCall.name}`,
        },
      });
      continue;
    }

    try {
      const result = await executeAgentTool(
        toolCall.name,
        parseToolArguments(toolCall.arguments ?? toolCall.parameters),
        context
      );
      results.push({
        toolCallId: toolCall.id,
        result,
      });
    } catch (error) {
      logError(log, "Vapi tool execution failed", error, {
        callId: context.callId,
        userId: context.userId,
        toolName: toolCall.name,
        toolCallId: toolCall.id,
      });
      results.push({
        toolCallId: toolCall.id,
        result: {
          ok: false,
          error: safeToolError(error),
        },
      });
    }
  }

  return { results };
}

async function buildAssistantContext(message: VapiMessage) {
  const phoneNumber = extractPhone(message);
  let userId = extractUserId(message);
  let contextString = "No profile data available yet.";

  if (phoneNumber) {
    const profile = await findOrCreateUserProfileByPhone(phoneNumber);
    userId = profile.id;
    const longTerm = await getLongTermMemory({
      userId: profile.id,
      phoneNumber,
    });
    contextString = `${formatProfileForPrompt(profile)}

LONG-TERM MEMORY:
${longTerm}`;
  } else if (userId) {
    const profile = await getUserProfileById(userId);
    const longTerm = await getLongTermMemory({ userId });
    contextString = `${formatProfileForPrompt(profile)}

LONG-TERM MEMORY:
${longTerm}`;
  }

  return { phoneNumber, userId, contextString };
}

export async function handleVapiWebhook(c: Context) {
  const expectedToken = process.env.VAPI_WEBHOOK_TOKEN;
  if (!expectedToken) {
    log.error("VAPI_WEBHOOK_TOKEN is not configured");
    return c.json({ error: "Vapi webhook authentication is not configured" }, 503);
  }
  if (
    !isAuthorizedVapiRequest(c.req.header("Authorization"), expectedToken)
  ) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  let requestBody: unknown;
  try {
    requestBody = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }

  const parsedPayload = vapiPayloadSchema.safeParse(requestBody);
  if (!parsedPayload.success) {
    return c.json(
      {
        error: "Invalid Vapi payload",
        issues: parsedPayload.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400
    );
  }

  const message = parsedPayload.data.message;

  switch (message.type) {
    case "assistant-request": {
      const assistantId = resolveAssistantId();
      if (!assistantId) {
        log.error("No Vapi assistant binding is configured");
        return c.json({ error: "Vapi assistant is not configured" }, 503);
      }

      let context = {
        phoneNumber: extractPhone(message),
        userId: extractUserId(message),
        contextString: "No profile data available yet.",
      };
      try {
        context = await withDeadline(buildAssistantContext(message), 1_500);
      } catch (error) {
        logError(log, "assistant-request context lookup failed", error, {
          callId: message.call?.id,
          phoneNumber: context.phoneNumber,
          userId: context.userId,
        });
      }

      return c.json({
        assistantId,
        assistantOverrides: {
          variableValues: {
            previous_history: context.contextString,
            user_id: context.userId ?? "",
            phone_number: context.phoneNumber ?? "",
          },
        },
      });
    }

    case "tool-calls": {
      const response = await handleToolCalls(message);
      if ("status" in response) {
        return c.json({ error: response.error }, response.status);
      }
      return c.json(response);
    }

    case "end-of-call-report": {
      const phoneNumber = extractPhone(message);
      let userId = extractUserId(message);
      const callId = message.call?.id;
      const transcriptMessages = (message.artifact?.messages ?? [])
        .filter((msg) => msg.role !== "system")
        .map((msg) => ({
          role: msg.role,
          message: msg.message ?? msg.content ?? "",
        }));

      if (phoneNumber) {
        const profile = await findOrCreateUserProfileByPhone(phoneNumber);
        userId = profile.id;
      }

      if (!userId || !callId) {
        log.warn("end-of-call-report missing identity or call id", {
          userId,
          phoneNumber,
          callId,
        });
        return c.json({ error: "Missing identity or call id" }, 400);
      }

      const fallbackSummary = transcriptMessages
        .map((entry) => `${entry.role}: ${entry.message}`)
        .join("\n")
        .slice(0, 8_000)
        .trim();
      const summary =
        message.analysis?.summary ??
        message.call?.analysis?.summary ??
        (fallbackSummary || "Call completed without a summary.");

      await saveConversationHistory({
        userId,
        phoneNumber,
        sessionId: callId,
        source: "vapi",
        transcript: transcriptMessages,
        summary,
        metadata: {
          call_id: callId,
          organization_id: message.call?.orgId ?? null,
          assistant_id: message.call?.assistantId ?? null,
          phone_number_id: message.call?.phoneNumberId ?? null,
          call_type: message.call?.type ?? null,
          call_status: message.call?.status ?? null,
          started_at: message.startedAt ?? null,
          ended_at: message.endedAt ?? null,
          ended_reason: message.endedReason ?? null,
          cost: message.cost ?? null,
        },
      });

      return c.json({ status: "success", callId, summarized: true });
    }

    case "status-update": {
      log.warn("Vapi status update", {
        callId: message.call?.id ?? undefined,
        status: message.status ?? undefined,
        endedReason: message.endedReason ?? undefined,
        hasAssistantRequestError: Boolean(
          message.inboundPhoneCallDebuggingArtifacts?.assistantRequestError
        ),
      });
      return c.json({ status: "received", type: message.type });
    }

    default:
      return c.json({ status: "ignored", type: message.type });
  }
}
