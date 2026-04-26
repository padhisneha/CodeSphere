import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();
import pino from "pino";
import { createIngestWorker } from "./ingest.worker";

const logger = pino({
  name: "workers",
  transport: { target: "pino-pretty" },
});

async function main() {
  logger.info("Starting CodeSphere workers...");

  const ingestWorker = createIngestWorker();

  logger.info("Ingest worker started. Waiting for jobs...");

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down workers...");
    await ingestWorker.close();
    process.exit(0);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  logger.error(err, "Worker startup failed");
  process.exit(1);
});
