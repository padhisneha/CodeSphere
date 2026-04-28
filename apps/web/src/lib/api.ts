const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

async function apiFetch<T>(
  path: string,
  options?: RequestInit
): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...options?.headers },
    ...options,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error ?? `API error ${res.status}`);
  }

  return res.json();
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface Repository {
  id: string;
  fullName: string;
  description: string | null;
  language: string | null;
  stars: number;
  status: "PENDING" | "CLONING" | "PARSING" | "EMBEDDING" | "COMPLETED" | "FAILED";
  lastIndexedAt: string | null;
  createdAt: string;
  _count: { files: number };
}

export interface RepoFile {
  id: string;
  path: string;
  language: string | null;
  sizeBytes: number;
  lineCount: number;
  docSummary: string | null;
  _count: { chunks: number };
}

export interface Job {
  id: string;
  type: string;
  status: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  progress: number;
  progressMsg: string | null;
  errorMessage: string | null;
  result: any;
  createdAt: string;
  completedAt: string | null;
  repository: { id: string; fullName: string; status: string };
}

export interface SearchResult {
  chunkId: string;
  filePath: string;
  language: string | null;
  symbolName: string | null;
  chunkType: string;
  content: string;
  startLine: number;
  endLine: number;
  score: number;
  scoreType: "semantic" | "keyword";
}

export interface SearchResponse {
  query: string;
  total: number;
  results: SearchResult[];
}


export interface FileDoc {
  id: string;
  path: string;
  language: string | null;
  lineCount: number;
  sizeBytes: number;
  docSummary: string | null;
  docPurpose: string | null;
  docComponents: string[] | null;
  docGeneratedAt: string | null;
  chunks: Array<{
    id: string;
    symbolName: string | null;
    chunkType: string;
    startLine: number;
    endLine: number;
    content: string;
  }>;
}

export interface GeneratedFileDoc {
  fileId: string;
  cached: boolean;
  summary: string;
  purpose: string;
  keyComponents: string[];
  dependencies: string[];
}

export interface ExplainResult {
  chunkId: string;
  symbolName: string | null;
  filePath: string;
  level: string;
  description: string;
  params: Array<{ name: string; type: string; description: string }>;
  returns: string;
  side_effects: string | null;
  complexity: string | null;
  example: string;
}




export interface FileChange {
  file_path: string;
  description: string;
  new_content: string;
}

export interface PRPayload {
  branch_name: string;
  commit_message: string;
  pr_title: string;
  pr_body: string;
  changes: FileChange[];
}

export interface GeneratedPR {
  prId: string;
  payload: PRPayload;
  relevantFiles: string[];
  tokensUsed: number;
}

export interface AppliedPR {
  prUrl: string;
  prNumber: number;
  branchName: string;
}

export interface GraphNode {
  id: string;
  label: string;
  language: string | null;
  fileId: string;
  lineCount: number;
  chunkCount: number;
  hasDoc: boolean;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: string;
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

export interface ChatSession {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
  _count: { messages: number };
}

export interface ChatMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  sourceChunks: string[] | null;
  createdAt: string;
}

export interface ChatSource {
  chunkId: string;
  filePath: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
}

export interface SubmitRepoResponse {
  repositoryId: string;
  jobId?: string;
  status: "queued" | "already_indexed" | "in_progress";
}

// ─── API methods ─────────────────────────────────────────────────────────────

export const api = {
  repos: {
    submit: (url: string, githubToken?: string) =>
      apiFetch<SubmitRepoResponse>("/api/repos", {
        method: "POST",
        body: JSON.stringify({ url, githubToken }),
      }),

    list: () => apiFetch<Repository[]>("/api/repos"),

    get: (id: string) => apiFetch<Repository & { jobs: Job[] }>(`/api/repos/${id}`),

    files: (id: string, path?: string) =>
      apiFetch<RepoFile[]>(
        `/api/repos/${id}/files${path ? `?path=${encodeURIComponent(path)}` : ""}`
      ),

    delete: (id: string) =>
      apiFetch<{ success: boolean }>(`/api/repos/${id}`, { method: "DELETE" }),
  },

  jobs: {
    get: (id: string) => apiFetch<Job>(`/api/jobs/${id}`),
    streamUrl: (id: string) => `${API_URL}/api/jobs/${id}/stream`,
  },

  search: {
    query: (params: {
      query: string;
      repositoryId: string;
      limit?: number;
      mode?: "semantic" | "keyword" | "hybrid";
      language?: string;
      chunkType?: string;
    }) => {
      const qs = new URLSearchParams(
        Object.entries(params)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => [k, String(v)])
      ).toString();
      return apiFetch<SearchResponse>(`/api/search?${qs}`);
    },
  },
  docs: {
    getFile: (fileId: string) => apiFetch<FileDoc>(`/api/docs/file/${fileId}`),
    generateFile: (fileId: string) =>
      apiFetch<GeneratedFileDoc>(`/api/docs/file/${fileId}`, { method: "POST", body: "{}" }),
    generateRepo: (repoId: string) =>
      apiFetch<{ message: string; fileCount: number }>(`/api/docs/repo/${repoId}`, { method: "POST", body: "{}" }),
    explain: (chunkId: string, level: "beginner" | "intermediate" | "expert" = "intermediate") =>
      apiFetch<ExplainResult>(`/api/docs/explain/${chunkId}?level=${level}`),
  },
  chat: {
    getSessions: (repoId: string) =>
      apiFetch<ChatSession[]>(`/api/chat/${repoId}/sessions`),
    getMessages: (repoId: string, sessionId: string) =>
      apiFetch<ChatMessage[]>(`/api/chat/${repoId}/sessions/${sessionId}/messages`),
    deleteSession: (repoId: string, sessionId: string) =>
      apiFetch<{ success: boolean }>(`/api/chat/${repoId}/sessions/${sessionId}`, { method: "DELETE" }),
    sendUrl: (repoId: string) => `${API_URL}/api/chat/${repoId}/send`,
  },
  graph: {
    get: (repoId: string) => apiFetch<DependencyGraph>(`/api/graph/${repoId}`),
  },
  pr: {
    generate: (repoId: string, prompt: string) =>
      apiFetch<GeneratedPR>(`/api/pr/${repoId}/generate`, {
        method: "POST",
        body: JSON.stringify({ prompt }),
      }),
    apply: (repoId: string, payload: PRPayload, githubToken?: string) =>
      apiFetch<AppliedPR>(`/api/pr/${repoId}/apply`, {
        method: "POST",
        body: JSON.stringify({ payload, githubToken }),
      }),
    list: (repoId: string) => apiFetch<any[]>(`/api/pr/${repoId}`),
  },
};
