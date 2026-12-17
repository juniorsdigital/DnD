import type { GameState } from "../game/state";
import { chunkKey, getChunk } from "../world/gen";
import { BIOMES } from "../world/tables";

const POI_GLYPH = { town: "H", dungeon: "D", ruin: "R" } as const;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** ASCII map centred on the party. Unseen tiles are blank; seen-but-unvisited are dimmed. */
export function renderMap(s: GameState, w = 31, h = 17): string {
  const seen = new Set(s.seen);
  const visited = new Set(s.visited);
  const cx = s.position.x, cy = s.position.y;
  const rows: string[] = [];
  for (let y = cy - (h >> 1); y <= cy + (h >> 1); y++) {
    let row = "";
    for (let x = cx - (w >> 1); x <= cx + (w >> 1); x++) {
      const k = chunkKey(x, y);
      if (x === cx && y === cy) {
        row += `<span class="me">@</span>`;
        continue;
      }
      if (!seen.has(k)) {
        row += " ";
        continue;
      }
      const c = getChunk(s.seed, x, y, s.genVersion);
      const fog = visited.has(k) ? "" : " fogged";
      if (c.poi) row += `<span class="poi${fog}" title="${esc(c.poi.name)}">${POI_GLYPH[c.poi.kind]}</span>`;
      else row += `<span class="b-${c.biome}${fog}">${esc(BIOMES[c.biome].glyph)}</span>`;
    }
    rows.push(row);
  }
  return rows.join("\n");
}

export function legend(): string {
  const b = Object.values(BIOMES).map((i) => `${i.glyph} ${i.name}`).join("  ");
  return `@ you  H town  D dungeon  R ruin  ${b}`;
}
