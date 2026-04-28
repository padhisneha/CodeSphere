"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import {
  GitBranch, Search, FileText, ChevronRight, ChevronDown,
  Star, Layers, Hash, Globe, ArrowLeft, Loader2, Sparkles,
  BookOpen, Code2, X, ChevronUp, RefreshCw, MessageSquare,
  Send, Plus, Trash2, User, Bot, ExternalLink, Network, GitPullRequest
} from "lucide-react";
import {
  api, Repository, RepoFile, SearchResult,
  FileDoc, ExplainResult, ChatSession, ChatMessage, ChatSource,
  DependencyGraph as DependencyGraphData, GraphNode
} from "@/lib/api";
import dynamic from "next/dynamic";
const DependencyGraphView = dynamic(() => import("@/app/components/DependencyGraph"), { ssr: false, loading: () => <div className="flex-1 flex items-center justify-center"><Loader2 size={20} className="animate-spin text-accent-purple" /></div> });
import PRGeneratorPanel from "@/app/components/PRGenerator";

const LANG_COLORS: Record<string, string> = {
  typescript: "#3b82f6", javascript: "#fbbf24", python: "#4ade80",
  rust: "#f97316", go: "#22d3ee", java: "#f87171", cpp: "#a78bfa",
  default: "#6b7280",
};
const langColor = (lang: string | null) => LANG_COLORS[lang ?? ""] ?? LANG_COLORS.default;

interface TreeNode {
  name: string; path: string; type: "file" | "dir";
  children?: TreeNode[]; file?: RepoFile;
}

function buildTree(files: RepoFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const file of files) {
    const parts = file.path.split("/");
    let level = root;
    for (let i = 0; i < parts.length; i++) {
      const isFile = i === parts.length - 1;
      const existing = level.find((n) => n.name === parts[i]);
      if (existing) { level = existing.children!; continue; }
      const node: TreeNode = {
        name: parts[i], path: parts.slice(0, i + 1).join("/"),
        type: isFile ? "file" : "dir", children: isFile ? undefined : [],
        file: isFile ? file : undefined,
      };
      level.push(node);
      if (!isFile) level = node.children!;
    }
  }
  const sort = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name));
    nodes.forEach((n) => n.children && sort(n.children));
    return nodes;
  };
  return sort(root);
}

function TreeItem({ node, depth, onSelect, selected }: {
  node: TreeNode; depth: number; onSelect: (f: RepoFile) => void; selected: string | null;
}) {
  const [open, setOpen] = useState(depth < 1);
  if (node.type === "dir") return (
    <div>
      <button onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 w-full px-2 py-1 text-xs text-text-secondary hover:text-text-primary hover:bg-bg-tertiary rounded transition-colors text-left"
        style={{ paddingLeft: `${8 + depth * 14}px` }}>
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
        <span className="truncate">{node.name}</span>
      </button>
      {open && node.children?.map((c) => <TreeItem key={c.path} node={c} depth={depth + 1} onSelect={onSelect} selected={selected} />)}
    </div>
  );
  const sel = selected === node.path;
  return (
    <button onClick={() => node.file && onSelect(node.file)}
      className={`flex items-center gap-1.5 w-full px-2 py-1 text-xs rounded transition-colors text-left ${sel ? "bg-accent-purple/20 text-accent-purple" : "text-text-muted hover:text-text-primary hover:bg-bg-tertiary"}`}
      style={{ paddingLeft: `${8 + depth * 14}px` }}>
      <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: langColor(node.file?.language ?? null) }} />
      <span className="truncate font-mono">{node.name}</span>
      {(node.file?._count.chunks ?? 0) > 0 && <span className="ml-auto text-text-muted text-[10px] flex-shrink-0">{node.file!._count.chunks}</span>}
    </button>
  );
}

function ExplainDrawer({ chunkId, symbolName, onClose }: { chunkId: string; symbolName: string | null; onClose: () => void }) {
  const [level, setLevel] = useState<"beginner" | "intermediate" | "expert">("intermediate");
  const [result, setResult] = useState<ExplainResult | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async (l: typeof level) => {
    setLoading(true); setResult(null);
    try { setResult(await api.docs.explain(chunkId, l)); }
    catch (e) { console.error(e); }
    finally { setLoading(false); }
  }, [chunkId]);
  useEffect(() => { load("intermediate"); }, []);
  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative w-full max-w-lg bg-bg-secondary border-l border-bg-border flex flex-col h-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-bg-border flex-shrink-0">
          <div className="flex items-center gap-2"><Sparkles size={15} className="text-accent-purple" /><span className="text-sm font-medium text-text-primary font-mono">{symbolName ?? "Explanation"}</span></div>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary"><X size={16} /></button>
        </div>
        <div className="flex gap-1 px-5 py-3 border-b border-bg-border flex-shrink-0">
          {(["beginner", "intermediate", "expert"] as const).map((l) => (
            <button key={l} onClick={() => { setLevel(l); load(l); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${level === l ? "bg-accent-purple text-white" : "text-text-muted hover:bg-bg-tertiary"}`}>
              {l.charAt(0).toUpperCase() + l.slice(1)}
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {loading && <div className="flex items-center gap-2 text-text-secondary text-sm"><Loader2 size={14} className="animate-spin text-accent-purple" />Generating...</div>}
          {result && <>
            <div><p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">Description</p><p className="text-sm text-text-secondary leading-relaxed">{result.description}</p></div>
            {result.params?.length > 0 && <div><p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">Parameters</p>
              <div className="space-y-2">{result.params.map((p) => (<div key={p.name} className="flex gap-3"><code className="text-accent-purple font-mono text-xs">{p.name}</code><span className="text-xs text-text-muted">{p.type} — {p.description}</span></div>))}</div></div>}
            {result.returns && <div><p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">Returns</p><p className="text-sm text-text-secondary">{result.returns}</p></div>}
            {result.example && <div><p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-2">Example</p><pre className="bg-bg-tertiary rounded-xl p-3 text-xs font-mono text-text-secondary overflow-x-auto whitespace-pre-wrap">{result.example}</pre></div>}
          </>}
        </div>
      </div>
    </div>
  );
}

interface StreamMessage { id: string; role: "USER" | "ASSISTANT"; content: string; sources?: ChatSource[]; streaming?: boolean; }

function MarkdownMessage({ content }: { content: string }) {
  const parts = content.split(/(```[\s\S]*?```|`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <div>
      {parts.map((part, i) => {
        if (part.startsWith("```") && part.endsWith("```")) {
          const lines = part.slice(3, -3).split("\n");
          const lang = lines[0].trim();
          const code = (lang && !lang.includes(" ") ? lines.slice(1) : lines).join("\n");
          return <pre key={i} className="bg-black/30 rounded-lg p-3 text-xs font-mono overflow-x-auto whitespace-pre-wrap my-2">{code}</pre>;
        }
        if (part.startsWith("`") && part.endsWith("`")) return <code key={i} className="bg-black/20 px-1 py-0.5 rounded text-xs font-mono text-accent-cyan">{part.slice(1,-1)}</code>;
        if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} className="font-semibold">{part.slice(2,-2)}</strong>;
        return <span key={i}>{part.split("\n").map((line, j, arr) => <span key={j}>{line}{j < arr.length-1 && <br/>}</span>)}</span>;
      })}
    </div>
  );
}

function ChatPanel({ repoId, onFileSelect }: { repoId: string; onFileSelect: (path: string) => void }) {
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSession, setActiveSession] = useState<string | null>(null);
  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { api.chat.getSessions(repoId).then(setSessions).catch(() => {}); }, [repoId]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  const loadSession = async (sessionId: string) => {
    setActiveSession(sessionId); setShowSessions(false); setLoadingMsgs(true);
    try {
      const msgs = await api.chat.getMessages(repoId, sessionId);
      setMessages(msgs.map((m) => ({ id: m.id, role: m.role, content: m.content })));
    } catch (e) { console.error(e); } finally { setLoadingMsgs(false); }
  };

  const newSession = () => { setActiveSession(null); setMessages([]); setShowSessions(false); };

  const deleteSession = async (sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await api.chat.deleteSession(repoId, sessionId).catch(() => {});
    setSessions((s) => s.filter((x) => x.id !== sessionId));
    if (activeSession === sessionId) newSession();
  };

  const send = async () => {
    const msg = input.trim();
    if (!msg || sending) return;
    setInput(""); setSending(true);
    const uid = `u-${Date.now()}`, aid = `a-${Date.now()}`;
    setMessages((prev) => [...prev, { id: uid, role: "USER", content: msg }, { id: aid, role: "ASSISTANT", content: "", streaming: true }]);
    try {
      const res = await fetch(api.chat.sendUrl(repoId), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg, sessionId: activeSession ?? undefined }),
      });
      if (!res.ok || !res.body) throw new Error("Request failed");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      // Wrap reader in its own try — stream close throws on some browsers
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const part of parts) {
            const dataLine = part.split("\n").find(l => l.startsWith("data: "));
            if (!dataLine) continue;
            try {
              const data = JSON.parse(dataLine.slice(6));
              if (data.type === "meta") {
                setActiveSession(data.sessionId);
                setMessages((p) => p.map((m) => m.id === aid ? { ...m, sources: data.sources } : m));
                api.chat.getSessions(repoId).then(setSessions).catch(() => {});
              } else if (data.type === "delta") {
                setMessages((p) => p.map((m) => m.id === aid ? { ...m, content: m.content + data.content } : m));
              } else if (data.type === "done") {
                setMessages((p) => p.map((m) => m.id === aid ? { ...m, streaming: false } : m));
              } else if (data.type === "error") {
                setMessages((p) => p.map((m) => m.id === aid ? { ...m, content: "Error: " + data.message, streaming: false } : m));
              }
            } catch {}
          }
        }
      } catch {
        // Stream closed by server — normal SSE end, not a real error
        // The 'done' event already set streaming: false if all went well
      }
    } catch (err: any) {
      setMessages((p) => p.map((m) => m.id === aid ? { ...m, content: "Error: " + err.message, streaming: false } : m));
    } finally {
      setMessages((p) => p.map((m) => m.streaming ? { ...m, streaming: false } : m));
      setSending(false);
      inputRef.current?.focus();
    }
  };

  return (
    <div className="flex flex-col h-full bg-bg-primary">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-bg-border flex-shrink-0">
        <MessageSquare size={14} className="text-accent-purple" />
        <span className="text-sm font-medium text-text-primary flex-1">Chat with repo</span>
        <button onClick={() => setShowSessions(!showSessions)} className="text-xs text-text-muted hover:text-text-primary px-2 py-1 rounded hover:bg-bg-tertiary">{sessions.length} sessions</button>
        <button onClick={newSession} className="p-1 text-text-muted hover:text-accent-purple rounded hover:bg-bg-tertiary"><Plus size={14} /></button>
      </div>
      {showSessions && (
        <div className="border-b border-bg-border bg-bg-secondary flex-shrink-0 max-h-48 overflow-y-auto">
          {sessions.length === 0 ? <p className="text-xs text-text-muted px-4 py-3">No sessions yet</p>
            : sessions.map((s) => (
            <button key={s.id} onClick={() => loadSession(s.id)}
              className={`w-full flex items-center gap-2 px-4 py-2.5 hover:bg-bg-tertiary transition-colors ${activeSession === s.id ? "bg-accent-purple/10" : ""}`}>
              <div className="flex-1 min-w-0 text-left">
                <p className="text-xs text-text-primary truncate">{s.title ?? "Untitled"}</p>
                <p className="text-[10px] text-text-muted">{s._count.messages} messages</p>
              </div>
              <button onClick={(e) => deleteSession(s.id, e)} className="text-text-muted hover:text-accent-red transition-colors"><Trash2 size={11} /></button>
            </button>
          ))}
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {loadingMsgs && <div className="flex justify-center"><Loader2 size={16} className="animate-spin text-text-muted" /></div>}
        {messages.length === 0 && !loadingMsgs && (
          <div className="flex flex-col items-center justify-center h-full text-center py-8">
            <div className="w-10 h-10 rounded-2xl bg-accent-purple/10 flex items-center justify-center mb-3"><MessageSquare size={18} className="text-accent-purple" /></div>
            <p className="text-sm font-medium text-text-primary mb-1">Ask anything about the code</p>
            <p className="text-xs text-text-secondary max-w-xs leading-relaxed mb-4">Try asking about how specific features work, where logic lives, or what a function does.</p>
            <div className="space-y-2 w-full max-w-xs">
              {["How does routing work?", "Where is error handling?", "What middleware is used?"].map((q) => (
                <button key={q} onClick={() => { setInput(q); inputRef.current?.focus(); }}
                  className="w-full text-left px-3 py-2 rounded-lg bg-bg-secondary border border-bg-border text-xs text-text-secondary hover:border-accent-purple/30 transition-colors">{q}</button>
              ))}
            </div>
          </div>
        )}
        {messages.map((msg) => (
          <div key={msg.id} className={`flex gap-2.5 ${msg.role === "USER" ? "flex-row-reverse" : ""}`}>
            <div className={`w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${msg.role === "USER" ? "bg-accent-purple" : "bg-bg-tertiary border border-bg-border"}`}>
              {msg.role === "USER" ? <User size={11} className="text-white" /> : <Bot size={11} className="text-accent-purple" />}
            </div>
            <div className={`flex-1 max-w-[85%] flex flex-col gap-1 ${msg.role === "USER" ? "items-end" : "items-start"}`}>
              <div className={`px-3 py-2.5 rounded-xl text-sm leading-relaxed ${msg.role === "USER" ? "bg-accent-purple text-white rounded-tr-sm" : "bg-bg-secondary border border-bg-border text-text-secondary rounded-tl-sm"}`}>
                {msg.streaming && !msg.content
                  ? <div className="flex gap-1 py-1">{[0,150,300].map(d => <div key={d} className="w-1.5 h-1.5 rounded-full bg-text-muted animate-bounce" style={{animationDelay:`${d}ms`}} />)}</div>
                  : <MarkdownMessage content={msg.content} />}
              </div>
              {msg.sources && msg.sources.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {msg.sources.slice(0,4).map((s, i) => (
                    <button key={s.chunkId} onClick={() => onFileSelect(s.filePath)}
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-bg-tertiary border border-bg-border text-[10px] text-text-muted hover:text-accent-purple hover:border-accent-purple/30 transition-colors">
                      <ExternalLink size={8} />[{i+1}] {s.filePath.split("/").pop()}{s.symbolName ? `·${s.symbolName}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
      <div className="px-4 py-3 border-t border-bg-border flex-shrink-0">
        <div className="flex gap-2 items-end bg-bg-secondary border border-bg-border rounded-xl px-3 py-2 focus-within:border-accent-purple/40 transition-colors">
          <textarea ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Ask about the codebase... (Enter to send)" rows={1} disabled={sending}
            className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none resize-none max-h-32 leading-relaxed" />
          <button onClick={send} disabled={sending || !input.trim()}
            className="w-7 h-7 rounded-lg bg-accent-purple flex items-center justify-center disabled:opacity-40 hover:bg-accent-purple-dim transition-colors flex-shrink-0">
            {sending ? <Loader2 size={12} className="animate-spin text-white" /> : <Send size={12} className="text-white" />}
          </button>
        </div>
        <p className="text-[10px] text-text-muted mt-1 text-center">Shift+Enter for new line</p>
      </div>
    </div>
  );
}

function FilePanel({ file }: { file: RepoFile }) {
  const [doc, setDoc] = useState<FileDoc | null>(null);
  const [generating, setGenerating] = useState(false);
  const [explainChunk, setExplainChunk] = useState<{ id: string; name: string | null } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  useEffect(() => { setDoc(null); api.docs.getFile(file.id).then(setDoc).catch(() => {}); }, [file.id]);
  const generate = async () => {
    setGenerating(true);
    try { await api.docs.generateFile(file.id); setDoc(await api.docs.getFile(file.id)); }
    catch (e) { console.error(e); } finally { setGenerating(false); }
  };
  return (
    <div className="flex-1 overflow-y-auto p-5">
      {explainChunk && <ExplainDrawer chunkId={explainChunk.id} symbolName={explainChunk.name} onClose={() => setExplainChunk(null)} />}
      <div className="flex items-start justify-between mb-4">
        <div>
          <h2 className="font-mono text-sm font-medium text-text-primary mb-1">{file.path}</h2>
          <div className="flex items-center gap-3 text-xs text-text-muted">
            {file.language && <span className="flex items-center gap-1.5"><div className="w-1.5 h-1.5 rounded-full" style={{background:langColor(file.language)}} />{file.language}</span>}
            <span>{file.lineCount.toLocaleString()} lines</span>
            <span>{file._count.chunks} chunks</span>
          </div>
        </div>
        <button onClick={generate} disabled={generating}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-purple/10 border border-accent-purple/20 text-accent-purple text-xs hover:bg-accent-purple/20 transition-colors disabled:opacity-50">
          {generating ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
          {doc?.docSummary ? "Regenerate" : "Generate docs"}
        </button>
      </div>
      {doc?.docSummary ? (
        <div className="bg-bg-secondary border border-bg-border rounded-xl p-4 mb-4">
          <div className="flex items-center gap-1.5 mb-2"><Sparkles size={11} className="text-accent-purple" /><span className="text-xs font-medium text-accent-purple">AI Summary</span></div>
          <p className="text-sm text-text-secondary leading-relaxed mb-2">{doc.docSummary}</p>
          {doc.docPurpose && <p className="text-xs text-text-muted border-t border-bg-border pt-2">{doc.docPurpose}</p>}
          {doc.docComponents && Array.isArray(doc.docComponents) && (doc.docComponents as string[]).length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-bg-border">
              {(doc.docComponents as string[]).map((c) => <span key={c} className="px-2 py-0.5 bg-bg-tertiary rounded text-xs text-text-secondary font-mono">{c}</span>)}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-bg-secondary border border-dashed border-bg-border rounded-xl p-4 mb-4 text-center">
          <BookOpen size={18} className="text-text-muted mx-auto mb-2" />
          <p className="text-xs text-text-muted">Click "Generate docs" for AI documentation</p>
        </div>
      )}
      {doc && doc.chunks.filter(c => c.symbolName).length > 0 && (
        <div>
          <p className="text-xs font-medium text-text-muted uppercase tracking-wider mb-3">Symbols ({doc.chunks.filter(c => c.symbolName).length})</p>
          <div className="space-y-2">
            {doc.chunks.filter(c => c.symbolName).map((chunk) => (
              <div key={chunk.id} className="bg-bg-secondary border border-bg-border rounded-xl overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <Code2 size={12} className="text-text-muted flex-shrink-0" />
                  <span className="text-sm font-mono text-text-primary flex-1">{chunk.symbolName}</span>
                  <span className="text-[10px] text-text-muted">L{chunk.startLine}</span>
                  <button onClick={() => setExplainChunk({ id: chunk.id, name: chunk.symbolName })}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-accent-purple/10 text-accent-purple text-xs hover:bg-accent-purple/20 transition-colors">
                    <Sparkles size={10} />Explain
                  </button>
                  <button onClick={() => setExpanded(expanded === chunk.id ? null : chunk.id)} className="text-text-muted hover:text-text-primary">
                    {expanded === chunk.id ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                </div>
                {expanded === chunk.id && (
                  <pre className="px-4 pb-4 text-xs font-mono text-text-secondary bg-bg-tertiary overflow-x-auto whitespace-pre-wrap border-t border-bg-border">
                    {chunk.content.slice(0, 1500)}{chunk.content.length > 1500 ? "\n..." : ""}
                  </pre>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function RepoPage() {
  const params = useParams();
  const repoId = params.repoId as string;
  const [repo, setRepo] = useState<Repository | null>(null);
  const [files, setFiles] = useState<RepoFile[]>([]);
  const [treeNodes, setTreeNodes] = useState<TreeNode[]>([]);
  const [selectedFile, setSelectedFile] = useState<RepoFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"hybrid" | "semantic" | "keyword">("hybrid");
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [generatingAll, setGeneratingAll] = useState(false);
  const [activeTab, setActiveTab] = useState<"explorer" | "graph" | "pr">("explorer");
  const [graphData, setGraphData] = useState<DependencyGraphData | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);

  useEffect(() => {
    Promise.all([api.repos.get(repoId), api.repos.files(repoId)])
      .then(([r, f]) => { setRepo(r as unknown as Repository); setFiles(f); setTreeNodes(buildTree(f)); })
      .finally(() => setLoading(false));
  }, [repoId]);

  const loadGraph = useCallback(async () => {
    if (graphData) return;
    setLoadingGraph(true);
    try {
      const data = await api.graph.get(repoId);
      setGraphData(data);
    } catch (e) { console.error(e); }
    finally { setLoadingGraph(false); }
  }, [repoId, graphData]);

  useEffect(() => {
    if (activeTab === "graph") loadGraph();
  }, [activeTab, loadGraph]);

  const handleSearch = useCallback(async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) return;
    setSearching(true); setSearchDone(false);
    try {
      const res = await api.search.query({ query: query.trim(), repositoryId: repoId, mode: searchMode, limit: 15 });
      setSearchResults(res.results); setSearchDone(true);
    } catch (err) { console.error(err); } finally { setSearching(false); }
  }, [query, repoId, searchMode]);

  if (loading) return <div className="h-screen bg-bg-primary flex items-center justify-center"><Loader2 size={24} className="text-accent-purple animate-spin" /></div>;
  if (!repo) return <div className="h-screen bg-bg-primary flex items-center justify-center"><p className="text-text-secondary">Repository not found.</p></div>;

  return (
    <div className="h-screen bg-bg-primary flex flex-col overflow-hidden">
      <header className="border-b border-bg-border px-4 py-2.5 flex items-center gap-3 flex-shrink-0">
        <a href="/" className="text-text-muted hover:text-text-primary transition-colors"><ArrowLeft size={14} /></a>
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-accent-purple flex items-center justify-center flex-shrink-0"><GitBranch size={11} className="text-white" /></div>
          <span className="font-mono text-sm font-medium text-text-primary">{repo.fullName}</span>
        </div>
        <div className="flex items-center gap-3 text-xs text-text-muted">
          {repo.language && <span className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full" style={{background:langColor(repo.language)}} />{repo.language}</span>}
          {(repo.stars ?? 0) > 0 && <span className="flex items-center gap-1"><Star size={11}/>{repo.stars.toLocaleString()}</span>}
          <span className="flex items-center gap-1"><FileText size={11}/>{files.length} files</span>
        </div>
        <form onSubmit={handleSearch} className="ml-auto flex items-center gap-2">
          <div className="flex items-center gap-2 bg-bg-secondary border border-bg-border rounded-xl px-3 py-2 focus-within:border-accent-purple/40 transition-colors">
            <Search size={13} className="text-text-muted flex-shrink-0" />
            <input value={query} onChange={(e) => { setQuery(e.target.value); if (!e.target.value.trim()) { setSearchDone(false); setSearchResults([]); } }} placeholder="Search codebase..."
              className="bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none w-44" />
            {searching && <Loader2 size={13} className="text-accent-purple animate-spin" />}
          </div>
          <div className="flex rounded-lg overflow-hidden border border-bg-border">
            {([["hybrid", Layers, "Hybrid (semantic + keyword)"], ["semantic", Globe, "Semantic search"], ["keyword", Hash, "Keyword search"]] as const).map(([mode, Icon, tip]) => (
              <button key={mode} type="button" onClick={() => setSearchMode(mode as any)} title={tip}
                className={`px-2.5 py-1.5 transition-colors ${searchMode === mode ? "bg-accent-purple text-white" : "bg-bg-secondary text-text-muted hover:text-text-primary"}`}>
                <Icon size={11} />
              </button>
            ))}
          </div>
        </form>
        <div className="flex rounded-lg overflow-hidden border border-bg-border flex-shrink-0">
          <button onClick={() => setActiveTab("explorer")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors ${activeTab === "explorer" ? "bg-accent-purple text-white" : "bg-bg-secondary text-text-muted hover:text-text-primary"}`}>
            <FileText size={11} />Explorer
          </button>
          <button onClick={() => setActiveTab("graph")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors ${activeTab === "graph" ? "bg-accent-purple text-white" : "bg-bg-secondary text-text-muted hover:text-text-primary"}`}>
            <Network size={11} />Graph
          </button>
          <button onClick={() => setActiveTab("pr")}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs transition-colors ${activeTab === "pr" ? "bg-accent-purple text-white" : "bg-bg-secondary text-text-muted hover:text-text-primary"}`}>
            <GitPullRequest size={11} />PR
          </button>
        </div>
        <button onClick={() => setShowChat(!showChat)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors flex-shrink-0 ${showChat ? "bg-accent-purple text-white border-accent-purple" : "border-bg-border text-text-secondary hover:border-accent-purple/40 hover:text-accent-purple"}`}>
          <MessageSquare size={12} />Chat
        </button>
        <button onClick={async () => { setGeneratingAll(true); await api.docs.generateRepo(repoId).catch(() => {}); setGeneratingAll(false); }} disabled={generatingAll}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-bg-border text-text-secondary text-xs hover:border-accent-purple/40 hover:text-accent-purple transition-colors disabled:opacity-50 flex-shrink-0">
          {generatingAll ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}Gen docs
        </button>
      </header>
      <div className="flex flex-1 overflow-hidden">
        <aside className="w-52 border-r border-bg-border flex flex-col overflow-hidden flex-shrink-0">
          <div className="p-3 border-b border-bg-border"><p className="text-xs font-medium text-text-muted uppercase tracking-wider">Files</p></div>
          <div className="flex-1 overflow-y-auto p-2">
            {treeNodes.map((node) => <TreeItem key={node.path} node={node} depth={0} onSelect={(f) => { setSelectedFile(f); setSearchDone(false); }} selected={selectedFile?.path ?? null} />)}
          </div>
        </aside>
        <main className="flex-1 overflow-hidden flex">
          {/* PR Generator tab */}
          {activeTab === "pr" && (
            <div className="flex-1 overflow-hidden">
              <PRGeneratorPanel repoId={repoId} repoFullName={repo.fullName} />
            </div>
          )}
          {/* Graph tab */}
          {activeTab === "graph" && (
            <div className="flex-1 overflow-hidden">
              {loadingGraph ? (
                <div className="flex-1 flex items-center justify-center h-full">
                  <div className="text-center">
                    <Loader2 size={24} className="animate-spin text-accent-purple mx-auto mb-3" />
                    <p className="text-sm text-text-secondary">Building dependency graph...</p>
                  </div>
                </div>
              ) : graphData ? (
                <DependencyGraphView
                  graph={graphData}
                  selectedNodeId={selectedFile?.path ?? null}
                  onNodeClick={(node) => {
                    const f = files.find(f => f.path === node.id);
                    if (f) { setSelectedFile(f); setActiveTab("explorer"); }
                  }}
                />
              ) : (
                <div className="flex items-center justify-center h-full">
                  <p className="text-sm text-text-secondary">Failed to load graph.</p>
                </div>
              )}
            </div>
          )}
          {/* Explorer tab */}
          <div className={`flex-1 overflow-hidden flex flex-col ${activeTab !== "explorer" ? "hidden" : ""}`}>
            {searchDone ? (
              <div className="flex-1 overflow-y-auto p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-medium text-text-primary">{searchResults.length} results for <span className="text-accent-purple font-mono">"{query}"</span></h2>
                  <button onClick={() => { setSearchDone(false); setQuery(""); }} className="text-xs text-text-muted hover:text-text-primary">Clear</button>
                </div>
                <div className="space-y-3">
                  {searchResults.map((r) => (
                    <button key={r.chunkId} onClick={() => { const f = files.find(f => f.path === r.filePath); if (f) { setSelectedFile(f); setSearchDone(false); }}}
                      className="w-full text-left p-4 bg-bg-secondary border border-bg-border rounded-xl hover:border-accent-purple/30 transition-colors">
                      <div className="flex items-center gap-2 mb-2">
                        <div className="w-1.5 h-1.5 rounded-full" style={{background:langColor(r.language)}} />
                        <span className="text-xs font-mono text-text-secondary truncate">{r.filePath}<span className="text-text-muted">:{r.startLine}</span></span>
                        <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded bg-bg-tertiary text-text-muted">{r.chunkType.toLowerCase()}</span>
                      </div>
                      {r.symbolName && <p className="text-sm font-medium text-text-primary mb-1.5 font-mono">{r.symbolName}</p>}
                      <pre className="text-xs text-text-secondary font-mono bg-bg-tertiary rounded-lg p-3 overflow-hidden whitespace-pre-wrap line-clamp-3">{r.content.slice(0,200)}{r.content.length>200?"...":""}</pre>
                    </button>
                  ))}
                </div>
              </div>
            ) : selectedFile ? (
              <FilePanel file={selectedFile} />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-8 py-16">
                <div className="w-12 h-12 rounded-2xl bg-accent-purple/10 flex items-center justify-center mb-4"><Search size={20} className="text-accent-purple" /></div>
                <h3 className="text-base font-medium text-text-primary mb-2">Explore the codebase</h3>
                <p className="text-sm text-text-secondary max-w-xs leading-relaxed mb-6">Search semantically, browse files, or chat with the repo using AI.</p>
                <button onClick={() => setShowChat(true)} className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent-purple text-white text-sm hover:bg-accent-purple-dim transition-colors">
                  <MessageSquare size={14} />Start chatting
                </button>
              </div>
            )}
          </div>
          {showChat && activeTab === "explorer" && (
            <div className="w-96 border-l border-bg-border flex-shrink-0 flex flex-col overflow-hidden">
              <ChatPanel repoId={repoId} onFileSelect={(path) => { const f = files.find(f => f.path === path); if (f) { setSelectedFile(f); setSearchDone(false); }}} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
