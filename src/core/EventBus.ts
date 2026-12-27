export type GameState = 'DRIVING' | 'STOPPING' | 'EXPLORING' | 'DEPARTING';

export interface SurvivalSnapshot {
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  food: number;
  materials: number;
  dead: boolean;
}

export interface EventMap {
  'state:change': { from: GameState; to: GameState };
  'speed:change': { speed: number };
  'stats:change': SurvivalSnapshot;
  'player:swing': { lowStamina: boolean };
  'player:hit': { damage: number };
  'player:eat': { healedHp: number; restoredStamina: number };
  'player:died': void;
  'player:respawn': void;
  'zombie:hit': { position: { x: number; y: number; z: number } };
  'zombie:killed': {
    position: { x: number; y: number; z: number };
    foodDrop: number;
    materialsDrop: number;
  };
  'loot:pickup': {
    kind: 'food' | 'materials' | 'both';
    food: number;
    materials: number;
  };
  'train:valve': { side: 'L' | 'R' };
  'prompt:change': { text: string | null };
  'audio:mute': { muted: boolean };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private listeners = new Map<keyof EventMap, Set<Handler<unknown>>>();

  on<K extends keyof EventMap>(event: K, handler: Handler<EventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as Handler<unknown>);
    return () => this.off(event, handler);
  }

  off<K extends keyof EventMap>(event: K, handler: Handler<EventMap[K]>): void {
    this.listeners.get(event)?.delete(handler as Handler<unknown>);
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      (handler as Handler<EventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
