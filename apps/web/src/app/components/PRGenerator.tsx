"use client";

import { useState } from "react";
import {
  GitPullRequest, Sparkles, Loader2, CheckCircle, ExternalLink,
  ChevronDown, ChevronUp, GitBranch, FileText, AlertTriangle,
  ArrowRight, Lock, X
} from "lucide-react";
import { api, GeneratedPR, PRPayload } from "@/lib/api";

interface Props {
  repoId: string;
  repoFullName: string;
}

type Stage = "input" | "generating" | "preview" | "applying" | "done" | "error";

const EXAMPLE_PROMPTS = [
  "Add JSDoc comments to all exported functions",
  "Add input validation to all API route handlers",
  "Add error handling with try/catch to async functions",
  "Add a README section documenting the main exports",
];

export default function PRGeneratorPanel({ repoId, repoFullName }: Props) {
  const [stage, setStage] = useState<Stage>("input");
  const [prompt, setPrompt] = useState("");
  const [githubToken, setGithubToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [generated, setGenerated] = useState<GeneratedPR | null>(null);
  const [applied, setApplied] = useState<{ prUrl: string; prNumber: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!prompt.trim()) return;
    setStage("generating");
    setError(null);
    try {
      const result = await api.pr.generate(repoId, prompt.trim());
      setGenerated(result);
      setStage("preview");
    } catch (err: any) {
      setError(err.message ?? "Generation failed");
      setStage("error");
    }
  };

  const handleApply = async () => {
    if (!generated) return;
    setStage("applying");
    try {
      const result = await api.pr.apply(
        repoId,
        generated.payload,
        githubToken || undefined
      );
      setApplied(result);
      setStage("done");
    } catch (err: any) {
      setError(err.message ?? "Failed to create PR");
      setStage("error");
    }
  };

  const reset = () => {
    setStage("input");
    setPrompt("");
    setGenerated(null);
    setApplied(null);
    setError(null);
    setExpandedFile(null);
  };

  return (
    <div className="flex flex-col h-full bg-bg-primary overflow-y-auto">
      {/* Header */}
      <div className="flex items-center gap-2 px-5 py-4 border-b border-bg-border flex-shrink-0">
        <GitPullRequest size={15} className="text-accent-purple" />
        <span className="text-sm font-medium text-text-primary">PR Generator</span>
        {stage !== "input" && (
          <button onClick={reset} className="ml-auto text-text-muted hover:text-text-primary transition-colors">
            <X size={14} />
          </button>
        )}
      </div>

      <div className="flex-1 px-5 py-4 space-y-5">

        {/* ── Input stage ── */}
        {stage === "input" && (
          <>
            <div>
              <p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">
                Describe the change
              </p>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g. Add error handling to all async functions in the routes folder"
                rows={4}
                className="w-full bg-bg-secondary border border-bg-border rounded-xl px-3 py-2.5 text-sm text-text-primary placeholder:text-text-muted outline-none resize-none focus:border-accent-purple/40 transition-colors leading-relaxed"
              />
              <p className="text-xs text-text-muted mt-1.5">
                Be specific about what to change and where. The AI will retrieve relevant files automatically.
              </p>
            </div>

            {/* Example prompts */}
            <div>
              <p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">
                Try an example
              </p>
              <div className="space-y-2">
                {EXAMPLE_PROMPTS.map((ex) => (
                  <button key={ex} onClick={() => setPrompt(ex)}
                    className="w-full text-left px-3 py-2 rounded-lg bg-bg-secondary border border-bg-border text-xs text-text-secondary hover:border-accent-purple/30 hover:text-text-primary transition-colors">
                    {ex}
                  </button>
                ))}
              </div>
            </div>

            {/* GitHub token */}
            <div>
              <button onClick={() => setShowToken(!showToken)}
                className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary transition-colors">
                <Lock size={11} />
                {showToken ? "Hide" : "Add"} GitHub token (required to create PRs)
              </button>
              {showToken && (
                <input
                  type="password"
                  value={githubToken}
                  onChange={(e) => setGithubToken(e.target.value)}
                  placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                  className="mt-2 w-full bg-bg-secondary border border-bg-border rounded-xl px-3 py-2 text-xs font-mono text-text-primary placeholder:text-text-muted outline-none focus:border-accent-purple/40 transition-colors"
                />
              )}
              <p className="text-[10px] text-text-muted mt-1.5">
                Needs <code className="font-mono">repo</code> scope. You can preview the diff without a token.
              </p>
            </div>

            <button
              onClick={handleGenerate}
              disabled={!prompt.trim()}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-accent-purple text-white text-sm font-medium hover:bg-accent-purple-dim transition-colors disabled:opacity-40"
            >
              <Sparkles size={14} />
              Generate PR
            </button>
          </>
        )}

        {/* ── Generating stage ── */}
        {stage === "generating" && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-12 h-12 rounded-2xl bg-accent-purple/10 flex items-center justify-center mb-4">
              <Loader2 size={20} className="animate-spin text-accent-purple" />
            </div>
            <p className="text-sm font-medium text-text-primary mb-1">Generating PR...</p>
            <p className="text-xs text-text-secondary max-w-xs leading-relaxed">
              Retrieving relevant files and generating code changes with GPT-4o
            </p>
          </div>
        )}

        {/* ── Preview stage ── */}
        {stage === "preview" && generated && (
          <>
            {/* PR metadata */}
            <div className="bg-bg-secondary border border-bg-border rounded-xl p-4">
              <div className="flex items-start gap-2 mb-3">
                <GitBranch size={13} className="text-accent-purple mt-0.5 flex-shrink-0" />
                <div>
                  <p className="text-sm font-medium text-text-primary">{generated.payload.pr_title}</p>
                  <code className="text-[10px] text-accent-cyan font-mono">
                    codesphere/{generated.payload.branch_name}
                  </code>
                </div>
              </div>
              <p className="text-xs text-text-muted border-t border-bg-border pt-3 font-mono">
                {generated.payload.commit_message}
              </p>
            </div>

            {/* PR body */}
            <div>
              <p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">
                PR Description
              </p>
              <div className="bg-bg-secondary border border-bg-border rounded-xl p-3 text-xs text-text-secondary leading-relaxed whitespace-pre-wrap font-mono">
                {generated.payload.pr_body}
              </div>
            </div>

            {/* File changes */}
            <div>
              <p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">
                Changes ({generated.payload.changes.length} {generated.payload.changes.length === 1 ? "file" : "files"})
              </p>
              <div className="space-y-2">
                {generated.payload.changes.map((change) => (
                  <div key={change.file_path} className="bg-bg-secondary border border-bg-border rounded-xl overflow-hidden">
                    <button
                      onClick={() => setExpandedFile(expandedFile === change.file_path ? null : change.file_path)}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-bg-tertiary transition-colors"
                    >
                      <FileText size={12} className="text-text-muted flex-shrink-0" />
                      <div className="flex-1 text-left min-w-0">
                        <p className="text-xs font-mono text-text-primary truncate">{change.file_path}</p>
                        <p className="text-[10px] text-text-muted">{change.description}</p>
                      </div>
                      {expandedFile === change.file_path
                        ? <ChevronUp size={13} className="text-text-muted flex-shrink-0" />
                        : <ChevronDown size={13} className="text-text-muted flex-shrink-0" />}
                    </button>
                    {expandedFile === change.file_path && (
                      <div className="border-t border-bg-border">
                        <pre className="p-4 text-xs font-mono text-text-secondary overflow-x-auto whitespace-pre-wrap max-h-80 overflow-y-auto bg-bg-tertiary leading-relaxed">
                          {change.new_content.slice(0, 3000)}
                          {change.new_content.length > 3000 ? "\n\n... (truncated)" : ""}
                        </pre>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Retrieved files context */}
            <div className="bg-bg-tertiary rounded-xl p-3">
              <p className="text-[10px] text-text-muted mb-2 uppercase tracking-wider">Retrieved context from</p>
              <div className="flex flex-wrap gap-1.5">
                {generated.relevantFiles.map((f) => (
                  <span key={f} className="px-2 py-0.5 bg-bg-secondary rounded text-[10px] font-mono text-text-secondary">
                    {f.split("/").pop()}
                  </span>
                ))}
              </div>
              <p className="text-[10px] text-text-muted mt-2">{generated.tokensUsed.toLocaleString()} tokens used</p>
            </div>

            {/* Warning if no token */}
            {!githubToken && (
              <div className="flex items-start gap-2 p-3 rounded-xl bg-accent-amber/10 border border-accent-amber/20">
                <AlertTriangle size={13} className="text-accent-amber flex-shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs text-accent-amber font-medium">GitHub token required to create PR</p>
                  <button onClick={() => setShowToken(true)}
                    className="text-xs text-text-secondary hover:text-text-primary mt-0.5 underline">
                    Add token to proceed
                  </button>
                  {showToken && (
                    <input type="password" value={githubToken} onChange={(e) => setGithubToken(e.target.value)}
                      placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                      className="mt-2 w-full bg-bg-secondary border border-bg-border rounded-lg px-3 py-2 text-xs font-mono text-text-primary placeholder:text-text-muted outline-none" />
                  )}
                </div>
              </div>
            )}

            {/* Action buttons */}
            <div className="flex gap-2">
              <button onClick={reset}
                className="flex-1 px-4 py-2.5 rounded-xl border border-bg-border text-text-secondary text-sm hover:border-accent-purple/30 transition-colors">
                Regenerate
              </button>
              <button
                onClick={handleApply}
                disabled={!githubToken}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-accent-purple text-white text-sm font-medium hover:bg-accent-purple-dim transition-colors disabled:opacity-40"
              >
                <GitPullRequest size={13} />
                Create PR
              </button>
            </div>
          </>
        )}

        {/* ── Applying stage ── */}
        {stage === "applying" && (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-12 h-12 rounded-2xl bg-accent-purple/10 flex items-center justify-center mb-4">
              <Loader2 size={20} className="animate-spin text-accent-purple" />
            </div>
            <p className="text-sm font-medium text-text-primary mb-1">Creating PR on GitHub...</p>
            <p className="text-xs text-text-secondary">Creating branch → committing changes → opening PR</p>
          </div>
        )}

        {/* ── Done stage ── */}
        {stage === "done" && applied && (
          <div className="flex flex-col items-center text-center py-8">
            <div className="w-14 h-14 rounded-2xl bg-accent-green/10 flex items-center justify-center mb-4">
              <CheckCircle size={24} className="text-accent-green" />
            </div>
            <p className="text-base font-semibold text-text-primary mb-1">PR Created!</p>
            <p className="text-sm text-text-secondary mb-6">
              Pull request #{applied.prNumber} is open on GitHub
            </p>
            <a
              href={applied.prUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 px-5 py-3 rounded-xl bg-accent-purple text-white text-sm font-medium hover:bg-accent-purple-dim transition-colors mb-3"
            >
              <ExternalLink size={14} />
              View PR on GitHub
            </a>
            <button onClick={reset} className="text-sm text-text-muted hover:text-text-primary transition-colors">
              Generate another PR
            </button>
          </div>
        )}

        {/* ── Error stage ── */}
        {stage === "error" && (
          <div className="flex flex-col items-center text-center py-8">
            <div className="w-12 h-12 rounded-2xl bg-accent-red/10 flex items-center justify-center mb-4">
              <AlertTriangle size={20} className="text-accent-red" />
            </div>
            <p className="text-sm font-medium text-text-primary mb-1">Something went wrong</p>
            <p className="text-xs text-text-secondary mb-6 max-w-xs leading-relaxed">{error}</p>
            <button onClick={reset}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent-purple text-white text-sm hover:bg-accent-purple-dim transition-colors">
              <ArrowRight size={13} />
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
