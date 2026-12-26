import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ConverseCommand,
  ConverseStreamCommand,
  type ConverseCommandOutput,
  type ConverseStreamOutput,
} from '@aws-sdk/client-bedrock-runtime';
import type { DocumentType } from '@smithy/types';
import {
  designChatStreamEventSchema,
  designGenerateResponseSchema,
  designJobResponseSchema,
  nodeGraphSchema,
  printerProfileSchema,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import { handleChat } from './handlers/chat.js';
import { handleGenerate } from './handlers/generate.js';
import { handleGetJob } from './handlers/get-job.js';
import type { HttpApiEvent } from './handlers/http.js';
import { repairNodeGraph } from './graph/repair.js';
import { NODE_GRAPH_TOOL_NAME } from './graph/tool-schema.js';
import type { ImageLoader } from './images/image-loader.js';
import { buildSystemPrompt } from './prompt/system-prompt.js';
import type { DesignRuntime } from './runtime.js';
import { createMemoryStore, sessionRecord, type DesignStore } from './store/design-store.js';

const ender: PrinterProfile = printerProfileSchema.parse({
  id: 'ender-3',
  name: 'Ender 3',
  kinematics: 'FDM',
  buildVolumeMm: { x: 220, y: 220, z: 250 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.12,
  maxLayerHeightMm: 0.28,
  xyResolutionMicrons: 100,
  materialType: 'PLA',
  clearanceToleranceMm: 0.2,
});

/** Resin vat. nozzleDiameterMm is present on the contract but must not set wall thickness. */
const resin: PrinterProfile = printerProfileSchema.parse({
  id: 'photon-mono',
  name: 'Photon Mono',
  kinematics: 'MSLA',
  buildVolumeMm: { x: 130, y: 80, z: 165 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.05,
  maxLayerHeightMm: 0.1,
  xyResolutionMicrons: 50,
  materialType: 'Standard Resin',
  clearanceToleranceMm: 0.15,
});

interface SentCommands {
  stream: ConverseStreamCommand[];
  converse: ConverseCommand[];
}

function iterate(events: readonly ConverseStreamOutput[]): AsyncIterable<ConverseStreamOutput> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const event of events) yield event;
    },
  };
}

function toolResponse(input: unknown): ConverseCommandOutput {
  return {
    $metadata: {},
    output: {
      message: {
        role: 'assistant',
        content: [
          {
            toolUse: {
              toolUseId: 'tool-1',
              name: NODE_GRAPH_TOOL_NAME,
              input: input as DocumentType,
            },
          },
        ],
      },
    },
    stopReason: 'tool_use',
    usage: undefined,
    metrics: undefined,
  };
}

/**
 * Stand-in for BedrockRuntimeClient. `send` records ConverseCommand and
 * ConverseStreamCommand calls and never touches the network.
 */
function runtimeWith(options: {
  streamEvents?: readonly ConverseStreamOutput[];
  converse?: ConverseCommandOutput;
  store?: DesignStore;
  imageLoader?: ImageLoader;
  sent?: SentCommands;
}): { runtime: DesignRuntime; sent: SentCommands } {
  const sent = options.sent ?? { stream: [], converse: [] };
  const bedrock = {
    async send(command: unknown): Promise<unknown> {
      if (command instanceof ConverseStreamCommand) {
        sent.stream.push(command);
        return { stream: iterate(options.streamEvents ?? []) };
      }
      if (command instanceof ConverseCommand) {
        sent.converse.push(command);
        return options.converse ?? toolResponse({ nodes: [], edges: [] });
      }
      throw new Error('Unexpected Bedrock command');
    },
  };

  return {
    sent,
    runtime: {
      bedrock: bedrock as DesignRuntime['bedrock'],
      store: options.store,
      imageLoader: options.imageLoader,
      chatModelId: 'anthropic.claude-sonnet-4-6',
      generateModelId: 'amazon.nova-2-lite-v1:0',
      maxTokens: 1024,
      now: () => new Date('2026-12-05T08:00:00.000Z'),
      newId: (prefix) => (prefix === 'job' ? 'job-1' : 'session-1'),
    },
  };
}

function post(body: unknown, pathParameters?: Record<string, string>): HttpApiEvent {
  return {
    body: JSON.stringify(body),
    pathParameters,
    requestContext: { authorizer: { jwt: { claims: { sub: 'user-1' } } } },
  };
}

function systemText(command: ConverseCommand | ConverseStreamCommand): string {
  const block = command.input.system?.[0];
  assert.ok(block && 'text' in block && block.text);
  return block.text;
}

function parseSse(body: string) {
  return body
    .trim()
    .split('\n\n')
    .filter((chunk) => chunk.length > 0)
    .map((chunk) => {
      assert.ok(chunk.startsWith('data: '));
      return designChatStreamEventSchema.parse(JSON.parse(chunk.slice('data: '.length)));
    });
}

function box(graph: NodeGraph, id: string) {
  const node = graph.nodes.find((item) => item.id === id);
  assert.ok(node && node.type === 'BasePrimitive' && node.primitive.kind === 'box');
  return node;
}

describe('system prompt', () => {
  it('injects the printer profile and the hardware rules', () => {
    const prompt = buildSystemPrompt(ender);
    assert.match(prompt, /ender-3/);
    assert.match(prompt, /Ender 3/);
    assert.match(prompt, /220 x 220 x 250/);
    assert.match(prompt, /Nozzle diameter mm: 0\.4/);
    assert.match(prompt, /Minimum wall thickness is 0\.8 mm \(2 x nozzle diameter 0\.4 mm\)/);
    assert.match(prompt, /AutoSplitWithPins/);
    assert.match(prompt, /alignment pins/);
    assert.match(prompt, /Mechanical clearance offset for mating parts is 0\.2 mm/);
    assert.match(prompt, /Material shrinkage: 0 percent/);
    assert.match(prompt, /Clearance is a separate offset/);
  });

  it('scales the wall rule with the nozzle', () => {
    const prompt = buildSystemPrompt({ ...ender, nozzleDiameterMm: 0.6, maxLayerHeightMm: 0.4 });
    assert.match(prompt, /Minimum wall thickness is 1\.2 mm \(2 x nozzle diameter 0\.6 mm\)/);
  });

  it('uses vat volume, pixel pitch, and layer height for MSLA', () => {
    const prompt = buildSystemPrompt(resin);
    assert.match(prompt, /Photon Mono/);
    assert.match(prompt, /Kinematics: MSLA/);
    assert.match(prompt, /130 x 80 x 165/);
    assert.match(prompt, /Do not require a nozzle and do not apply a nozzle-based wall thickness/);
    assert.match(prompt, /In-plane features must be at least 0\.05 mm \(50 microns, one pixel\)/);
    assert.match(prompt, /Vertical features must be at least 0\.05 mm/);
    assert.match(prompt, /Slice layers between 0\.05 mm and 0\.1 mm/);
    assert.match(prompt, /resin vat volume of 130 x 80 x 165 mm/);
    assert.match(prompt, /AutoSplitWithPins/);
    assert.match(prompt, /Mechanical clearance offset for mating parts is 0\.15 mm/);
    assert.match(prompt, /Material shrinkage: 0 percent/);
    assert.match(prompt, /Clearance is a separate offset/);
    assert.doesNotMatch(prompt, /2 x nozzle diameter/);
    assert.doesNotMatch(prompt, /Minimum wall thickness/);
  });

  it('does not apply nozzle or resin rules to a CNC mill or a laser', () => {
    const mill = printerProfileSchema.parse({
      ...ender,
      id: 'shop-mill',
      name: 'Shop mill',
      kinematics: 'CNC',
      buildVolumeMm: { x: 300, y: 180, z: 45 },
      toolDiameterMm: 3.175,
    });
    const laser = printerProfileSchema.parse({
      ...ender,
      id: 'shop-laser',
      name: 'Shop laser',
      kinematics: 'LASER',
      buildVolumeMm: { x: 400, y: 400, z: 40 },
      laserMode: 'cut',
    });
    const millPrompt = buildSystemPrompt(mill);
    const laserPrompt = buildSystemPrompt(laser);
    assert.match(millPrompt, /This is a CNC mill/);
    assert.match(millPrompt, /3.175 mm tool diameter/);
    assert.match(laserPrompt, /This is a laser engraver/);
    assert.match(laserPrompt, /Laser mode is cut/);
    assert.doesNotMatch(millPrompt, /2 x nozzle diameter/);
    assert.doesNotMatch(laserPrompt, /2 x nozzle diameter/);
    assert.doesNotMatch(millPrompt, /one pixel/);
    assert.doesNotMatch(laserPrompt, /resin vat/);
  });
});

describe('POST /v1/design/chat', () => {
  it('puts the printer profile in the ConverseStream system prompt and streams SSE tokens', async () => {
    const store = createMemoryStore();
    const { runtime, sent } = runtimeWith({
      store,
      streamEvents: [
        { contentBlockDelta: { delta: { text: 'Use a ' }, contentBlockIndex: 0 } },
        { contentBlockDelta: { delta: { text: '0.8mm wall.' }, contentBlockIndex: 0 } },
      ],
    });

    const result = await handleChat(
      post({
        sessionId: 'sess-1',
        printerProfile: ender,
        messages: [
          { role: 'user', content: 'Need a bracket' },
          { role: 'assistant', content: 'What span?' },
          { role: 'user', content: '120mm span' },
        ],
      }),
      runtime,
    );

    assert.equal(result.statusCode, 200);
    assert.match(result.headers['content-type'] ?? '', /text\/event-stream/);
    assert.equal(sent.stream.length, 1);
    assert.equal(sent.converse.length, 0);
    const prompt = systemText(sent.stream[0]!);
    assert.match(prompt, /Ender 3/);
    assert.match(prompt, /220 x 220 x 250/);
    assert.match(prompt, /0\.4/);
    assert.match(prompt, /0\.8 mm/);
    assert.match(prompt, /AutoSplitWithPins/);
    assert.match(prompt, /0\.2 mm/);

    const messages = sent.stream[0]!.input.messages ?? [];
    assert.deepEqual(
      messages.map((message) => message.role),
      ['user', 'assistant', 'user'],
    );

    const events = parseSse(result.body);
    assert.deepEqual(
      events.map((event) => event.type),
      ['session', 'token', 'token', 'done'],
    );
    assert.equal(events[1]?.type === 'token' ? events[1].text : '', 'Use a ');
    assert.equal(events[2]?.type === 'token' ? events[2].text : '', '0.8mm wall.');

    const saved = await store.getSession('user-1', 'sess-1');
    assert.ok(saved);
    assert.equal(saved.PK, 'USER#user-1');
    assert.equal(saved.SK, 'SESSION#sess-1');
    assert.equal(saved.entityType, 'SESSION');
    assert.equal(saved.messages.at(-1)?.role, 'assistant');
    assert.equal(saved.messages.at(-1)?.content, 'Use a 0.8mm wall.');
  });

  it('continues a stored session and sends image attachments as Bedrock image blocks', async () => {
    const store = createMemoryStore();
    await store.putSession(
      sessionRecord({
        userId: 'user-1',
        sessionId: 'sess-1',
        printerProfile: ender,
        messages: [
          { role: 'user', content: 'Need a bracket' },
          { role: 'assistant', content: 'What span?' },
        ],
        updatedAt: '2026-12-05T07:00:00.000Z',
      }),
    );
    const png = Uint8Array.from([1, 2, 3, 4]);
    const { runtime, sent } = runtimeWith({
      store,
      streamEvents: [{ contentBlockDelta: { delta: { text: 'Split it.' }, contentBlockIndex: 0 } }],
      imageLoader: {
        async load(key) {
          assert.equal(key, 'references/sketch.png');
          return { format: 'png', bytes: png };
        },
      },
    });

    const result = await handleChat(
      post({
        sessionId: 'sess-1',
        printerProfile: ender,
        messages: [{ role: 'user', content: 'Match this sketch', imageKeys: ['references/sketch.png'] }],
      }),
      runtime,
    );

    assert.equal(result.statusCode, 200);
    const messages = sent.stream[0]?.input.messages ?? [];
    assert.equal(messages.length, 3);
    const last = messages[2];
    assert.equal(last?.role, 'user');
    const image = last?.content?.find((block) => 'image' in block && block.image);
    assert.ok(image && 'image' in image && image.image);
    assert.equal(image.image.format, 'png');
    assert.deepEqual(image.image.source && 'bytes' in image.image.source ? image.image.source.bytes : undefined, png);
  });

  it('accepts an inline reference image and does not store the bytes', async () => {
    const store = createMemoryStore();
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const { runtime, sent } = runtimeWith({
      store,
      streamEvents: [{ contentBlockDelta: { delta: { text: 'Noted.' }, contentBlockIndex: 0 } }],
    });
    const result = await handleChat(
      post({
        printerProfile: ender,
        messages: [
          {
            role: 'user',
            content: 'Match this sketch',
            images: [{ contentType: 'image/png', dataBase64: png }],
          },
        ],
      }),
      runtime,
    );
    assert.equal(result.statusCode, 200);
    const last = sent.stream[0]?.input.messages?.[0];
    const image = last?.content?.find((block) => 'image' in block && block.image);
    assert.ok(image && 'image' in image && image.image);
    assert.equal(image.image.format, 'png');
    const bytes = image.image.source && 'bytes' in image.image.source ? image.image.source.bytes : undefined;
    assert.ok(bytes && bytes.length > 8);
    const events = parseSse(result.body);
    const session = events.find((event) => event.type === 'session' || event.type === 'done');
    assert.ok(session && 'sessionId' in session);
    const saved = await store.getSession('user-1', session.sessionId);
    assert.ok(saved);
    assert.equal(JSON.stringify(saved).includes(png), false);
    assert.equal(saved.messages.some((message) => message.images), false);
  });
});

describe('POST /v1/design/generate', () => {
  it('returns a schema-valid NodeGraph from Bedrock tool use', async () => {
    const store = createMemoryStore();
    const drafted = {
      nodes: [
        {
          id: 'base',
          type: 'BasePrimitive',
          primitive: { kind: 'box', widthMm: 40, depthMm: 20, heightMm: 8 },
        },
      ],
      edges: [],
    };
    const { runtime, sent } = runtimeWith({ store, converse: toolResponse(drafted) });
    const result = await handleGenerate(
      post({ printerProfile: ender, prompt: 'A 40mm cable clip' }),
      runtime,
    );

    assert.equal(result.statusCode, 200);
    assert.equal(sent.converse.length, 1);
    assert.equal(sent.stream.length, 0);
    const command = sent.converse[0]!;
    assert.match(systemText(command), /Ender 3/);
    assert.equal(command.input.toolConfig?.toolChoice && 'tool' in command.input.toolConfig.toolChoice
      ? command.input.toolConfig.toolChoice.tool?.name
      : undefined, NODE_GRAPH_TOOL_NAME);
    const tool = command.input.toolConfig?.tools?.[0];
    assert.ok(tool && 'toolSpec' in tool && tool.toolSpec?.inputSchema && 'json' in tool.toolSpec.inputSchema);
    const schema = tool.toolSpec.inputSchema.json;
    assert.equal(typeof schema, 'object');
    assert.equal(schema && typeof schema === 'object' && 'type' in schema ? schema.type : undefined, 'object');

    const body = designGenerateResponseSchema.parse(JSON.parse(result.body));
    assert.equal(body.status, 'succeeded');
    assert.equal(body.jobId, 'job-1');
    const graph = nodeGraphSchema.parse(body.nodeGraph);
    const base = box(graph, 'base');
    assert.equal(base.primitive.kind === 'box' ? base.primitive.widthMm : 0, 40);
    assert.equal(graph.nodes.some((node) => node.type === 'AutoSplitWithPins'), false);

    const stored = await store.getJob('user-1', 'job-1');
    assert.ok(stored);
    assert.equal(stored.PK, 'USER#user-1');
    assert.equal(stored.SK, 'JOB#job-1');
    assert.equal(stored.status, 'succeeded');

    const fetched = await handleGetJob(post(undefined, { jobId: 'job-1' }), runtime);
    assert.equal(fetched.statusCode, 200);
    const job = designJobResponseSchema.parse(JSON.parse(fetched.body));
    assert.equal(job.status, 'succeeded');
    assert.equal(job.nodeGraph?.nodes.length, graph.nodes.length);
  });

  it('clamps wall thickness to 2x nozzle and splits a part that exceeds 220mm', async () => {
    const { runtime, sent } = runtimeWith({
      converse: toolResponse({
        nodes: [
          {
            id: 'plate',
            type: 'BasePrimitive',
            primitive: { kind: 'box', widthMm: 300, depthMm: 40, heightMm: 0.2 },
          },
          {
            id: 'rib',
            type: 'BasePrimitive',
            primitive: { kind: 'cylinder', radiusMm: 0.1, heightMm: 4 },
          },
        ],
        edges: [],
      }),
    });

    const result = await handleGenerate(
      post({
        printerProfile: ender,
        prompt: 'A 300mm plate with a thin rib',
      }),
      runtime,
    );

    assert.equal(result.statusCode, 200);
    const prompt = systemText(sent.converse[0]!);
    assert.match(prompt, /220 x 220 x 250/);
    assert.match(prompt, /0\.4/);
    assert.match(prompt, /Minimum wall thickness is 0\.8 mm/);

    const body = designGenerateResponseSchema.parse(JSON.parse(result.body));
    assert.equal(body.status, 'succeeded');
    const graph = nodeGraphSchema.parse(body.nodeGraph);
    const plate = box(graph, 'plate');
    assert.equal(plate.primitive.kind, 'box');
    if (plate.primitive.kind === 'box') {
      assert.ok(plate.primitive.widthMm >= 0.8);
      assert.ok(plate.primitive.depthMm >= 0.8);
      assert.ok(plate.primitive.heightMm >= 0.8);
      assert.ok(plate.primitive.heightMm >= 2 * ender.nozzleDiameterMm);
      assert.equal(plate.primitive.widthMm, 300);
    }

    const rib = graph.nodes.find((node) => node.id === 'rib');
    assert.ok(rib && rib.type === 'BasePrimitive' && rib.primitive.kind === 'cylinder');
    if (rib?.type === 'BasePrimitive' && rib.primitive.kind === 'cylinder') {
      assert.ok(rib.primitive.radiusMm * 2 >= 2 * ender.nozzleDiameterMm);
    }

    const split = graph.nodes.find((node) => node.type === 'AutoSplitWithPins');
    assert.ok(split && split.type === 'AutoSplitWithPins');
    if (split?.type === 'AutoSplitWithPins') {
      assert.deepEqual(split.maxSizeMm, { x: 220, y: 220, z: 250 });
      assert.equal(split.pinClearanceMm, ender.clearanceToleranceMm);
      assert.ok(split.pinDiameterMm < Math.min(split.maxSizeMm.x, split.maxSizeMm.y, split.maxSizeMm.z));
      assert.ok(graph.edges.some((edge) => edge.target === split.id));
    }
  });

  it('returns a failed job when the model does not call the tool', async () => {
    const { runtime } = runtimeWith({
      converse: {
        $metadata: {},
        output: { message: { role: 'assistant', content: [{ text: 'I cannot draw that.' }] } },
        stopReason: 'end_turn',
        usage: undefined,
        metrics: undefined,
      },
    });
    const result = await handleGenerate(post({ printerProfile: ender, prompt: 'A clip' }), runtime);
    const body = designGenerateResponseSchema.parse(JSON.parse(result.body));
    assert.equal(body.status, 'failed');
    assert.equal(body.jobId, 'job-1');
    assert.equal(typeof body.error, 'string');
  });
});

describe('hardware repair', () => {
  it('clamps a fitting part back onto the build plate', () => {
    const repaired = repairNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          {
            id: 'peg',
            type: 'BasePrimitive',
            primitive: { kind: 'box', widthMm: 20, depthMm: 20, heightMm: 10 },
            positionMm: { x: 230, y: 10, z: 5 },
          },
        ],
        edges: [],
      }),
      ender,
    );
    const peg = box(repaired, 'peg');
    assert.equal(peg.type === 'BasePrimitive' ? peg.positionMm.x : 0, 210);
    assert.equal(repaired.nodes.some((node) => node.type === 'AutoSplitWithPins'), false);
  });

  it('expands difference tools by the clearance tolerance', () => {
    const repaired = repairNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          { id: 'base', type: 'BasePrimitive', primitive: { kind: 'box', widthMm: 30, depthMm: 30, heightMm: 10 } },
          { id: 'hole', type: 'BasePrimitive', primitive: { kind: 'cylinder', radiusMm: 3, heightMm: 12 } },
          { id: 'cut', type: 'Boolean', operation: 'difference' },
        ],
        edges: [
          { id: 'e1', source: 'base', target: 'cut', targetHandle: 'a' },
          { id: 'e2', source: 'hole', target: 'cut', targetHandle: 'b' },
        ],
      }),
      ender,
    );
    const hole = repaired.nodes.find((node) => node.id === 'hole');
    const base = box(repaired, 'base');
    assert.ok(hole && hole.type === 'BasePrimitive' && hole.primitive.kind === 'cylinder');
    if (hole?.type === 'BasePrimitive' && hole.primitive.kind === 'cylinder') {
      assert.equal(hole.primitive.radiusMm, 3.2);
    }
    assert.equal(base.primitive.kind === 'box' ? base.primitive.widthMm : 0, 30);
  });
});

describe('MSLA hardware rules', () => {
  it('does not apply nozzle wall thickness and splits parts larger than the vat', async () => {
    const { runtime, sent } = runtimeWith({
      converse: toolResponse({
        nodes: [
          {
            id: 'tray',
            type: 'BasePrimitive',
            primitive: { kind: 'box', widthMm: 200, depthMm: 40, heightMm: 0.2 },
          },
        ],
        edges: [],
      }),
    });

    const result = await handleGenerate(
      post({ printerProfile: resin, prompt: 'A 200mm resin tray' }),
      runtime,
    );

    const prompt = systemText(sent.converse[0]!);
    assert.match(prompt, /Kinematics: MSLA/);
    assert.match(prompt, /50 microns/);
    assert.doesNotMatch(prompt, /2 x nozzle diameter/);

    const body = designGenerateResponseSchema.parse(JSON.parse(result.body));
    assert.equal(body.status, 'succeeded');
    const graph = nodeGraphSchema.parse(body.nodeGraph);
    const tray = box(graph, 'tray');
    assert.equal(tray.primitive.kind, 'box');
    if (tray.primitive.kind === 'box') {
      assert.equal(tray.primitive.widthMm, 200);
      assert.equal(tray.primitive.heightMm, 0.2);
      assert.ok(tray.primitive.heightMm < 2 * resin.nozzleDiameterMm);
    }
    const split = graph.nodes.find((node) => node.type === 'AutoSplitWithPins');
    assert.ok(split && split.type === 'AutoSplitWithPins');
    if (split?.type === 'AutoSplitWithPins') {
      assert.deepEqual(split.maxSizeMm, resin.buildVolumeMm);
      assert.equal(split.pinClearanceMm, resin.clearanceToleranceMm);
    }
  });

  it('clamps in-plane features to one pixel and height to the minimum layer', () => {
    const repaired = repairNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          {
            id: 'detail',
            type: 'BasePrimitive',
            primitive: { kind: 'box', widthMm: 0.02, depthMm: 10, heightMm: 0.02 },
          },
        ],
        edges: [],
      }),
      resin,
    );
    const detail = box(repaired, 'detail');
    assert.equal(detail.primitive.kind, 'box');
    if (detail.primitive.kind === 'box') {
      assert.equal(detail.primitive.widthMm, 0.05);
      assert.equal(detail.primitive.depthMm, 10);
      assert.equal(detail.primitive.heightMm, 0.05);
    }
    assert.equal(repaired.nodes.some((node) => node.type === 'AutoSplitWithPins'), false);
  });

  it('expands mating cuts by the resin clearance', () => {
    const repaired = repairNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          { id: 'base', type: 'BasePrimitive', primitive: { kind: 'box', widthMm: 20, depthMm: 20, heightMm: 8 } },
          { id: 'hole', type: 'BasePrimitive', primitive: { kind: 'cylinder', radiusMm: 3, heightMm: 8 } },
          { id: 'cut', type: 'Boolean', operation: 'difference' },
        ],
        edges: [
          { id: 'e1', source: 'base', target: 'cut', targetHandle: 'a' },
          { id: 'e2', source: 'hole', target: 'cut', targetHandle: 'b' },
        ],
      }),
      resin,
    );
    const hole = repaired.nodes.find((node) => node.id === 'hole');
    assert.ok(hole && hole.type === 'BasePrimitive' && hole.primitive.kind === 'cylinder');
    if (hole?.type === 'BasePrimitive' && hole.primitive.kind === 'cylinder') {
      assert.equal(hole.primitive.radiusMm, 3.15);
    }
  });
});
