import { accessSync, constants, existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

export function createProjectWorkspace(workspaceRoot: string, projectId: string) {
  const root = path.resolve(workspaceRoot);
  const workspace = path.join(root, projectId);
  mkdirSync(workspace, { recursive: true });
  return realpathSync(workspace);
}

export function resolveWorkspacePath(workspacePath: string, requestedPath: string) {
  return resolvePathWithinRoot(realpathSync(workspacePath), requestedPath);
}

export function resolveExecutionInputPath(workspacePath: string, requestedPath: string, sharedReadOnlyRoots: readonly string[] = [], requireOsReadonly = true) {
  const workspace = realpathSync(workspacePath);
  if (!path.isAbsolute(requestedPath)) return resolvePathWithinRoot(workspace, requestedPath);
  try {
    return resolvePathWithinRoot(workspace, requestedPath);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.startsWith('Path is outside workspace:')) throw error;
  }
  for (const configuredRoot of sharedReadOnlyRoots) {
    const root = realpathSync(configuredRoot);
    try {
      const resolved = resolvePathWithinRoot(root, requestedPath);
      if(requireOsReadonly)assertReadOnlyFile(resolved);
      return resolved;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Path is outside workspace:')) throw error;
    }
  }
  throw new Error(`Input path is outside the project workspace and configured read-only roots: ${requestedPath}`);
}

export function assertReadOnlyFile(filePath: string) {
  try {
    accessSync(filePath, constants.W_OK);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EACCES' || (error as NodeJS.ErrnoException).code === 'EPERM') return;
    throw error;
  }
  throw new Error(`Shared input is writable by the EvoPilot execution account: ${filePath}`);
}

function resolvePathWithinRoot(root: string, requestedPath: string) {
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
