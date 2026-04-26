import { FastifyInstance } from "fastify";
import { db } from "../lib/db";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GraphNode {
  id: string;       // file path
  label: string;    // filename
  language: string | null;
  fileId: string;
  lineCount: number;
  chunkCount: number;
  hasDoc: boolean;
}

export interface GraphEdge {
  source: string;   // file path
  target: string;   // file path
  kind: "import";
}

export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    totalFiles: number;
    totalEdges: number;
    languages: Record<string, number>;
    mostImported: Array<{ path: string; count: number }>;
  };
}

// ─── Import extraction ────────────────────────────────────────────────────────

// Regex patterns per language to extract import paths
const IMPORT_PATTERNS: Record<string, RegExp[]> = {
  typescript: [
    /^import\s+.*?\s+from\s+['"]([^'"]+)['"]/gm,
    /^import\s+['"]([^'"]+)['"]/gm,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/gm,
  ],
  javascript: [
    /^import\s+.*?\s+from\s+['"]([^'"]+)['"]/gm,
    /^import\s+['"]([^'"]+)['"]/gm,
    /require\s*\(\s*['"]([^'"]+)['"]\s*\)/gm,
  ],
  python: [
    /^from\s+([\w.]+)\s+import/gm,
    /^import\s+([\w.]+)/gm,
  ],
  go: [
    /["'](\.\.?\/[^"']+)["']/gm,
  ],
};

function extractImports(content: string, language: string): string[] {
  const patterns = IMPORT_PATTERNS[language] ?? [];
  const imports: string[] = [];

  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(content)) !== null) {
      const imp = match[1];
      // Only keep relative imports (start with . or ..)
      if (imp.startsWith(".")) {
        imports.push(imp);
      }
    }
  }

  return [...new Set(imports)];
}

/**
 * Resolve a relative import path to an absolute file path.
 * e.g. from "src/routes/chat.ts", import "../lib/db" → "src/lib/db"
 */
function resolveImport(fromPath: string, importPath: string): string[] {
  const fromDir = fromPath.split("/").slice(0, -1).join("/");

  // Build the base resolved path
  const parts = (fromDir ? fromDir + "/" + importPath : importPath).split("/");
  const resolved: string[] = [];

  for (const part of parts) {
    if (part === "..") resolved.pop();
    else if (part !== ".") resolved.push(part);
  }

  const base = resolved.join("/");

  // Return possible extensions — the file might be .ts, .tsx, .js, .jsx, /index.ts etc.
  return [
    base,
    base + ".ts",
    base + ".tsx",
    base + ".js",
    base + ".jsx",
    base + ".py",
    base + "/index.ts",
    base + "/index.js",
  ];
}

// ─── Route ────────────────────────────────────────────────────────────────────

export async function graphRoutes(fastify: FastifyInstance) {

  fastify.get<{ Params: { repoId: string } }>(
    "/:repoId",
    async (request, reply) => {
      const { repoId } = request.params;

      const repo = await db.repository.findUnique({
        where: { id: repoId },
        select: { status: true },
      });

      if (!repo) return reply.status(404).send({ error: "Repository not found" });
      if (repo.status !== "COMPLETED") {
        return reply.status(409).send({ error: "Repository not yet indexed" });
      }

      // Fetch all files with their chunk content for import extraction
      const files = await db.file.findMany({
        where: { repositoryId: repoId },
        select: {
          id: true,
          path: true,
          language: true,
          lineCount: true,
          docSummary: true,
          _count: { select: { chunks: true } },
          chunks: {
            where: { chunkType: "MODULE" }, // prefer module-level chunks for imports
            select: { content: true },
            take: 3,
          },
        },
      });

      // Build path → file map for resolution
      const pathMap = new Map<string, typeof files[0]>();
      for (const f of files) {
        pathMap.set(f.path, f);
      }

      // Build nodes
      const nodes: GraphNode[] = files.map((f) => ({
        id: f.path,
        label: f.path.split("/").pop() ?? f.path,
        language: f.language,
        fileId: f.id,
        lineCount: f.lineCount,
        chunkCount: f._count.chunks,
        hasDoc: !!f.docSummary,
      }));

      // Build edges from imports
      const edgeSet = new Set<string>();
      const edges: GraphEdge[] = [];
      const incomingCount = new Map<string, number>();

      for (const file of files) {
        if (!file.language || !IMPORT_PATTERNS[file.language]) continue;

        // Use the first few chunks of content to extract imports
        const content = file.chunks.map((c) => c.content).join("\n");
        if (!content) continue;

        const imports = extractImports(content, file.language);

        for (const imp of imports) {
          const candidates = resolveImport(file.path, imp);
          for (const candidate of candidates) {
            if (pathMap.has(candidate) && candidate !== file.path) {
              const edgeKey = `${file.path}→${candidate}`;
              if (!edgeSet.has(edgeKey)) {
                edgeSet.add(edgeKey);
                edges.push({ source: file.path, target: candidate, kind: "import" });
                incomingCount.set(candidate, (incomingCount.get(candidate) ?? 0) + 1);
              }
              break; // found a match, stop trying candidates
            }
          }
        }
      }

      // Stats
      const languages: Record<string, number> = {};
      for (const f of files) {
        if (f.language) languages[f.language] = (languages[f.language] ?? 0) + 1;
      }

      const mostImported = Array.from(incomingCount.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([path, count]) => ({ path, count }));

      const graph: DependencyGraph = {
        nodes,
        edges,
        stats: {
          totalFiles: nodes.length,
          totalEdges: edges.length,
          languages,
          mostImported,
        },
      };

      return graph;
    }
  );
}
