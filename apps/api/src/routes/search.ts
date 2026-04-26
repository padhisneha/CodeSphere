import { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../lib/db";
import OpenAI from "openai";

let _openai: OpenAI | null = null;
function getOpenAI() {
  if (!_openai) _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

const SearchSchema = z.object({
  query: z.string().min(1).max(500),
  repositoryId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  mode: z.enum(["semantic", "keyword", "hybrid"]).default("hybrid"),
  language: z.string().optional(),
  chunkType: z.enum(["FUNCTION", "CLASS", "MODULE", "BLOCK"]).optional(),
});

export async function searchRoutes(fastify: FastifyInstance) {
  fastify.get("/", async (request, reply) => {
    const parsed = SearchSchema.safeParse(request.query);
    if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

    const { query, repositoryId, limit, mode, language, chunkType } = parsed.data;

    const repo = await db.repository.findUnique({ where: { id: repositoryId }, select: { status: true } });
    if (!repo) return reply.status(404).send({ error: "Repository not found" });
    if (repo.status !== "COMPLETED") return reply.status(409).send({ error: "Repository not yet indexed" });

    try {
      let results: SearchResult[] = [];

      if (mode === "semantic" || mode === "hybrid") {
        results = await semanticSearch(query, repositoryId, limit * 2, { language, chunkType });
      }
      if (mode === "keyword") {
        results = await keywordSearch(query, repositoryId, limit, { language, chunkType });
      }
      if (mode === "hybrid") {
        const kw = await keywordSearch(query, repositoryId, limit, { language, chunkType });
        results = mergeAndRerank(results, kw, limit);
      }

      return { query, total: results.length, results: results.slice(0, limit) };
    } catch (err: any) {
      fastify.log.error({ err: err.message }, "Search failed");
      return reply.status(500).send({ error: "Search failed", detail: err.message });
    }
  });
}

interface SearchResult {
  chunkId: string; filePath: string; language: string | null;
  symbolName: string | null; chunkType: string; content: string;
  startLine: number; endLine: number; score: number; scoreType: "semantic" | "keyword";
}

function safeSql(s: string) { return s.replace(/'/g, "''"); }

async function semanticSearch(query: string, repositoryId: string, limit: number, filters: { language?: string; chunkType?: string }): Promise<SearchResult[]> {
  const res = await getOpenAI().embeddings.create({ model: "text-embedding-3-small", input: query });
  const vector = `[${res.data[0].embedding.join(",")}]`;

  let extra = "";
  if (filters.language) extra += `AND f.language = '${safeSql(filters.language)}' `;
  if (filters.chunkType) extra += `AND c."chunkType" = '${safeSql(filters.chunkType)}' `;

  const sql = `
    SELECT c.id AS "chunkId", f.path AS "filePath", f.language, c."symbolName", c."chunkType",
           c.content, c."startLine", c."endLine",
           1 - (c.embedding <=> '${vector}'::vector) AS score
    FROM chunks c JOIN files f ON f.id = c."fileId"
    WHERE c."repositoryId" = '${repositoryId}'::uuid AND c.embedding IS NOT NULL ${extra}
    ORDER BY c.embedding <=> '${vector}'::vector LIMIT ${limit}`;

  const rows = await db.$queryRawUnsafe<any[]>(sql);
  return rows.map((r) => ({ ...r, score: Number(r.score), scoreType: "semantic" as const }));
}

async function keywordSearch(query: string, repositoryId: string, limit: number, filters: { language?: string; chunkType?: string }): Promise<SearchResult[]> {
  const safeQ = safeSql(query.replace(/['"\\]/g, " ").trim());
  if (!safeQ) return [];

  let extra = "";
  if (filters.language) extra += `AND f.language = '${safeSql(filters.language)}' `;
  if (filters.chunkType) extra += `AND c."chunkType" = '${safeSql(filters.chunkType)}' `;

  const sql = `
    SELECT c.id AS "chunkId", f.path AS "filePath", f.language, c."symbolName", c."chunkType",
           c.content, c."startLine", c."endLine",
           ts_rank(to_tsvector('english', c.content), plainto_tsquery('english', '${safeQ}')) AS score
    FROM chunks c JOIN files f ON f.id = c."fileId"
    WHERE c."repositoryId" = '${repositoryId}'::uuid
      AND to_tsvector('english', c.content) @@ plainto_tsquery('english', '${safeQ}') ${extra}
    ORDER BY score DESC LIMIT ${limit}`;

  const rows = await db.$queryRawUnsafe<any[]>(sql);
  return rows.map((r) => ({ ...r, score: Number(r.score), scoreType: "keyword" as const }));
}

function mergeAndRerank(sem: SearchResult[], kw: SearchResult[], limit: number): SearchResult[] {
  const K = 60;
  const map = new Map<string, { result: SearchResult; rrf: number }>();
  const add = (results: SearchResult[], w: number) =>
    results.forEach((r, i) => {
      const rrf = w * (1 / (K + i + 1));
      const ex = map.get(r.chunkId);
      if (ex) ex.rrf += rrf; else map.set(r.chunkId, { result: r, rrf });
    });
  add(sem, 0.7); add(kw, 0.3);
  return Array.from(map.values()).sort((a, b) => b.rrf - a.rrf).slice(0, limit).map(({ result, rrf }) => ({ ...result, score: rrf }));
}
