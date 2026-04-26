import { FastifyInstance } from "fastify";
import { z } from "zod";
import OpenAI from "openai";
import { db } from "../lib/db";

let _openai: OpenAI | null = null;
function getOpenAI() {
  if (!_openai) _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

const MODEL = "gpt-4o";
const MAX_FILE_CHARS = 12_000; // ~3k tokens — enough for most files

// ─── Prompt templates ────────────────────────────────────────────────────────

function fileDocPrompt(path: string, language: string, content: string): string {
  return `You are a senior software engineer writing concise technical documentation.

Analyze this ${language} file and respond with ONLY valid JSON, no markdown, no explanation.

File: ${path}

\`\`\`${language}
${content.slice(0, MAX_FILE_CHARS)}
\`\`\`

Respond with exactly this JSON shape:
{
  "summary": "1-2 sentence description of what this file does",
  "purpose": "what problem this file solves or what role it plays in the codebase",
  "key_components": ["list", "of", "main", "exports", "classes", "or", "functions"],
  "dependencies": ["external", "packages", "or", "internal", "modules", "imported"]
}`;
}

function functionDocPrompt(
  name: string,
  language: string,
  code: string,
  level: "beginner" | "intermediate" | "expert"
): string {
  const levelInstructions = {
    beginner: "Explain as if to someone new to programming. Avoid jargon, use analogies.",
    intermediate: "Explain to a developer who knows the language but not this codebase.",
    expert: "Be concise and technical. Focus on edge cases, complexity, and design decisions.",
  };

  return `You are a senior ${language} engineer. ${levelInstructions[level]}

Analyze this function/class and respond with ONLY valid JSON, no markdown, no extra text.

\`\`\`${language}
${code.slice(0, 4000)}
\`\`\`

Respond with exactly this JSON shape:
{
  "description": "what this function/class does",
  "params": [{ "name": "param_name", "type": "type", "description": "what it is" }],
  "returns": "what is returned and when",
  "side_effects": "any mutations, I/O, or state changes (null if none)",
  "complexity": "time/space complexity if relevant (null if not applicable)",
  "example": "a short usage example as a code string"
}`;
}

function parseJSON(raw: string): any {
  // Strip markdown code fences if model adds them despite instructions
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

// ─── Routes ──────────────────────────────────────────────────────────────────

export async function docsRoutes(fastify: FastifyInstance) {

  // POST /api/docs/file/:fileId — generate docs for a single file
  fastify.post<{ Params: { fileId: string } }>(
    "/file/:fileId",
    async (request, reply) => {
      const file = await db.file.findUnique({
        where: { id: request.params.fileId },
        include: {
          chunks: {
            orderBy: { startLine: "asc" },
            select: { content: true },
          },
        },
      });

      if (!file) return reply.status(404).send({ error: "File not found" });

      // If already generated and not forced, return cached
      const force = (request.query as any).force === "true";
      if (file.docSummary && !force) {
        return {
          fileId: file.id,
          cached: true,
          summary: file.docSummary,
          purpose: file.docPurpose,
          keyComponents: file.docComponents,
        };
      }

      // Reconstruct file content from chunks (we don't store raw content)
      const content = file.chunks.map((c) => c.content).join("\n\n");
      if (!content.trim()) {
        return reply.status(422).send({ error: "File has no content" });
      }

      try {
        const response = await getOpenAI().chat.completions.create({
          model: MODEL,
          temperature: 0.1,
          max_tokens: 600,
          messages: [
            {
              role: "user",
              content: fileDocPrompt(file.path, file.language ?? "code", content),
            },
          ],
        });

        const raw = response.choices[0]?.message?.content ?? "{}";
        const parsed = parseJSON(raw);

        // Persist to DB
        await db.file.update({
          where: { id: file.id },
          data: {
            docSummary: parsed.summary ?? null,
            docPurpose: parsed.purpose ?? null,
            docComponents: parsed.key_components ?? [],
            docGeneratedAt: new Date(),
          },
        });

        return {
          fileId: file.id,
          cached: false,
          summary: parsed.summary,
          purpose: parsed.purpose,
          keyComponents: parsed.key_components,
          dependencies: parsed.dependencies,
        };
      } catch (err: any) {
        fastify.log.error({ err: err.message }, "File doc generation failed");
        return reply.status(500).send({ error: "Doc generation failed", detail: err.message });
      }
    }
  );

  // POST /api/docs/repo/:repoId — generate docs for ALL files in a repo (batch)
  fastify.post<{ Params: { repoId: string } }>(
    "/repo/:repoId",
    async (request, reply) => {
      const repo = await db.repository.findUnique({
        where: { id: request.params.repoId },
        select: { status: true },
      });

      if (!repo) return reply.status(404).send({ error: "Repository not found" });
      if (repo.status !== "COMPLETED") {
        return reply.status(409).send({ error: "Repository not fully indexed yet" });
      }

      // Get files that don't have docs yet
      const files = await db.file.findMany({
        where: {
          repositoryId: request.params.repoId,
          docSummary: null,
          language: { in: ["typescript", "javascript", "python", "go", "rust", "java"] },
        },
        select: { id: true },
        take: 50, // batch cap per request
      });

      // Return immediately — processing happens async
      reply.status(202).send({
        message: `Queued doc generation for ${files.length} files`,
        fileCount: files.length,
      });

      // Process in background (non-blocking)
      setImmediate(async () => {
        for (const file of files) {
          try {
            await generateFileDoc(file.id);
            await sleep(200); // rate limit buffer
          } catch (err: any) {
            fastify.log.warn({ fileId: file.id, err: err.message }, "Doc gen failed for file");
          }
        }
      });
    }
  );

  // GET /api/docs/explain/:chunkId — explain a specific chunk/function
  fastify.get<{
    Params: { chunkId: string };
    Querystring: { level?: string };
  }>("/explain/:chunkId", async (request, reply) => {
    const level = (request.query.level ?? "intermediate") as
      | "beginner"
      | "intermediate"
      | "expert";

    if (!["beginner", "intermediate", "expert"].includes(level)) {
      return reply.status(400).send({ error: "level must be beginner, intermediate, or expert" });
    }

    const chunk = await db.chunk.findUnique({
      where: { id: request.params.chunkId },
      include: { file: { select: { path: true, language: true } } },
    });

    if (!chunk) return reply.status(404).send({ error: "Chunk not found" });

    try {
      const response = await getOpenAI().chat.completions.create({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 800,
        messages: [
          {
            role: "user",
            content: functionDocPrompt(
              chunk.symbolName ?? "this code",
              chunk.file.language ?? "code",
              chunk.content,
              level
            ),
          },
        ],
      });

      const raw = response.choices[0]?.message?.content ?? "{}";
      const parsed = parseJSON(raw);

      return {
        chunkId: chunk.id,
        symbolName: chunk.symbolName,
        filePath: chunk.file.path,
        level,
        ...parsed,
      };
    } catch (err: any) {
      fastify.log.error({ err: err.message }, "Explain failed");
      return reply.status(500).send({ error: "Explanation failed", detail: err.message });
    }
  });

  // GET /api/docs/file/:fileId — get existing docs for a file (no generation)
  fastify.get<{ Params: { fileId: string } }>(
    "/file/:fileId",
    async (request, reply) => {
      const file = await db.file.findUnique({
        where: { id: request.params.fileId },
        select: {
          id: true,
          path: true,
          language: true,
          lineCount: true,
          sizeBytes: true,
          docSummary: true,
          docPurpose: true,
          docComponents: true,
          docGeneratedAt: true,
          chunks: {
            select: {
              id: true,
              symbolName: true,
              chunkType: true,
              startLine: true,
              endLine: true,
              content: true,
            },
            orderBy: { startLine: "asc" },
          },
        },
      });

      if (!file) return reply.status(404).send({ error: "File not found" });
      return file;
    }
  );
}

// ─── Shared helper (used by batch route) ────────────────────────────────────

async function generateFileDoc(fileId: string) {
  const file = await db.file.findUniqueOrThrow({
    where: { id: fileId },
    include: { chunks: { orderBy: { startLine: "asc" }, select: { content: true } } },
  });

  const content = file.chunks.map((c) => c.content).join("\n\n");
  if (!content.trim()) return;

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const response = await openai.chat.completions.create({
    model: MODEL,
    temperature: 0.1,
    max_tokens: 600,
    messages: [
      {
        role: "user",
        content: fileDocPrompt(file.path, file.language ?? "code", content),
      },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "{}";
  const parsed = parseJSON(raw);

  await db.file.update({
    where: { id: fileId },
    data: {
      docSummary: parsed.summary ?? null,
      docPurpose: parsed.purpose ?? null,
      docComponents: parsed.key_components ?? [],
      docGeneratedAt: new Date(),
    },
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
