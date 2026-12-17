import type { ClassId } from "../rules/character";
import type { Action, Dir } from "./state";

// Text command -> game Action (or a local UI command handled outside the reducer).

export type Local =
  | { local: "help" } | { local: "map" } | { local: "sheet" } | { local: "save"; slot: string }
  | { local: "load"; slot: string } | { local: "export" } | { local: "import" } | { local: "new"; seed: string }
  | { local: "roll"; expr: string } | { local: "clear" } | { local: "as"; name: string };

const DIRS: Record<string, Dir> = {
  n: "n", north: "n", s: "s", south: "s", e: "e", east: "e", w: "w", west: "w",
  ne: "ne", northeast: "ne", nw: "nw", northwest: "nw", se: "se", southeast: "se", sw: "sw", southwest: "sw",
};

export const HELP = `Commands
  Travel:   n s e w ne nw se sw (or 'go north')   look   search   rest   map
  Places:   enter   leave   go N (exit number)   open   take   talk N
  Town:     buy ration [qty]   buy potion [qty]   pray (temple healing)   rest (at the inn)
  Combat:   attack [N]   cast firebolt|missile|flame [N]   cast cure [name]   use potion [name]
            dodge   flee   secondwind (fighter)
  Gear:     use +1 weapon [name]   use +1 armor [name]   use ring [name]
  Party:    as NAME (choose who acts)   sheet
  Saves:    save [slot]   load [slot]   export   import   new [seed]
  Dice:     roll 2d6+3 (local, does not affect the game)`;

export function parse(input: string, actor: string): Action | Local | { error: string } {
  const words = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { error: "" };
  const [cmd, ...rest] = words;
  const arg = rest.join(" ");
  const num = (i = 0, d = 1) => {
    const n = parseInt(rest[i] ?? "", 10);
    return Number.isFinite(n) ? n : d;
  };
  if (DIRS[cmd]) return { type: "move", actor, dir: DIRS[cmd] };
  switch (cmd) {
    case "go":
    case "walk":
      if (DIRS[rest[0]]) return { type: "move", actor, dir: DIRS[rest[0]] };
      if (!rest.length) return { error: "Go where? A direction or exit number." };
      return { type: "go", actor, exit: num() };
    case "l": case "look": return { type: "look", actor };
    case "search": case "investigate": return { type: "search", actor };
    case "enter": return { type: "enter", actor };
    case "leave": case "exit": case "out": return { type: "leave", actor };
    case "open": return { type: "open", actor };
    case "take": case "get": return { type: "take", actor };
    case "talk": return { type: "talk", actor, target: num() };
    case "buy": {
      const item = rest[0]?.startsWith("pot") ? "potion" : rest[0]?.startsWith("ra") ? "ration" : null;
      if (!item) return { error: "Buy what? 'buy ration 5' or 'buy potion'." };
      return { type: "buy", actor, item, qty: num(1, 1) };
    }
    case "rest": case "sleep": case "camp": return { type: "rest", actor };
    case "pray": case "heal": return { type: "pray", actor };
    case "a": case "attack": case "hit": return { type: "attack", actor, target: num() };
    case "cast": return { type: "cast", actor, spell: rest[0] ?? "", target: rest.slice(1).join(" ") };
    case "use": case "drink": case "equip": {
      const target = rest.length > 1 && !/^[+\d]/.test(rest[rest.length - 1]) && !["weapon", "armor", "potion", "protection", "ring"].includes(rest[rest.length - 1]) ? rest[rest.length - 1] : "";
      const item = (target ? rest.slice(0, -1) : rest).join(" ") || "potion";
      return { type: "use", actor, item, target };
    }
    case "dodge": return { type: "dodge", actor };
    case "flee": case "run": return { type: "flee", actor };
    case "secondwind": case "wind": return { type: "secondwind", actor };
    case "help": case "?": return { local: "help" };
    case "map": return { local: "map" };
    case "sheet": case "party": return { local: "sheet" };
    case "save": return { local: "save", slot: rest[0] ?? "1" };
    case "load": return { local: "load", slot: rest[0] ?? "auto" };
    case "export": return { local: "export" };
    case "import": return { local: "import" };
    case "new": return { local: "new", seed: input.trim().split(/\s+/).slice(1).join("-") };
    case "roll": return { local: "roll", expr: arg || "1d20" };
    case "clear": return { local: "clear" };
    case "as": return { local: "as", name: arg };
  }
  return { error: `Unknown command "${cmd}". Type 'help'.` };
}

export const CLASS_IDS: ClassId[] = ["fighter", "rogue", "wizard", "cleric"];
