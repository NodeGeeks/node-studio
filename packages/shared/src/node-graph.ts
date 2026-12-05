import { z } from 'zod';
import { buildVolumeMmSchema } from './printer-profile.js';
import { nonNegativeLengthMm, originMm, positiveLengthMm, resourceIdSchema, vec3MmSchema } from './units.js';

const nodeNameSchema = z.string().trim().min(1).max(120);

/**
 * Primitive generators. Dimensions are millimetres and must be positive,
 * except a cone tip, which may be zero.
 */
export const primitiveGeneratorSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('box'),
      widthMm: positiveLengthMm,
      depthMm: positiveLengthMm,
      heightMm: positiveLengthMm,
    })
    .strict(),
  z
    .object({
      kind: z.literal('cylinder'),
      radiusMm: positiveLengthMm,
      heightMm: positiveLengthMm,
    })
    .strict(),
  z
    .object({
      kind: z.literal('sphere'),
      radiusMm: positiveLengthMm,
    })
    .strict(),
  z
    .object({
      kind: z.literal('cone'),
      bottomRadiusMm: positiveLengthMm,
      topRadiusMm: nonNegativeLengthMm,
      heightMm: positiveLengthMm,
    })
    .strict(),
  z
    .object({
      kind: z.literal('torus'),
      majorRadiusMm: positiveLengthMm,
      tubeRadiusMm: positiveLengthMm,
    })
    .strict(),
]);

export const booleanOpSchema = z.enum(['union', 'difference', 'intersection']);

export const constraintRelationSchema = z.enum(['eq', 'min', 'max']);

export const constraintAxisSchema = z.enum([
  'x',
  'y',
  'z',
  'width',
  'depth',
  'height',
  'radius',
  'diameter',
]);

export const basePrimitiveNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('BasePrimitive'),
    name: nodeNameSchema.optional(),
    primitive: primitiveGeneratorSchema,
    positionMm: vec3MmSchema.default(originMm),
    rotationDeg: vec3MmSchema.default(originMm),
  })
  .strict();

export const extrudeNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('Extrude'),
    name: nodeNameSchema.optional(),
    profileNodeId: resourceIdSchema.optional(),
    heightMm: positiveLengthMm,
    twistDeg: z.number().finite().min(-360).max(360).optional(),
  })
  .strict();

export const booleanNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('Boolean'),
    name: nodeNameSchema.optional(),
    operation: booleanOpSchema,
  })
  .strict();

export const filletNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('Fillet'),
    name: nodeNameSchema.optional(),
    radiusMm: positiveLengthMm.max(500),
    edgeIds: z.array(resourceIdSchema).max(256).optional(),
  })
  .strict();

export const autoSplitNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('AutoSplitWithPins'),
    name: nodeNameSchema.optional(),
    maxSizeMm: buildVolumeMmSchema,
    pinDiameterMm: positiveLengthMm.max(25),
    pinLengthMm: positiveLengthMm.max(80),
    pinClearanceMm: z.number().finite().nonnegative().max(2),
  })
  .strict();

export const dimensionalConstraintNodeSchema = z
  .object({
    id: resourceIdSchema,
    type: z.literal('DimensionalConstraint'),
    name: nodeNameSchema.optional(),
    targetNodeId: resourceIdSchema,
    axis: constraintAxisSchema,
    relation: constraintRelationSchema,
    valueMm: positiveLengthMm,
  })
  .strict();

export const graphNodeSchema = z.discriminatedUnion('type', [
  basePrimitiveNodeSchema,
  extrudeNodeSchema,
  booleanNodeSchema,
  filletNodeSchema,
  autoSplitNodeSchema,
  dimensionalConstraintNodeSchema,
]);

export const graphEdgeSchema = z
  .object({
    id: resourceIdSchema,
    source: resourceIdSchema,
    target: resourceIdSchema,
    sourceHandle: z.string().trim().min(1).max(64).optional(),
    targetHandle: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

/**
 * Declarative procedural geometry tree.
 * Nodes cover primitive generators, extrudes, boolean ops, fillets,
 * auto-splitters with alignment pins, and dimensional constraints.
 * Edges connect those nodes and must reference existing ids.
 */
export const nodeGraphSchema = z
  .object({
    version: z.literal(1).default(1),
    units: z.literal('mm').default('mm'),
    nodes: z.array(graphNodeSchema).max(500),
    edges: z.array(graphEdgeSchema).max(1_000),
  })
  .strict()
  .superRefine((graph, ctx) => {
    const nodeIds = new Set<string>();

    graph.nodes.forEach((node, index) => {
      if (nodeIds.has(node.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nodes', index, 'id'],
          message: `Duplicate node id "${node.id}"`,
        });
      }
      nodeIds.add(node.id);
    });

    const edgeIds = new Set<string>();
    graph.edges.forEach((edge, index) => {
      if (edgeIds.has(edge.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['edges', index, 'id'],
          message: `Duplicate edge id "${edge.id}"`,
        });
      }
      edgeIds.add(edge.id);

      if (edge.source === edge.target) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['edges', index],
          message: 'Edge source and target must differ',
        });
      }
      if (!nodeIds.has(edge.source)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['edges', index, 'source'],
          message: `Edge source "${edge.source}" does not match a node`,
        });
      }
      if (!nodeIds.has(edge.target)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['edges', index, 'target'],
          message: `Edge target "${edge.target}" does not match a node`,
        });
      }
    });

    graph.nodes.forEach((node, index) => {
      if (node.type === 'BasePrimitive' && node.primitive.kind === 'torus') {
        if (node.primitive.tubeRadiusMm >= node.primitive.majorRadiusMm) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['nodes', index, 'primitive', 'tubeRadiusMm'],
            message: 'tubeRadiusMm must be smaller than majorRadiusMm',
          });
        }
      }

      if (node.type === 'Extrude' && node.profileNodeId !== undefined && !nodeIds.has(node.profileNodeId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['nodes', index, 'profileNodeId'],
          message: `Extrude profile "${node.profileNodeId}" does not match a node`,
        });
      }

      if (node.type === 'AutoSplitWithPins') {
        const minAxis = Math.min(node.maxSizeMm.x, node.maxSizeMm.y, node.maxSizeMm.z);
        if (node.pinDiameterMm >= minAxis) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['nodes', index, 'pinDiameterMm'],
            message: 'pinDiameterMm must be smaller than every maxSizeMm axis',
          });
        }
      }

      if (node.type === 'DimensionalConstraint') {
        if (node.targetNodeId === node.id || !nodeIds.has(node.targetNodeId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['nodes', index, 'targetNodeId'],
            message: `Constraint target "${node.targetNodeId}" must be a different existing node`,
          });
        }
      }
    });
  });

export type PrimitiveGenerator = z.infer<typeof primitiveGeneratorSchema>;
export type BooleanOp = z.infer<typeof booleanOpSchema>;
export type ConstraintRelation = z.infer<typeof constraintRelationSchema>;
export type ConstraintAxis = z.infer<typeof constraintAxisSchema>;
export type GraphNode = z.infer<typeof graphNodeSchema>;
export type GraphEdge = z.infer<typeof graphEdgeSchema>;
export type NodeGraph = z.infer<typeof nodeGraphSchema>;
