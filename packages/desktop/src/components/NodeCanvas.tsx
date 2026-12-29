import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react';
import type { GraphNode, NodeGraph, PrinterProfile } from '@nodestudio/shared';
import { useResolvedTheme } from '../theme-dom';
import '@xyflow/react/dist/style.css';
import {
  addEdge,
  addNode,
  createDefaultNode,
  createNodeId,
  introducesCycle,
  layoutPositions,
  removeEdges,
  removeNodes,
  replaceNode,
  type AddableNodeKind,
} from '../graph/edit';
import { GraphActionsProvider, flowNodeTypes, type FlowData } from './flow-nodes';

const addKinds: { kind: AddableNodeKind; label: string }[] = [
  { kind: 'BasePrimitive', label: 'BasePrimitive' },
  { kind: 'Extrude', label: 'Extrude' },
  { kind: 'Fillet', label: 'Fillet' },
  { kind: 'BooleanDiff', label: 'BooleanDiff' },
  { kind: 'AutoSplitWithPins', label: 'AutoSplit' },
];

function flowType(node: GraphNode): keyof typeof flowNodeTypes {
  switch (node.type) {
    case 'BasePrimitive':
      return 'basePrimitive';
    case 'Extrude':
      return 'extrude';
    case 'Fillet':
      return 'fillet';
    case 'Boolean':
      return 'boolean';
    case 'AutoSplitWithPins':
      return 'autoSplit';
    case 'DimensionalConstraint':
      return 'constraint';
  }
}

function FitOnChange({ signature }: { signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      void fitView({ padding: 0.2, duration: 180 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fitView, signature]);
  return null;
}

function CanvasSurface({
  graph,
  profile,
  onChange,
}: {
  graph: NodeGraph;
  profile: PrinterProfile;
  onChange: (graph: NodeGraph) => void;
}) {
  const theme = useResolvedTheme();
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [editError, setEditError] = useState<string | null>(null);
  const laidOut = useMemo(() => layoutPositions(graph), [graph]);
  const signature = `${graph.nodes.map((node) => node.id).join('|')}::${graph.edges.map((edge) => edge.id).join('|')}`;

  useEffect(() => {
    const ids = new Set(graph.nodes.map((node) => node.id));
    setPositions((current) => {
      let changed = false;
      const next: Record<string, { x: number; y: number }> = {};
      for (const [id, position] of Object.entries(current)) {
        if (!ids.has(id)) {
          changed = true;
          continue;
        }
        next[id] = position;
      }
      return changed ? next : current;
    });
  }, [graph]);

  const apply = useCallback(
    (next: NodeGraph) => {
      onChange(next);
      setEditError(null);
    },
    [onChange],
  );

  const fail = useCallback((error: unknown) => {
    setEditError(error instanceof Error ? error.message : String(error));
  }, []);

  const commit = useCallback(
    (node: GraphNode) => {
      try {
        apply(replaceNode(graph, node.id, node));
      } catch (error) {
        fail(error);
      }
    },
    [apply, fail, graph],
  );

  const nodes = useMemo<Node<FlowData>[]>(
    () =>
      graph.nodes.map((node) => ({
        id: node.id,
        type: flowType(node),
        position: positions[node.id] ?? laidOut[node.id] ?? { x: 0, y: 0 },
        data: { node },
        dragHandle: '.drag-handle',
      })),
    [graph.nodes, laidOut, positions],
  );

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
      })),
    [graph.edges],
  );

  const onNodesChange: OnNodesChange<Node<FlowData>> = useCallback(
    (changes) => {
      setPositions((current) => {
        const next = { ...current };
        let moved = false;
        for (const change of changes) {
          if (change.type === 'position' && change.position) {
            next[change.id] = change.position;
            moved = true;
          }
        }
        return moved ? next : current;
      });
      const removed = changes.filter((change) => change.type === 'remove').map((change) => change.id);
      if (removed.length === 0) return;
      try {
        apply(removeNodes(graph, removed));
      } catch (error) {
        fail(error);
      }
    },
    [apply, fail, graph],
  );

  const onEdgesChange: OnEdgesChange = useCallback(
    (changes) => {
      const removed = changes.filter((change) => change.type === 'remove').map((change) => change.id);
      if (removed.length === 0) return;
      try {
        apply(removeEdges(graph, removed));
      } catch (error) {
        fail(error);
      }
    },
    [apply, fail, graph],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      try {
        apply(
          addEdge(graph, {
            id: createNodeId('e'),
            source: connection.source,
            target: connection.target,
            ...(connection.sourceHandle ? { sourceHandle: connection.sourceHandle } : {}),
            ...(connection.targetHandle ? { targetHandle: connection.targetHandle } : {}),
          }),
        );
      } catch (error) {
        fail(error);
      }
    },
    [apply, fail, graph],
  );

  return (
    <GraphActionsProvider commit={commit}>
      <div className="flex h-full min-h-0 flex-col bg-[var(--ns-bg)]">
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--ns-line)] px-2 py-1.5">
          <p className="mr-1 text-xs font-semibold tracking-wide">Graph</p>
          {addKinds.map((item) => (
            <button
              key={item.kind}
              type="button"
              className="rounded border border-[var(--ns-line)] px-2 py-0.5 text-xs text-[var(--ns-text)] hover:border-[var(--ns-brass)]"
              onClick={() => {
                try {
                  apply(addNode(graph, createDefaultNode(item.kind, profile, createNodeId('n'))));
                } catch (error) {
                  fail(error);
                }
              }}
            >
              {item.label}
            </button>
          ))}
          <span className="ml-auto text-[10px] uppercase tracking-wide text-[var(--ns-muted)]">{graph.nodes.length} nodes</span>
        </div>
        {editError ? <p className="px-2 py-1 text-xs text-[var(--ns-error)]">{editError}</p> : null}
        <div className="relative min-h-0 flex-1">
          <div className="absolute inset-0">
            <ReactFlow
              className="nodestudio-flow"
              colorMode={theme}
              nodes={nodes}
              edges={edges}
              nodeTypes={flowNodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              isValidConnection={(connection) => {
                if (!connection.source || !connection.target) return false;
                return !introducesCycle(graph, connection.source, connection.target);
              }}
              fitView
              deleteKeyCode={['Backspace', 'Delete']}
              proOptions={{ hideAttribution: false }}
              defaultEdgeOptions={{ style: { stroke: 'var(--ns-brass)', strokeWidth: 1.5 } }}
              minZoom={0.2}
              maxZoom={1.8}
            >
              <FitOnChange signature={signature} />
              <Background color="var(--ns-line)" gap={18} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
        </div>
      </div>
    </GraphActionsProvider>
  );
}

export function NodeCanvas({
  graph,
  profile,
  onChange,
}: {
  graph: NodeGraph;
  profile: PrinterProfile;
  onChange: (graph: NodeGraph) => void;
}) {
  return (
    <ReactFlowProvider>
      <CanvasSurface graph={graph} profile={profile} onChange={onChange} />
    </ReactFlowProvider>
  );
}
