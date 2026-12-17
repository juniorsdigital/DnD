import { roll } from "../core/dice";
import { rngFor } from "../core/rng";
import { spellList } from "../game/reducer";
import { HELP, parse, type Local } from "../game/parse";
import { clockText, createGame, publicState, type Action, type GameState, type LogEntry } from "../game/state";
import { connectTrystero, type NetConfig } from "../net/trystero";
import { Session, newSecret, type Profile, type Role } from "../net/session";
import { CLASSES, armorClass, type Character, type ClassId } from "../rules/character";
import { exportFile, importFile, listSlots, loadSlot, saveSlot } from "../save/save";
import { getChunk } from "../world/gen";
import { MONSTERS } from "../world/tables";
import { legend, renderMap } from "./map";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ------------------------------------------------------------------ identity
const LS = "dnd-seedworld.";
const playerId = localStorage.getItem(LS + "playerId") ?? crypto.randomUUID();
localStorage.setItem(LS + "playerId", playerId);

/** Non-game randomness (seed names, room codes): fresh entropy, never used for rules. */
const uiRng = () => {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return rngFor(a[0], a[1]);
};
const WORDS = ["wolf", "ember", "raven", "oak", "frost", "ash", "iron", "moon", "thorn", "storm", "bone", "amber", "salt", "gloam", "briar", "cinder"];
const randomSeed = () => {
  const r = uiRng();
  return `${r.pick(WORDS)}-${r.pick(WORDS)}-${r.int(1, 99)}`;
};

// ------------------------------------------------------------------ state
let session: Session | null = null;
let active: string | null = null;
let bigMap = false;
const history: string[] = [];
let histIdx = 0;

const logEl = $("#log");
const cmd = $<HTMLInputElement>("#cmd");

function local(text: string, kind = "local") {
  const p = document.createElement("p");
  p.className = kind;
  p.textContent = text;
  logEl.append(p);
  logEl.scrollTop = logEl.scrollHeight;
}

function appendLog(entries: LogEntry[]) {
  const frag = document.createDocumentFragment();
  for (const e of entries) {
    const p = document.createElement("p");
    p.className = e.kind;
    p.innerHTML = `<span class="t">${clockText(e.tick).replace(" (night)", "")}</span>${esc(e.text)}`;
    frag.append(p);
  }
  logEl.append(frag);
  while (logEl.childElementCount > 400) logEl.firstElementChild!.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

function resetLog(s: GameState) {
  logEl.innerHTML = "";
  appendLog(s.log.slice(-150));
}

/** Characters this browser controls. Solo mode controls the whole party. */
function mine(s: GameState): Character[] {
  if (session?.role === "local") return s.party;
  return s.party.filter((c) => c.ownerId === playerId);
}

function pickActive(s: GameState) {
  const own = mine(s);
  if (s.combat) {
    const ref = s.combat.order[s.combat.turn]?.ref ?? "";
    const turn = own.find((c) => `pc:${c.id}` === ref);
    if (turn) active = turn.id;
  }
  if (!active || !own.some((c) => c.id === active)) active = own[0]?.id ?? null;
}

// ------------------------------------------------------------------ render
function render() {
  const s = session?.state;
  if (!s) return;
  pickActive(s);
  $("#seed").textContent = `seed: ${s.seed} · gen v${s.genVersion}`;
  $("#clock").textContent = clockText(s.tick);
  $("#net").textContent = session!.statusText();
  $("#map").innerHTML = bigMap ? renderMap(s, 61, 31) : renderMap(s);
  const c = getChunk(s.seed, s.position.x, s.position.y, s.genVersion);
  $("#legend").textContent = `(${s.position.x},${s.position.y}) danger ${"★".repeat(c.danger + 1)}  ·  ${legend()}`;

  // combat
  const cb = s.combat;
  $("#combat").innerHTML = cb
    ? `<h3>COMBAT · ROUND ${cb.round}</h3>` +
      cb.enemies.filter((e) => e.hp > 0).map((e, i) => {
        const turn = cb.order[cb.turn]?.ref === `en:${e.id}`;
        return `<div class="card${turn ? " turn" : ""}"><span class="name">${i + 1}) ${esc(e.name)}</span> <span class="dim">AC ${e.ac}</span>
          <div class="bar${e.hp / e.maxHp < 0.35 ? " low" : ""}"><i style="width:${(100 * e.hp) / e.maxHp}%"></i></div>
          <span class="dim">${e.hp}/${e.maxHp} HP · ${MONSTERS[e.kind].xp} XP</span></div>`;
      }).join("")
    : "";

  // party
  const own = new Set(mine(s).map((c) => c.id));
  const turnRef = cb?.order[cb.turn]?.ref;
  $("#party").innerHTML = `<h3>PARTY</h3>` + s.party.map((p) => {
    const cls = ["card", own.has(p.id) ? "mine" : "", p.id === active ? "active" : "", turnRef === `pc:${p.id}` ? "turn" : ""].join(" ");
    const a = p.abilities;
    const slots = p.maxSlots ? ` · slots ${p.slots}/${p.maxSlots}` : "";
    return `<div class="${cls}" data-char="${p.id}">
      <span class="name">${esc(p.name)}</span> <span class="dim">L${p.level} ${CLASSES[p.cls].name}${own.has(p.id) ? "" : " · remote"}</span>
      <div class="bar${p.hp / p.maxHp < 0.35 ? " low" : ""}"><i style="width:${(100 * p.hp) / p.maxHp}%"></i></div>
      <span class="${p.hp === 0 ? "down" : "dim"}">${p.hp}/${p.maxHp} HP</span> <span class="dim">· AC ${armorClass(p)} · ${p.xp} XP${slots}</span>
      <div class="stats">${(["str", "dex", "con", "int", "wis", "cha"] as const).map((k) => `<span>${k.toUpperCase()}<b>${a[k]}</b></span>`).join("")}</div>
    </div>`;
  }).join("") + (session!.role !== "guest" && s.party.length < 6 ? `<button id="addchar">+ Add party member</button>` : "");

  // stash
  const me = s.party.find((p) => p.id === active);
  const spells = me ? spellList(me.cls) : [];
  $("#stash").innerHTML = `<h3>STASH</h3><div class="card">
    ${s.stash.gold} gp · ${s.stash.rations} rations · ${s.stash.potions} potions<br>
    <span class="dim">${s.stash.items.length ? esc(s.stash.items.join(", ")) : "no items"}${s.stash.keys.length ? ` · ${s.stash.keys.length} key(s)` : ""}</span>
    </div>${spells.length ? `<h3>${esc(me!.name.toUpperCase())}'S SPELLS</h3><div class="card dim">${spells.map(esc).join("<br>")}</div>` : ""}`;
  $("#prompt").textContent = me ? `${me.name} >` : ">";
}

// ------------------------------------------------------------------ commands
function run(text: string) {
  const s = session?.state;
  if (!session || !s) return;
  local(`> ${text}`, "echo");
  const parsed = parse(text, active ?? "");
  if ("error" in parsed) {
    if (parsed.error) local(parsed.error, "error");
    return;
  }
  if ("local" in parsed) return runLocal(parsed);
  if (!active) return local("You have no character yet.", "error");
  session.dispatch(parsed as Action);
}

async function runLocal(l: Local) {
  const s = session!.state!;
  const host = session!.role !== "guest";
  switch (l.local) {
    case "help": return local(HELP);
    case "clear": logEl.innerHTML = ""; return;
    case "map": bigMap = !bigMap; return render();
    case "roll":
      try {
        const r = roll(uiRng(), l.expr);
        return local(`🎲 ${l.expr}: [${r.rolls.join(", ")}]${r.mod ? (r.mod > 0 ? "+" : "") + r.mod : ""} = ${r.total} (private roll, not part of the game)`);
      } catch (e) {
        return local((e as Error).message, "error");
      }
    case "as": {
      const c = mine(s).find((p) => p.name.toLowerCase().startsWith(l.name));
      if (!c) return local("None of your characters has that name.", "error");
      active = c.id;
      return render();
    }
    case "sheet":
      for (const c of s.party) {
        const a = c.abilities;
        local(`${c.name}, level ${c.level} ${CLASSES[c.cls].name}: ${c.hp}/${c.maxHp} HP, AC ${armorClass(c)}, ${c.xp} XP. STR ${a.str} DEX ${a.dex} CON ${a.con} INT ${a.int} WIS ${a.wis} CHA ${a.cha}. Weapon: ${CLASSES[c.cls].weapon.name}${c.weaponBonus ? " +1" : ""}.`);
      }
      return;
    case "save":
      if (!host) return local("Only the host holds the canonical save.", "error");
      saveSlot(l.slot, s);
      return local(`Saved to slot ${l.slot}.`, "sys");
    case "load": {
      if (!host) return local("Only the host can load saves.", "error");
      try {
        const st = loadSlot(l.slot);
        if (!st) return local(`Slot ${l.slot} is empty. Slots: ${listSlots().map((x) => x.slot).join(", ") || "none"}.`, "error");
        return loadState(st, `Loaded slot ${l.slot}.`);
      } catch (e) {
        return local((e as Error).message, "error");
      }
    }
    case "export":
      return exportFile(host ? s : publicState(s));
    case "import":
      if (!host) return local("Only the host can load saves.", "error");
      try {
        return loadState(await importFile(), "Imported save.");
      } catch (e) {
        return local((e as Error).message, "error");
      }
    case "new":
      return openStart(l.seed);
  }
}

function loadState(st: GameState, msg: string) {
  if (!st.rngSecret) st.rngSecret = newSecret(); // e.g. a guest's export
  claimIfOrphaned(st);
  session!.replaceState(st);
  resetLog(st);
  local(msg, "sys");
  autosave();
  render();
}

/** A save brought from another device has other owner ids; host adopts the first character. */
function claimIfOrphaned(st: GameState) {
  if (st.party.length && !st.party.some((c) => c.ownerId === playerId)) st.party[0].ownerId = playerId;
}

function autosave() {
  const s = session?.state;
  if (s && session!.role !== "guest") saveSlot("auto", s);
}

// ------------------------------------------------------------------ session setup
async function start(role: Role, opts: { seed?: string; state?: GameState; profile: Profile; net?: NetConfig }) {
  session?.leave();
  active = null;
  logEl.innerHTML = "";
  let state: GameState | null = opts.state ?? null;
  if (!state && role !== "guest") state = createGame(opts.seed!, newSecret());
  if (state) claimIfOrphaned(state);
  session = new Session(role, state, opts.profile, {
    update: (s, events) => {
      if (!events.length) resetLog(s);
      else appendLog(events);
      autosave();
      render();
    },
    error: (m) => local(m, "error"),
    status: (t) => {
      local(t, "sys");
      render();
    },
  });
  if (state) {
    resetLog(state);
    if (!state.party.some((c) => c.ownerId === playerId)) {
      session.dispatch({ type: "join", actor: "", playerId, name: opts.profile.name, cls: opts.profile.cls });
    }
    render();
  }
  if (opts.net) {
    local(`Connecting to room "${opts.net.room}"…`, "sys");
    try {
      const t = await connectTrystero(opts.net);
      session.attach(t);
      local(role === "host" ? `Hosting. Friends join with room code "${opts.net.room}".` : "Looking for the host…", "sys");
    } catch (e) {
      local(`Network error: ${(e as Error).message}`, "error");
    }
    render();
  }
  cmd.focus();
}

// ------------------------------------------------------------------ start dialog
const dlg = $<HTMLDialogElement>("#start");
const form = $<HTMLFormElement>("#startform");

function syncMode() {
  const mode = (form.elements.namedItem("mode") as RadioNodeList).value;
  form.querySelectorAll<HTMLElement>("[data-show]").forEach((el) => {
    el.hidden = !el.dataset.show!.split(" ").includes(mode);
  });
  const auto = listSlots().some((x) => x.slot === "auto");
  $("#continue").hidden = !(auto && mode === "local");
  $("#hostsave").hidden = !(auto && mode === "host");
  (form.elements.namedItem("seed") as HTMLInputElement).required = mode !== "guest";
  (form.elements.namedItem("room") as HTMLInputElement).required = mode !== "local";
  $<HTMLButtonElement>("#go").textContent = mode === "guest" ? "Join" : mode === "host" ? "Host new world" : "New world";
}

function openStart(seed = "") {
  const f = form.elements;
  const saved = JSON.parse(localStorage.getItem(LS + "profile") ?? "{}");
  (f.namedItem("seed") as HTMLInputElement).value = seed || randomSeed();
  (f.namedItem("name") as HTMLInputElement).value ||= saved.name ?? "";
  (f.namedItem("cls") as HTMLSelectElement).value = saved.cls ?? "fighter";
  const r = uiRng();
  (f.namedItem("room") as HTMLInputElement).value ||= `${r.pick(WORDS)}-${r.pick(WORDS)}-${r.int(100, 999)}`;
  for (const k of ["turnUrl", "turnUser", "turnCred"]) (f.namedItem(k) as HTMLInputElement).value ||= localStorage.getItem(LS + k) ?? "";
  $("#starterr").textContent = "";
  syncMode();
  dlg.showModal();
}

function formOpts() {
  const v = (k: string) => (form.elements.namedItem(k) as HTMLInputElement).value.trim();
  const profile: Profile = { playerId, name: v("name") || "Wanderer", cls: v("cls") as ClassId };
  localStorage.setItem(LS + "profile", JSON.stringify({ name: profile.name, cls: profile.cls }));
  for (const k of ["turnUrl", "turnUser", "turnCred"]) localStorage.setItem(LS + k, v(k));
  const net: NetConfig = {
    room: v("room"),
    password: v("password"),
    turn: v("turnUrl") ? [{ urls: v("turnUrl"), username: v("turnUser") || undefined, credential: v("turnCred") || undefined }] : [],
  };
  return { mode: (form.elements.namedItem("mode") as RadioNodeList).value as Role, seed: v("seed"), profile, net };
}

form.addEventListener("change", syncMode);
$("#reroll").addEventListener("click", () => ((form.elements.namedItem("seed") as HTMLInputElement).value = randomSeed()));
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const o = formOpts();
  dlg.close();
  void start(o.mode, { seed: o.seed, profile: o.profile, net: o.mode === "local" ? undefined : o.net });
});
for (const [id, role] of [["#continue", "local"], ["#hostsave", "host"]] as const) {
  $(id).addEventListener("click", () => {
    const o = formOpts();
    try {
      const st = loadSlot("auto")!;
      dlg.close();
      void start(role, { state: st, profile: o.profile, net: role === "host" ? o.net : undefined });
    } catch (e) {
      $("#starterr").textContent = (e as Error).message;
    }
  });
}
dlg.addEventListener("cancel", (e) => {
  if (!session) e.preventDefault();
});

// ------------------------------------------------------------------ recruit dialog
const rdlg = $<HTMLDialogElement>("#recruit");
rdlg.addEventListener("close", () => {
  if (rdlg.returnValue !== "ok" || !session) return;
  const f = $<HTMLFormElement>("#recruitform").elements;
  const name = (f.namedItem("name") as HTMLInputElement).value;
  const cls = (f.namedItem("cls") as HTMLSelectElement).value as ClassId;
  session.dispatch({ type: "join", actor: "", playerId, name, cls });
  (f.namedItem("name") as HTMLInputElement).value = "";
});

// ------------------------------------------------------------------ wiring
$("#cmdform").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = cmd.value.trim();
  if (!text) return;
  history.push(text);
  histIdx = history.length;
  cmd.value = "";
  run(text);
});
cmd.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && histIdx > 0) cmd.value = history[--histIdx];
  else if (e.key === "ArrowDown") cmd.value = history[++histIdx] ?? ((histIdx = history.length), "");
  else return;
  e.preventDefault();
});
document.addEventListener("click", (e) => {
  const el = e.target as HTMLElement;
  const btn = el.closest<HTMLElement>("[data-cmd]");
  if (btn) {
    run(btn.dataset.cmd!);
    return;
  }
  if (el.closest("#addchar")) return rdlg.showModal();
  if (el.id === "btn-menu") return openStart(session?.state?.seed);
  const card = el.closest<HTMLElement>(".card.mine");
  if (card) {
    active = card.dataset.char!;
    render();
  }
});

openStart();
