import { Hono } from "hono";
import { cors } from "hono/cors";
import { handleVapiWebhook } from "./routes/vapi-webhook";
import { formRoutes } from "./routes/forms";
import { vapiToolRoutes } from "./routes/vapi-tools";

const app = new Hono();

app.use(
  "*",
  cors({
    origin: ["http://localhost:3000", "*"],
    allowMethods: ["GET", "POST", "OPTIONS", "PATCH"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

app.get("/", (c) =>
  c.json({
    status: "ok",
    service: "insure-guide-api",
    message: "InsureGuide control plane",
  })
);

app.get("/health", (c) =>
  c.json({
    status: "ok",
    service: "backend",
    timestamp: new Date().toISOString(),
  })
);

app.post("/webhook/vapi", handleVapiWebhook);
app.route("/api/tools", vapiToolRoutes);
app.route("/api/forms", formRoutes);

export default app;
