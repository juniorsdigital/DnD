# Seedworld

A browser D&D text adventure on a seeded, infinite world. It has solo play and serverless P2P co-op, and needs no backend.

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # determinism, rules, saves, netcode
npm run build    # static site in dist/ (works on GitHub Pages or any static host)
```

## Deploy (GitHub Pages)
`.github/workflows/deploy.yml` tests, builds and deploys on every push to `main`, or on demand from the Actions tab.

To set it up once:
1. In the repo, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
2. Pages on a private repo needs a paid GitHub plan (Pro, Team or Enterprise). On a free plan, make the repo public.
3. Merge to `main`. The site URL appears on the workflow run and under Settings → Pages.

## How it is built

| Layer | File | Notes |
|---|---|---|
| PRNG and hash | `src/core/rng.ts` | `cyrb128` hash and `sfc32` PRNG. Integer math only (`Math.imul`, `>>> 0`). |
| Dice | `src/core/dice.ts` | `roll(rng, "2d6+3")`, `d20(rng, bonus, "adv" \| "dis")` |
| Noise | `src/core/noise.ts` | Fixed-point integer value noise, so biome branches match on every platform. |
| World gen | `src/world/gen.ts` | `getChunk(seed, x, y, genVersion)`, `getPoi(...)`, a generator registry. |
| Rules | `src/rules/character.ts` | SRD subset: 6 abilities, proficiency, HP/AC, 4 classes, XP/levels. |
| Game | `src/game/reducer.ts` | Pure `reduce(state, action) → { state, events, error? }`. |
| Saves | `src/save/save.ts` | Seed plus deltas. Slots, autosave, JSON export/import, migrations. |
| Net | `src/net/session.ts`, `src/net/trystero.ts` | A host-authoritative session over Trystero (WebRTC). |
| UI | `src/ui/*` | Command box, ASCII map with fog of war, log, party and combat panels. |

### Determinism rules
- Each location gets its own stream, `rngFor(seed, subsystem, x, y)`. There is no global stream, so the order of exploration doesn't matter.
- Subsystems (`terrain`, `disc`, `poi`, `weather`) have separate streams. Adding one never reshuffles the others.
- Each POI gets a sub-seed. That sub-seed drives its name, rooms, mobs, loot and NPCs.
- **If you change generator output, add a new version.** Register `GENERATORS[2]` in `gen.ts` and bump `CURRENT_GEN_VERSION`. Old saves keep the generator recorded in their `genVersion`. A golden-digest test in `tests/world.test.ts` fails if v1 output drifts.

### Game-time dice
Rolls come from `rngFor(rngSecret, "play", rngCounter)`. The counter is saved, so reloading cannot re-roll a result. The secret never leaves the host, so guests can't predict rolls.

### Saves
A save contains `genVersion`, `seed`, `tick`, `party`, `position`, `visited`, `seen`, `deltas` and `rngCounter`. A delta is keyed by chunk and then by entity id, for example `"r3.chest": {opened:true}` or `"r1-r4": {unlocked:true}`. Loading a location means base generation plus its delta. `saveVersion` tracks the save format, and `MIGRATIONS` in `save.ts` upgrades old files.

### Multiplayer
- **Trystero (Nostr strategy).** You join a room by code with no server of your own, and it works from a static host. Public Nostr relays carry only the introduction. Game traffic is direct WebRTC.
- **The host is authoritative.** Guests send intents. The host validates ownership, reduces the action (rolling all dice) and broadcasts the new public state plus events. The map is never sent, because each client rebuilds it from the seed.
- **Returning players.** A returning player is matched to their character sheet by a persistent `playerId`.
- **Host migration.** Every broadcast is a snapshot. If the host leaves, the remaining peer with the lowest id takes over, using a fresh dice secret.
- **TURN.** Players behind strict or symmetric NATs need a TURN server. Enter one under *TURN server* in the start dialog. For production, budget for a small hosted TURN service.

## Playing
Type `help`. The basics are `n/s/e/w/ne/...` to travel, `search`, `enter`, `go N`, `open`, `take`, `talk N`, `attack N`, `cast firebolt 1`, `cast cure Orin`, `use potion`, `flee` and `rest`. Travel costs hours by terrain. The party eats one ration each per day. Encounter odds rise at night and danger grows with distance from the starting town.

## License notes
This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC, available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. Do not use the "Dungeons & Dragons" trademark in a shipped product's name or branding.
