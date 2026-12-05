import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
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
