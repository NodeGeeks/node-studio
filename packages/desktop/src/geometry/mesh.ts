export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface MeshBounds {
  min: Vec3;
  max: Vec3;
}

/** Triangle mesh in millimetres. Z is up and XY is centered on the bed origin. */
export interface CompiledMesh {
  positions: Float32Array;
  indices: Uint32Array;
  triangleCount: number;
  volumeMm3: number;
  bounds: MeshBounds;
}

export type GeometryNoticeCode =
  | 'fillet-passthrough'
  | 'auto-split'
  | 'pin-skipped'
  | 'constraint-scaled'
  | 'constraint-unchanged'
  | 'empty-input'
  | 'feature-below-process'
  | 'outside-bed';

export interface GeometryNotice {
  code: GeometryNoticeCode;
  nodeId?: string;
  message: string;
}
