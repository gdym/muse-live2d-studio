export const PRESENCE_TTL_MS = 45_000;
const SESSION_ID = /^[a-zA-Z0-9-]{8,64}$/;

export function touchPresence(sessions: Map<string, number>, id: string, now: number): number {
  for (const [key, seen] of sessions) {
    if (now - seen > PRESENCE_TTL_MS) sessions.delete(key);
  }
  if (SESSION_ID.test(id)) sessions.set(id, now);
  return sessions.size;
}
