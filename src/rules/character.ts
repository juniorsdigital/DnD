// Small SRD subset: six abilities, modifiers, proficiency, HP/AC, four classes.

export type Ability = "str" | "dex" | "con" | "int" | "wis" | "cha";
export type ClassId = "fighter" | "rogue" | "wizard" | "cleric";
export type Skill = "perception" | "investigation" | "stealth" | "athletics" | "survival" | "persuasion";

export const SKILL_ABILITY: Record<Skill, Ability> = {
  perception: "wis", investigation: "int", stealth: "dex", athletics: "str", survival: "wis", persuasion: "cha",
};

export interface ClassDef {
  name: string;
  hitDie: number;
  /** Standard array (15,14,13,12,10,8) assigned in this order. */
  priority: Ability[];
  baseAc: (abil: Record<Ability, number>) => number;
  weapon: { name: string; dmg: string; ability: Ability };
  skills: Skill[];
  slots: number;
}

export const CLASSES: Record<ClassId, ClassDef> = {
  fighter: {
    name: "Fighter", hitDie: 10, priority: ["str", "con", "dex", "wis", "cha", "int"],
    baseAc: () => 16, weapon: { name: "longsword", dmg: "1d8", ability: "str" },
    skills: ["athletics", "perception", "survival"], slots: 0,
  },
  rogue: {
    name: "Rogue", hitDie: 8, priority: ["dex", "con", "int", "wis", "cha", "str"],
    baseAc: (a) => 11 + mod(a.dex), weapon: { name: "shortsword", dmg: "1d6", ability: "dex" },
    skills: ["stealth", "perception", "investigation", "persuasion"], slots: 0,
  },
  wizard: {
    name: "Wizard", hitDie: 6, priority: ["int", "con", "dex", "wis", "cha", "str"],
    baseAc: (a) => 10 + mod(a.dex), weapon: { name: "quarterstaff", dmg: "1d6", ability: "str" },
    skills: ["investigation", "perception"], slots: 2,
  },
  cleric: {
    name: "Cleric", hitDie: 8, priority: ["wis", "con", "str", "dex", "cha", "int"],
    baseAc: () => 18, weapon: { name: "mace", dmg: "1d6", ability: "str" },
    skills: ["perception", "persuasion"], slots: 2,
  },
};

export interface Character {
  id: string;
  ownerId: string;
  name: string;
  cls: ClassId;
  level: number;
  xp: number;
  abilities: Record<Ability, number>;
  maxHp: number;
  hp: number;
  acBonus: number;
  weaponBonus: number;
  slots: number;
  maxSlots: number;
  secondWind: boolean;
}

export const mod = (score: number) => Math.floor((score - 10) / 2);
export const profBonus = (level: number) => 2 + Math.floor((level - 1) / 4);
export const XP_LEVELS = [0, 300, 900, 2700, 6500, 14000];

export function makeCharacter(id: string, ownerId: string, name: string, cls: ClassId): Character {
  const def = CLASSES[cls];
  const arr = [15, 14, 13, 12, 10, 8];
  const abilities = {} as Record<Ability, number>;
  def.priority.forEach((a, i) => (abilities[a] = arr[i]));
  const maxHp = def.hitDie + mod(abilities.con);
  return {
    id, ownerId, name, cls, level: 1, xp: 0, abilities, maxHp, hp: maxHp,
    acBonus: 0, weaponBonus: 0, slots: def.slots, maxSlots: def.slots, secondWind: true,
  };
}

export const armorClass = (c: Character) => CLASSES[c.cls].baseAc(c.abilities) + c.acBonus;

export function skillBonus(c: Character, skill: Skill): number {
  const prof = CLASSES[c.cls].skills.includes(skill) ? profBonus(c.level) : 0;
  return mod(c.abilities[SKILL_ABILITY[skill]]) + prof;
}

export function attackBonus(c: Character): number {
  const w = CLASSES[c.cls].weapon;
  return mod(c.abilities[w.ability]) + profBonus(c.level) + c.weaponBonus;
}

export function spellMod(c: Character): number {
  return mod(c.abilities[c.cls === "wizard" ? "int" : "wis"]);
}

/** Apply XP; returns log lines for any level-ups. HP grows by the fixed average per level. */
export function gainXp(c: Character, xp: number): string[] {
  const out: string[] = [];
  c.xp += xp;
  while (c.level < XP_LEVELS.length && c.xp >= XP_LEVELS[c.level]) {
    c.level++;
    const gain = Math.floor(CLASSES[c.cls].hitDie / 2) + 1 + mod(c.abilities.con);
    c.maxHp += Math.max(1, gain);
    c.hp += Math.max(1, gain);
    if (CLASSES[c.cls].slots) c.maxSlots += 1;
    out.push(`${c.name} reaches level ${c.level}! (+${gain} max HP)`);
  }
  return out;
}
