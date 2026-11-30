import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { Registry } from '../scientific/registry.ts';
import { resolveWorkspacePath } from '../scientific/workspace.ts';

const tempDirs: string[] = [];
const cleanups: Array<() => void> = [];

async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'evopilot-registry-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test('registry persists scientific records and research state in SQLite', async () => {
  const dir = await tempDir();
  const registry = new Registry(dir);
  cleanups.push(() => registry.close());
  const project = registry.createProject('Genome study');
  const session = registry.createSession(project.id, 'QC', 'conversation-1');
  const dataset = registry.addDataset({
    projectId: project.id,
    path: 'data/cohort.vcf',
    name: 'cohort',
    version: 'v1',
    metadata: { samples: 12 },
  });
  const artifact = registry.addArtifact({
    projectId: project.id,
    path: 'results/qc.txt',
    name: 'qc',
    sha256: 'abc',
    validation: 'pending',
    provenance: { datasetId: dataset.id },
  });
  const evidence = registry.addEvidence({
    projectId: project.id,
    title: 'Study',
    url: 'https://example.test/study',
    source: 'manual',
    sourceId: 'study-1',
  });
  const event = registry.appendEvent(project.id, session.id, 'study.updated', { datasetId: dataset.id });
  registry.setResearchState(project.id, { objective: 'Compare cohorts' });

  const reopened = new Registry(dir);
  cleanups.push(() => reopened.close());
  assert.deepEqual(reopened.getProject(project.id), project);
  assert.deepEqual(reopened.listSessions(project.id), [session]);
  assert.deepEqual(reopened.listDatasets(project.id), [dataset]);
  assert.deepEqual(reopened.getArtifact(artifact.id), artifact);
  assert.deepEqual(reopened.listEvidence(project.id), [evidence]);
  assert.deepEqual(reopened.listEvents(project.id), [event]);
  assert.deepEqual(reopened.getResearchState(project.id), { objective: 'Compare cohorts' });
});

test('workspace resolution rejects symlink traversal outside the real workspace', async () => {
  const parent = await tempDir();
  const workspace = path.join(parent, 'workspace');
  const outside = path.join(parent, 'outside');
  await mkdir(workspace);
  await mkdir(outside);
  await writeFile(path.join(outside, 'secret.txt'), 'secret');
  await symlink(outside, path.join(workspace, 'external'), 'junction');

  assert.equal(resolveWorkspacePath(workspace, 'results/output.txt'), path.join(workspace, 'results', 'output.txt'));
  assert.throws(() => resolveWorkspacePath(workspace, 'external/secret.txt'), /workspace/i);
});
