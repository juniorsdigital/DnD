import type { Action, GameState, LogEntry } from "../game/state";
import type { ClassId } from "../rules/character";

export type NetMsg =
  | { t: "host"; epoch: number }
  | { t: "hello"; playerId: string; name: string; cls: ClassId }
  | { t: "welcome"; state: GameState }
  | { t: "intent"; action: Action }
  | { t: "state"; state: GameState; events: LogEntry[]; seq: number }
  | { t: "error"; msg: string };

export interface Transport {
  readonly selfId: string;
  peers(): string[];
  send(msg: NetMsg, to?: string): void;
  onMessage(cb: (msg: NetMsg, from: string) => void): void;
  onPeerJoin(cb: (peerId: string) => void): void;
  onPeerLeave(cb: (peerId: string) => void): void;
  leave(): void;
}

/** In-memory transport for tests: every LoopbackTransport on one hub sees the others. */
export class LoopbackHub {
  nodes = new Map<string, LoopbackTransport>();
  join(id: string): LoopbackTransport {
    const t = new LoopbackTransport(this, id);
    const others = [...this.nodes.values()];
    this.nodes.set(id, t);
    // Async like a real network, so callers can attach handlers first.
    queueMicrotask(() => others.forEach((o) => o.joinCbs.forEach((cb) => cb(id))));
    return t;
  }
}

export class LoopbackTransport implements Transport {
  msgCbs: ((m: NetMsg, from: string) => void)[] = [];
  joinCbs: ((id: string) => void)[] = [];
  leaveCbs: ((id: string) => void)[] = [];
  constructor(private hub: LoopbackHub, readonly selfId: string) {}
  peers() {
    return [...this.hub.nodes.keys()].filter((k) => k !== this.selfId);
  }
  send(msg: NetMsg, to?: string) {
    const copy = JSON.parse(JSON.stringify(msg)) as NetMsg;
    for (const [id, node] of this.hub.nodes) {
      if (id === this.selfId || (to && id !== to)) continue;
      queueMicrotask(() => node.msgCbs.forEach((cb) => cb(copy, this.selfId)));
    }
  }
  onMessage(cb: (m: NetMsg, from: string) => void) {
    this.msgCbs.push(cb);
  }
  onPeerJoin(cb: (id: string) => void) {
    this.joinCbs.push(cb);
    for (const id of this.peers()) cb(id);
  }
  onPeerLeave(cb: (id: string) => void) {
    this.leaveCbs.push(cb);
  }
  leave() {
    this.hub.nodes.delete(this.selfId);
    for (const node of this.hub.nodes.values()) queueMicrotask(() => node.leaveCbs.forEach((cb) => cb(this.selfId)));
  }
}
