import { combineAdv, d20, fmtD20, roll, type Advantage } from "../core/dice";
import { rngFor, type Rng } from "../core/rng";
import {
  CLASSES, armorClass, attackBonus, gainXp, makeCharacter, mod, profBonus, skillBonus, spellMod,
  type Character, type Skill,
} from "../rules/character";
import { encounterGroup, getChunk, getPoi, weatherAt, type Poi, type Room } from "../world/gen";
import { BIOMES, DUNGEON_MONSTERS, MONSTERS } from "../world/tables";
import {
  DIR_VEC, clockText, dayOf, isNight, reveal,
  type Action, type Combat, type Delta, type Enemy, type GameState, type LogEntry, type LogKind,
} from "./state";

// Pure reducer: reduce(state, action) -> new state. Never mutates its input.
// All dice come from a stream derived from (rngSecret, rngCounter); the counter
// is stored in the save, so reloading cannot re-roll a result.

export interface Result { state: GameState; events: LogEntry[]; error?: string }

class GameError extends Error {}
function fail(msg: string): never {
  throw new GameError(msg);
}

const MAX_LOG = 300;
const MAX_PARTY = 6;
const COMBAT_ACTIONS = new Set(["attack", "cast", "use", "dodge", "flee", "secondwind", "look"]);

interface Ctx {
  s: GameState;
  events: LogEntry[];
  rng(): Rng;
  log(kind: LogKind, text: string): void;
}

export function reduce(prev: GameState, action: Action): Result {
  const s: GameState = structuredClone(prev);
  const events: LogEntry[] = [];
  let stream: Rng | null = null;
  const ctx: Ctx = {
    s,
    events,
    rng: () => {
      if (!stream) {
        stream = rngFor(s.rngSecret, "play", s.rngCounter);
        s.rngCounter++;
      }
      return stream;
    },
    log: (kind, text) => events.push({ tick: s.tick, kind, text }),
  };
  try {
    apply(ctx, action);
  } catch (e) {
    if (e instanceof GameError) return { state: prev, events: [], error: e.message };
    throw e;
  }
  s.log = s.log.concat(events).slice(-MAX_LOG);
  return { state: s, events };
}

// ---------------------------------------------------------------- helpers

function actorOf(s: GameState, id: string): Character {
  return s.party.find((c) => c.id === id) ?? fail("You are not in the party.");
}

export function findMember(s: GameState, ref: string, fallback: Character): Character {
  if (!ref) return fallback;
  const r = ref.toLowerCase();
  return s.party.find((c) => c.id === ref || c.name.toLowerCase().startsWith(r)) ?? fail(`No party member named "${ref}".`);
}

function delta(s: GameState, chunk: string): Delta {
  return (s.deltas[chunk] ??= {});
}
function setDelta(s: GameState, chunk: string, entity: string, patch: Record<string, unknown>) {
  const d = delta(s, chunk);
  d[entity] = { ...(d[entity] ?? {}), ...patch };
}
const flag = (s: GameState, chunk: string, entity: string, key: string) => Boolean(s.deltas[chunk]?.[entity]?.[key]);

const here = (s: GameState) => getChunk(s.seed, s.position.x, s.position.y, s.genVersion);
const herePoi = (s: GameState): Poi => getPoi(s.seed, s.position.x, s.position.y, s.genVersion) ?? fail("There is nothing to enter here.");
function room(s: GameState): Room {
  if (!s.inside) fail("You are not inside anywhere.");
  return herePoi(s).rooms[s.inside!.room];
}
const mobAlive = (s: GameState, r: Room) => Boolean(r.mob) && !flag(s, here(s).key, `${r.id}.mob`, "dead");
const exitVisible = (s: GameState, e: Room["exits"][number]) => !e.secretDc || flag(s, here(s).key, e.edge, "found");
const conscious = (s: GameState) => s.party.filter((c) => c.hp > 0);

function addItem(ctx: Ctx, item: string) {
  const { stash } = ctx.s;
  if (item === "Potion of Healing") stash.potions++;
  else if (item === "Rations") stash.rations += 3;
  else stash.items.push(item);
}

function advanceTime(ctx: Ctx, minutes: number) {
  const s = ctx.s;
  const before = dayOf(s.tick);
  s.tick += minutes;
  for (let d = before; d < dayOf(s.tick); d++) {
    const eaters = conscious(s);
    if (s.stash.rations >= eaters.length) {
      s.stash.rations -= eaters.length;
      ctx.log("sys", `A new day. The party eats ${eaters.length} ration(s); ${s.stash.rations} left.`);
    } else {
      s.stash.rations = 0;
      for (const c of eaters) {
        const dmg = roll(ctx.rng(), "1d4").total;
        c.hp = Math.max(1, c.hp - dmg);
      }
      ctx.log("sys", "A new day, but there is not enough food. Hunger gnaws at everyone (−1d4 HP each).");
    }
  }
}

function check(ctx: Ctx, c: Character, skill: Skill, dc: number, mode: Advantage = "none"): boolean {
  const bonus = skillBonus(c, skill);
  const r = d20(ctx.rng(), bonus, mode);
  const ok = r.total >= dc;
  ctx.log("roll", `${c.name} ${skill} check: ${fmtD20(r, bonus)} vs DC ${dc} — ${ok ? "success" : "failure"}.`);
  return ok;
}

// ---------------------------------------------------------------- describe

function describeHere(ctx: Ctx) {
  const s = ctx.s;
  if (s.inside) return describeRoom(ctx);
  const c = here(s);
  const weather = weatherAt(s.seed, c.x, c.y, dayOf(s.tick));
  let text = `${BIOMES[c.biome].name} (${c.x},${c.y}). ${c.lead} You notice ${c.feature}. Overhead: ${weather}. ${c.mood}`;
  if (c.poi) text += ` Here stands ${c.poi.kind === "town" ? "the town of " : ""}${c.poi.name}. ('enter')`;
  ctx.log("narr", text);
}

function describeRoom(ctx: Ctx) {
  const s = ctx.s;
  const poi = herePoi(s);
  const r = room(s);
  const k = here(s).key;
  const parts = [`[${poi.name} — ${r.name}] ${r.desc}`];
  if (mobAlive(s, r)) parts.push("Enemies lurk here!");
  else if (r.mob) parts.push("Bodies of the fallen lie here.");
  if (r.chest && !flag(s, k, `${r.id}.chest`, "opened")) parts.push("A chest sits against the wall. ('open')");
  if (r.keyItem && !flag(s, k, `${r.id}.key`, "taken")) parts.push("An iron key glints on the floor. ('take')");
  if (r.npcs.length) parts.push("People here: " + r.npcs.map((id, i) => `${i + 1}) ${poi.npcs[id].name} the ${poi.npcs[id].role}`).join(", ") + ". ('talk N')");
  const exits = visibleExits(s, r).map(({ e, n }) => {
    const locked = e.lock && !flag(s, k, e.edge, "unlocked");
    return `${n}) ${e.label}${locked ? " [locked]" : ""}`;
  });
  parts.push("Exits: " + (exits.length ? exits.join(", ") : "none") + (r.id === poi.entry ? ". ('leave' to go outside)" : "."));
  ctx.log("narr", parts.join(" "));
}

function visibleExits(s: GameState, r: Room) {
  return r.exits.map((e, i) => ({ e, i })).filter(({ e }) => exitVisible(s, e)).map(({ e }, n) => ({ e, n: n + 1 }));
}

// ---------------------------------------------------------------- dispatch

function apply(ctx: Ctx, a: Action) {
  const s = ctx.s;
  if (a.type === "join") return join(ctx, a);
  const actor = actorOf(s, a.actor);

  if (s.combat) {
    if (!COMBAT_ACTIONS.has(a.type)) fail("You are in combat! (attack, cast, use, dodge, flee)");
    if (a.type === "look") return describeCombat(ctx);
    const cur = s.combat.order[s.combat.turn]?.ref;
    if (cur !== `pc:${actor.id}`) fail(`It is not ${actor.name}'s turn.`);
  } else if (actor.hp <= 0) {
    fail(`${actor.name} is unconscious.`);
  }

  switch (a.type) {
    case "look": return describeHere(ctx);
    case "move": return move(ctx, actor, a.dir);
    case "search": return search(ctx, actor);
    case "enter": return enter(ctx);
    case "leave": return leave(ctx);
    case "go": return go(ctx, a.exit);
    case "open": return openChest(ctx, actor);
    case "take": return takeKey(ctx, actor);
    case "talk": return talk(ctx, a.target);
    case "buy": return buy(ctx, a.item, a.qty);
    case "rest": return rest(ctx);
    case "pray": return pray(ctx);
    case "attack": return combatTurn(ctx, actor, () => attack(ctx, actor, a.target));
    case "dodge": return combatTurn(ctx, actor, () => {
      s.combat!.dodging.push(actor.id);
      ctx.log("combat", `${actor.name} takes the Dodge action.`);
    });
    case "flee": return combatTurn(ctx, actor, () => flee(ctx, actor));
    case "cast": return s.combat ? combatTurn(ctx, actor, () => cast(ctx, actor, a.spell, a.target)) : cast(ctx, actor, a.spell, a.target);
    case "use": return s.combat ? combatTurn(ctx, actor, () => use(ctx, actor, a.item, a.target)) : use(ctx, actor, a.item, a.target);
    case "secondwind": return secondWind(ctx, actor);
  }
}

function join(ctx: Ctx, a: Extract<Action, { type: "join" }>) {
  const s = ctx.s;
  if (s.party.length >= MAX_PARTY) fail("The party is full.");
  if (!CLASSES[a.cls]) fail("Unknown class.");
  const name = a.name.trim().slice(0, 20) || "Nameless";
  const id = `pc_${s.party.length}_${a.playerId.slice(0, 6)}`;
  const c = makeCharacter(id, a.playerId, name, a.cls);
  s.party.push(c);
  ctx.log("sys", `${name} the ${CLASSES[a.cls].name} joins the party.`);
  if (s.combat) s.combat.order.push({ ref: `pc:${c.id}`, init: -99 });
}

// ---------------------------------------------------------------- exploration

function move(ctx: Ctx, actor: Character, dir: keyof typeof DIR_VEC) {
  const s = ctx.s;
  if (s.inside) fail("You must 'leave' first.");
  const [dx, dy] = DIR_VEC[dir] ?? fail("Which way?");
  const nx = s.position.x + dx, ny = s.position.y + dy;
  const dest = getChunk(s.seed, nx, ny, s.genVersion);
  if (!BIOMES[dest.biome].travelHours) fail(`The ${BIOMES[dest.biome].name.toLowerCase()} blocks the way.`);
  const hours = BIOMES[dest.biome].travelHours + (dx && dy ? 2 : 0);
  advanceTime(ctx, hours * 60);
  s.position = { x: nx, y: ny };
  reveal(s, nx, ny);
  ctx.log("sys", `${actor.name} leads the party ${dir.toUpperCase()} (${hours}h). ${clockText(s.tick)}.`);
  describeHere(ctx);
  if (dest.poi?.kind === "town") return;
  const pct = BIOMES[dest.biome].encounterPct + (isNight(s.tick) ? 10 : 0);
  if (ctx.rng().chance(pct)) {
    const group = encounterGroup(ctx.rng(), dest.biome, dest.danger, partyLevel(s));
    if (group.length) {
      ctx.log("combat", "Ambush! Something comes at you out of the " + BIOMES[dest.biome].name.toLowerCase() + ".");
      startCombat(ctx, group, null, null);
    }
  }
}

const partyLevel = (s: GameState) => Math.max(1, Math.round(s.party.reduce((n, c) => n + c.level, 0) / Math.max(1, s.party.length)));

function search(ctx: Ctx, actor: Character) {
  const s = ctx.s;
  const c = here(s);
  advanceTime(ctx, 10);
  if (s.inside) {
    const r = room(s);
    const hidden = r.exits.filter((e) => e.secretDc && !flag(s, c.key, e.edge, "found"));
    const tryKey = `${r.id}.search`;
    const tried = (s.deltas[c.key]?.[tryKey]?.tried as string[] | undefined) ?? [];
    if (tried.includes(actor.id)) fail(`${actor.name} has already searched this room thoroughly.`);
    setDelta(s, c.key, tryKey, { tried: [...tried, actor.id] });
    if (!hidden.length) {
      ctx.log("narr", `${actor.name} searches the room and finds nothing unusual.`);
      return;
    }
    for (const e of hidden) {
      if (check(ctx, actor, "investigation", e.secretDc!)) {
        setDelta(s, c.key, e.edge, { found: true });
        ctx.log("loot", `${actor.name} discovers a secret passage to ${e.label}!`);
      } else ctx.log("narr", `${actor.name} finds nothing.`);
    }
    return;
  }
  const open = c.discoverables.filter((d) => !flag(s, c.key, d.id, "found"));
  if (!open.length) {
    ctx.log("narr", `${actor.name} searches the area and finds nothing of note.`);
    return;
  }
  for (const d of open) {
    const tried = (s.deltas[c.key]?.[d.id]?.tried as string[] | undefined) ?? [];
    if (tried.includes(actor.id)) {
      ctx.log("narr", `${actor.name} has already searched here. Perhaps someone else will spot something.`);
      continue;
    }
    setDelta(s, c.key, d.id, { tried: [...tried, actor.id] });
    const mode = combineAdv(false, d.skill === "perception" && isNight(s.tick));
    if (check(ctx, actor, d.skill, d.dc, mode)) {
      setDelta(s, c.key, d.id, { found: true });
      s.stash.gold += d.gold;
      ctx.log("loot", `${actor.name} finds ${d.text}: ${d.gold} gp${d.item ? ` and a ${d.item}` : ""}.`);
      if (d.item) addItem(ctx, d.item);
    } else ctx.log("narr", `${actor.name} finds nothing.`);
  }
}

function enter(ctx: Ctx) {
  const s = ctx.s;
  if (s.inside) fail("You are already inside.");
  const poi = herePoi(s);
  s.inside = { room: poi.entry };
  advanceTime(ctx, 10);
  if (poi.kind === "town") s.lastTown = { ...s.position };
  ctx.log("sys", `You enter ${poi.kind === "town" ? "the town of " : ""}${poi.name}.`);
  arriveRoom(ctx, null);
}

function leave(ctx: Ctx) {
  const s = ctx.s;
  const poi = herePoi(s);
  if (!s.inside) fail("You are already outside.");
  if (s.inside.room !== poi.entry) fail("You must return to the entrance first.");
  s.inside = null;
  ctx.log("sys", `You leave ${poi.name}.`);
  describeHere(ctx);
}

function go(ctx: Ctx, n: number) {
  const s = ctx.s;
  const r = room(s);
  const k = here(s).key;
  const exit = visibleExits(s, r).find((x) => x.n === n)?.e ?? fail("No such exit. Type 'look' to list exits.");
  if (exit.lock && !flag(s, k, exit.edge, "unlocked")) {
    if (!s.stash.keys.includes(exit.lock)) fail("The door is locked. Perhaps a key lies elsewhere.");
    setDelta(s, k, exit.edge, { unlocked: true });
    ctx.log("sys", "You unlock the door with the iron key.");
  }
  const from = r.id;
  s.inside = { room: exit.to };
  advanceTime(ctx, herePoi(s).kind === "town" ? 5 : 10);
  arriveRoom(ctx, from);
}

function arriveRoom(ctx: Ctx, from: string | null) {
  const s = ctx.s;
  describeRoom(ctx);
  const r = room(s);
  if (mobAlive(s, r)) startCombat(ctx, r.mob!.monsters, { chunk: here(s).key, entity: `${r.id}.mob` }, from);
}

function openChest(ctx: Ctx, actor: Character) {
  const s = ctx.s;
  const r = room(s);
  const k = here(s).key;
  if (!r.chest || flag(s, k, `${r.id}.chest`, "opened")) fail("There is no closed chest here.");
  setDelta(s, k, `${r.id}.chest`, { opened: true });
  s.stash.gold += r.chest.gold;
  for (const it of r.chest.items) addItem(ctx, it);
  ctx.log("loot", `${actor.name} opens the chest: ${r.chest.gold} gp${r.chest.items.length ? ", " + r.chest.items.join(", ") : ""}.`);
}

function takeKey(ctx: Ctx, actor: Character) {
  const s = ctx.s;
  const r = room(s);
  const k = here(s).key;
  if (!r.keyItem || flag(s, k, `${r.id}.key`, "taken")) fail("There is nothing here to take.");
  setDelta(s, k, `${r.id}.key`, { taken: true });
  s.stash.keys.push(r.keyItem);
  ctx.log("loot", `${actor.name} pockets an iron key.`);
}

function talk(ctx: Ctx, n: number) {
  const s = ctx.s;
  const poi = herePoi(s);
  const r = room(s);
  const id = r.npcs[n - 1] ?? fail("Nobody like that here.");
  const npc = poi.npcs[id];
  ctx.log("narr", `${npc.name} the ${npc.trait} ${npc.role} says: "${npc.line}"`);
}

function buy(ctx: Ctx, item: "ration" | "potion", qty: number) {
  const s = ctx.s;
  const poi = herePoi(s);
  const r = room(s);
  if (r.service !== "market" && !(item === "ration" && r.service === "inn")) fail("Nobody sells that here. Try the market.");
  if (!Number.isInteger(qty) || qty < 1 || qty > 50) fail("Buy how many?");
  const cost = (item === "ration" ? poi.prices.ration : poi.prices.potion) * qty;
  if (s.stash.gold < cost) fail(`That costs ${cost} gp; you have ${s.stash.gold}.`);
  s.stash.gold -= cost;
  if (item === "ration") s.stash.rations += qty;
  else s.stash.potions += qty;
  ctx.log("loot", `Bought ${qty} ${item}${qty > 1 ? "s" : ""} for ${cost} gp.`);
}

function pray(ctx: Ctx) {
  const s = ctx.s;
  const poi = herePoi(s);
  if (room(s).service !== "temple") fail("There is no temple here.");
  if (s.stash.gold < poi.prices.temple) fail(`The priest asks a donation of ${poi.prices.temple} gp.`);
  s.stash.gold -= poi.prices.temple;
  for (const c of s.party) c.hp = c.maxHp;
  ctx.log("sys", `You donate ${poi.prices.temple} gp. Warm light knits your wounds closed.`);
}

function rest(ctx: Ctx) {
  const s = ctx.s;
  const c = here(s);
  let interruptPct: number;
  let interrupt: () => string[];
  if (s.inside) {
    const poi = herePoi(s);
    const r = room(s);
    if (poi.kind === "town") {
      if (r.service !== "inn") fail("Find the inn to rest in town.");
      if (s.stash.gold < poi.prices.inn) fail(`A room costs ${poi.prices.inn} gp.`);
      s.stash.gold -= poi.prices.inn;
      interruptPct = 0;
    } else {
      if (mobAlive(s, r)) fail("Not with enemies here.");
      interruptPct = 25;
    }
    const pool = DUNGEON_MONSTERS.filter((m) => MONSTERS[m].tier <= poi.danger);
    interrupt = () => [ctx.rng().pick(pool)];
  } else {
    interruptPct = BIOMES[c.biome].encounterPct + 5;
    interrupt = () => encounterGroup(ctx.rng(), c.biome, c.danger, partyLevel(s));
  }
  ctx.log("sys", "The party settles down for a long rest.");
  const half = ctx.rng().int(1, 8);
  if (ctx.rng().chance(interruptPct)) {
    advanceTime(ctx, half * 60);
    const group = interrupt();
    if (group.length) {
      ctx.log("combat", `Your rest is interrupted after ${half} hour(s)!`);
      return startCombat(ctx, group, null, null);
    }
  }
  advanceTime(ctx, 8 * 60);
  for (const p of s.party) {
    p.hp = p.maxHp;
    p.slots = p.maxSlots;
    p.secondWind = true;
  }
  ctx.log("sys", `You wake rested. ${clockText(s.tick)}.`);
}

// ---------------------------------------------------------------- combat

function startCombat(ctx: Ctx, monsters: string[], source: Combat["source"], fleeTo: string | null) {
  const s = ctx.s;
  const rng = ctx.rng();
  const counts: Record<string, number> = {};
  const enemies: Enemy[] = monsters.map((kind, i) => {
    const def = MONSTERS[kind];
    const n = (counts[kind] = (counts[kind] ?? 0) + 1);
    const hp = Math.max(1, roll(rng, def.hp).total);
    const dup = monsters.filter((m) => m === kind).length > 1;
    return { id: `e${i}`, kind, name: dup ? `${def.name} ${String.fromCharCode(64 + n)}` : def.name, hp, maxHp: hp, ac: def.ac };
  });
  const order: Combat["order"] = [];
  for (const c of conscious(s)) order.push({ ref: `pc:${c.id}`, init: rng.int(1, 20) + mod(c.abilities.dex) });
  for (const e of enemies) order.push({ ref: `en:${e.id}`, init: rng.int(1, 20) + MONSTERS[e.kind].dex });
  order.sort((a, b) => b.init - a.init || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  s.combat = { enemies, order, turn: 0, round: 1, source, fleeTo, dodging: [], sneakUsed: [] };
  ctx.log("combat", `Combat! ${enemies.map((e) => `${e.name} (${e.hp} HP)`).join(", ")}.`);
  ctx.log("roll", "Initiative: " + order.map((o) => `${refName(s, o.ref)} ${o.init}`).join(", "));
  runUntilPlayer(ctx, true);
}

function refName(s: GameState, ref: string): string {
  const [kind, id] = ref.split(":");
  if (kind === "pc") return s.party.find((c) => c.id === id)?.name ?? "?";
  return s.combat?.enemies.find((e) => e.id === id)?.name ?? id;
}

function describeCombat(ctx: Ctx) {
  const s = ctx.s, cb = s.combat!;
  const foes = livingEnemies(s).map((e, i) => `${i + 1}) ${e.name} ${e.hp}/${e.maxHp}`).join(", ");
  ctx.log("combat", `Round ${cb.round}. Foes: ${foes}. Turn: ${refName(s, cb.order[cb.turn].ref)}.`);
}

const livingEnemies = (s: GameState) => s.combat!.enemies.filter((e) => e.hp > 0);

function combatTurn(ctx: Ctx, _actor: Character, act: () => void) {
  if (!ctx.s.combat) fail("You are not in combat.");
  act();
  if (!ctx.s.combat) return;
  if (checkEnd(ctx)) return;
  runUntilPlayer(ctx, false);
}

/** Advance turns, resolving enemy actions, until it is a conscious PC's turn or the fight ends. */
function runUntilPlayer(ctx: Ctx, fromStart: boolean) {
  const s = ctx.s;
  let first = fromStart;
  for (let guard = 0; guard < 200 && s.combat; guard++) {
    const cb = s.combat;
    if (!first) {
      cb.turn++;
      if (cb.turn >= cb.order.length) {
        cb.turn = 0;
        cb.round++;
      }
    }
    first = false;
    const [kind, id] = cb.order[cb.turn].ref.split(":");
    if (kind === "pc") {
      const pc = s.party.find((c) => c.id === id);
      if (pc && pc.hp > 0) {
        cb.dodging = cb.dodging.filter((d) => d !== pc.id);
        cb.sneakUsed = [];
        ctx.log("combat", `— ${pc.name}'s turn (${pc.hp}/${pc.maxHp} HP).`);
        return;
      }
    } else {
      const e = cb.enemies.find((x) => x.id === id);
      if (e && e.hp > 0) enemyAct(ctx, e);
      if (checkEnd(ctx)) return;
    }
  }
}

function enemyAct(ctx: Ctx, e: Enemy) {
  const s = ctx.s;
  const rng = ctx.rng();
  const def = MONSTERS[e.kind];
  const targets = conscious(s);
  if (!targets.length) return;
  const t = rng.pick(targets);
  const mode = combineAdv(false, s.combat!.dodging.includes(t.id));
  const r = d20(rng, def.toHit, mode);
  const ac = armorClass(t);
  if (r.natural === 1 || (r.total < ac && r.natural !== 20)) {
    ctx.log("combat", `${e.name} attacks ${t.name}: ${fmtD20(r, def.toHit)} vs AC ${ac} — miss.`);
    return;
  }
  const crit = r.natural === 20;
  const dmg = damage(rng, def.dmg, crit);
  t.hp = Math.max(0, t.hp - dmg);
  ctx.log("combat", `${e.name} ${crit ? "CRITS" : "hits"} ${t.name}: ${fmtD20(r, def.toHit)} — ${dmg} damage.${t.hp === 0 ? ` ${t.name} falls unconscious!` : ""}`);
}

/** Roll damage; a critical hit doubles the dice (not the modifier). */
function damage(rng: Rng, expr: string, crit: boolean): number {
  const r = roll(rng, expr);
  let total = r.total;
  if (crit) total += roll(rng, expr).total - r.mod;
  return Math.max(1, total);
}

function targetEnemy(s: GameState, n: number): Enemy {
  const list = livingEnemies(s);
  return list[(n || 1) - 1] ?? fail(`No enemy #${n}. Targets: ${list.map((e, i) => `${i + 1}) ${e.name}`).join(", ")}`);
}

function hitEnemy(ctx: Ctx, actor: Character, e: Enemy, dmg: number, how: string) {
  e.hp = Math.max(0, e.hp - dmg);
  ctx.log("combat", `${actor.name} ${how} ${e.name} for ${dmg} damage.${e.hp === 0 ? ` ${e.name} is slain!` : ` (${e.hp}/${e.maxHp})`}`);
}

function attack(ctx: Ctx, actor: Character, n: number) {
  const s = ctx.s;
  const rng = ctx.rng();
  const e = targetEnemy(s, n);
  const bonus = attackBonus(actor);
  const r = d20(rng, bonus);
  const w = CLASSES[actor.cls].weapon;
  if (r.natural === 1 || (r.total < e.ac && r.natural !== 20)) {
    ctx.log("combat", `${actor.name} swings a ${w.name} at ${e.name}: ${fmtD20(r, bonus)} vs AC ${e.ac} — miss.`);
    return;
  }
  const crit = r.natural === 20;
  const dmgMod = mod(actor.abilities[w.ability]) + actor.weaponBonus;
  let dmg = damage(rng, `${w.dmg}${dmgMod >= 0 ? "+" : ""}${dmgMod}`, crit);
  let how = crit ? "CRITS" : "hits";
  const allyUp = conscious(s).some((c) => c.id !== actor.id);
  if (actor.cls === "rogue" && allyUp && !s.combat!.sneakUsed.includes(actor.id)) {
    s.combat!.sneakUsed.push(actor.id);
    dmg += damage(rng, `${Math.ceil(actor.level / 2)}d6`, crit);
    how += " (sneak attack)";
  }
  ctx.log("roll", `${actor.name}: ${fmtD20(r, bonus)} vs AC ${e.ac}.`);
  hitEnemy(ctx, actor, e, dmg, how);
}

const SPELLS: Record<string, { cls: string; slot: boolean; help: string }> = {
  firebolt: { cls: "wizard", slot: false, help: "cantrip, 1d10 fire (spell attack)" },
  missile: { cls: "wizard", slot: true, help: "slot, 3 darts of 1d4+1, never misses" },
  flame: { cls: "cleric", slot: false, help: "cantrip, 1d8 radiant (DEX save)" },
  cure: { cls: "cleric", slot: true, help: "slot, heal 1d8+WIS" },
};
export const spellList = (cls: string) => Object.entries(SPELLS).filter(([, v]) => v.cls === cls).map(([k, v]) => `${k} (${v.help})`);

function cast(ctx: Ctx, actor: Character, spell: string, target: string) {
  const s = ctx.s;
  const sp = SPELLS[spell] ?? fail(`Unknown spell. ${actor.name} knows: ${spellList(actor.cls).join("; ") || "none"}.`);
  if (sp.cls !== actor.cls) fail(`${actor.name} can't cast ${spell}.`);
  if (sp.slot && actor.slots < 1) fail(`${actor.name} has no spell slots left. Rest to recover.`);
  if (spell !== "cure" && !s.combat) fail("There is nothing to attack.");
  const rng = ctx.rng();
  const cantripDice = actor.level >= 5 ? 2 : 1;
  const sm = spellMod(actor);
  const prof = profBonus(actor.level);
  if (sp.slot) actor.slots--;
  if (spell === "cure") {
    const t = findMember(s, target, actor);
    const heal = Math.max(1, roll(rng, `1d8+${sm}`).total);
    const was = t.hp;
    t.hp = Math.min(t.maxHp, t.hp + heal);
    ctx.log("combat", `${actor.name} casts cure wounds on ${t.name}: +${t.hp - was} HP (${t.hp}/${t.maxHp}).`);
    return;
  }
  const e = targetEnemy(s, parseInt(target, 10) || 1);
  if (spell === "missile") {
    const dmg = roll(rng, "3d4+3").total;
    return hitEnemy(ctx, actor, e, dmg, "blasts (magic missile)");
  }
  if (spell === "firebolt") {
    const bonus = sm + prof;
    const r = d20(rng, bonus);
    ctx.log("roll", `${actor.name} fire bolt: ${fmtD20(r, bonus)} vs AC ${e.ac}.`);
    if (r.natural === 1 || (r.total < e.ac && r.natural !== 20)) return ctx.log("combat", `The fire bolt misses ${e.name}.`);
    return hitEnemy(ctx, actor, e, damage(rng, `${cantripDice}d10`, r.natural === 20), "scorches (fire bolt)");
  }
  // sacred flame: target DEX save
  const dc = 8 + prof + sm;
  const save = d20(rng, MONSTERS[e.kind].dex);
  ctx.log("roll", `${e.name} DEX save: ${fmtD20(save, MONSTERS[e.kind].dex)} vs DC ${dc}.`);
  if (save.total >= dc) return ctx.log("combat", `${e.name} dodges the sacred flame.`);
  hitEnemy(ctx, actor, e, roll(rng, `${cantripDice}d8`).total, "sears (sacred flame)");
}

function use(ctx: Ctx, actor: Character, item: string, target: string) {
  const s = ctx.s;
  const it = item.toLowerCase();
  const t = findMember(s, target, actor);
  if (it.startsWith("potion")) {
    if (s.stash.potions < 1) fail("You have no potions.");
    s.stash.potions--;
    const heal = roll(ctx.rng(), "2d4+2").total;
    const was = t.hp;
    t.hp = Math.min(t.maxHp, t.hp + heal);
    ctx.log("combat", `${actor.name} gives ${t.name} a potion: +${t.hp - was} HP (${t.hp}/${t.maxHp}).`);
    return;
  }
  if (s.combat) fail("No time for that in combat.");
  const idx = s.stash.items.findIndex((x) => x.toLowerCase().includes(it));
  if (idx < 0) fail(`You don't have "${item}". Stash: ${s.stash.items.join(", ") || "empty"}.`);
  const name = s.stash.items[idx];
  if (name === "+1 Weapon") {
    if (t.weaponBonus >= 1) fail(`${t.name} already wields a magic weapon.`);
    t.weaponBonus = 1;
  } else if (name === "+1 Armor" || name === "Ring of Protection") {
    if (t.acBonus >= 2) fail(`${t.name} can't benefit from more protection.`);
    t.acBonus += 1;
  } else fail(`You can't use ${name}.`);
  s.stash.items.splice(idx, 1);
  ctx.log("loot", `${t.name} equips the ${name}.`);
}

function secondWind(ctx: Ctx, actor: Character) {
  if (actor.cls !== "fighter") fail("Only fighters have Second Wind.");
  if (!actor.secondWind) fail("Second Wind is spent until you rest.");
  actor.secondWind = false;
  const heal = roll(ctx.rng(), `1d10+${actor.level}`).total;
  const was = actor.hp;
  actor.hp = Math.min(actor.maxHp, actor.hp + heal);
  ctx.log("combat", `${actor.name} catches a second wind: +${actor.hp - was} HP (bonus action).`);
}

function flee(ctx: Ctx, actor: Character) {
  const s = ctx.s;
  const r = d20(ctx.rng(), mod(actor.abilities.dex));
  ctx.log("roll", `${actor.name} tries to break away: ${fmtD20(r, mod(actor.abilities.dex))} vs DC 12.`);
  if (r.total < 12) return ctx.log("combat", "The enemy cuts off your escape!");
  const to = s.combat!.fleeTo;
  s.combat = null;
  for (const c of s.party) if (c.hp === 0) c.hp = 1;
  if (to && s.inside) s.inside = { room: to };
  ctx.log("combat", "The party flees!" + (to ? " You fall back to the previous room." : ""));
}

/** Returns true if combat ended (victory or defeat). */
function checkEnd(ctx: Ctx): boolean {
  const s = ctx.s;
  const cb = s.combat;
  if (!cb) return true;
  if (!conscious(s).length) {
    defeat(ctx);
    return true;
  }
  if (livingEnemies(s).length) return false;
  const xp = cb.enemies.reduce((n, e) => n + MONSTERS[e.kind].xp, 0);
  const each = Math.floor(xp / Math.max(1, s.party.length));
  if (cb.source) setDelta(s, cb.source.chunk, cb.source.entity, { dead: true });
  s.combat = null;
  ctx.log("combat", `Victory! Each party member gains ${each} XP.`);
  for (const c of s.party) {
    if (c.hp === 0) {
      c.hp = 1;
      ctx.log("sys", `${c.name} comes to with 1 HP.`);
    }
    for (const line of gainXp(c, each)) ctx.log("loot", line);
  }
  advanceTime(ctx, 1);
  return true;
}

function defeat(ctx: Ctx) {
  const s = ctx.s;
  s.combat = null;
  const lost = Math.floor(s.stash.gold / 2);
  s.stash.gold -= lost;
  s.position = { ...s.lastTown };
  s.inside = null;
  s.tick += 24 * 60;
  for (const c of s.party) c.hp = Math.max(1, Math.floor(c.maxHp / 2));
  reveal(s, s.position.x, s.position.y);
  ctx.log("combat", `The party falls. Darkness... You wake in ${getChunk(s.seed, s.lastTown.x, s.lastTown.y, s.genVersion).poi?.name ?? "town"}, a day later and ${lost} gp poorer.`);
}

