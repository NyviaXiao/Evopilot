import { createHash } from 'node:crypto';
import type { Message, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai';
import { offloadToolOutput, toolOutputPrunedReferenceText } from './tool-results.ts';
import { estimateTokens } from './context.ts';

type CallRecord = { call: ToolCall; assistantIndex: number };
type ReadResult = { call: ToolCall; result: ToolResultMessage; assistantIndex: number; resultIndex: number; path: string; key: string; text: string };
type WriteResult = { path: string; assistantIndex: number; resultIndex: number };

function textOutput(message: ToolResultMessage): string | undefined {
  if (message.isError || message.content.some((block) => block.type !== 'text')) return undefined;
  return message.content.flatMap((block) => block.type === 'text' ? [block.text] : []).join('');
}

function pathFromCall(call: ToolCall): string | undefined {
  return typeof call.arguments.path === 'string' ? call.arguments.path : undefined;
}

function readKey(call: ToolCall): string | undefined {
  const path = pathFromCall(call);
  if (!path) return undefined;
  return JSON.stringify({ path, offset: call.arguments.offset ?? 1, limit: call.arguments.limit ?? null });
}

function isProtectedPath(path: string): boolean {
  const parts = path.replace(/\\/g, '/').split('/').map((part) => part.toLowerCase());
  return parts.includes('skills') || parts.includes('agents.md') || parts.includes('claude.md');
}

function collectReadsAndWrites(messages: readonly Message[]): { reads: ReadResult[]; writes: WriteResult[] } {
  const calls = new Map<string, CallRecord>();
  const reads: ReadResult[] = [];
  const writes: WriteResult[] = [];
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role === 'assistant') {
      for (const item of message.content) if (item.type === 'toolCall') calls.set(item.id, { call: item, assistantIndex: index });
      continue;
    }
    if (message.role !== 'toolResult') continue;
    const record = calls.get(message.toolCallId);
    if (!record) continue;
    const path = pathFromCall(record.call);
    if (!path || message.isError) continue;
    if (message.toolName === 'read') {
      const text = textOutput(message);
      const key = readKey(record.call);
      if (text !== undefined && key !== undefined && !isProtectedPath(path)) {
        reads.push({ call: record.call, result: message, assistantIndex: record.assistantIndex, resultIndex: index, path, key, text });
      }
    } else if (message.toolName === 'write' || message.toolName === 'edit') {
      writes.push({ path, assistantIndex: record.assistantIndex, resultIndex: index });
    }
  }
  return { reads, writes };
}

export interface PrunedToolResult {
  path: string;
  resourceRef: string;
  resultIndex: number;
}

/** Replaces only provably superseded successful file reads in the next request projection; transcript entries stay untouched. */
export async function pruneSupersededReadResults(
  messages: readonly Message[],
  input: { dataDir: string; conversationId: string },
): Promise<{ messages: readonly Message[]; pruned: PrunedToolResult[] }> {
  const { reads, writes } = collectReadsAndWrites(messages);
  const changes = new Map<number, ToolResultMessage>();
  const pruned: PrunedToolResult[] = [];
  for (const old of reads) {
    const latest = reads.filter((candidate) => candidate.key === old.key && candidate.resultIndex > old.resultIndex).at(-1);
    if (!latest) continue;
    const changedBetween = writes.some((write) => write.path === old.path && write.assistantIndex > old.assistantIndex && write.assistantIndex < latest.assistantIndex);
    const changedAfterLatest = writes.some((write) => write.path === old.path && write.assistantIndex > latest.assistantIndex);
    if (!changedBetween || changedAfterLatest) continue;
    const id = createHash('sha256').update(old.text).digest('hex');
    const replacement = toolOutputPrunedReferenceText(id, input.conversationId, old.path);
    if (estimateTokens(old.text) <= estimateTokens(replacement)) continue;
    const archived = await offloadToolOutput(input.dataDir, input.conversationId, old.text);
    if (archived.id !== id) throw new Error('Tool output archive hash changed during pruning.');
    const ref = `tool-result://${input.conversationId}/${id}`;
    changes.set(old.resultIndex, { ...old.result, content: [{ type: 'text', text: replacement }] });
    pruned.push({ path: old.path, resourceRef: ref, resultIndex: old.resultIndex });
  }
  if (changes.size === 0) return { messages, pruned };
  return { messages: messages.map((message, index) => changes.get(index) ?? message), pruned };
}
