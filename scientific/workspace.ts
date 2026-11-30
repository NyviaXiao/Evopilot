import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

export function createProjectWorkspace(workspaceRoot: string, projectId: string) {
  const root = path.resolve(workspaceRoot);
  const workspace = path.join(root, projectId);
  mkdirSync(workspace, { recursive: true });
  return realpathSync(workspace);
}

export function resolveWorkspacePath(workspacePath: string, requestedPath: string) {
  const root = realpathSync(workspacePath);
  const candidate = path.resolve(root, requestedPath);
  assertInside(root, candidate);

  let ancestor = candidate;
  const remaining: string[] = [];
  while (!existsSync(ancestor)) {
    if (lstatSync(ancestor, { throwIfNoEntry: false })) break;
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw new Error(`Path is outside workspace: ${requestedPath}`);
    remaining.unshift(path.basename(ancestor));
    ancestor = parent;
  }

  const resolved = path.resolve(realpathSync(ancestor), ...remaining);
  assertInside(root, resolved);
  return resolved;
}

function assertInside(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Path is outside workspace: ${candidate}`);
  }
}
