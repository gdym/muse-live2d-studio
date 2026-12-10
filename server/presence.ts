import { touchPresence } from './presenceCore';

interface PresenceStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

interface PresenceState {
  storage: PresenceStorage;
}

interface PresenceNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface PresenceEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  PRESENCE: PresenceNamespace;
}

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export class PresenceRoom {
  constructor(private readonly state: PresenceState) {}

  async fetch(request: Request): Promise<Response> {
    const stored = (await this.state.storage.get<Record<string, number>>('sessions')) ?? {};
    const sessions = new Map(Object.entries(stored));
    let id = '';
    if (request.method === 'POST') {
      const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
      if (body && typeof body.id === 'string') id = body.id;
    }
    const count = touchPresence(sessions, id, Date.now());
    await this.state.storage.put('sessions', Object.fromEntries(sessions));
    return Response.json({ count }, { headers: JSON_HEADERS });
  }
}

export default {
  async fetch(request: Request, env: PresenceEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/presence') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return new Response(null, { status: 405, headers: JSON_HEADERS });
      }
      const room = env.PRESENCE.get(env.PRESENCE.idFromName('studio'));
      return room.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
