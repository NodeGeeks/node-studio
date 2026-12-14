import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCatalogModel } from './plate/samples.js';
import { createInitialPlate } from './plate/plate.js';
import { defaultFdmProfile, defaultMslaProfile } from './profiles.js';
import { parseProject, serializeProject } from './project-file.js';
import { createSampleGraph } from './sample-graph.js';

describe('project files', () => {
  it('round-trips an FDM profile and a sample graph', () => {
    const graph = createSampleGraph();
    const parsed = parseProject(serializeProject({ printerProfile: defaultFdmProfile, graph }));
    assert.equal(parsed.format, 'nodestudio');
    assert.equal(parsed.version, 1);
    assert.equal(parsed.printerProfile.kinematics, 'FDM');
    assert.equal(parsed.graph.nodes.length, graph.nodes.length);
  });

  it('round-trips an MSLA profile without dropping XY resolution', () => {
    const parsed = parseProject(
      serializeProject({ printerProfile: defaultMslaProfile, graph: createSampleGraph() }),
    );
    assert.equal(parsed.printerProfile.kinematics, 'MSLA');
    assert.equal(parsed.printerProfile.xyResolutionMicrons, 35);
    assert.deepEqual(parsed.printerProfile.buildVolumeMm, { x: 150, y: 80, z: 175 });
  });

  it('round-trips every model on the plate', () => {
    const sample = createInitialPlate().models[0];
    assert.ok(sample);
    const models = [sample, createCatalogModel('pyramid', 'pyramid')];
    const parsed = parseProject(
      serializeProject({ printerProfile: defaultFdmProfile, graph: sample.graph, models }),
    );
    assert.equal(parsed.models?.length, 2);
    assert.equal(parsed.models?.[1]?.name, 'Pyramid');
    assert.equal(parsed.models?.[1]?.graph.nodes.length, models[1]?.graph.nodes.length);
    assert.deepEqual(parsed.models?.[1]?.offsetMm, { x: 0, y: 0 });
    assert.equal(parsed.models?.[1]?.rotationZDeg, 0);
    assert.equal(parsed.models?.[1]?.uniformScale, 1);
  });

  it('round-trips plate rotation, scale, and material shrinkage', () => {
    const sample = createInitialPlate().models[0];
    assert.ok(sample);
    const profile = { ...defaultMslaProfile, materialShrinkagePercent: 1.2 };
    const models = [{ ...sample, rotationZDeg: 90, uniformScale: 1.5 }];
    const parsed = parseProject(serializeProject({ printerProfile: profile, graph: sample.graph, models }));
    assert.equal(parsed.printerProfile.materialShrinkagePercent, 1.2);
    assert.equal(parsed.printerProfile.clearanceToleranceMm, defaultMslaProfile.clearanceToleranceMm);
    assert.equal(parsed.models?.[0]?.rotationZDeg, 90);
    assert.equal(parsed.models?.[0]?.uniformScale, 1.5);
  });

  it('rejects a file that is not a NodeStudio project', () => {
    assert.equal(parseProjectSafe('{"format":"stl"}'), false);
  });
});

function parseProjectSafe(contents: string): boolean {
  try {
    parseProject(contents);
    return true;
  } catch {
    return false;
  }
}
