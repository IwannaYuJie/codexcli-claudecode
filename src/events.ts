import type { EventPayloadMap } from "./types.ts";

type Listener<K extends keyof EventPayloadMap> = (payload: EventPayloadMap[K]) => void;

export class SessionEventBus {
  private listeners = new Map<string, Set<Listener<keyof EventPayloadMap>>>();

  emit<K extends keyof EventPayloadMap>(sessionId: string, event: K, payload: EventPayloadMap[K]): void {
    const bucket = this.listeners.get(sessionId);
    if (!bucket) {
      return;
    }
    for (const listener of bucket) {
      listener({ ...payload, event } as EventPayloadMap[K]);
    }
  }

  subscribe(sessionId: string, listener: Listener<keyof EventPayloadMap>): () => void {
    const bucket = this.listeners.get(sessionId) ?? new Set<Listener<keyof EventPayloadMap>>();
    bucket.add(listener);
    this.listeners.set(sessionId, bucket);
    return () => {
      const existing = this.listeners.get(sessionId);
      if (!existing) {
        return;
      }
      existing.delete(listener);
      if (existing.size === 0) {
        this.listeners.delete(sessionId);
      }
    };
  }
}
