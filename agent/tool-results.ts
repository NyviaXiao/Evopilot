import { createHash } from 'node:crypto';
import { mkdir, open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const TOOL_RESULT_INLINE_CHARS = 24_000;
export const TOOL_RESULT_PREVIEW_CHARS = 3_000;
export const TOOL_RESULT_PAGE_BYTES = 64 * 1024;

export interface ToolResultPage {
  resourceRef: string;
  offset: number;
  nextOffset?: number;
  eof: boolean;
  content: string;
}

export async function offloadToolOutput(dataDir: string, conversationId: string, text: string): Promise<{ id: string; bytes: number }> {
  const id = createHash('sha256').update(text).digest('hex');
  const directory = join(dataDir, 'tool-results', conversationId);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${id}.txt`), text);
  return { id, bytes: Buffer.byteLength(text, 'utf8') };
}

export async function readToolOutput(dataDir: string, conversationId: string, id: string, offset = 0, length = TOOL_RESULT_PAGE_BYTES): Promise<ToolResultPage> {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Invalid tool result reference.');
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > TOOL_RESULT_PAGE_BYTES) {
    throw new Error(`Tool result byte range must use a non-negative offset and length between 1 and ${TOOL_RESULT_PAGE_BYTES}.`);
  }
  const handle = await open(join(dataDir, 'tool-results', conversationId, `${id}.txt`), 'r');
  try {
    const { size } = await handle.stat();
    if (offset > size) throw new Error('Tool result byte offset exceeds the resource length.');
    const byte = async (position: number): Promise<number> => {
      const value = Buffer.alloc(1);
      const { bytesRead } = await handle.read(value, 0, 1, position);
      if (bytesRead !== 1) throw new Error('Tool result changed while it was being read.');
      return value[0]!;
    };
    if (offset < size && (await byte(offset) & 0xc0) === 0x80) throw new Error('Tool result byte offset must start at a UTF-8 character boundary.');
    let end = Math.min(offset + length, size);
    while (end < size && (await byte(end) & 0xc0) === 0x80) end++;
    const count = end - offset;
    const buffer = Buffer.alloc(count);
    const { bytesRead } = await handle.read(buffer, 0, count, offset);
    const nextOffset = offset + bytesRead;
    return {
      resourceRef: `tool-result://${conversationId}/${id}`,
      offset,
      ...(nextOffset < size ? { nextOffset } : {}),
      eof: nextOffset >= size,
      content: buffer.subarray(0, bytesRead).toString('utf8'),
    };
  } finally {
    await handle.close();
  }
}

export function toolOutputText(output: unknown): string {
  if (typeof output === 'string') return output;
  return JSON.stringify(output, null, 2);
}

export function toolOutputReferenceText(id: string, conversationId: string, bytes: number, preview: string): string {
  return `Complete tool output preserved (${bytes} UTF-8 bytes) at tool-result://${conversationId}/${id}. Read it with read_tool_result({ id: "${id}", offset: 0 }); continue with each returned nextOffset until eof.\n\nPreview:\n${preview}`;
}

export function toolOutputPrunedReferenceText(id: string, conversationId: string, path: string): string {
  const ref = `tool-result://${conversationId}/${id}`;
  return `Older read of ${path} was superseded by a later read after the file changed. Full output remains at ${ref}; use read_resource({ ref: "${ref}", offset: 0 }) to retrieve it.`;
}
