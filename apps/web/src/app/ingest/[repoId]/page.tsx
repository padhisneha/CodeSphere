"use client";

import { useEffect, useState } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { GitBranch, CheckCircle, XCircle, Loader2 } from "lucide-react";
import { api } from "@/lib/api";

interface ProgressEvent {
  type: "progress" | "complete" | "error";
  progress?: number;
  message?: string;
  result?: { filesIndexed: number; chunksIndexed: number };
}

const STEPS = [
  { label: "Fetching repository", threshold: 15 },
  { label: "Parsing files & extracting symbols", threshold: 40 },
  { label: "Generating embeddings", threshold: 87 },
  { label: "Storing in database", threshold: 100 },
];

export default function IngestPage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const repoId = params.repoId as string;
  const jobId = searchParams.get("jobId");

  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("Connecting...");
  const [status, setStatus] = useState<"running" | "done" | "error">("running");
  const [result, setResult] = useState<{ filesIndexed: number; chunksIndexed: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [repoName, setRepoName] = useState<string>("");

  useEffect(() => {
    api.repos.get(repoId).then((r) => setRepoName(r.fullName)).catch(() => {});
  }, [repoId]);

  useEffect(() => {
    if (!jobId) return;

    // Check if already done first (handles fast completion)
    api.jobs.get(jobId).then((job) => {
      if (job.status === "COMPLETED") {
        setProgress(100);
        setMessage("Indexing complete!");
        setStatus("done");
        setResult(job.result);
        setTimeout(() => router.push(`/repo/${repoId}`), 1500);
        return;
      }
      if (job.status === "FAILED") {
        setStatus("error");
        setErrorMsg(job.errorMessage ?? "Ingestion failed");
        return;
      }
      startSSE();
    }).catch(() => startSSE());

    function startSSE() {
      const es = new EventSource(api.jobs.streamUrl(jobId!));
      es.onmessage = (e) => {
        const data: ProgressEvent = JSON.parse(e.data);
        if (data.type === "progress") {
          setProgress(data.progress ?? 0);
          setMessage(data.message ?? "Processing...");
        } else if (data.type === "complete") {
          setProgress(100);
          setMessage("Indexing complete!");
          setStatus("done");
          setResult(data.result ?? null);
          es.close();
          setTimeout(() => router.push(`/repo/${repoId}`), 1500);
        } else if (data.type === "error") {
          setStatus("error");
          setErrorMsg(data.message ?? "An error occurred");
          es.close();
        }
      };
      es.onerror = () => es.close();
    }
  }, [jobId, repoId, router]);

  const currentStep = STEPS.findIndex((s) => progress < s.threshold);
  const activeStep = currentStep === -1 ? STEPS.length : currentStep;

  return (
    <div className="min-h-screen bg-bg-primary flex flex-col items-center justify-center px-4">
      <div className="fixed top-1/3 left-1/2 -translate-x-1/2 w-[500px] h-[300px] rounded-full pointer-events-none opacity-[0.06]"
        style={{ background: "radial-gradient(circle, #7c6af7, transparent)" }} />

      <div className="relative z-10 w-full max-w-lg">
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-2 mb-5">
            <div className="w-8 h-8 rounded-lg bg-accent-purple flex items-center justify-center">
              <GitBranch size={14} className="text-white" />
            </div>
            <span className="font-semibold text-text-primary">Code<span className="text-accent-purple">Sphere</span></span>
          </div>
          {repoName && <h1 className="text-xl font-semibold text-text-primary font-mono">{repoName}</h1>}
          <p className="text-sm text-text-secondary mt-1">
            {status === "running" && "Indexing repository..."}
            {status === "done" && "Ready! Redirecting..."}
            {status === "error" && "Indexing failed"}
          </p>
        </div>

        <div className="bg-bg-secondary border border-bg-border rounded-2xl p-6">
          <div className="space-y-4 mb-6">
            {STEPS.map((step, i) => {
              const isDone = status === "done" || i < activeStep;
              const isActive = i === activeStep && status === "running";
              return (
                <div key={step.label} className="flex items-center gap-3">
                  <div className="flex-shrink-0 w-6 h-6 flex items-center justify-center">
                    {isDone ? <CheckCircle size={18} className="text-accent-green" />
                      : isActive ? <Loader2 size={18} className="text-accent-purple animate-spin" />
                      : <div className="w-4 h-4 rounded-full border border-bg-border" />}
                  </div>
                  <span className={`text-sm ${isDone ? "text-text-secondary line-through" : isActive ? "text-text-primary" : "text-text-muted"}`}>
                    {step.label}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="mb-2">
            <div className="flex justify-between text-xs text-text-muted mb-2">
              <span className="truncate">{message}</span>
              <span>{progress}%</span>
            </div>
            <div className="h-1.5 bg-bg-tertiary rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all duration-700"
                style={{ width: `${progress}%`, background: status === "error" ? "#f87171" : status === "done" ? "#4ade80" : "linear-gradient(90deg,#7c6af7,#22d3ee)" }} />
            </div>
          </div>

          {status === "error" && (
            <div className="mt-4 flex items-start gap-3 p-3 rounded-xl bg-accent-red/10 border border-accent-red/20">
              <XCircle size={16} className="text-accent-red flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm text-accent-red font-medium">Indexing failed</p>
                <p className="text-xs text-text-secondary mt-1">{errorMsg}</p>
                <button onClick={() => router.push("/")} className="text-xs text-accent-purple hover:underline mt-2">← Try again</button>
              </div>
            </div>
          )}

          {status === "done" && result && (
            <div className="mt-4 grid grid-cols-2 gap-3">
              {[
                { label: "Files indexed", value: result.filesIndexed?.toLocaleString() },
                { label: "Chunks stored", value: result.chunksIndexed?.toLocaleString() },
              ].map(({ label, value }) => (
                <div key={label} className="bg-bg-tertiary rounded-xl p-3 text-center">
                  <p className="text-xl font-semibold text-accent-green font-mono">{value}</p>
                  <p className="text-xs text-text-muted mt-0.5">{label}</p>
                </div>
              ))}
            </div>
          )}
        </div>
        {status === "running" && (
          <p className="text-center text-xs text-text-muted mt-4">Large repos may take 2–5 minutes. This page updates in real time.</p>
        )}
      </div>
    </div>
  );
}
