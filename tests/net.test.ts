import { describe, expect, test } from "vitest";
import { createGame } from "../src/game/state";
import { Session, type SessionEvents } from "../src/net/session";
import { LoopbackHub } from "../src/net/transport";

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

function events(errors: string[] = []): SessionEvents {
  return { update: () => {}, error: (m) => errors.push(m), status: () => {} };
}

function setup() {
  const hub = new LoopbackHub();
  let st = createGame("wolf-ember-42", "host-secret");
  const host = new Session("host", st, { playerId: "P-host", name: "Bryn", cls: "fighter" }, events());
  host.attach(hub.join("a-host"));
  host.dispatch({ type: "join", actor: "", playerId: "P-host", name: "Bryn", cls: "fighter" });
  st = host.state!;
  const gErr: string[] = [];
  const guest = new Session("guest", null, { playerId: "P-guest", name: "Wren", cls: "rogue" }, events(gErr));
  guest.attach(hub.join("b-guest"));
  return { hub, host, guest, gErr };
}

describe("host-authoritative session", () => {
  test("guest joins, gets a character and the seed-only world", async () => {
    const { host, guest } = setup();
    await flush();
    expect(host.state!.party.map((c) => c.name)).toEqual(["Bryn", "Wren"]);
    expect(guest.state!.seed).toBe("wolf-ember-42");
    expect(guest.state!.rngSecret).toBe(""); // dice secret never leaves the host
  });

  test("guest intents are applied by the host and mirrored", async () => {
    const { host, guest } = setup();
    await flush();
    const wren = guest.mine()[0];
    guest.dispatch({ type: "enter", actor: wren });
    await flush();
    expect(host.state!.inside?.room).toBe("square");
    expect(guest.state!.inside?.room).toBe("square");
    expect(guest.state!.tick).toBe(host.state!.tick);
  });

  test("guest cannot act for someone else's character", async () => {
    const { host, guest, gErr } = setup();
    await flush();
    const bryn = host.mine()[0];
    guest.dispatch({ type: "enter", actor: bryn });
    await flush();
    expect(host.state!.inside).toBeNull();
    expect(gErr.join()).toMatch(/own character/);
  });

  test("rejoining player gets their sheet back by id", async () => {
    const { hub, host, guest } = setup();
    await flush();
    guest.leave();
    await flush();
    const again = new Session("guest", null, { playerId: "P-guest", name: "Other", cls: "wizard" }, events());
    again.attach(hub.join("c-guest"));
    await flush();
    expect(host.state!.party).toHaveLength(2);
    expect(again.mine()).toEqual([host.state!.party[1].id]);
  });

  test("host drop: lowest remaining peer takes over from the snapshot", async () => {
    const { hub, host, guest } = setup();
    const g2 = new Session("guest", null, { playerId: "P-3", name: "Orin", cls: "cleric" }, events());
    g2.attach(hub.join("c-guest"));
    await flush();
    const tick = host.state!.tick;
    host.leave();
    await flush();
    expect(guest.role).toBe("host");
    expect(g2.role).toBe("guest");
    expect(guest.state!.tick).toBe(tick);
    g2.dispatch({ type: "look", actor: g2.mine()[0] });
    await flush();
    expect(guest.state!.party).toHaveLength(3);
  });
});
