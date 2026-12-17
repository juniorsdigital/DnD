import { reduce } from "../game/reducer";
import { publicState, type Action, type GameState, type LogEntry } from "../game/state";
import type { ClassId } from "../rules/character";
import type { NetMsg, Transport } from "./transport";

// Host-authoritative session.
//  - local: no network; this client is the host.
//  - host:  owns the canonical state and the dice secret. Guests send intents;
//           the host validates, reduces (rolling all dice) and broadcasts the result.
//  - guest: never rolls; renders whatever the host sends. Keeps the last snapshot
//           so it can take over if the host drops.

export type Role = "local" | "host" | "guest";

export interface Profile { playerId: string; name: string; cls: ClassId }

export interface SessionEvents {
  update(state: GameState, events: LogEntry[]): void;
  error(msg: string): void;
  status(text: string): void;
}

const newSecret = () => {
  const a = new Uint32Array(4);
  crypto.getRandomValues(a);
  return [...a].map((n) => n.toString(36)).join("");
};

export class Session {
  role: Role;
  state: GameState | null;
  private transport: Transport | null = null;
  private hostPeer: string | null = null;
  private epoch = 0;
  private seq = 0;
  private peerPlayer = new Map<string, string>();
  private knownPeers = new Set<string>();

  constructor(role: Role, state: GameState | null, private profile: Profile, private ev: SessionEvents) {
    this.role = role;
    this.state = state;
  }

  attach(t: Transport) {
    this.transport = t;
    t.onMessage((m, from) => this.onMessage(m, from));
    t.onPeerJoin((id) => {
      this.knownPeers.add(id);
      if (this.role === "host") t.send({ t: "host", epoch: this.epoch }, id);
      this.ev.status(this.statusText());
    });
    t.onPeerLeave((id) => {
      this.knownPeers.delete(id);
      const player = this.peerPlayer.get(id);
      this.peerPlayer.delete(id);
      if (this.role === "host" && player) {
        const names = this.state?.party.filter((c) => c.ownerId === player).map((c) => c.name).join(", ");
        if (names) this.ev.status(`${names} disconnected (their character stays in the save).`);
      }
      if (this.role === "guest" && id === this.hostPeer) this.hostLost();
      this.ev.status(this.statusText());
    });
  }

  statusText(): string {
    const n = this.knownPeers.size;
    if (this.role === "local") return "Solo (offline)";
    if (this.role === "host") return `Hosting · ${n} peer${n === 1 ? "" : "s"} connected`;
    return this.hostPeer ? `Guest · connected to host` : "Guest · looking for host…";
  }

  /** Submit an action. Host/local apply it; guests forward it as an intent. */
  dispatch(action: Action) {
    if (this.role === "guest") {
      if (!this.hostPeer) return this.ev.error("Not connected to a host yet.");
      this.transport!.send({ t: "intent", action }, this.hostPeer);
      return;
    }
    this.applyAsHost(action, null);
  }

  /** Characters this client controls. */
  mine(): string[] {
    return this.state?.party.filter((c) => c.ownerId === this.profile.playerId).map((c) => c.id) ?? [];
  }

  private applyAsHost(action: Action, fromPeer: string | null) {
    if (!this.state) return;
    const r = reduce(this.state, action);
    if (r.error) {
      if (fromPeer) this.transport?.send({ t: "error", msg: r.error }, fromPeer);
      else this.ev.error(r.error);
      return;
    }
    this.state = r.state;
    this.broadcast(r.events);
    this.ev.update(this.state, r.events);
  }

  private broadcast(events: LogEntry[]) {
    if (!this.transport || !this.state) return;
    this.seq++;
    this.transport.send({ t: "state", state: { ...publicState(this.state), log: [] }, events, seq: this.seq });
  }

  private onMessage(m: NetMsg, from: string) {
    if (this.role === "host") return this.hostHandle(m, from);
    this.guestHandle(m, from);
  }

  private hostHandle(m: NetMsg, from: string) {
    if (!this.state) return;
    if (m.t === "hello") {
      this.peerPlayer.set(from, m.playerId);
      const has = this.state.party.some((c) => c.ownerId === m.playerId);
      if (!has) {
        // New player: create their character (host validates via the reducer).
        const r = reduce(this.state, { type: "join", actor: "", playerId: m.playerId, name: m.name, cls: m.cls });
        if (r.error) return this.transport!.send({ t: "error", msg: r.error }, from);
        this.state = r.state;
        this.ev.update(this.state, r.events);
        this.broadcast(r.events);
      }
      // Returning player: their sheet is found by playerId in the canonical save.
      this.transport!.send({ t: "welcome", state: { ...publicState(this.state), log: this.state.log.slice(-60) } }, from);
      return;
    }
    if (m.t === "intent") {
      const player = this.peerPlayer.get(from);
      const actor = this.state.party.find((c) => c.id === m.action.actor);
      if (!player || m.action.type === "join" || !actor || actor.ownerId !== player) {
        return this.transport!.send({ t: "error", msg: "You can only act for your own character." }, from);
      }
      this.applyAsHost(m.action, from);
      return;
    }
    if (m.t === "host" && from !== this.transport!.selfId) {
      // Two hosts in one room: lower peer id wins, the other steps down.
      if (from < this.transport!.selfId) {
        this.role = "guest";
        this.hostPeer = from;
        this.ev.status("Another host is in this room; joining as a guest.");
        this.sendHello();
      }
    }
  }

  private guestHandle(m: NetMsg, from: string) {
    switch (m.t) {
      case "host":
        if (m.epoch >= this.epoch) {
          this.epoch = m.epoch;
          this.hostPeer = from;
          this.sendHello();
          this.ev.status(this.statusText());
        }
        return;
      case "welcome":
        if (from !== this.hostPeer) return;
        this.state = m.state;
        this.ev.update(this.state, []);
        return;
      case "state":
        if (from !== this.hostPeer || !this.state) return;
        this.state = { ...m.state, log: this.state.log.concat(m.events).slice(-300) };
        this.ev.update(this.state, m.events);
        return;
      case "error":
        if (from === this.hostPeer) this.ev.error(m.msg);
        return;
    }
  }

  private sendHello() {
    if (!this.hostPeer) return;
    this.transport!.send({ t: "hello", ...this.profile }, this.hostPeer);
  }

  /** Host vanished: the lowest remaining peer id takes over from the last snapshot. */
  private hostLost() {
    this.hostPeer = null;
    if (!this.state) return this.ev.status("Host left before the game started.");
    const self = this.transport!.selfId;
    const candidates = [self, ...this.knownPeers].sort();
    if (candidates[0] === self) {
      this.role = "host";
      this.epoch++;
      // The old dice secret left with the host; future rolls use a fresh one.
      this.state = { ...this.state, rngSecret: newSecret(), rngCounter: 0 };
      this.peerPlayer.clear();
      this.transport!.send({ t: "host", epoch: this.epoch });
      this.ev.status("The host left. You are now hosting from the last snapshot.");
      this.ev.update(this.state, []);
    } else {
      this.ev.status("The host left. Waiting for a new host…");
    }
  }

  /** Host/local: swap in a loaded save and resync every guest. */
  replaceState(st: GameState) {
    if (this.role === "guest") return;
    this.state = st;
    this.transport?.send({ t: "welcome", state: { ...publicState(st), log: st.log.slice(-60) } });
  }

  setProfile(p: Profile) {
    this.profile = p;
  }

  leave() {
    this.transport?.leave();
    this.transport = null;
  }
}

export { newSecret };
