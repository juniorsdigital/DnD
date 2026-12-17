import { joinRoom } from "trystero";
import type { NetMsg, Transport } from "./transport";

// Trystero: serverless WebRTC. Peers find each other through public Nostr relays
// (signaling only); game data then flows peer-to-peer over data channels.

export interface NetConfig {
  room: string;
  password?: string;
  /** Optional TURN servers for players behind strict NATs. */
  turn?: { urls: string; username?: string; credential?: string }[];
}

const APP_ID = "dnd-seedworld-v1";

export async function connectTrystero(cfg: NetConfig): Promise<Transport> {
  const room = joinRoom(
    { appId: APP_ID, password: cfg.password || undefined, turnConfig: cfg.turn?.length ? cfg.turn : undefined },
    cfg.room,
  );
  const action = room.makeAction<never>("msg");
  const self = await room.getSelf();
  const peers = new Set<string>();
  const joinCbs: ((id: string) => void)[] = [];
  const leaveCbs: ((id: string) => void)[] = [];
  room.onPeerJoin(({ peerId }) => {
    peers.add(peerId);
    joinCbs.forEach((cb) => cb(peerId));
  });
  room.onPeerLeave(({ peerId }) => {
    peers.delete(peerId);
    leaveCbs.forEach((cb) => cb(peerId));
  });
  room.onError((e) => console.warn("[net]", e.code, e.message));
  return {
    selfId: self.peerId,
    peers: () => [...peers],
    send: (msg, to) => {
      void action.send(msg as never, to ? { target: to } : undefined).catch((e) => console.warn("[net] send failed", e));
    },
    onMessage: (cb) => {
      action.onMessage((data, ctx) => cb(data as unknown as NetMsg, ctx.peerId));
    },
    onPeerJoin: (cb) => {
      joinCbs.push(cb);
      peers.forEach((p) => cb(p));
    },
    onPeerLeave: (cb) => {
      leaveCbs.push(cb);
    },
    leave: () => void room.leave(),
  };
}
