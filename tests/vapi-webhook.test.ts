import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import app from "../src";
import { isAuthorizedVapiRequest } from "../src/lib/vapi/request-auth";
import { resolveAssistantId } from "../src/lib/vapi/assistant-bindings";

const webhookToken = "vapi-webhook-token-that-is-long-enough";
const assistantId = "11111111-1111-4111-8111-111111111111";
const originalToken = process.env.VAPI_WEBHOOK_TOKEN;
const originalAssistantId = process.env.VAPI_ASSISTANT_ID;

beforeAll(() => {
  process.env.VAPI_WEBHOOK_TOKEN = webhookToken;
  process.env.VAPI_ASSISTANT_ID = assistantId;
});

afterAll(() => {
  if (originalToken === undefined) {
    delete process.env.VAPI_WEBHOOK_TOKEN;
  } else {
    process.env.VAPI_WEBHOOK_TOKEN = originalToken;
  }
  if (originalAssistantId === undefined) {
    delete process.env.VAPI_ASSISTANT_ID;
  } else {
    process.env.VAPI_ASSISTANT_ID = originalAssistantId;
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

  test("accepts status updates with nullable Vapi call fields", async () => {
    const response = await webhookRequest({
      type: "status-update",
      status: "ended",
      endedReason: "assistant-request-returned-no-assistant",
      inboundPhoneCallDebuggingArtifacts: {
        assistantRequestError: "Couldn't Get Assistant. Assistant Request Did Not Return One.",
      },
      call: {
        id: "call-status-1",
        assistantId: null,
        phoneNumber: null,
        analysis: null,
      },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "received",
      type: "status-update",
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

  test("rejects tool request bodies sent to the event webhook", async () => {
    const response = await app.request("/webhook/vapi", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${webhookToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        form_id: "not-a-uuid",
        field_id: "first_name",
        value: "Ada",
      }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Invalid Vapi payload",
    });
  });
});

describe("Vapi REST tool APIs", () => {
  test("requires bearer authentication", async () => {
    const response = await app.request("/api/tools/search-form", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ form_name: "Medicaid" }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  test("exposes fillField at its own REST endpoint", async () => {
    const response = await app.request("/api/tools/fill-field", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${webhookToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
      _phone_number: "{{ customer.number }}",
      _call_id: "call-api-tool-1",
      form_id: "not-a-uuid",
      field_id: "first_name",
      value: "Ada",
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: false,
      error:
        "The tool arguments were invalid. Please check the form and field information and try again.",
    });
  });

  test.each([
    ["/api/tools/rag-lookup", {}],
    ["/api/tools/search-form", {}],
    ["/api/tools/get-form-fields", {}],
  ])("exposes %s", async (path, body) => {
    const response = await app.request(path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${webhookToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: false,
      error:
        "The tool arguments were invalid. Please check the form and field information and try again.",
    });
  });
});

describe("Form ingestion state contract", () => {
  test.each([undefined, "D", "District of Columbia", "D1"])(
    "rejects invalid state %p before processing a PDF",
    async (state) => {
      const form = new FormData();
      form.set("form_name", "Medicaid Form");
      if (state !== undefined) form.set("state", state);

      const response = await app.request("/api/forms/ingest", {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "Missing or invalid 'state' parameter: expected a two-letter code",
      });
    }
  );
});

describe("Vapi assistant bindings", () => {
  test("supports one explicit binding without a hardcoded fallback", () => {
    expect(
      resolveAssistantId({
        directAssistantId: assistantId,
        bindingsFile: "/does/not/exist",
      })
    ).toBe(assistantId);
  });
});
