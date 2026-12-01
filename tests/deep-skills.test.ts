import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverSkills, readSkill, readSkillResource } from '../agent/skills.ts';

test('skill discovery recursively reads YAML frontmatter and preserves progressive resources', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-pi-skills-'));
 try {
  const skillDir = join(workspace, 'skills', 'population', 'fst-workflow');
  await mkdir(join(skillDir, 'references'), { recursive: true });
  await mkdir(join(skillDir, 'scripts'), { recursive: true });
  const skillText = [
   '---',
   'name: fst-workflow',
   'description: "Compare FST methods: choose based on sample design."',
   'license: MIT',
   'disable-model-invocation: true',
   'metadata:',
   '  tools:',
   '    - vcftools',
   '    - plink2',
   '---',
   '# FST workflow',
   'Read references/methods.md before choosing an estimator.',
   '',
  ].join('\n');
  await writeFile(join(skillDir, 'SKILL.md'), skillText, 'utf8');
  await writeFile(join(skillDir, 'references', 'methods.md'), 'Weir-Cockerham for diploid biallelic variants.', 'utf8');
  await writeFile(join(skillDir, 'scripts', 'validate.py'), 'print("check input")\n', 'utf8');

  const skills = await discoverSkills(workspace);
  assert.equal(skills.length, 1);
  assert.equal(skills[0]!.name, 'fst-workflow');
  assert.equal(skills[0]!.description, 'Compare FST methods: choose based on sample design.');
  assert.equal(skills[0]!.disableModelInvocation, true);
  assert.equal((await readSkill(workspace, 'fst-workflow')).content, skillText);
  assert.equal(await readSkillResource(workspace, 'fst-workflow', 'references/methods.md'), 'Weir-Cockerham for diploid biallelic variants.');
  assert.equal(await readSkillResource(workspace, 'fst-workflow', 'scripts/validate.py'), 'print("check input")\n');
 } finally {
  await rm(workspace, { recursive: true });
 }
});

test('a broken skill file does not hide valid sibling skills', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-pi-skills-siblings-'));
 try {
  await mkdir(join(workspace, 'skills', 'broken'), { recursive: true });
  await mkdir(join(workspace, 'skills', 'valid'), { recursive: true });
  await writeFile(join(workspace, 'skills', 'broken', 'SKILL.md'), '---\nname: [bad\n---\n', 'utf8');
  await writeFile(join(workspace, 'skills', 'valid', 'SKILL.md'), '---\nname: valid-skill\ndescription: Valid sibling.\n---\n', 'utf8');
  assert.deepEqual((await discoverSkills(workspace)).map(({ name }) => name), ['valid-skill']);
 } finally {
  await rm(workspace, { recursive: true });
 }
});

test('resource reads reject symlinks which escape the selected skill directory', async () => {
 const workspace = await mkdtemp(join(tmpdir(), 'evopilot-pi-skill-links-'));
 try {
  const skillDir = join(workspace, 'skills', 'linked-skill');
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), '---\nname: linked-skill\ndescription: Resource boundary.\n---\n', 'utf8');
  const outsideDir = join(workspace, 'outside');
  await mkdir(outsideDir);
  const outside = join(outsideDir, 'outside.md');
  await writeFile(outside, 'outside', 'utf8');
  const link = join(skillDir, 'linked');
  const { symlink } = await import('node:fs/promises');
  await symlink(outsideDir, link, 'junction');
  await assert.rejects(readSkillResource(workspace, 'linked-skill', 'linked/outside.md'), /within the skill directory/);
  assert.equal(await readFile(outside, 'utf8'), 'outside');
 } finally {
  await rm(workspace, { recursive: true });
 }
});
