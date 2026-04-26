import { FastifyInstance } from "fastify";
import { Queue } from "bullmq";
import { z } from "zod";
import { db } from "../lib/db";
function parseGitHubUrl(url: string): { owner: string; name: string } {
  const cleaned = url.trim().replace(/\.git$/, "").replace(/\/$/, "");
  const match = cleaned.match(/github\.com\/([^/]+)\/([^/]+)/);
  if (!match) throw new Error("Invalid GitHub URL: " + url);
  return { owner: match[1], name: match[2] };
}
import { redis } from "../lib/redis";

const ingestQueue = new Queue("ingest", { connection: redis });

const SubmitRepoSchema = z.object({
  url: z.string().url(),
  githubToken: z.string().optional(),
});

export async function repoRoutes(fastify: FastifyInstance) {
  // POST /api/repos — submit a repo for ingestion
  fastify.post("/", async (request, reply) => {
    const body = SubmitRepoSchema.safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: body.error.flatten() });
    }

    const { url, githubToken } = body.data;

    let parsed: { owner: string; name: string };
    try {
      parsed = parseGitHubUrl(url);
    } catch {
      return reply.status(400).send({ error: "Invalid GitHub URL" });
    }

    // Check if already indexed
    const existing = await db.repository.findUnique({
      where: { githubUrl: url },
      include: { jobs: { orderBy: { createdAt: "desc" }, take: 1 } },
    });

    if (existing?.status === "COMPLETED") {
      return reply.send({ repositoryId: existing.id, status: "already_indexed" });
    }

    if (existing?.status === "CLONING" || existing?.status === "PARSING" || existing?.status === "EMBEDDING") {
      const latestJob = existing.jobs[0];
      return reply.send({
        repositoryId: existing.id,
        jobId: latestJob?.id,
        status: "in_progress",
      });
    }

    // Create or reset repository record
    const repo = await db.repository.upsert({
      where: { githubUrl: url },
      create: {
        githubUrl: url,
        owner: parsed.owner,
        name: parsed.name,
        fullName: `${parsed.owner}/${parsed.name}`,
        status: "PENDING",
      },
      update: {
        status: "PENDING",
        errorMessage: null,
      },
    });

    // Create job record
    const job = await db.job.create({
      data: {
        repositoryId: repo.id,
        type: "INGEST",
        status: "QUEUED",
      },
    });

    // Enqueue BullMQ job
    await ingestQueue.add(
      "ingest",
      {
        repositoryId: repo.id,
        jobId: job.id,
        githubToken,
      },
      {
        jobId: job.id,
        attempts: 3,
        backoff: { type: "exponential", delay: 5000 },
        removeOnComplete: { age: 86400 },
        removeOnFail: { age: 604800 },
      }
    );

    return reply.status(202).send({
      repositoryId: repo.id,
      jobId: job.id,
      status: "queued",
    });
  });

  // GET /api/repos — list all repositories
  fastify.get("/", async (request, reply) => {
    const repos = await db.repository.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        fullName: true,
        description: true,
        language: true,
        stars: true,
        status: true,
        lastIndexedAt: true,
        createdAt: true,
        _count: { select: { files: true } },
      },
    });
    return repos;
  });

  // GET /api/repos/:id — get single repo with stats
  fastify.get<{ Params: { id: string } }>("/:id", async (request, reply) => {
    const repo = await db.repository.findUnique({
      where: { id: request.params.id },
      include: {
        _count: { select: { files: true } },
        jobs: { orderBy: { createdAt: "desc" }, take: 5 },
      },
    });

    if (!repo) return reply.status(404).send({ error: "Repository not found" });
    return repo;
  });

  // GET /api/repos/:id/files — list files in a repo
  fastify.get<{ Params: { id: string }; Querystring: { path?: string } }>(
    "/:id/files",
    async (request, reply) => {
      const files = await db.file.findMany({
        where: {
          repositoryId: request.params.id,
          ...(request.query.path
            ? { path: { startsWith: request.query.path } }
            : {}),
        },
        select: {
          id: true,
          path: true,
          language: true,
          sizeBytes: true,
          lineCount: true,
          docSummary: true,
          _count: { select: { chunks: true } },
        },
        orderBy: { path: "asc" },
      });

      return files;
    }
  );

  // DELETE /api/repos/:id — remove a repo and all its data
  fastify.delete<{ Params: { id: string } }>("/:id", async (request, reply) => {
    await db.repository.delete({ where: { id: request.params.id } });
    return { success: true };
  });
}
