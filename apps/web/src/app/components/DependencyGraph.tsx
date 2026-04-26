"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { DependencyGraph, GraphNode } from "@/lib/api";
import { Loader2, ZoomIn, ZoomOut, Maximize2, Info } from "lucide-react";

const LANG_COLORS: Record<string, string> = {
  typescript: "#3b82f6",
  javascript: "#fbbf24",
  python: "#4ade80",
  rust: "#f97316",
  go: "#22d3ee",
  java: "#f87171",
  cpp: "#a78bfa",
  markdown: "#6b7280",
  json: "#9ca3af",
  default: "#4b5563",
};

const nodeColor = (lang: string | null) =>
  LANG_COLORS[lang ?? ""] ?? LANG_COLORS.default;

interface Props {
  graph: DependencyGraph;
  onNodeClick: (node: GraphNode) => void;
  selectedNodeId?: string | null;
}

// D3-style force simulation implemented without importing d3
// Uses Verlet integration with spring forces + repulsion

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number;
  fy?: number;
}

interface SimEdge {
  source: SimNode;
  target: SimNode;
  kind: string;
}

function useForceSimulation(graph: DependencyGraph, width: number, height: number) {
  const [nodes, setNodes] = useState<SimNode[]>([]);
  const [edges, setEdges] = useState<SimEdge[]>([]);
  const [tick, setTick] = useState(0);
  const simRef = useRef<{ nodes: SimNode[]; edges: SimEdge[]; running: boolean }>({
    nodes: [], edges: [], running: false,
  });

  useEffect(() => {
    if (!width || !height || graph.nodes.length === 0) return;

    // Initialize nodes in a circle to avoid overlap
    const n = graph.nodes.length;
    const radius = Math.min(width, height) * 0.35;
    const simNodes: SimNode[] = graph.nodes.map((node, i) => ({
      ...node,
      x: width / 2 + radius * Math.cos((2 * Math.PI * i) / n),
      y: height / 2 + radius * Math.sin((2 * Math.PI * i) / n),
      vx: 0,
      vy: 0,
    }));

    const nodeMap = new Map(simNodes.map((n) => [n.id, n]));
    const simEdges: SimEdge[] = graph.edges
      .map((e) => ({
        source: nodeMap.get(e.source)!,
        target: nodeMap.get(e.target)!,
        kind: e.kind,
      }))
      .filter((e) => e.source && e.target);

    simRef.current = { nodes: simNodes, edges: simEdges, running: true };

    // Compute in-degree for sizing
    const inDegree = new Map<string, number>();
    for (const e of simEdges) {
      inDegree.set(e.target.id, (inDegree.get(e.target.id) ?? 0) + 1);
    }

    let alpha = 1.0;
    const alphaDecay = 0.02;
    const REPULSION = 3000;
    const LINK_STRENGTH = 0.3;
    const LINK_DISTANCE = 80;
    const CENTER_GRAVITY = 0.05;

    const simulate = () => {
      if (!simRef.current.running || alpha < 0.001) return;

      const { nodes, edges } = simRef.current;

      // Repulsion between all node pairs
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          const dx = b.x - a.x || 0.01;
          const dy = b.y - a.y || 0.01;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          const force = (REPULSION * alpha) / (dist * dist);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // Spring force along edges
      for (const edge of edges) {
        const dx = edge.target.x - edge.source.x;
        const dy = edge.target.y - edge.source.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - LINK_DISTANCE) * LINK_STRENGTH * alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        edge.source.vx += fx;
        edge.source.vy += fy;
        edge.target.vx -= fx;
        edge.target.vy -= fy;
      }

      // Center gravity
      for (const node of nodes) {
        node.vx += (width / 2 - node.x) * CENTER_GRAVITY * alpha;
        node.vy += (height / 2 - node.y) * CENTER_GRAVITY * alpha;
      }

      // Integrate + dampen
      for (const node of nodes) {
        if (node.fx !== undefined) { node.x = node.fx; node.vx = 0; continue; }
        if (node.fy !== undefined) { node.y = node.fy; node.vy = 0; continue; }
        node.vx *= 0.6;
        node.vy *= 0.6;
        node.x += node.vx;
        node.y += node.vy;
        // Clamp to canvas
        node.x = Math.max(20, Math.min(width - 20, node.x));
        node.y = Math.max(20, Math.min(height - 20, node.y));
      }

      alpha *= (1 - alphaDecay);
      setTick((t) => t + 1);
      requestAnimationFrame(simulate);
    };

    requestAnimationFrame(simulate);
    setNodes(simNodes);
    setEdges(simEdges);

    return () => { simRef.current.running = false; };
  }, [graph, width, height]);

  return { nodes: simRef.current.nodes, edges: simRef.current.edges, tick };
}

export default function DependencyGraphView({ graph, onNodeClick, selectedNodeId }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [dims, setDims] = useState({ width: 800, height: 600 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{ nodeId: string; ox: number; oy: number } | null>(null);
  const [panning, setPanning] = useState<{ startX: number; startY: number; startPan: { x: number; y: number } } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      setDims({ width, height });
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  const { nodes, edges, tick } = useForceSimulation(graph, dims.width, dims.height);

  // Compute node radius based on in-degree
  const inDegree = new Map<string, number>();
  for (const e of graph.edges) {
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }
  const nodeRadius = (node: SimNode) => Math.max(5, Math.min(16, 5 + (inDegree.get(node.id) ?? 0) * 1.5));

  // Drag handlers for nodes
  const handleNodeMouseDown = useCallback((e: React.MouseEvent, nodeId: string) => {
    e.stopPropagation();
    const svgRect = svgRef.current!.getBoundingClientRect();
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    node.fx = node.x;
    node.fy = node.y;
    setDragging({ nodeId, ox: e.clientX - svgRect.left, oy: e.clientY - svgRect.top });
  }, [nodes]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (dragging) {
      const svgRect = svgRef.current!.getBoundingClientRect();
      const node = nodes.find((n) => n.id === dragging.nodeId);
      if (!node) return;
      const mx = (e.clientX - svgRect.left) / zoom - pan.x / zoom;
      const my = (e.clientY - svgRect.top) / zoom - pan.y / zoom;
      node.fx = mx;
      node.fy = my;
      node.x = mx;
      node.y = my;
    } else if (panning) {
      const dx = e.clientX - panning.startX;
      const dy = e.clientY - panning.startY;
      setPan({ x: panning.startPan.x + dx, y: panning.startPan.y + dy });
    }
  }, [dragging, panning, nodes, zoom, pan]);

  const handleMouseUp = useCallback((e: React.MouseEvent, nodeId?: string) => {
    if (dragging) {
      const node = nodes.find((n) => n.id === dragging.nodeId);
      if (node) { node.fx = undefined; node.fy = undefined; }
      // If barely moved, treat as click
      const svgRect = svgRef.current!.getBoundingClientRect();
      const dx = Math.abs(e.clientX - svgRect.left - dragging.ox);
      const dy = Math.abs(e.clientY - svgRect.top - dragging.oy);
      if (dx < 5 && dy < 5 && nodeId) {
        const graphNode = graph.nodes.find((n) => n.id === nodeId);
        if (graphNode) onNodeClick(graphNode);
      }
      setDragging(null);
    }
    if (panning) setPanning(null);
  }, [dragging, panning, nodes, graph, onNodeClick]);

  const handleSvgMouseDown = useCallback((e: React.MouseEvent) => {
    if ((e.target as Element).tagName === "svg" || (e.target as Element).tagName === "g") {
      setPanning({ startX: e.clientX, startY: e.clientY, startPan: pan });
    }
  }, [pan]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.9 : 1.1;
    setZoom((z) => Math.max(0.2, Math.min(3, z * delta)));
  }, []);

  const resetView = () => { setZoom(1); setPan({ x: 0, y: 0 }); };

  const highlightedNodes = hovered
    ? new Set([hovered, ...graph.edges.filter(e => e.source === hovered || e.target === hovered).flatMap(e => [e.source, e.target])])
    : null;

  return (
    <div className="flex flex-col h-full">
      {/* Stats bar */}
      <div className="flex items-center gap-4 px-4 py-2.5 border-b border-bg-border flex-shrink-0 bg-bg-secondary">
        <div className="flex items-center gap-4 text-xs text-text-muted">
          <span><span className="text-text-primary font-medium">{graph.stats.totalFiles}</span> files</span>
          <span><span className="text-text-primary font-medium">{graph.stats.totalEdges}</span> imports</span>
          {Object.entries(graph.stats.languages).slice(0, 4).map(([lang, count]) => (
            <span key={lang} className="flex items-center gap-1.5">
              <div className="w-2 h-2 rounded-full" style={{ background: nodeColor(lang) }} />
              {lang} ({count})
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setZoom(z => Math.min(3, z * 1.2))} className="p-1.5 rounded hover:bg-bg-tertiary text-text-muted hover:text-text-primary transition-colors"><ZoomIn size={13} /></button>
          <button onClick={() => setZoom(z => Math.max(0.2, z * 0.8))} className="p-1.5 rounded hover:bg-bg-tertiary text-text-muted hover:text-text-primary transition-colors"><ZoomOut size={13} /></button>
          <button onClick={resetView} className="p-1.5 rounded hover:bg-bg-tertiary text-text-muted hover:text-text-primary transition-colors"><Maximize2 size={13} /></button>
        </div>
      </div>

      {/* Most imported */}
      {graph.stats.mostImported.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-2 border-b border-bg-border flex-shrink-0 overflow-x-auto">
          <span className="text-[10px] text-text-muted uppercase tracking-wider flex-shrink-0">Most imported:</span>
          {graph.stats.mostImported.slice(0, 6).map((item) => (
            <button key={item.path} onClick={() => { const n = graph.nodes.find(n => n.id === item.path); if (n) onNodeClick(n); }}
              className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-bg-tertiary text-[10px] text-text-secondary hover:text-accent-purple transition-colors flex-shrink-0 font-mono">
              {item.path.split("/").pop()}
              <span className="text-text-muted">×{item.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Graph canvas */}
      <div ref={containerRef} className="flex-1 relative overflow-hidden cursor-grab active:cursor-grabbing" onWheel={handleWheel}>
        <svg
          ref={svgRef}
          width="100%"
          height="100%"
          onMouseDown={handleSvgMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={(e) => handleMouseUp(e)}
          onMouseLeave={() => { if (dragging || panning) { setDragging(null); setPanning(null); } }}
        >
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#2a2a32" />
            </marker>
            <marker id="arrow-highlight" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="#7c6af7" />
            </marker>
          </defs>

          <g transform={`translate(${pan.x},${pan.y}) scale(${zoom})`}>
            {/* Edges */}
            {edges.map((edge, i) => {
              const isHighlighted = hovered === edge.source.id || hovered === edge.target.id;
              const r = nodeRadius(edge.target);
              const dx = edge.target.x - edge.source.x;
              const dy = edge.target.y - edge.source.y;
              const dist = Math.sqrt(dx * dx + dy * dy) || 1;
              const tx = edge.target.x - (dx / dist) * (r + 2);
              const ty = edge.target.y - (dy / dist) * (r + 2);
              return (
                <line key={i}
                  x1={edge.source.x} y1={edge.source.y}
                  x2={tx} y2={ty}
                  stroke={isHighlighted ? "#7c6af7" : "#2a2a32"}
                  strokeWidth={isHighlighted ? 1.5 : 0.8}
                  strokeOpacity={highlightedNodes ? (isHighlighted ? 1 : 0.15) : 0.5}
                  markerEnd={isHighlighted ? "url(#arrow-highlight)" : "url(#arrow)"}
                />
              );
            })}

            {/* Nodes */}
            {nodes.map((node) => {
              const r = nodeRadius(node);
              const isSelected = selectedNodeId === node.id;
              const isHovered = hovered === node.id;
              const isDimmed = highlightedNodes ? !highlightedNodes.has(node.id) : false;
              const color = nodeColor(node.language);
              return (
                <g key={node.id}
                  transform={`translate(${node.x},${node.y})`}
                  onMouseDown={(e) => handleNodeMouseDown(e, node.id)}
                  onMouseUp={(e) => handleMouseUp(e, node.id)}
                  onMouseEnter={() => setHovered(node.id)}
                  onMouseLeave={() => setHovered(null)}
                  style={{ cursor: "pointer", opacity: isDimmed ? 0.2 : 1 }}
                >
                  {/* Glow for selected */}
                  {isSelected && (
                    <circle r={r + 5} fill={color} opacity={0.2} />
                  )}
                  {/* Node circle */}
                  <circle
                    r={r}
                    fill={color}
                    fillOpacity={isHovered || isSelected ? 1 : 0.75}
                    stroke={isSelected ? "white" : isHovered ? color : "transparent"}
                    strokeWidth={isSelected ? 2 : 1.5}
                  />
                  {/* Doc indicator */}
                  {node.hasDoc && (
                    <circle r={3} cx={r - 2} cy={-(r - 2)} fill="#4ade80" stroke="#0d0d0f" strokeWidth={1} />
                  )}
                  {/* Label — show on hover or if large enough */}
                  {(isHovered || isSelected || r >= 10) && (
                    <text
                      y={r + 10}
                      textAnchor="middle"
                      fontSize={isHovered || isSelected ? "9px" : "7px"}
                      fill={isHovered || isSelected ? "#e8e8f0" : "#9999aa"}
                      style={{ pointerEvents: "none", userSelect: "none" }}
                    >
                      {node.label.length > 18 ? node.label.slice(0, 16) + "…" : node.label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Tooltip on hover */}
        {hovered && (() => {
          const node = nodes.find(n => n.id === hovered);
          if (!node) return null;
          return (
            <div className="absolute bottom-4 left-4 bg-bg-secondary border border-bg-border rounded-xl px-3 py-2.5 pointer-events-none shadow-xl max-w-xs">
              <p className="text-xs font-mono text-text-primary font-medium truncate">{node.id}</p>
              <div className="flex items-center gap-3 mt-1 text-[10px] text-text-muted">
                {node.language && <span className="flex items-center gap-1"><div className="w-1.5 h-1.5 rounded-full" style={{ background: nodeColor(node.language) }} />{node.language}</span>}
                <span>{node.lineCount} lines</span>
                <span>{node.chunkCount} chunks</span>
                {node.hasDoc && <span className="text-accent-green">✓ documented</span>}
                {(inDegree.get(node.id) ?? 0) > 0 && <span>{inDegree.get(node.id)} imports</span>}
              </div>
            </div>
          );
        })()}

        {/* Legend */}
        <div className="absolute top-3 right-3 bg-bg-secondary/80 backdrop-blur border border-bg-border rounded-xl px-3 py-2.5">
          <p className="text-[10px] text-text-muted uppercase tracking-wider mb-2">Legend</p>
          <div className="space-y-1.5">
            {Object.entries(LANG_COLORS).filter(([k]) => k !== "default").slice(0, 6).map(([lang, color]) => (
              graph.stats.languages[lang] ? (
                <div key={lang} className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full" style={{ background: color }} />
                  <span className="text-[10px] text-text-secondary">{lang}</span>
                </div>
              ) : null
            ))}
            <div className="border-t border-bg-border pt-1.5 mt-1.5">
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full bg-accent-green" />
                <span className="text-[10px] text-text-secondary">has AI docs</span>
              </div>
            </div>
          </div>
        </div>

        {/* Hint */}
        <div className="absolute bottom-4 right-4 flex items-center gap-1.5 text-[10px] text-text-muted">
          <Info size={10} />
          Scroll to zoom · Drag to pan · Click node to open file
        </div>
      </div>
    </div>
  );
}
