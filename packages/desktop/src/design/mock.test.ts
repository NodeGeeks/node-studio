import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  designChatRequestSchema,
  designChatStreamEventSchema,
  nodeGraphSchema,
  printerProfileSchema,
  type GraphNode,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import { compileNodeGraph } from '../geometry/compile-graph.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { createDesignClient } from './client.js';
import { mockChatEvents, mockChatSse, mockGenerate, mockNodeGraph } from './mock.js';
import { parseSseChunk } from './sse.js';

function node(graph: NodeGraph, id: string): GraphNode {
  const found = graph.nodes.find((item) => item.id === id);
  assert.ok(found, id);
  return found;
}

function resin(nozzleDiameterMm: number): PrinterProfile {
  return printerProfileSchema.parse({
    ...defaultMslaProfile,
    nozzleDiameterMm,
    maxLayerHeightMm: 0.1,
    materialType: 'Standard resin',
  });
}

function thickFdm(nozzleDiameterMm: number): PrinterProfile {
  return printerProfileSchema.parse({
    ...defaultFdmProfile,
    nozzleDiameterMm,
    minLayerHeightMm: 0.2,
    maxLayerHeightMm: 0.4,
  });
}

describe('local design mock', () => {
  it('returns a schema-valid graph with the phase 5 node kinds for both processes', () => {
    for (const profile of [defaultFdmProfile, defaultMslaProfile]) {
      const graph = mockNodeGraph(profile, 'a small bracket');
      assert.equal(nodeGraphSchema.safeParse(graph).success, true);
      const types = graph.nodes.map((item) => (item.type === 'Boolean' && item.operation === 'difference' ? 'BooleanDiff' : item.type));
      assert.deepEqual(types, ['BasePrimitive', 'Extrude', 'BasePrimitive', 'BooleanDiff', 'Fillet', 'AutoSplitWithPins']);
      const split = node(graph, 'split');
      assert.equal(split.type, 'AutoSplitWithPins');
      if (split.type === 'AutoSplitWithPins') assert.deepEqual(split.maxSizeMm, profile.buildVolumeMm);
    }
  });

  it('keeps FDM walls at 2 × nozzle and does not apply that rule to MSLA', () => {
    const fdm = thickFdm(2.5);
    const fdmStock = node(mockNodeGraph(fdm, 'bracket'), 'stock');
    assert.equal(fdmStock.type, 'BasePrimitive');
    if (fdmStock.type === 'BasePrimitive' && fdmStock.primitive.kind === 'box') {
      assert.ok(fdmStock.primitive.heightMm >= 2 * fdm.nozzleDiameterMm);
    }

    const profile = resin(2.5);
    const graph = mockNodeGraph(profile, 'bracket');
    const stock = node(graph, 'stock');
    const split = node(graph, 'split');
    assert.equal(stock.type, 'BasePrimitive');
    assert.equal(split.type, 'AutoSplitWithPins');
    if (stock.type === 'BasePrimitive' && stock.primitive.kind === 'box') {
      assert.ok(stock.primitive.heightMm >= profile.minLayerHeightMm);
      assert.ok(stock.primitive.heightMm < 2 * profile.nozzleDiameterMm);
      assert.ok(stock.primitive.widthMm >= profile.xyResolutionMicrons / 1000);
    }
    if (split.type === 'AutoSplitWithPins') {
      assert.ok(split.pinDiameterMm < profile.nozzleDiameterMm);
    }
  });

  it('adds an oversized part and the bed limit when the prompt asks for a long span', () => {
    const graph = mockNodeGraph(defaultFdmProfile, 'a 400 mm beam');
    const stock = node(graph, 'stock');
    assert.equal(stock.type, 'BasePrimitive');
    if (stock.type === 'BasePrimitive' && stock.primitive.kind === 'box') {
      assert.equal(stock.primitive.widthMm, 400);
    }
    const split = node(graph, 'split');
    assert.equal(split.type, 'AutoSplitWithPins');
    if (split.type === 'AutoSplitWithPins') assert.equal(split.maxSizeMm.x, defaultFdmProfile.buildVolumeMm.x);
  });

  it('streams profile-specific chat and keeps nozzle language off MSLA', () => {
    const fdmRequest = designChatRequestSchema.parse({
      printerProfile: defaultFdmProfile,
      messages: [{ role: 'user', content: 'Design a bracket' }],
    });
    const fdmText = mockChatEvents(fdmRequest)
      .filter((event) => event.type === 'token')
      .map((event) => (event.type === 'token' ? event.text : ''))
      .join('');
    assert.match(fdmText, /nozzle/);
    assert.match(fdmText, /2 ×/);

    const mslaRequest = designChatRequestSchema.parse({
      printerProfile: resin(2.5),
      messages: [{ role: 'user', content: 'Design a bracket' }],
    });
    const events = mockChatEvents(mslaRequest);
    assert.equal(events[0]?.type, 'session');
    assert.equal(events[events.length - 1]?.type, 'done');
    const mslaText = events
      .filter((event) => event.type === 'token')
      .map((event) => (event.type === 'token' ? event.text : ''))
      .join('');
    assert.match(mslaText, /MSLA/);
    assert.match(mslaText, /µm/);
    assert.doesNotMatch(mslaText, /nozzle/i);

    const parsed = parseSseChunk(mockChatSse(mslaRequest));
    assert.equal(parsed.rest, '');
    assert.equal(parsed.events.length, events.length);
    assert.equal(designChatStreamEventSchema.safeParse(parsed.events[1]).success, true);
  });

  it('compiles the mock graph onto the bed for FDM and MSLA', async () => {
    for (const profile of [defaultFdmProfile, defaultMslaProfile]) {
      const response = mockGenerate({ printerProfile: profile, prompt: 'bracket' }, 42);
      assert.equal(response.status, 'succeeded');
      assert.ok(response.nodeGraph);
      const compiled = await compileNodeGraph(response.nodeGraph);
      assert.ok(compiled.mesh);
      assert.ok(compiled.mesh.triangleCount > 0);
      assert.ok(compiled.mesh.volumeMm3 > 0);
      assert.ok(Math.abs(compiled.mesh.bounds.min.z) < 0.5);
    }
  });
});

describe('design client', () => {
  it('does not call the network in mock mode', async () => {
    let called = false;
    const client = createDesignClient({
      mode: 'mock',
      fetchImpl: async () => {
        called = true;
        return new Response(null, { status: 500 });
      },
      sleep: async () => undefined,
    });
    const seen: string[] = [];
    await client.streamChat(
      { printerProfile: defaultMslaProfile, messages: [{ role: 'user', content: 'A clip' }] },
      (event) => {
        if (event.type === 'token') seen.push(event.text);
      },
    );
    const generated = await client.generate({ printerProfile: defaultMslaProfile, prompt: 'A clip' });
    assert.equal(called, false);
    assert.match(seen.join(''), /MSLA/);
    assert.equal(generated.status, 'succeeded');
    assert.ok(generated.nodeGraph);
  });

  it('posts the active profile and the ID token to the live routes', async () => {
    const calls: { url: string; authorization: string; body: string }[] = [];
    const client = createDesignClient({
      mode: 'live',
      apiEndpointUrl: 'https://api.example.com/',
      getIdToken: async () => 'id-token',
      sleep: async () => undefined,
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        calls.push({ url, authorization: headers.get('authorization') ?? '', body: String(init?.body ?? '') });
        if (url.endsWith('/v1/design/chat')) {
          const sse = [
            'data: {"type":"session","sessionId":"live-session"}',
            '',
            'data: {"type":"token","text":"Ready"}',
            '',
            'data: {"type":"done","sessionId":"live-session"}',
            '',
            '',
          ].join('\n');
          return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        const payload = mockGenerate({ printerProfile: defaultFdmProfile, prompt: 'bracket' }, 10);
        return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });

    const tokens: string[] = [];
    await client.streamChat(
      { printerProfile: defaultFdmProfile, messages: [{ role: 'user', content: 'bracket' }] },
      (event) => {
        if (event.type === 'token') tokens.push(event.text);
      },
    );
    const generated = await client.generate({ printerProfile: defaultFdmProfile, prompt: 'bracket' });
    assert.deepEqual(tokens, ['Ready']);
    assert.equal(generated.status, 'succeeded');
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.url, 'https://api.example.com/v1/design/chat');
    assert.equal(calls[1]?.url, 'https://api.example.com/v1/design/generate');
    for (const call of calls) {
      assert.equal(call.authorization, 'Bearer id-token');
      assert.equal(call.body.includes('client_secret'), false);
      assert.match(call.body, /"kinematics":"FDM"/);
    }
  });

  it('sends a reference image on the live chat turn and keeps the mock offline', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const calls: { url: string; authorization: string; body: string }[] = [];
    const client = createDesignClient({
      mode: 'live',
      apiEndpointUrl: 'https://api.example.com',
      getIdToken: async () => 'signed-in-token',
      sleep: async () => undefined,
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        calls.push({ url, authorization: headers.get('authorization') ?? '', body: String(init?.body ?? '') });
        const sse = [
          'data: {"type":"session","sessionId":"img-session"}',
          '',
          'data: {"type":"token","text":"I see the reference image."}',
          '',
          'data: {"type":"done","sessionId":"img-session"}',
          '',
          '',
        ].join('\n');
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      },
    });
    const tokens: string[] = [];
    await client.streamChat(
      {
        printerProfile: defaultMslaProfile,
        messages: [
          {
            role: 'user',
            content: 'Match this sketch',
            images: [{ contentType: 'image/png', dataBase64: png }],
          },
        ],
      },
      (event) => {
        if (event.type === 'token') tokens.push(event.text);
      },
    );
    assert.deepEqual(tokens, ['I see the reference image.']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, 'https://api.example.com/v1/design/chat');
    assert.equal(calls[0]?.authorization, 'Bearer signed-in-token');
    assert.match(calls[0]?.body ?? '', /"contentType":"image\/png"/);
    assert.match(calls[0]?.body ?? '', /iVBORw0KGgo/);
    assert.equal((calls[0]?.body ?? '').includes('client_secret'), false);
    assert.match(calls[0]?.body ?? '', /"kinematics":"MSLA"/);

    let called = false;
    const local = createDesignClient({
      mode: 'mock',
      fetchImpl: async () => {
        called = true;
        return new Response(null, { status: 500 });
      },
      sleep: async () => undefined,
    });
    const localTokens: string[] = [];
    await local.streamChat(
      {
        printerProfile: defaultMslaProfile,
        messages: [{ role: 'user', content: 'Match this sketch', images: [{ contentType: 'image/png', dataBase64: png }] }],
      },
      (event) => {
        if (event.type === 'token') localTokens.push(event.text);
      },
    );
    assert.equal(called, false);
    assert.match(localTokens.join(''), /reference image/);
    assert.doesNotMatch(localTokens.join(''), /nozzle/i);
  });
});

describe('SSE parser', () => {
  it('keeps a partial event until the blank line arrives', () => {
    const first = parseSseChunk('data: {"type":"session","sessionId":"s1"}\n\ndata: {"type":"to');
    assert.equal(first.events.length, 1);
    assert.equal(first.events[0]?.type, 'session');
    const second = parseSseChunk(`${first.rest}ken","text":"Hi"}\n\n`);
    assert.equal(second.events[0]?.type, 'token');
    if (second.events[0]?.type === 'token') assert.equal(second.events[0].text, 'Hi');
    assert.equal(second.rest, '');
  });
});
