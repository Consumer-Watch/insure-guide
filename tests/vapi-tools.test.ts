import { describe, expect, test } from "bun:test";
import { agentTools, AGENT_TOOL_NAMES } from "../src/lib/tools";
import {
  createVapiAssistantResource,
  VAPI_RESOURCE_IDS,
  VAPI_SYSTEM_PROMPT,
} from "../src/lib/vapi/agent-config";
import { createVapiToolResource } from "../src/lib/vapi/gitops-resources";
import {
  searchForms,
} from "../src/lib/tools/form-search";

describe("Vapi tool registry", () => {
  test("exports exactly the four approved tools", () => {
    expect([...AGENT_TOOL_NAMES].sort()).toEqual([
      "fillField",
      "getFormFields",
      "ragLookup",
      "searchForm",
    ]);
    expect(Object.keys(agentTools).sort()).toEqual([
      "fillField",
      "getFormFields",
      "ragLookup",
      "searchForm",
    ]);
  });

  test("generates Vapi definitions directly from the registry", () => {
    for (const name of AGENT_TOOL_NAMES) {
      const resource = createVapiToolResource(name);
      expect(resource.type).toBe("apiRequest");
      expect(resource.method).toBe("POST");
      expect(resource.function.name).toBe(name);
      expect(resource.function.description).toBe(agentTools[name].description);
      expect(resource.body).toBeObject();
    }
  });

  test("keeps caller identity out of fillField arguments", () => {
    const schema = createVapiToolResource("fillField").body as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
      "field_id",
      "form_id",
      "value",
    ]);
    expect(schema.properties).not.toHaveProperty("user_id");
    expect(schema.properties).not.toHaveProperty("phone_number");
    expect(schema.required?.sort()).toEqual([
      "field_id",
      "form_id",
      "value",
    ]);
  });

  test("exposes an optional normalized state filter for searchForm", () => {
    const schema = createVapiToolResource("searchForm").body as {
      properties?: Record<string, unknown>;
      required?: string[];
    };

    expect(schema.properties).toHaveProperty("state");
    expect(schema.required).toEqual(["form_name"]);
  });

  test("requires a form ID for getFormFields", () => {
    const schema = createVapiToolResource("getFormFields").body as {
      properties?: Record<string, unknown>;
      required?: string[];
    };

    expect(schema.properties).toHaveProperty("form_id");
    expect(schema.required).toEqual(["form_id"]);
  });

  test("contains no form or field defaults in the Vapi prompt", () => {
    expect(VAPI_SYSTEM_PROMPT.toLocaleLowerCase()).not.toContain("dc-medicaid");
    expect(VAPI_SYSTEM_PROMPT.toLocaleLowerCase()).not.toContain(
      "dc medicaid schema"
    );
    expect(VAPI_SYSTEM_PROMPT).toContain("Never assume a default form");
  });

  test("calls the ranked search RPC with a normalized state filter", async () => {
    const calls: unknown[] = [];
    const result = await searchForms(
      "Medicaid Application Form for the District of Columbia",
      "dc",
      async (functionName, args) => {
        calls.push({ functionName, args });
        return {
          data: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              form_name: "Medicaid Form DC",
              state: "DC",
              annotation_status: "ready",
              last_updated_at: "2026-07-24T00:00:00.000Z",
              form_fields: [],
            },
          ],
          error: null,
        };
      }
    );

    expect(calls).toEqual([
      {
        functionName: "search_forms",
        args: {
          search_query: "Medicaid Application Form for the District of Columbia",
          filter_state: "DC",
        },
      },
    ]);
    expect(result).toMatchObject({
      result: "form_found",
      selectedForm: {
        form_id: "11111111-1111-4111-8111-111111111111",
        form_name: "Medicaid Form DC",
        state: "DC",
      },
    });
    expect(Object.keys(result).sort()).toEqual([
      "instruction",
      "result",
      "selectedForm",
    ]);
  });

  test("returns no matches and propagates RPC failures", async () => {
    await expect(
      searchForms("Medicaid", undefined, async () => ({ data: [], error: null }))
    ).resolves.toEqual({
      result: "form_not_found",
      instruction: "No matching form was found. Tell the caller it is unavailable.",
      selectedForm: null,
    });

    const databaseError = new Error("database unavailable");
    await expect(
      searchForms("Medicaid", undefined, async () => ({
        data: null,
        error: databaseError,
      }))
    ).rejects.toBe(databaseError);
  });

  test("attaches the four generated resources to the assistant", () => {
    process.env.VAPI_PUBLIC_BASE_URL = "https://voice.example.com";
    process.env.VAPI_SERVER_CREDENTIAL_ID =
      "22222222-2222-4222-8222-222222222222";
    const assistant = createVapiAssistantResource();
    expect(assistant.model.toolIds).toEqual([
      VAPI_RESOURCE_IDS.tools.ragLookup,
      VAPI_RESOURCE_IDS.tools.fillField,
      VAPI_RESOURCE_IDS.tools.getFormFields,
      VAPI_RESOURCE_IDS.tools.searchForm,
    ]);
    expect(assistant.serverMessages).toEqual([]);
    expect(assistant).not.toHaveProperty("server");

    const expectedUrls = {
      ragLookup: "https://voice.example.com/api/tools/rag-lookup",
      searchForm: "https://voice.example.com/api/tools/search-form",
      getFormFields: "https://voice.example.com/api/tools/get-form-fields",
      fillField: "https://voice.example.com/api/tools/fill-field",
    };
    for (const name of AGENT_TOOL_NAMES) {
      const tool = createVapiToolResource(name);
      expect(tool.url).toBe(expectedUrls[name]);
      expect(tool.credentialId).toBe(
        "22222222-2222-4222-8222-222222222222"
      );
      expect(tool.parameters).not.toContainEqual(
        expect.objectContaining({ key: "_tool_name" })
      );
    }
  });

  test("the active fill tool does not import the legacy form schema", async () => {
    const source = await Bun.file("src/lib/tools/form-fill.ts").text();
    expect(source).not.toContain("FORM_FIELD_MAP");
    expect(source).not.toContain("DC_MEDICAID_SCHEMA");
    expect(source).not.toContain("DEFAULT_FORM_ID");
    expect(source).not.toContain("../forms/service");
  });
});
