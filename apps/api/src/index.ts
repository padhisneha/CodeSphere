import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config();
import Fastify from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { repoRoutes } from "./routes/repos";
import { searchRoutes } from "./routes/search";
import { jobRoutes } from "./routes/jobs";
import { docsRoutes } from "./routes/docs";
import { chatRoutes } from "./routes/chat";
import { graphRoutes } from "./routes/graph";
import { prRoutes } from "./routes/pr";

const server = Fastify({
  logger: {
    transport:
      process.env.NODE_ENV === "development"
        ? { target: "pino-pretty" }
        : undefined,
  },
});

async function bootstrap() {
  // Plugins
  await server.register(cors, {
    origin: process.env.FRONTEND_URL ?? "http://localhost:3000",
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    exposedHeaders: ["Content-Type"],
    credentials: true,
  });

  await server.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
  });

  // Routes
  await server.register(repoRoutes, { prefix: "/api/repos" });
  await server.register(searchRoutes, { prefix: "/api/search" });
  await server.register(jobRoutes, { prefix: "/api/jobs" });
  await server.register(docsRoutes, { prefix: "/api/docs" });
  await server.register(chatRoutes, { prefix: "/api/chat" });
  await server.register(graphRoutes, { prefix: "/api/graph" });
  await server.register(prRoutes, { prefix: "/api/pr" });

  // Health check
  server.get("/health", async () => ({ status: "ok", ts: Date.now() }));

  const port = parseInt(process.env.PORT ?? "4000");
  await server.listen({ port, host: "0.0.0.0" });
  server.log.info(`API running on port ${port}`);
}

bootstrap().catch((err) => {
  console.error("Failed to start API server:", err);
  process.exit(1);
});
