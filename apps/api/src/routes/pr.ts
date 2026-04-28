import { FastifyInstance } from "fastify";
import { z } from "zod";
import OpenAI from "openai";
import { Octokit } from "octokit";
import { db } from "../lib/db";

let _openai: OpenAI | null = null;
function getOpenAI() {
  if (!_openai) _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

const MODEL = "gpt-4o";

// ─── Types ────────────────────────────────────────────────────────────────────

interface FileChange {
  file_path: string;
  description: string;
  new_content: string;
}

interface PRPayload {
  branch_name: string;
  commit_message: string;
  pr_title: string;
  pr_body: string;
  changes: FileChange[];
}

// ─── RAG retrieval (reused from search) ──────────────────────────────────────

function safeSql(s: string) { return s.replace(/'/g, "''"); }

async function retrieveRelevantFiles(
  prompt: string,
  repositoryId: string
): Promise<Array<{ filePath: string; content: string; language: string | null }>> {
  const embRes = await getOpenAI().embeddings.create({
    model: "text-embedding-3-small",
    input: prompt,
  });
  const vector = `[${embRes.data[0].embedding.join(",")}]`;

  // Get top relevant chunks
  const sql = `
    SELECT DISTINCT ON (f.path)
      f.path AS "filePath",
      f.language,
      c.content
    FROM chunks c
    JOIN files f ON f.id = c."fileId"
    WHERE c."repositoryId" = '${safeSql(repositoryId)}'::uuid
      AND c.embedding IS NOT NULL
    ORDER BY f.path, c.embedding <=> '${vector}'::vector
    LIMIT 12
  `;

  const rows = await db.$queryRawUnsafe<any[]>(sql);

  // Group chunks by file to reconstruct file content
  const fileMap = new Map<string, { language: string | null; chunks: string[] }>();
  for (const row of rows) {
    if (!fileMap.has(row.filePath)) {
      fileMap.set(row.filePath, { language: row.language, chunks: [] });
    }
    fileMap.get(row.filePath)!.chunks.push(row.content);
  }

  // Re-fetch all chunks for the top files to get complete content
  const topPaths = Array.from(fileMap.keys()).slice(0, 6);
  const results: Array<{ filePath: string; content: string; language: string | null }> = [];

  for (const path of topPaths) {
    const file = await db.file.findFirst({
      where: { repositoryId, path },
      include: {
        chunks: { orderBy: { startLine: "asc" }, select: { content: true } },
      },
    });
    if (file) {
      results.push({
        filePath: path,
        language: file.language,
        content: file.chunks.map((c) => c.content).join("\n").slice(0, 6000),
      });
    }
  }

  return results;
}

// ─── PR generation prompt ─────────────────────────────────────────────────────

function buildPRPrompt(
  prompt: string,
  repoName: string,
  relevantFiles: Array<{ filePath: string; content: string; language: string | null }>
): string {
  const fileContext = relevantFiles
    .map((f) => `### ${f.filePath}\n\`\`\`${f.language ?? ""}\n${f.content}\n\`\`\``)
    .join("\n\n");

  return `You are an expert software engineer making precise, minimal code changes to the "${repoName}" repository.

USER REQUEST: ${prompt}

RELEVANT FILES:
${fileContext}

Your task: Generate the code changes needed to fulfill the user's request.

RULES:
- Make MINIMAL changes — only modify what is necessary
- Preserve existing code style, naming conventions, and patterns
- Only modify files shown in context above
- New content must be the COMPLETE new file content (not a diff)
- branch_name must be kebab-case, max 40 chars, no special chars
- commit_message must follow conventional commits format (feat:, fix:, refactor:, etc.)

Respond with ONLY valid JSON, no markdown, no explanation:

{
  "branch_name": "short-kebab-case-name",
  "commit_message": "type: concise description",
  "pr_title": "Clear PR title",
  "pr_body": "## Summary\\n\\nWhat this PR does and why.\\n\\n## Changes\\n\\n- Change 1\\n- Change 2",
  "changes": [
    {
      "file_path": "exact/path/to/file.ts",
      "description": "one line description of change",
      "new_content": "complete new file content here"
    }
  ]
}`;
}

// ─── Validation ───────────────────────────────────────────────────────────────

function validatePRPayload(payload: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (!payload.branch_name || typeof payload.branch_name !== "string") {
    errors.push("branch_name is required and must be a string");
  } else if (!/^[a-z0-9-]+$/.test(payload.branch_name)) {
    errors.push("branch_name must be kebab-case (lowercase letters, numbers, hyphens only)");
  }

  if (!payload.commit_message || typeof payload.commit_message !== "string") {
    errors.push("commit_message is required");
  }

  if (!payload.pr_title || typeof payload.pr_title !== "string") {
    errors.push("pr_title is required");
  }

  if (!Array.isArray(payload.changes) || payload.changes.length === 0) {
    errors.push("changes must be a non-empty array");
  } else {
    for (const change of payload.changes) {
      if (!change.file_path) errors.push("Each change must have file_path");
      if (typeof change.new_content !== "string") errors.push(`Change for ${change.file_path} must have new_content`);
    }
  }

  return { valid: errors.length === 0, errors };
}

// ─── Routes ──────────────────────────────────────────────────────────────────

const GenerateSchema = z.object({
  prompt: z.string().min(10).max(1000),
});

const ApplySchema = z.object({
  payload: z.any(),
  githubToken: z.string().optional(),
});

export async function prRoutes(fastify: FastifyInstance) {

  // POST /api/pr/:repoId/generate — generate PR from natural language
  fastify.post<{ Params: { repoId: string } }>(
    "/:repoId/generate",
    async (request, reply) => {
      const body = GenerateSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: body.error.flatten() });

      const { prompt } = body.data;
      const { repoId } = request.params;

      const repo = await db.repository.findUnique({
        where: { id: repoId },
        select: { status: true, fullName: true, owner: true, name: true, defaultBranch: true },
      });

      if (!repo) return reply.status(404).send({ error: "Repository not found" });
      if (repo.status !== "COMPLETED") {
        return reply.status(409).send({ error: "Repository not yet indexed" });
      }

      try {
        // Retrieve relevant files
        const relevantFiles = await retrieveRelevantFiles(prompt, repoId);
        if (relevantFiles.length === 0) {
          return reply.status(422).send({ error: "No relevant files found for this prompt" });
        }

        // Generate PR payload with gpt-4o
        const response = await getOpenAI().chat.completions.create({
          model: MODEL,
          temperature: 0.1,
          max_tokens: 4000,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: buildPRPrompt(prompt, repo.fullName, relevantFiles),
            },
          ],
        });

        const raw = response.choices[0]?.message?.content ?? "{}";
        let payload: PRPayload;

        try {
          payload = JSON.parse(raw);
        } catch {
          return reply.status(500).send({ error: "AI returned invalid JSON", raw });
        }

        // Validate
        const { valid, errors } = validatePRPayload(payload);
        if (!valid) {
          return reply.status(422).send({ error: "Invalid PR payload", errors, raw: payload });
        }

        // Validate file paths exist in repo
        const invalidPaths: string[] = [];
        for (const change of payload.changes) {
          const exists = await db.file.findFirst({
            where: { repositoryId: repoId, path: change.file_path },
          });
          if (!exists) invalidPaths.push(change.file_path);
        }

        if (invalidPaths.length > 0) {
          // Try to auto-fix by fuzzy matching
          const allFiles = await db.file.findMany({
            where: { repositoryId: repoId },
            select: { path: true },
          });
          const allPaths = allFiles.map((f) => f.path);

          for (const change of payload.changes) {
            if (invalidPaths.includes(change.file_path)) {
              const match = allPaths.find(
                (p) => p.endsWith(change.file_path) || p.includes(change.file_path.split("/").pop()!)
              );
              if (match) change.file_path = match;
            }
          }
        }

        // Save draft to DB
        const pr = await db.pullRequest.create({
          data: {
            repositoryId: repoId,
            prompt,
            branchName: payload.branch_name,
            commitMessage: payload.commit_message,
            status: "DRAFT",
            diffJson: payload as any,
          },
        });

        return {
          prId: pr.id,
          payload,
          relevantFiles: relevantFiles.map((f) => f.filePath),
          tokensUsed: response.usage?.total_tokens ?? 0,
        };
      } catch (err: any) {
        fastify.log.error({ err: err.message }, "PR generation failed");
        return reply.status(500).send({ error: "PR generation failed", detail: err.message });
      }
    }
  );

  // POST /api/pr/:repoId/apply — apply PR to GitHub
  fastify.post<{ Params: { repoId: string } }>(
    "/:repoId/apply",
    async (request, reply) => {
      const body = ApplySchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send({ error: body.error.flatten() });

      const { payload, githubToken } = body.data;
      const { repoId } = request.params;

      const repo = await db.repository.findUnique({
        where: { id: repoId },
        select: { owner: true, name: true, defaultBranch: true },
      });
      if (!repo) return reply.status(404).send({ error: "Repository not found" });

      const token = githubToken ?? process.env.GITHUB_TOKEN;
      if (!token) {
        return reply.status(400).send({ error: "GitHub token required to create PRs" });
      }

      const octokit = new Octokit({ auth: token });
      const { owner, name: repoName, defaultBranch } = repo;

      try {
        // 1. Get base branch SHA
        const { data: baseRef } = await octokit.rest.git.getRef({
          owner, repo: repoName,
          ref: `heads/${defaultBranch}`,
        });
        const baseSha = baseRef.object.sha;

        // 2. Create new branch
        const branchName = `codesphere/${payload.branch_name}`;
        await octokit.rest.git.createRef({
          owner, repo: repoName,
          ref: `refs/heads/${branchName}`,
          sha: baseSha,
        });

        // 3. Get current tree
        const { data: baseCommit } = await octokit.rest.git.getCommit({
          owner, repo: repoName, commit_sha: baseSha,
        });

        // 4. Create blobs for each changed file
        const treeItems: Array<{
          path: string;
          mode: "100644";
          type: "blob";
          sha: string;
        }> = [];

        for (const change of payload.changes) {
          const { data: blob } = await octokit.rest.git.createBlob({
            owner, repo: repoName,
            content: Buffer.from(change.new_content).toString("base64"),
            encoding: "base64",
          });
          treeItems.push({
            path: change.file_path,
            mode: "100644",
            type: "blob",
            sha: blob.sha,
          });
        }

        // 5. Create new tree
        const { data: newTree } = await octokit.rest.git.createTree({
          owner, repo: repoName,
          base_tree: baseCommit.tree.sha,
          tree: treeItems,
        });

        // 6. Create commit
        const { data: newCommit } = await octokit.rest.git.createCommit({
          owner, repo: repoName,
          message: payload.commit_message,
          tree: newTree.sha,
          parents: [baseSha],
        });

        // 7. Update branch ref
        await octokit.rest.git.updateRef({
          owner, repo: repoName,
          ref: `heads/${branchName}`,
          sha: newCommit.sha,
        });

        // 8. Create PR
        const { data: pr } = await octokit.rest.pulls.create({
          owner, repo: repoName,
          title: payload.pr_title,
          body: payload.pr_body + "\n\n---\n*Generated by [CodeSphere](https://github.com)*",
          head: branchName,
          base: defaultBranch,
        });

        // Update DB record
        await db.pullRequest.updateMany({
          where: { repositoryId: repoId, branchName: payload.branch_name },
          data: {
            status: "SUBMITTED",
            prUrl: pr.html_url,
            prNumber: pr.number,
          },
        });

        return {
          prUrl: pr.html_url,
          prNumber: pr.number,
          branchName,
        };
      } catch (err: any) {
        fastify.log.error({ err: err.message }, "PR apply failed");

        // Check for common GitHub errors
        if (err.status === 422) {
          return reply.status(422).send({
            error: "GitHub rejected the PR",
            detail: err.message,
            hint: "Branch may already exist or token may lack write permissions",
          });
        }
        if (err.status === 401) {
          return reply.status(401).send({ error: "GitHub token is invalid or expired" });
        }

        return reply.status(500).send({ error: "Failed to create PR", detail: err.message });
      }
    }
  );

  // GET /api/pr/:repoId — list PRs for a repo
  fastify.get<{ Params: { repoId: string } }>(
    "/:repoId",
    async (request, reply) => {
      const prs = await db.pullRequest.findMany({
        where: { repositoryId: request.params.repoId },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      return prs;
    }
  );
}
