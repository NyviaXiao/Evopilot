import { defineDoc, type Harness, type ConversationId } from '@earendil-works/pi-durable';
import type { Context } from '@earendil-works/chord/context';
import type { ConversationBinding } from './harness-policy.ts';

export const SessionBindingDoc = defineDoc<{binding: ConversationBinding | null}>({
 kind: 'evopilot.session-binding', version: 1, scope: 'conversation',
 history: 'latest', fork: 'current', initial: () => ({binding: null}), checkpointWhen: () => true,
});

export async function readSessionBinding(harness: Harness, conversationId: ConversationId, context: Context): Promise<ConversationBinding> {
 const document=await harness.snapshot(SessionBindingDoc,conversationId,context);
 if(!document?.binding)throw new Error(`No persisted EvoPilot session binding for conversation ${conversationId}`);
 return document.binding;
}

export async function writeSessionBinding(harness: Harness, conversationId: ConversationId, binding: ConversationBinding, context: Context): Promise<void> {
 await harness.commit(async tx=>{(await tx.doc(SessionBindingDoc,conversationId)).binding=binding;},context);
}
