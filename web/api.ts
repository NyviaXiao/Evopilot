export async function apiRequest<T>(token: string, url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('authorization', `Bearer ${token}`);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(`/api${url}`, { ...init, headers });
  if (!response.ok) {
    const body = await response.json() as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

export async function apiText(token: string, url: string): Promise<string> {
  const response = await fetch(`/api${url}`, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const body = await response.json() as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status}).`);
  }
  return response.text();
}

export async function apiBlob(token: string, url: string): Promise<Blob> {
  const response = await fetch(`/api${url}`, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) {
    const body = await response.json() as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status}).`);
  }
  return response.blob();
}

export async function streamChat(
  token: string,
  sessionId: string,
  message: string,
  onEvent: (event: Record<string, unknown>) => void
): Promise<void> {
  const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/chat`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message })
  });
  if (!response.ok) {
    const body = await response.json() as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status}).`);
  }
  if (!response.body) throw new Error('The server did not provide an event stream.');
  await consumeEventStream(response, onEvent);
}

export async function streamProjectEvents(
  token: string,
  projectId: string,
  signal: AbortSignal,
  onEvent: (event: Record<string, unknown>) => void,
  lastEventId = 0
): Promise<void> {
  let cursor=lastEventId,backoff=500;
  while(!signal.aborted){
    try{
      const headers=new Headers({authorization:`Bearer ${token}`});if(cursor)headers.set('last-event-id',String(cursor));
      const response=await fetch(`/api/projects/${encodeURIComponent(projectId)}/events`,{headers,signal});
      if(response.status<500&&!response.ok){const body=await response.json() as {error?:string};throw new Error(body.error??`Request failed (${response.status})`);}
      if(response.ok){if(!response.body)throw new Error('The server did not provide an event stream.');backoff=500;await consumeEventStream(response,event=>{if(typeof event.id==='number')cursor=Math.max(cursor,event.id);onEvent(event);});}
    }catch(error){if(signal.aborted)return;if(!(error instanceof TypeError))throw error;}
    if(signal.aborted)return;
    await new Promise<void>(resolve=>{const abort=()=>{clearTimeout(timer);resolve();};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},backoff);signal.addEventListener('abort',abort,{once:true});});
    backoff=Math.min(backoff*2,5000);
  }
}

async function consumeEventStream(response: Response, onEvent: (event: Record<string, unknown>) => void) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  while (true) {
    const { value, done } = await reader.read();
    pending += decoder.decode(value, { stream: !done }).replaceAll('\r\n', '\n');
    let boundary = pending.indexOf('\n\n');
    while (boundary >= 0) {
      const frame = pending.slice(0, boundary);
      pending = pending.slice(boundary + 2);
      const eventName = frame.split('\n').find(line => line.startsWith('event:'))?.slice(6).trim();
      const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
      if (data) {
        const parsed = JSON.parse(data) as Record<string, unknown>;
        if (eventName === 'error') throw new Error(String(parsed.message ?? 'Agent run failed.'));
        onEvent({ event: eventName, ...parsed });
      }
      boundary = pending.indexOf('\n\n');
    }
    if (done) break;
  }
}
