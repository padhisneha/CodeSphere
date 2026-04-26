"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { GitBranch, Search, Zap, MessageSquare, GitPullRequest, ArrowRight, Star, Lock } from "lucide-react";
import { api, Repository } from "@/lib/api";

const FEATURES = [
  { icon: Search, label: "Semantic search", desc: "Find code by meaning, not just keywords" },
  { icon: MessageSquare, label: "Chat with repo", desc: "Ask anything about the codebase" },
  { icon: Zap, label: "Auto docs", desc: "AI-generated file and function documentation" },
  { icon: GitPullRequest, label: "PR generator", desc: "Describe a change, get a pull request" },
];

const EXAMPLE_REPOS = [
  "https://github.com/vercel/next.js",
  "https://github.com/facebook/react",
  "https://github.com/microsoft/vscode",
  "https://github.com/fastify/fastify",
];

export default function HomePage() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [repos, setRepos] = useState<Repository[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(true);

  useEffect(() => {
    api.repos
      .list()
      .then(setRepos)
      .catch(() => {})
      .finally(() => setLoadingRepos(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setError(null);
    setLoading(true);

    try {
      const result = await api.repos.submit(url.trim(), token || undefined);

      if (result.status === "already_indexed") {
        router.push(`/repo/${result.repositoryId}`);
      } else {
        router.push(`/ingest/${result.repositoryId}?jobId=${result.jobId}`);
      }
    } catch (err: any) {
      setError(err.message ?? "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg-primary flex flex-col">
      {/* Ambient background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div
          className="absolute top-[-20%] left-[30%] w-[600px] h-[600px] rounded-full opacity-[0.06]"
          style={{ background: "radial-gradient(circle, #7c6af7, transparent)" }}
        />
        <div
          className="absolute bottom-[10%] right-[20%] w-[400px] h-[400px] rounded-full opacity-[0.04]"
          style={{ background: "radial-gradient(circle, #22d3ee, transparent)" }}
        />
        {/* Grid lines */}
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage:
              "linear-gradient(#7c6af7 1px, transparent 1px), linear-gradient(90deg, #7c6af7 1px, transparent 1px)",
            backgroundSize: "64px 64px",
          }}
        />
      </div>

      {/* Nav */}
      <nav className="relative z-10 border-b border-bg-border px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-accent-purple flex items-center justify-center">
            <GitBranch size={14} className="text-white" />
          </div>
          <span className="font-semibold text-text-primary tracking-tight">
            Code<span className="text-accent-purple">Sphere</span>
          </span>
        </div>
        <div className="flex items-center gap-4 text-sm text-text-secondary">
          <a href="#features" className="hover:text-text-primary transition-colors">Features</a>
          <a
            href="https://github.com"
            target="_blank"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bg-border hover:border-accent-purple/40 transition-colors"
          >
            <GitBranch size={13} />
            GitHub
          </a>
        </div>
      </nav>

      {/* Hero */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 pt-16 pb-24">
        <div className="text-center mb-12 animate-fade-in">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-accent-purple/30 bg-accent-purple/10 text-accent-purple text-xs font-medium mb-6">
            <Zap size={11} />
            AI-powered code intelligence
          </div>
          <h1 className="text-5xl font-semibold text-text-primary mb-4 tracking-tight leading-tight">
            Understand any codebase
            <br />
            <span className="text-accent-purple">in minutes</span>
          </h1>
          <p className="text-text-secondary text-lg max-w-md mx-auto leading-relaxed">
            Paste a GitHub URL. CodeSphere indexes it, generates docs, and lets you search and chat with the code.
          </p>
        </div>

        {/* Submit form */}
        <form
          onSubmit={handleSubmit}
          className="w-full max-w-2xl animate-slide-up"
          style={{ animationDelay: "0.1s", opacity: 0 }}
        >
          <div className="bg-bg-secondary border border-bg-border rounded-2xl p-1.5 shadow-2xl">
            <div className="flex gap-2">
              <div className="flex-1 flex items-center gap-3 px-4 bg-bg-tertiary rounded-xl">
                <GitBranch size={16} className="text-text-muted flex-shrink-0" />
                <input
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://github.com/owner/repository"
                  className="flex-1 bg-transparent py-3.5 text-sm text-text-primary placeholder:text-text-muted outline-none font-mono"
                  disabled={loading}
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading || !url.trim()}
                className="flex items-center gap-2 px-5 py-3.5 rounded-xl bg-accent-purple hover:bg-accent-purple-dim disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-all"
              >
                {loading ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    Index repo
                    <ArrowRight size={14} />
                  </>
                )}
              </button>
            </div>

            {/* Private repo token toggle */}
            <div className="px-2 pt-2">
              <button
                type="button"
                onClick={() => setShowToken(!showToken)}
                className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary transition-colors py-1"
              >
                <Lock size={11} />
                Private repo? Add GitHub token
              </button>
              {showToken && (
                <div className="mt-2 flex items-center gap-2 pb-1">
                  <input
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                    className="flex-1 bg-bg-tertiary border border-bg-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary placeholder:text-text-muted outline-none focus:border-accent-purple/40 transition-colors"
                  />
                </div>
              )}
            </div>
          </div>

          {error && (
            <p className="mt-3 text-accent-red text-sm text-center">{error}</p>
          )}

          {/* Example repos */}
          <div className="mt-3 flex flex-wrap items-center gap-2 justify-center">
            <span className="text-xs text-text-muted">Try:</span>
            {EXAMPLE_REPOS.map((r) => {
              const short = r.replace("https://github.com/", "");
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setUrl(r)}
                  className="text-xs px-2 py-1 rounded-md border border-bg-border text-text-secondary hover:border-accent-purple/40 hover:text-accent-purple transition-colors font-mono"
                >
                  {short}
                </button>
              );
            })}
          </div>
        </form>

        {/* Features */}
        <div
          id="features"
          className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-20 max-w-3xl w-full px-4 animate-slide-up"
          style={{ animationDelay: "0.2s", opacity: 0 }}
        >
          {FEATURES.map(({ icon: Icon, label, desc }) => (
            <div
              key={label}
              className="bg-bg-secondary border border-bg-border rounded-xl p-4 hover:border-accent-purple/30 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-accent-purple/10 flex items-center justify-center mb-3">
                <Icon size={15} className="text-accent-purple" />
              </div>
              <p className="text-sm font-medium text-text-primary mb-1">{label}</p>
              <p className="text-xs text-text-secondary leading-relaxed">{desc}</p>
            </div>
          ))}
        </div>

        {/* Recent repos */}
        {!loadingRepos && repos.length > 0 && (
          <div className="mt-16 w-full max-w-2xl px-4">
            <h2 className="text-xs font-medium text-text-muted uppercase tracking-widest mb-4">
              Recently indexed
            </h2>
            <div className="space-y-2">
              {repos.slice(0, 5).map((repo) => (
                <a
                  key={repo.id}
                  href={`/repo/${repo.id}`}
                  className="flex items-center gap-4 px-4 py-3 bg-bg-secondary border border-bg-border rounded-xl hover:border-accent-purple/30 transition-colors group"
                >
                  <div className="w-8 h-8 rounded-lg bg-bg-tertiary flex items-center justify-center flex-shrink-0">
                    <GitBranch size={13} className="text-text-muted" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-text-primary font-mono truncate">
                      {repo.fullName}
                    </p>
                    {repo.description && (
                      <p className="text-xs text-text-secondary truncate mt-0.5">
                        {repo.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    {repo.stars > 0 && (
                      <span className="flex items-center gap-1 text-xs text-text-muted">
                        <Star size={11} />
                        {repo.stars.toLocaleString()}
                      </span>
                    )}
                    <StatusBadge status={repo.status} />
                    <ArrowRight
                      size={14}
                      className="text-text-muted group-hover:text-accent-purple transition-colors"
                    />
                  </div>
                </a>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function StatusBadge({ status }: { status: Repository["status"] }) {
  const config: Record<Repository["status"], { label: string; color: string }> = {
    COMPLETED: { label: "Indexed", color: "text-accent-green bg-accent-green/10 border-accent-green/20" },
    PENDING: { label: "Pending", color: "text-text-muted bg-bg-tertiary border-bg-border" },
    CLONING: { label: "Cloning", color: "text-accent-amber bg-accent-amber/10 border-accent-amber/20" },
    PARSING: { label: "Parsing", color: "text-accent-amber bg-accent-amber/10 border-accent-amber/20" },
    EMBEDDING: { label: "Embedding", color: "text-accent-cyan bg-accent-cyan/10 border-accent-cyan/20" },
    FAILED: { label: "Failed", color: "text-accent-red bg-accent-red/10 border-accent-red/20" },
  };

  const { label, color } = config[status];
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${color}`}>
      {label}
    </span>
  );
}
