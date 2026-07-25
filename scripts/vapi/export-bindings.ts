import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const resourceStateSchema = z.object({ uuid: z.string().uuid() });
const stateSchema = z.object({
  assistants: z.record(z.string(), resourceStateSchema),
});

const org = process.env.VAPI_ORG_SLUG ?? "insure-guide";
const statePath = resolve(`vapi/.vapi-state.${org}.json`);
const outputPath = resolve("vapi/runtime-bindings.json");

const state = stateSchema.parse(JSON.parse(readFileSync(statePath, "utf8")));
const dev = state.assistants["insure-guide-dev"]?.uuid;
const prod = state.assistants["insure-guide-prod"]?.uuid;

if (!dev && !prod) {
  throw new Error(
    `No InsureGuide assistant bindings were found in ${statePath}`
  );
}

await Bun.write(
  outputPath,
  `${JSON.stringify(
    {
      assistants: {
        ...(dev ? { dev } : {}),
        ...(prod ? { prod } : {}),
      },
    },
    null,
    2
  )}\n`
);

console.log(`Wrote non-secret runtime bindings to ${outputPath}`);
