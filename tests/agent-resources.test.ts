import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverSkills, readSkill, readSkillResource, readMemory, searchMemory, saveMemory } from '../agent/resources.ts';

test('skill discovery lists descriptions and loads full skill content on demand', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-skills-'));
 try {
  const skillDir = join(workspace, 'skills', 'popgen-pca');
  await mkdir(join(skillDir, 'references'), { recursive: true });
  const skillText = '---\nname: popgen-pca\ndescription: Select and interpret PCA for population structure.\n---\n\nUse PCA after checking sample metadata.\n';
  await writeFile(join(skillDir, 'SKILL.md'), skillText);
  await writeFile(join(skillDir, 'references', 'notes.md'), 'Reference notes.');

  assert.deepEqual(await discoverSkills(workspace), [{
   name: 'popgen-pca',
   description: 'Select and interpret PCA for population structure.',
   path: join(skillDir, 'SKILL.md'),
  }]);
  assert.equal((await readSkill(workspace, 'popgen-pca')).content, skillText);
  assert.equal(await readSkillResource(workspace, 'popgen-pca', 'references/notes.md'), 'Reference notes.');
 } finally {
  await rm(workspace, { recursive: true });
 }
});

test('skill resource loading stays within its selected skill directory', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-skill-boundary-'));
 try {
  const skillDir = join(workspace, 'skills', 'safe-skill');
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: safe-skill\ndescription: A skill.\n---\n');
  await writeFile(join(workspace, 'outside.md'), 'private');
  await assert.rejects(readSkillResource(workspace, 'safe-skill', '../outside.md'), /within the skill directory/);
 } finally {
  await rm(workspace, { recursive: true });
 }
});

test('memory saves as Markdown and search returns only matching lines', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-memory-'));
 try {
  await saveMemory(workspace, 'Use GRCh38 for the current project.');
  await saveMemory(workspace, 'Prefer PCA plots with labeled populations.');
  assert.match(await readMemory(workspace), /GRCh38[\s\S]*PCA plots/);
  assert.deepEqual(await searchMemory(workspace, 'grch38'), [
   { path: join('memory', 'MEMORY.md'), line: 'Use GRCh38 for the current project.' },
  ]);
  assert.deepEqual(await searchMemory(workspace, 'no-match'), []);
 } finally {
  await rm(workspace, { recursive: true });
 }
});
