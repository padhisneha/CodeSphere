/**
 * Ingest Worker — fully self-contained, no workspace package imports.
 */

import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

import { Worker, Job } from "bullmq";
import { PrismaClient } from "@prisma/client";
import { Octokit } from "octokit";
import OpenAI from "openai";
import pino from "pino";
import { redis } from "./lib/redis";

const logger = pino({ name: "ingest-worker", transport: { target: "pino-pretty" } });

const db = new PrismaClient({ log: ["error"] });

// ─── GitHub helpers ───────────────────────────────────────────────────────────

const LANGUAGE_MAP: Record<string, string> = {
  ".ts": "typescript", ".tsx": "typescript",
  ".js": "javascript", ".jsx": "javascript", ".mjs": "javascript",
  ".py": "python", ".java": "java", ".go": "go", ".rs": "rust",
  ".cpp": "cpp", ".c": "c", ".cs": "csharp", ".rb": "ruby",
  ".md": "markdown", ".json": "json", ".yaml": "yaml", ".yml": "yaml",
  ".sh": "bash", ".sql": "sql",
};

const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", "out", "coverage",
  "__pycache__", ".pytest_cache", "venv", ".venv", "vendor", "target", ".idea", ".vscode",
]);

function getLanguage(filePath: string): string | null {
  const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase();
  return LANGUAGE_MAP[ext] ?? null;
}

function shouldIgnore(filePath: string): boolean {
  const parts = filePath.split("/");
  if (parts.some((p) => IGNORE_DIRS.has(p))) return true;
  if (filePath.endsWith(".min.js") || filePath.endsWith(".map")) return true;
  if (filePath.endsWith("package-lock.json") || filePath.endsWith("yarn.lock") || filePath.endsWith("pnpm-lock.yaml")) return true;
  return false;
}

async function getRepoMeta(octokit: Octokit, owner: string, name: string) {
  const { data } = await octokit.rest.repos.get({ owner, repo: name });
  return { description: data.description ?? null, defaultBranch: data.default_branch, language: data.language ?? null, stars: data.stargazers_count, isPrivate: data.private };
}

async function getFileTree(octokit: Octokit, owner: string, name: string, branch: string) {
  const { data } = await octokit.rest.git.getTree({ owner, repo: name, tree_sha: branch, recursive: "1" });
  return (data.tree ?? []).filter(
    (item) => item.type === "blob" && item.path && !shouldIgnore(item.path) && getLanguage(item.path) !== null && (item.size ?? 0) <= 150_000
  ).map((item) => ({ path: item.path!, sha: item.sha!, size: item.size ?? 0 }));
}

async function fetchFileContent(octokit: Octokit, owner: string, repo: string, filePath: string): Promise<string> {
  const response = await octokit.request("GET /repos/{owner}/{repo}/contents/{path}", {
    owner, repo, path: filePath, mediaType: { format: "raw" },
  });
  return response.data as unknown as string;
}

// ─── Chunker ──────────────────────────────────────────────────────────────────

interface CodeChunk {
  content: string;
  chunkType: "FUNCTION" | "CLASS" | "MODULE" | "BLOCK";
  symbolName: string | null;
  startLine: number;
  endLine: number;
  tokenCount: number;
}

function tokens(text: string) { return Math.ceil(text.length / 4); }

function chunkFile(content: string, language: string): CodeChunk[] {
  const lines = content.split("\n");
  if (lines.length <= 60) return [{ content, chunkType: "MODULE", symbolName: null, startLine: 1, endLine: lines.length, tokenCount: tokens(content) }];
  if (language === "python") return chunkPython(lines);
  if (language === "typescript" || language === "javascript") return chunkJS(lines);
  return chunkBySize(lines);
}

function chunkJS(lines: string[]): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trimStart();
    const isFn = /^(?:export\s+)?(?:async\s+)?function\s+\w+/.test(t) || /^(?:export\s+)?(?:const|let)\s+\w+\s*=\s*(?:async\s+)?\(/.test(t);
    const isCls = /^(?:export\s+)?class\s+\w+/.test(t);
    if (!isFn && !isCls) { i++; continue; }
    const start = i;
    let depth = 0, opened = false, end = i;
    for (let j = i; j < lines.length; j++) {
      for (const ch of lines[j]) { if (ch === "{") { depth++; opened = true; } else if (ch === "}") depth--; }
      if (opened && depth === 0) { end = j; break; }
    }
    const c = lines.slice(start, end + 1).join("\n");
    chunks.push({ content: c, chunkType: isCls ? "CLASS" : "FUNCTION", symbolName: t.match(/(?:function|class|const|let)\s+(\w+)/)?.[1] ?? null, startLine: start + 1, endLine: end + 1, tokenCount: tokens(c) });
    i = end + 1;
  }
  return chunks.length > 0 ? chunks : chunkBySize(lines);
}

function chunkPython(lines: string[]): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const isDef = /^(?:async\s+)?def\s+\w+/.test(line.trimStart());
    const isCls = /^class\s+\w+/.test(line.trimStart());
    if (!isDef && !isCls) { i++; continue; }
    const start = i, baseIndent = line.search(/\S/);
    const name = line.trimStart().match(/(?:def|class)\s+(\w+)/)?.[1] ?? null;
    let end = i + 1;
    while (end < lines.length) {
      const l = lines[end];
      if (l.trim() !== "" && !l.trimStart().startsWith("#") && l.search(/\S/) <= baseIndent && end > start + 1) break;
      end++;
    }
    const c = lines.slice(start, end).join("\n");
    chunks.push({ content: c, chunkType: isCls ? "CLASS" : "FUNCTION", symbolName: name, startLine: start + 1, endLine: end, tokenCount: tokens(c) });
    i = end;
  }
  return chunks.length > 0 ? chunks : chunkBySize(lines);
}

function chunkBySize(lines: string[]): CodeChunk[] {
  const chunks: CodeChunk[] = [];
  let cur: string[] = [], start = 0;
  for (let i = 0; i < lines.length; i++) {
    cur.push(lines[i]);
    if (tokens(cur.join("\n")) >= 400) {
      const c = cur.join("\n");
      chunks.push({ content: c, chunkType: "BLOCK", symbolName: null, startLine: start + 1, endLine: i + 1, tokenCount: tokens(c) });
      cur = []; start = i + 1;
    }
  }
  if (cur.length) { const c = cur.join("\n"); chunks.push({ content: c, chunkType: "BLOCK", symbolName: null, startLine: start + 1, endLine: lines.length, tokenCount: tokens(c) }); }
  return chunks;
}

// ─── Embeddings ───────────────────────────────────────────────────────────────

async function embedBatch(openai: OpenAI, texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const results: number[][] = new Array(texts.length);
  const BATCH = 100;
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH).map((t) => t.slice(0, 32000));
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await openai.embeddings.create({ model: "text-embedding-3-small", input: batch });
        res.data.forEach((item) => { results[i + item.index] = item.embedding; });
        break;
      } catch (err: any) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt)));
      }
    }
  }
  return results;
}

// ─── Job processor ────────────────────────────────────────────────────────────

export interface IngestJobData { repositoryId: string; jobId: string; githubToken?: string; }

async function updateJob(jobId: string, progress: number, message: string) {
  await db.job.update({ where: { id: jobId }, data: { progress, progressMsg: message } });
}

async function processIngestJob(job: Job<IngestJobData>) {
  const { repositoryId, jobId, githubToken } = job.data;
  logger.info({ repositoryId }, "Starting ingestion");
  const octokit = new Octokit({ auth: githubToken ?? process.env.GITHUB_TOKEN });
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

  try {
    await db.repository.update({ where: { id: repositoryId }, data: { status: "CLONING" } });
    await updateJob(jobId, 5, "Fetching metadata...");

    const repo = await db.repository.findUniqueOrThrow({ where: { id: repositoryId } });
    const meta = await getRepoMeta(octokit, repo.owner, repo.name);
    await db.repository.update({ where: { id: repositoryId }, data: { ...meta, status: "PARSING" } });

    await updateJob(jobId, 10, "Scanning files...");
    const fileTree = await getFileTree(octokit, repo.owner, repo.name, meta.defaultBranch);
    await updateJob(jobId, 15, `Found ${fileTree.length} files...`);

    // Fetch files with concurrency 8
    const files: Array<{ path: string; sha: string; sizeBytes: number; language: string | null; content: string }> = [];
    const CONCURRENCY = 8;
    for (let i = 0; i < fileTree.length; i += CONCURRENCY) {
      const batch = fileTree.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(batch.map(async (f) => ({ path: f.path, sha: f.sha, sizeBytes: f.size, language: getLanguage(f.path), content: await fetchFileContent(octokit, repo.owner, repo.name, f.path) })));
      for (const r of results) if (r.status === "fulfilled") files.push(r.value);
      await updateJob(jobId, 15 + Math.floor(((i + CONCURRENCY) / fileTree.length) * 20), `Fetching: ${Math.min(i + CONCURRENCY, fileTree.length)}/${fileTree.length}...`);
    }

    await updateJob(jobId, 35, "Parsing...");
    await db.file.deleteMany({ where: { repositoryId } });

    const allChunks: Array<{ fileId: string } & Omit<CodeChunk, "">> = [];
    for (const file of files) {
      const dbFile = await db.file.create({ data: { repositoryId, path: file.path, language: file.language, sizeBytes: file.sizeBytes, lineCount: file.content.split("\n").length, sha: file.sha } });
      chunkFile(file.content, file.language ?? "unknown").forEach((c) => allChunks.push({ fileId: dbFile.id, ...c }));
    }

    await db.repository.update({ where: { id: repositoryId }, data: { status: "EMBEDDING" } });
    await updateJob(jobId, 40, `Embedding ${allChunks.length} chunks...`);

    const texts = allChunks.map((c) => (c.symbolName ? `// ${c.symbolName}\n${c.content}` : c.content));

    // Filter out empty chunks before embedding
    const validIndices = texts.map((t, i) => t.trim().length > 0 ? i : -1).filter(i => i !== -1);
    const validTexts = validIndices.map(i => texts[i]);
    const validChunks = validIndices.map(i => allChunks[i]);
    const EBATCH = 50;
    const validEmbeddings: number[][] = [];
    for (let i = 0; i < validTexts.length; i += EBATCH) {
      const res = await embedBatch(openai, validTexts.slice(i, i + EBATCH));
      validEmbeddings.push(...res);
      await updateJob(jobId, 40 + Math.floor((i / validTexts.length) * 47), `Embedding: ${Math.min(i + EBATCH, validTexts.length)}/${validTexts.length}...`);
    }

    await updateJob(jobId, 87, "Storing embeddings...");
    for (let i = 0; i < validChunks.length; i++) {
      const chunk = allChunks[i];
      const emb = validEmbeddings[i];
      if (!emb) continue;
      await db.$executeRaw`INSERT INTO chunks (id,"fileId","repositoryId",content,"chunkType","symbolName","startLine","endLine","tokenCount",embedding,"createdAt") VALUES (uuid_generate_v4(),${chunk.fileId}::uuid,${repositoryId}::uuid,${chunk.content},${chunk.chunkType}::"ChunkType",${chunk.symbolName},${chunk.startLine},${chunk.endLine},${chunk.tokenCount},${JSON.stringify(emb)}::vector,NOW())`;
    }

    await db.$executeRaw`CREATE INDEX IF NOT EXISTS chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)`;
    await db.repository.update({ where: { id: repositoryId }, data: { status: "COMPLETED", lastIndexedAt: new Date() } });
    await db.job.update({ where: { id: jobId }, data: { status: "COMPLETED", progress: 100, progressMsg: `Indexed ${files.length} files, ${allChunks.length} chunks`, completedAt: new Date(), result: { filesIndexed: files.length, chunksIndexed: allChunks.length } } });
    logger.info({ repositoryId, files: files.length, chunks: allChunks.length }, "Done");
  } catch (error: any) {
    logger.error({ err: error.message }, "Failed");
    await db.repository.update({ where: { id: repositoryId }, data: { status: "FAILED", errorMessage: error.message } }).catch(() => { });
    await db.job.update({ where: { id: jobId }, data: { status: "FAILED", errorMessage: error.message, completedAt: new Date() } }).catch(() => { });
    throw error;
  }
}

export function createIngestWorker() {
  const worker = new Worker<IngestJobData>("ingest", processIngestJob, { connection: redis, concurrency: 2 });
  worker.on("completed", (job) => logger.info({ jobId: job.id }, "Completed"));
  worker.on("failed", (job, err) => logger.error({ jobId: job?.id, err: err.message }, "Failed"));
  return worker;
}
