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
const CONTEXT_CHUNKS = 8;    // chunks to retrieve per query
const HISTORY_TURNS = 6;     // past turns to include in context

// ─── Retrieval ────────────────────────────────────────────────────────────────

interface RetrievedChunk {
  chunkId: string;
  filePath: string;
  symbolName: string | null;
  chunkType: string;
  content: string;
  startLine: number;
  endLine: number;
  score: number;
}

function safeSql(s: string) { return s.replace(/'/g, "''"); }

async function retrieveChunks(
  query: string,
  repositoryId: string,
  limit: number
): Promise<RetrievedChunk[]> {
  // Embed the query
  const embRes = await getOpenAI().embeddings.create({
    model: "text-embedding-3-small",
    input: query,
  });
  const vector = `[${embRes.data[0].embedding.join(",")}]`;

  // Semantic search
  const semSql = `
    SELECT c.id AS "chunkId", f.path AS "filePath", c."symbolName",
           c."chunkType", c.content, c."startLine", c."endLine",
           1 - (c.embedding <=> '${vector}'::vector) AS score
    FROM chunks c JOIN files f ON f.id = c."fileId"
    WHERE c."repositoryId" = '${safeSql(repositoryId)}'::uuid
      AND c.embedding IS NOT NULL
    ORDER BY c.embedding <=> '${vector}'::vector
    LIMIT ${limit * 2}`;

  const semRows = await db.$queryRawUnsafe<any[]>(semSql);

  // Keyword search
  const safeQ = safeSql(query.replace(/['"\\]/g, " ").trim());
  let kwRows: any[] = [];
  if (safeQ) {
    const kwSql = `
      SELECT c.id AS "chunkId", f.path AS "filePath", c."symbolName",
             c."chunkType", c.content, c."startLine", c."endLine",
             ts_rank(to_tsvector('english', c.content), plainto_tsquery('english', '${safeQ}')) AS score
      FROM chunks c JOIN files f ON f.id = c."fileId"
      WHERE c."repositoryId" = '${safeSql(repositoryId)}'::uuid
        AND to_tsvector('english', c.content) @@ plainto_tsquery('english', '${safeQ}')
      ORDER BY score DESC LIMIT ${limit}`;
    kwRows = await db.$queryRawUnsafe<any[]>(kwSql).catch(() => []);
  }

  // RRF merge
  const K = 60;
  const map = new Map<string, { chunk: RetrievedChunk; rrf: number }>();
  const add = (rows: any[], weight: number) =>
    rows.forEach((r, i) => {
      const rrf = weight * (1 / (K + i + 1));
      const ex = map.get(r.chunkId);
      const chunk = { ...r, score: Number(r.score) };
      if (ex) ex.rrf += rrf;
      else map.set(r.chunkId, { chunk, rrf });
    });

  add(semRows, 0.7);
  add(kwRows, 0.3);

  return Array.from(map.values())
    .sort((a, b) => b.rrf - a.rrf)
    .slice(0, limit)
    .map(({ chunk }) => chunk);
}

// ─── Context builder ──────────────────────────────────────────────────────────

function buildContext(chunks: RetrievedChunk[]): string {
  return chunks
    .map((c, i) => {
      const loc = c.symbolName
        ? `${c.filePath} — ${c.symbolName} (L${c.startLine}-${c.endLine})`
        : `${c.filePath} (L${c.startLine}-${c.endLine})`;
      return `[${i + 1}] ${loc}\n\`\`\`\n${c.content.slice(0, 800)}\n\`\`\``;
    })
    .join("\n\n");
}

function systemPrompt(repoName: string): string {
  return `You are an expert software engineer helping developers understand the "${repoName}" codebase.

You answer questions about the code using the retrieved context provided. Follow these rules:
- Be precise and technical. Reference specific files, functions, and line numbers when relevant.
- Cite sources using [1], [2], etc. matching the context block numbers.
- If the context doesn't contain enough information to answer, say so clearly.
- Format code examples in markdown code blocks with the correct language.
- Keep answers concise but complete. Prefer bullet points for lists of items.
- Never make up code that isn't in the context.`;
}

// ─── Routes ──────────────────────────────────────────────────────────────────

const NewSessionSchema = z.object({ title: z.string().optional() });
const SendMessageSchema = z.object({
  message: z.string().min(1).max(2000),
  sessionId: z.string().uuid().optional(), // if omitted, creates new session
});

export async function chatRoutes(fastify: FastifyInstance) {

  // GET /api/chat/:repoId/sessions — list all sessions for a repo
  fastify.get<{ Params: { repoId: string } }>(
    "/:repoId/sessions",
    async (request, reply) => {
      const sessions = await db.chatSession.findMany({
        where: { repositoryId: request.params.repoId },
        orderBy: { updatedAt: "desc" },
        select: {
          id: true, title: true, createdAt: true, updatedAt: true,
          _count: { select: { messages: true } },
        },
      });
      return sessions;
    }
  );

  // DELETE /api/chat/:repoId/sessions/:sessionId
  fastify.delete<{ Params: { repoId: string; sessionId: string } }>(
    "/:repoId/sessions/:sessionId",
    async (request, reply) => {
      await db.chatSession.delete({ where: { id: request.params.sessionId } });
      return { success: true };
    }
  );

  // GET /api/chat/:repoId/sessions/:sessionId/messages
  fastify.get<{ Params: { repoId: string; sessionId: string } }>(
    "/:repoId/sessions/:sessionId/messages",
    async (request, reply) => {
      const messages = await db.chatMessage.findMany({
        where: { sessionId: request.params.sessionId },
        orderBy: { createdAt: "asc" },
        select: { id: true, role: true, content: true, sourceChunks: true, createdAt: true },
      });
      return messages;
    }
  );

  // POST /api/chat/:repoId/send — main chat endpoint with SSE streaming
  fastify.post<{ Params: { repoId: string } }>(
    "/:repoId/send",
    async (request, reply) => {
      const body = SendMessageSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: body.error.flatten() });

      const { message, sessionId: existingSessionId } = body.data;
      const { repoId } = request.params;

      const repo = await db.repository.findUnique({
        where: { id: repoId },
        select: { status: true, fullName: true },
      });
      if (!repo) return reply.status(404).send({ error: "Repository not found" });
      if (repo.status !== "COMPLETED") {
        return reply.status(409).send({ error: "Repository not yet indexed" });
      }

      // Get or create session
      let sessionId = existingSessionId;
      if (!sessionId) {
        const session = await db.chatSession.create({
          data: {
            repositoryId: repoId,
            title: message.slice(0, 60) + (message.length > 60 ? "..." : ""),
          },
        });
        sessionId = session.id;
      }

      // Retrieve relevant chunks
      const chunks = await retrieveChunks(message, repoId, CONTEXT_CHUNKS);

      // Load conversation history (last N turns)
      const history = await db.chatMessage.findMany({
        where: { sessionId },
        orderBy: { createdAt: "desc" },
        take: HISTORY_TURNS * 2, // user + assistant per turn
        select: { role: true, content: true },
      });
      history.reverse();

      // Save user message
      await db.chatMessage.create({
        data: { sessionId, role: "USER", content: message },
      });

      // Build messages array for OpenAI
      const context = buildContext(chunks);
      const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
        { role: "system", content: systemPrompt(repo.fullName) },
        // Inject context as a system message so it doesn't pollute history
        {
          role: "system",
          content: `RETRIEVED CONTEXT (use these to answer):\n\n${context}`,
        },
        // Past conversation
        ...history.map((m) => ({
          role: m.role.toLowerCase() as "user" | "assistant",
          content: m.content,
        })),
        // Current message
        { role: "user", content: message },
      ];

      // SSE streaming response — hijack tells Fastify we own the response entirely
      reply.hijack();
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": process.env.FRONTEND_URL ?? "http://localhost:3000",
        "Access-Control-Allow-Credentials": "true",
      });

      const send = (data: object) => {
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      };

      // Send metadata first (sessionId + sources)
      send({
        type: "meta",
        sessionId,
        sources: chunks.map((c) => ({
          chunkId: c.chunkId,
          filePath: c.filePath,
          symbolName: c.symbolName,
          startLine: c.startLine,
          endLine: c.endLine,
        })),
      });

      // Stream the LLM response
      let fullContent = "";
      try {
        const stream = await getOpenAI().chat.completions.create({
          model: MODEL,
          temperature: 0.2,
          max_tokens: 1500,
          stream: true,
          messages,
        });

        for await (const chunk of stream) {
          const delta = chunk.choices[0]?.delta?.content ?? "";
          if (delta) {
            fullContent += delta;
            send({ type: "delta", content: delta });
          }
        }

        // Save assistant message to DB
        await db.chatMessage.create({
          data: {
            sessionId,
            role: "ASSISTANT",
            content: fullContent,
            sourceChunks: chunks.map((c) => c.chunkId) as any,
          },
        });

        // Update session updatedAt
        await db.chatSession.update({
          where: { id: sessionId },
          data: { updatedAt: new Date() },
        });

        send({ type: "done", sessionId });
      } catch (err: any) {
        fastify.log.error({ err: err.message }, "Chat stream failed");
        send({ type: "error", message: err.message });
      } finally {
        reply.raw.end();
      }

      // reply.hijack() means Fastify won't send another response
    }
  );
}
