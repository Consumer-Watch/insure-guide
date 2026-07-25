import app from "./index";
import { logger } from "./lib/logger";

const port = Number(process.env.PORT) || 3001;

logger.info(`Server listening on http://localhost:${port}`);
Bun.serve({ port, fetch: app.fetch });
