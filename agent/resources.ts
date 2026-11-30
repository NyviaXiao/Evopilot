import { appendFile, mkdir, readFile, readdir, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

export interface SkillSummary {
 name: string;
 description: string;
 path: string;
}

export interface MemoryMatch {
 path: string;
 line: string;
}

function parseSkillFrontMatter(text: string, path: string): Pick<SkillSummary, 'name' | 'description'> {
 const frontMatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
 const name = frontMatter?.match(/^name:\s*(.+)$/m)?.[1]?.trim();
 const description = frontMatter?.match(/^description:\s*(.+)$/m)?.[1]?.trim();
 if (!name || !description) throw new Error(`Skill metadata requires name and description: ${path}`);
 return { name, description };
}

export async function discoverSkills(workspace: string, skillsDirectory = join(workspace, 'skills')): Promise<SkillSummary[]> {
 let entries;
 try {
  entries = await readdir(skillsDirectory, { withFileTypes: true });
 } catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
  throw error;
 }

 const skills: SkillSummary[] = [];
 for (const entry of entries) {
  if (!entry.isDirectory()) continue;
  const path = join(skillsDirectory, entry.name, 'SKILL.md');
  let text: string;
  try {
   text = await readFile(path, 'utf8');
  } catch (error) {
   if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
   throw error;
  }
  const metadata = parseSkillFrontMatter(text, path);
  skills.push({ ...metadata, path });
 }
 return skills.sort((left, right) => left.name.localeCompare(right.name));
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
 if (!resourcePath || isAbsolute(resourcePath) || pathFromSkill === '..' || pathFromSkill.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
  throw new Error('Skill resource must stay within the skill directory.');
 }

 const [realDirectory, realTarget] = await Promise.all([realpath(directory), realpath(target)]);
 const realRelative = relative(realDirectory, realTarget);
 if (realRelative === '..' || realRelative.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(realRelative)) {
  throw new Error('Skill resource must stay within the skill directory.');
 }
 return readFile(realTarget, 'utf8');
}

async function memoryFiles(workspace: string, relativeDirectory = 'memory'): Promise<Array<{ path: string; content: string }>> {
 const directory = join(workspace, relativeDirectory);
 let entries;
 try {
  entries = await readdir(directory, { withFileTypes: true });
 } catch (error) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
  throw error;
 }

 const files: Array<{ path: string; content: string }> = [];
 for (const entry of entries) {
  const path = join(relativeDirectory, entry.name);
  if (entry.isDirectory()) files.push(...await memoryFiles(workspace, path));
  else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
   files.push({ path, content: await readFile(join(workspace, path), 'utf8') });
  }
 }
 return files;
}

export async function readMemory(workspace: string): Promise<string> {
 const files = await memoryFiles(workspace);
 return files.map(({ path, content }) => `## ${path}\n${content}`).join('\n');
}

export async function searchMemory(workspace: string, query: string): Promise<MemoryMatch[]> {
 const needle = query.toLocaleLowerCase();
 const matches: MemoryMatch[] = [];
 for (const file of await memoryFiles(workspace)) {
  for (const line of file.content.split(/\r?\n/)) {
   if (line.toLocaleLowerCase().includes(needle)) matches.push({ path: file.path, line });
  }
 }
 return matches;
}

export async function saveMemory(workspace: string, content: string): Promise<void> {
 const path = join(workspace, 'memory', 'MEMORY.md');
 await mkdir(dirname(path), { recursive: true });
 await appendFile(path, `${content.trim()}\n\n`, 'utf8');
}
