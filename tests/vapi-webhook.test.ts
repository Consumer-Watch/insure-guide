import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import app from "../src";
import {
  isAuthorizedVapiRequest,
} from "../src/routes/vapi-webhook";
import { resolveAssistantId } from "../src/lib/vapi/assistant-bindings";

const webhookToken = "vapi-webhook-token-that-is-long-enough";
const assistantId = "11111111-1111-4111-8111-111111111111";
const originalToken = process.env.VAPI_WEBHOOK_TOKEN;
const originalAssistantId = process.env.VAPI_DEV_ASSISTANT_ID;

beforeAll(() => {
  process.env.VAPI_WEBHOOK_TOKEN = webhookToken;
  process.env.VAPI_DEV_ASSISTANT_ID = assistantId;
});

afterAll(() => {
  if (originalToken === undefined) {
    delete process.env.VAPI_WEBHOOK_TOKEN;
  } else {
    process.env.VAPI_WEBHOOK_TOKEN = originalToken;
  }
  if (originalAssistantId === undefined) {
    delete process.env.VAPI_DEV_ASSISTANT_ID;
  } else {
    process.env.VAPI_DEV_ASSISTANT_ID = originalAssistantId;
  }
});

function webhookRequest(message: Record<string, unknown>, token = webhookToken) {
  return app.request("/webhook/vapi", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message }),
  });
}

describe("Vapi webhook authentication", () => {
  test("uses a strict Bearer token", () => {
    expect(
      isAuthorizedVapiRequest(`Bearer ${webhookToken}`, webhookToken)
    ).toBe(true);
    expect(isAuthorizedVapiRequest(webhookToken, webhookToken)).toBe(false);
    expect(
      isAuthorizedVapiRequest("Bearer incorrect-token", webhookToken)
    ).toBe(false);
  });

  test("rejects unauthorized requests", async () => {
    const response = await webhookRequest(
      { type: "assistant-request" },
      "incorrect-token"
    );
    expect(response.status).toBe(401);
  });
});

describe("Vapi webhook contracts", () => {
  test("returns the code-managed assistant binding", async () => {
    const response = await webhookRequest({
      type: "assistant-request",
      call: { id: "call-1" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      assistantId,
      assistantOverrides: {
        variableValues: {
          previous_history: "No profile data available yet.",
          user_id: "",
          phone_number: "",
        },
      },
    });
  });

  test("returns a correlated error for an unknown tool", async () => {
    const response = await webhookRequest({
      type: "tool-calls",
      call: { id: "call-2" },
      user_data: { user_id: "22222222-2222-4222-8222-222222222222" },
      toolCallList: [
        {
          id: "tool-1",
          name: "not_allowed",
          arguments: {},
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      results: [
        {
          toolCallId: "tool-1",
          result: {
            ok: false,
            error: "Unknown tool: not_allowed",
          },
        },
      ],
    });
  });

  test("validates tool arguments before execution", async () => {
    const response = await webhookRequest({
      type: "tool-calls",
      call: { id: "call-3" },
      user_data: { user_id: "22222222-2222-4222-8222-222222222222" },
      toolCallList: [
        {
          id: "tool-2",
          name: "fillField",
          arguments: {
            form_id: "not-a-uuid",
            field_id: "first_name",
            value: "Ada",
          },
        },
      ],
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      results: [
        {
          toolCallId: "tool-2",
          result: {
            ok: false,
            error:
              "The tool arguments were invalid. Please check the form and field information and try again.",
          },
        },
      ],
    });
  });
});

describe("Vapi assistant bindings", () => {
  test("supports explicit stage bindings without a hardcoded fallback", () => {
    expect(
      resolveAssistantId({
        stage: "dev",
        directAssistantId: assistantId,
        bindingsFile: "/does/not/exist",
      })
    ).toBe(assistantId);
    expect(
      resolveAssistantId({
        stage: "prod",
        directAssistantId: "",
        prodAssistantId: "33333333-3333-4333-8333-333333333333",
        bindingsFile: "/does/not/exist",
      })
    ).toBe("33333333-3333-4333-8333-333333333333");
  });
});
