import { FastifyInstance } from "fastify";
import { db } from "../lib/db";

export async function jobRoutes(fastify: FastifyInstance) {
  // GET /api/jobs/:id — poll job status
  fastify.get<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const job = await db.job.findUnique({
      where: { id: request.params.id },
      include: {
        repository: {
          select: { id: true, fullName: true, status: true },
        },
      },
    });

    if (!job) return reply.status(404).send({ error: "Job not found" });
    return job;
  });

  /**
   * GET /api/jobs/:id/stream — SSE endpoint for real-time progress.
   * Frontend connects here and receives progress events as they happen.
   */
  fastify.get<{ Params: { id: string } }>(
    "/:id/stream",
    async (request, reply) => {
      reply.raw.setHeader("Content-Type", "text/event-stream");
      reply.raw.setHeader("Cache-Control", "no-cache");
      reply.raw.setHeader("Connection", "keep-alive");
      reply.raw.setHeader("X-Accel-Buffering", "no"); // Disable nginx buffering
      reply.raw.flushHeaders();

      const send = (data: object) => {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      const POLL_INTERVAL_MS = 1500;
      let done = false;

      const poll = async () => {
        const job = await db.job.findUnique({
          where: { id: request.params.id },
          select: {
            status: true,
            progress: true,
            progressMsg: true,
            errorMessage: true,
            result: true,
            repository: {
              select: { status: true },
            },
          },
        });

        if (!job) {
          send({ type: "error", message: "Job not found" });
          reply.raw.end();
          done = true;
          return;
        }

        send({
          type: "progress",
          status: job.status,
          progress: job.progress,
          message: job.progressMsg,
          repoStatus: job.repository?.status,
        });

        if (job.status === "COMPLETED") {
          send({ type: "complete", result: job.result });
          reply.raw.end();
          done = true;
        } else if (job.status === "FAILED") {
          send({ type: "error", message: job.errorMessage });
          reply.raw.end();
          done = true;
        }
      };

      await poll();

      const interval = setInterval(async () => {
        if (done) {
          clearInterval(interval);
          return;
        }
        await poll();
      }, POLL_INTERVAL_MS);

      // Clean up if client disconnects
      request.raw.on("close", () => {
        clearInterval(interval);
        done = true;
      });

      // Keep connection alive with a comment every 30s
      const keepAlive = setInterval(() => {
        if (!done) reply.raw.write(": keepalive\n\n");
      }, 30_000);

      request.raw.on("close", () => clearInterval(keepAlive));

      // Await indefinitely — Fastify will not send a response
      await new Promise<void>((resolve) => {
        request.raw.on("close", resolve);
      });
    }
  );
}
