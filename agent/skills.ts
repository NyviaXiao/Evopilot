import { readFile, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

export interface SkillSummary {
 name: string;
 description: string;
 path: string;
 disableModelInvocation?: boolean;
}

export interface SkillDiagnostic {
 type: 'warning';
 path: string;
 message: string;
}

export interface SkillDiscovery {
 skills: SkillSummary[];
 diagnostics: SkillDiagnostic[];
}

function parseFrontmatter(text: string, path: string): Record<string, unknown> {
 const normalized = text.replace(/^\uFEFF/, '');
 const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
 if (!match) return {};
 const value: unknown = parse(match[1]!);
 if (value === null) return {};
 if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`Skill frontmatter must be a YAML mapping: ${path}`);
 return value as Record<string, unknown>;
}

function validateSkill(metadata: Record<string, unknown>, skillPath: string): { skill?: SkillSummary; diagnostic?: SkillDiagnostic } {
 const directory = dirname(skillPath);
 const fallbackName = basename(directory);
 const name = typeof metadata.name === 'string' && metadata.name.length ? metadata.name : fallbackName;
 const description = metadata.description;
 if (typeof description !== 'string' || description.trim() === '') {
  return { diagnostic: { type: 'warning', path: skillPath, message: 'Skill description is required.' } };
 }
 const failures: string[] = [];
 if (name.length > MAX_NAME_LENGTH) failures.push(`name exceeds ${MAX_NAME_LENGTH} characters`);
 if (!/^[a-z0-9-]+$/.test(name) || name.startsWith('-') || name.endsWith('-') || name.includes('--')) {
  failures.push('name must use lowercase letters, digits and single hyphens');
 }
 if (description.length > MAX_DESCRIPTION_LENGTH) failures.push(`description exceeds ${MAX_DESCRIPTION_LENGTH} characters`);
 return {
  skill: {
   name,
   description,
   path: skillPath,
   ...(metadata['disable-model-invocation'] === true ? { disableModelInvocation: true } : {}),
  },
  ...(failures.length ? { diagnostic: { type: 'warning', path: skillPath, message: failures.join('; ') } } : {}),
 };
}

async function insideDirectory(directory: string, path: string): Promise<boolean> {
 const [realDirectory, realPath] = await Promise.all([realpath(directory), realpath(path)]);
 const pathFromDirectory = relative(realDirectory, realPath);
 return pathFromDirectory !== '..' && !pathFromDirectory.startsWith(`..${sep}`) && !isAbsolute(pathFromDirectory);
}

export async function discoverSkillsDetailed(workspace: string, skillsDirectory = join(workspace, 'skills')): Promise<SkillDiscovery> {
 let rootEntries;
 try {
  rootEntries = await readdir(skillsDirectory, { withFileTypes: true });
 } catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { skills: [], diagnostics: [] };
  throw error;
 }

 const skills: SkillSummary[] = [];
 const diagnostics: SkillDiagnostic[] = [];

 async function loadFile(path: string, directory: string): Promise<void> {
  if (!(await insideDirectory(directory, path))) {
   diagnostics.push({ type: 'warning', path, message: 'Skill files must stay within the selected skills directory.' });
   return;
  }
  let text: string;
  try {
   text = await readFile(path, 'utf8');
  } catch (error) {
   const message = error instanceof Error ? error.message : String(error);
   diagnostics.push({ type: 'warning', path, message });
   return;
  }
  let metadata: Record<string, unknown>;
  try {
   metadata = parseFrontmatter(text, path);
  } catch (error) {
   const message = error instanceof Error ? error.message : String(error);
   diagnostics.push({ type: 'warning', path, message });
   return;
  }
  if (basename(path).toLowerCase() !== 'skill.md' && typeof metadata.description !== 'string') return;
  const result = validateSkill(metadata, path);
  if (result.skill) skills.push(result.skill);
  if (result.diagnostic) diagnostics.push(result.diagnostic);
 }

 async function walk(directory: string, includeDirectMarkdown: boolean): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  const manifest = entries.find((entry) => entry.isFile() && entry.name === 'SKILL.md');
  if (manifest) {
   await loadFile(join(directory, manifest.name), directory);
   return;
  }
  for (const entry of entries) {
   if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
   const path = join(directory, entry.name);
   if (entry.isDirectory()) await walk(path, false);
   else if (includeDirectMarkdown && entry.isFile() && entry.name.toLowerCase().endsWith('.md')) await loadFile(path, directory);
  }
 }

 // Pi treats a directory with SKILL.md as a single skill and otherwise walks for nested skill roots.
 if (rootEntries.some((entry) => entry.isFile() && entry.name === 'SKILL.md')) await walk(skillsDirectory, true);
 else {
  for (const entry of rootEntries) {
   if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
   const path = join(skillsDirectory, entry.name);
   if (entry.isDirectory()) await walk(path, true);
   else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) await loadFile(path, skillsDirectory);
  }
 }

 skills.sort((left, right) => left.name.localeCompare(right.name) || left.path.localeCompare(right.path));
 return { skills, diagnostics };
}

export async function discoverSkills(workspace: string, skillsDirectory = join(workspace, 'skills')): Promise<SkillSummary[]> {
 return (await discoverSkillsDetailed(workspace, skillsDirectory)).skills;
}

export async function readSkill(workspace: string, name: string, skillsDirectory?: string): Promise<{ content: string; path: string }> {
 const skill = (await discoverSkills(workspace, skillsDirectory)).find((candidate) => candidate.name === name);
 if (!skill) throw new Error(`Unknown skill: ${name}`);
 return { content: await readFile(skill.path, 'utf8'), path: skill.path };
}

export async function readSkillResource(workspace: string, name: string, resourcePath: string, skillsDirectory?: string): Promise<string> {
 const skill = (await discoverSkills(workspace, skillsDirectory)).find((candidate) => candidate.name === name);
 if (!skill) throw new Error(`Unknown skill: ${name}`);
 const directory = dirname(skill.path);
 const target = resolve(directory, resourcePath);
 const pathFromSkill = relative(directory, target);
 if (!resourcePath || isAbsolute(resourcePath) || pathFromSkill === '..' || pathFromSkill.startsWith(`..${sep}`)) {
  throw new Error('Skill resource must stay within the skill directory.');
 }
 if (!(await insideDirectory(directory, target))) throw new Error('Skill resource must stay within the skill directory.');
 return readFile(target, 'utf8');
}
