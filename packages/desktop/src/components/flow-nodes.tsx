import { createContext, useContext, type ReactNode } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { GraphNode, PrimitiveGenerator } from '@nodestudio/shared';
import { defaultPrimitive, nodeTypeLabel } from '../graph/edit';

export interface FlowData extends Record<string, unknown> {
  node: GraphNode;
}

interface GraphActions {
  commit: (node: GraphNode) => void;
}

const GraphActionsContext = createContext<GraphActions>({ commit: () => undefined });

export function GraphActionsProvider({
  commit,
  children,
}: {
  commit: (node: GraphNode) => void;
  children: ReactNode;
}) {
  return <GraphActionsContext.Provider value={{ commit }}>{children}</GraphActionsContext.Provider>;
}

function useCommit(): (node: GraphNode) => void {
  return useContext(GraphActionsContext).commit;
}

function NumberControl({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  const sliderMax = Math.max(max, value);
  return (
    <label className="nodrag nopan block">
      <span className="mb-0.5 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-[var(--ns-muted)]">
        <span>{label}</span>
        <input
          className="nodrag nopan w-16 rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-1 py-0.5 text-right text-[11px] text-[var(--ns-text)]"
          type="number"
          min={min}
          max={sliderMax}
          step={step}
          value={value}
          aria-label={label}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (Number.isFinite(next)) onChange(next);
          }}
        />
      </span>
      <input
        className="nodrag nopan w-full"
        type="range"
        min={min}
        max={sliderMax}
        step={step}
        value={Math.min(value, sliderMax)}
        aria-label={`${label} slider`}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function NodeFrame({
  node,
  accent,
  selected,
  children,
}: {
  node: GraphNode;
  accent: string;
  selected?: boolean;
  children: ReactNode;
}) {
  const commit = useCommit();
  return (
    <div
      className={`w-60 rounded-md border bg-[var(--ns-panel)] text-xs text-[var(--ns-text)] shadow-lg ${selected ? 'ring-1 ring-[var(--ns-brass)]' : ''}`}
      style={{ borderColor: accent }}
      data-node-type={nodeTypeLabel(node)}
    >
      <div className="drag-handle cursor-grab border-b px-2 py-1.5" style={{ borderColor: accent }}>
        <p className="font-semibold" style={{ color: accent }}>
          {nodeTypeLabel(node)}
        </p>
      </div>
      <div className="flex flex-col gap-1.5 p-2">
        <input
          className="nodrag nopan w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-1.5 py-1 text-[var(--ns-text)]"
          aria-label="Node name"
          value={node.name ?? ''}
          onChange={(event) => commit(withName(node, event.target.value))}
        />
        {children}
      </div>
    </div>
  );
}

function withName(node: GraphNode, name: string): GraphNode {
  const trimmed = name.trim().slice(0, 120);
  if (trimmed.length === 0) {
    if (node.name === undefined) return node;
    const copy = { ...node };
    delete copy.name;
    return copy;
  }
  return { ...node, name: trimmed };
}

function primitiveFields(primitive: PrimitiveGenerator): { key: string; label: string }[] {
  switch (primitive.kind) {
    case 'box':
      return [
        { key: 'widthMm', label: 'Width' },
        { key: 'depthMm', label: 'Depth' },
        { key: 'heightMm', label: 'Height' },
      ];
    case 'cylinder':
      return [
        { key: 'radiusMm', label: 'Radius' },
        { key: 'heightMm', label: 'Height' },
      ];
    case 'sphere':
      return [{ key: 'radiusMm', label: 'Radius' }];
    case 'cone':
      return [
        { key: 'bottomRadiusMm', label: 'Bottom radius' },
        { key: 'topRadiusMm', label: 'Top radius' },
        { key: 'heightMm', label: 'Height' },
      ];
    case 'torus':
      return [
        { key: 'majorRadiusMm', label: 'Major radius' },
        { key: 'tubeRadiusMm', label: 'Tube radius' },
      ];
  }
}

function primitiveValue(primitive: PrimitiveGenerator, key: string): number {
  if (key in primitive) {
    const value = primitive[key as keyof PrimitiveGenerator];
    if (typeof value === 'number') return value;
  }
  return 0;
}

function updatePrimitive(primitive: PrimitiveGenerator, key: string, value: number): PrimitiveGenerator {
  switch (primitive.kind) {
    case 'box':
      if (key === 'widthMm') return { ...primitive, widthMm: value };
      if (key === 'depthMm') return { ...primitive, depthMm: value };
      if (key === 'heightMm') return { ...primitive, heightMm: value };
      return primitive;
    case 'cylinder':
      if (key === 'radiusMm') return { ...primitive, radiusMm: value };
      if (key === 'heightMm') return { ...primitive, heightMm: value };
      return primitive;
    case 'sphere':
      return key === 'radiusMm' ? { ...primitive, radiusMm: value } : primitive;
    case 'cone':
      if (key === 'bottomRadiusMm') return { ...primitive, bottomRadiusMm: value };
      if (key === 'topRadiusMm') return { ...primitive, topRadiusMm: value };
      if (key === 'heightMm') return { ...primitive, heightMm: value };
      return primitive;
    case 'torus':
      if (key === 'majorRadiusMm') return { ...primitive, majorRadiusMm: value };
      if (key === 'tubeRadiusMm') return { ...primitive, tubeRadiusMm: value };
      return primitive;
  }
}

const handleStyle = { width: 8, height: 8, background: 'var(--ns-brass)', border: 'none' };

export function PrimitiveNode({ data, selected }: NodeProps<Node<FlowData, 'basePrimitive'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'BasePrimitive') return null;
  return (
    <NodeFrame node={node} accent="#e39b3a" selected={selected}>
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <select
        className="nodrag nopan w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-1 py-1"
        aria-label="Primitive"
        value={node.primitive.kind}
        onChange={(event) => {
          const kind = event.target.value;
          if (kind === 'box' || kind === 'cylinder' || kind === 'sphere' || kind === 'cone' || kind === 'torus') {
            commit({ ...node, primitive: defaultPrimitive(kind) });
          }
        }}
      >
        <option value="box">box</option>
        <option value="cylinder">cylinder</option>
        <option value="sphere">sphere</option>
        <option value="cone">cone</option>
        <option value="torus">torus</option>
      </select>
      {primitiveFields(node.primitive).map((field) => (
        <NumberControl
          key={field.key}
          label={field.label}
          value={primitiveValue(node.primitive, field.key)}
          min={field.key === 'topRadiusMm' ? 0 : 0.2}
          max={160}
          step={0.1}
          onChange={(value) => commit({ ...node, primitive: updatePrimitive(node.primitive, field.key, value) })}
        />
      ))}
      <NumberControl
        label="Position Z"
        value={node.positionMm.z}
        min={-200}
        max={400}
        step={0.1}
        onChange={(value) => commit({ ...node, positionMm: { ...node.positionMm, z: value } })}
      />
      <details className="nodrag nopan">
        <summary className="cursor-pointer text-[10px] uppercase tracking-wide text-[var(--ns-muted)]">Placement</summary>
        <div className="mt-1 flex flex-col gap-1.5">
          <NumberControl
            label="X"
            value={node.positionMm.x}
            min={-400}
            max={400}
            step={0.5}
            onChange={(value) => commit({ ...node, positionMm: { ...node.positionMm, x: value } })}
          />
          <NumberControl
            label="Y"
            value={node.positionMm.y}
            min={-400}
            max={400}
            step={0.5}
            onChange={(value) => commit({ ...node, positionMm: { ...node.positionMm, y: value } })}
          />
          <NumberControl
            label="Rotate Z"
            value={node.rotationDeg.z}
            min={-180}
            max={180}
            step={1}
            onChange={(value) => commit({ ...node, rotationDeg: { ...node.rotationDeg, z: value } })}
          />
        </div>
      </details>
    </NodeFrame>
  );
}

export function ExtrudeNode({ data, selected }: NodeProps<Node<FlowData, 'extrude'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'Extrude') return null;
  return (
    <NodeFrame node={node} accent="#7ad7e2" selected={selected}>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <NumberControl
        label="Height"
        value={node.heightMm}
        min={0.2}
        max={200}
        step={0.1}
        onChange={(value) => commit({ ...node, heightMm: value })}
      />
      <NumberControl
        label="Twist"
        value={node.twistDeg ?? 0}
        min={-360}
        max={360}
        step={1}
        onChange={(value) => commit({ ...node, twistDeg: value })}
      />
    </NodeFrame>
  );
}

export function FilletNode({ data, selected }: NodeProps<Node<FlowData, 'fillet'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'Fillet') return null;
  return (
    <NodeFrame node={node} accent="#8fbc8f" selected={selected}>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <NumberControl
        label="Radius"
        value={node.radiusMm}
        min={0.2}
        max={20}
        step={0.1}
        onChange={(value) => commit({ ...node, radiusMm: value })}
      />
      <p className="text-[10px] leading-snug text-[var(--ns-muted)]">
        The mesh stays sharp. manifold-3d has no edge fillet, so this radius is stored for the graph.
      </p>
    </NodeFrame>
  );
}

export function BooleanNode({ data, selected }: NodeProps<Node<FlowData, 'boolean'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'Boolean') return null;
  const accent = node.operation === 'difference' ? '#e07a5f' : '#d4a574';
  return (
    <NodeFrame node={node} accent={accent} selected={selected}>
      <Handle type="target" id="a" position={Position.Left} style={{ ...handleStyle, top: '38%' }} />
      <Handle type="target" id="b" position={Position.Left} style={{ ...handleStyle, top: '68%' }} />
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <p className="text-[10px] text-[var(--ns-muted)]">a is the base. b is the tool.</p>
      <select
        className="nodrag nopan w-full rounded border border-[var(--ns-line)] bg-[var(--ns-bg)] px-1 py-1"
        aria-label="Boolean operation"
        value={node.operation}
        onChange={(event) => {
          const operation = event.target.value;
          if (operation === 'union' || operation === 'difference' || operation === 'intersection') {
            commit({ ...node, operation });
          }
        }}
      >
        <option value="difference">difference</option>
        <option value="union">union</option>
        <option value="intersection">intersection</option>
      </select>
    </NodeFrame>
  );
}

export function SplitNode({ data, selected }: NodeProps<Node<FlowData, 'autoSplit'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'AutoSplitWithPins') return null;
  return (
    <NodeFrame node={node} accent="#c4a36a" selected={selected}>
      <Handle type="target" position={Position.Left} style={handleStyle} />
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <p className="text-[10px] text-[var(--ns-muted)]">
        Limit {node.maxSizeMm.x} × {node.maxSizeMm.y} × {node.maxSizeMm.z} mm
      </p>
      <NumberControl
        label="Pin diameter"
        value={node.pinDiameterMm}
        min={0.2}
        max={20}
        step={0.1}
        onChange={(value) => commit({ ...node, pinDiameterMm: value })}
      />
      <NumberControl
        label="Pin length"
        value={node.pinLengthMm}
        min={0.2}
        max={40}
        step={0.1}
        onChange={(value) => commit({ ...node, pinLengthMm: value })}
      />
      <NumberControl
        label="Pin clearance"
        value={node.pinClearanceMm}
        min={0}
        max={2}
        step={0.01}
        onChange={(value) => commit({ ...node, pinClearanceMm: value })}
      />
    </NodeFrame>
  );
}

export function ConstraintNode({ data, selected }: NodeProps<Node<FlowData, 'constraint'>>) {
  const node = data.node;
  const commit = useCommit();
  if (node.type !== 'DimensionalConstraint') return null;
  return (
    <NodeFrame node={node} accent="#b3a89a" selected={selected}>
      <Handle type="source" position={Position.Right} style={handleStyle} />
      <p className="text-[10px] text-[var(--ns-muted)]">
        {node.relation} {node.axis}
      </p>
      <NumberControl
        label="Value"
        value={node.valueMm}
        min={0.2}
        max={500}
        step={0.1}
        onChange={(value) => commit({ ...node, valueMm: value })}
      />
    </NodeFrame>
  );
}

export const flowNodeTypes = {
  basePrimitive: PrimitiveNode,
  extrude: ExtrudeNode,
  fillet: FilletNode,
  boolean: BooleanNode,
  autoSplit: SplitNode,
  constraint: ConstraintNode,
};
