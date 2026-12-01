import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Registry } from '../scientific/registry.ts';

test('evidence metadata migrates old rows and survives Registry reopen', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'evopilot-evidence-'));
  const database = new DatabaseSync(path.join(directory, 'evopilot.sqlite'));
  database.exec(`CREATE TABLE evidence (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
    doi TEXT, abstract TEXT, source TEXT NOT NULL, source_id TEXT NOT NULL
  )`);
  database.prepare('INSERT INTO evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('legacy', 'project', 'Legacy paper', 'https://example.test/legacy', null, null, 'manual', 'legacy-1');
  database.close();

  const registry = new Registry(directory);
  try {
    assert.deepEqual(registry.listEvidence('project'), [{
      id: 'legacy', projectId: 'project', title: 'Legacy paper', url: 'https://example.test/legacy',
      source: 'manual', sourceId: 'legacy-1', metadata: {},
    }]);
    const project = registry.createProject('Evidence');
    const evidence = registry.addEvidence({
      projectId: project.id, title: 'Cited paper', url: 'https://example.test/cited', source: 'Europe PMC', sourceId: 'MED:2',
      authors: 'Author A', published: '2026-01-01', location: 'Results', metadata: { journal: 'Journal', pmid: '2' },
    });
    const reopened = new Registry(directory);
    try {
      assert.deepEqual(reopened.listEvidence(project.id), [evidence]);
    } finally {
      reopened.close();
    }
  } finally {
    registry.close();
    await rm(directory, { recursive: true, force: true });
  }
});
