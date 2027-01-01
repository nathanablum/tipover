import { useEffect, useRef, useState } from "grok/canvas";
import type { ChangeEvent, CSSProperties, PointerEvent, KeyboardEvent, SyntheticEvent } from "grok/canvas";

// Colors are fixed and do not come from useGrokTheme, so light and dark hosts match.
type Grid = number[][];
type Mode = "1" | "2" | "3" | "4" | "5" | "6" | "free";
type Piece = { shape: number[][]; color: number; used: boolean };
type Clears = { rows: number[]; cols: number[] };
type Move = { color: number; fromR: number; fromC: number; toR: number; toC: number };
type Contact = { r: number; c: number };
type Anim =
  | { kind: "clear"; clears: Clears; t0: number }
  | { kind: "fall"; moves: Move[]; t0: number; dur: number }
  | { kind: "rotate"; from: Grid; groups: number[][]; t0: number; dur: number }
  | { kind: "settle"; grid: Grid; groups: number[][]; contacts: Contact[]; t0: number };
type Drag = { index: number; piece: Piece; x: number; y: number; r: number | null; c: number | null; startedAt?: number };
type Layout = { cssW: number; cssH: number; pad: number; board: number; boardH: number; boardLeft: number; cellW: number; cellH: number; trayTop: number; trayH: number; traySlot: number };
type Input = { clientX: number; clientY: number; pointerId: number; pointerType: string; buttons: number };
type UI = { mode: Mode; score: number; best: number; tips: number; busy: boolean; gameOver: boolean; preview: boolean; hint: "piece" | "tip" | null; tipPop: number; tutorial: boolean; used: number; won: boolean; next: Piece[]; endlessProgress: number; moves: number; cleared: number; refillPop: number; cap: number; capPop: number; chainPop: number; chainMult: number; muted: boolean; volume: number; audioRunning: boolean; presentation: "old" | "new"; stats: RunStats; progress: Progress; goldThisRun: boolean; goals: GoalsUI; newBest?: boolean };
type Game = {
  loadMode: (next: Mode) => void;
  restart: () => void;
  analyticsQuit: () => void;
  down: (ev: Input) => void;
  move: (ev: Input) => void;
  up: (ev: Input) => void;
  startPreview: () => void;
  endPreview: (commit: boolean) => void;
  toggleMute: () => void;
  setVolume: (value: number, previewSound?: boolean) => void;
  setPresentation: (next: "old" | "new") => void;
  playSound: (event: SoundEvent) => void;
  clearPending: () => void;
  setTheme: (theme: ThemeId) => void;
  runLog: () => string;
  resize: () => void;
  dispose: () => void;
};

type RunRecord = { mode: Mode; version: "old" | "new"; started: number; ended: string | null; elapsedMs: number };
type RunStats = { started: number; old: number; newer: number; endings: Record<string, number>; endlessMinutes: number; recent: string[] };

const N = 6;
const COLORS = ["#e85d4c", "#f0a202", "#3dba7a", "#3d8bfd", "#c46bdf", "#ef7b45", "#4ecdc4"];
const NEW_COLORS = ["#e36a4a", "#e0a13a", "#3eae78", "#3f86d6", "#b56ad4", "#d97845", "#2aa8a0"];
const SHAPES = [
  [[1]],
  [[1, 1]],
  [[1], [1]],
  [[1, 1, 1]],
  [[1], [1], [1]],
  [[1, 1], [1, 1]],
  [[1, 0], [1, 1]],
  [[1, 0], [1, 0], [1, 1]],
  [[1, 1, 1], [0, 1, 0]],
  [[1, 1, 1, 1]],
];
const WEIGHTS = [3, 3, 3, 2, 2, 2, 2, 2, 2, 1];
const PUZZLES: Record<"1" | "2" | "3" | "4" | "5" | "6", { board: string[]; tray: number[]; limit: number; goal: number; followups: number[][] }> = {
  "4": {
    board: ["......", "...44.", ".3b44.", ".3.22.", ".f.22.", "1111.."],
    tray: [8, 0, 1],
    limit: 6,
    goal: 6,
    followups: [[9, 2, 1], [0, 1, 3], [2, 4, 5], [9, 2, 1], [0, 1, 3], [2, 4, 5]],
  },
  "5": {
    board: ["555...", ".5..22", ".44.22", "..4111", "....1.", "b3333."],
    tray: [6, 1, 4],
    limit: 7,
    goal: 7,
    followups: [[9, 2, 1], [0, 1, 3], [2, 4, 5], [9, 2, 1], [0, 1, 3], [2, 4, 5]],
  },
  "6": {
    board: [".64444", ".6555.", "77a5..", "3..d..", "11...2", "11b..2"],
    tray: [1, 3, 9],
    limit: 8,
    goal: 8,
    followups: [[9, 2, 1], [0, 1, 3], [2, 4, 5], [9, 2, 1], [0, 1, 3], [2, 4, 5]],
  },
  "1": {
    board: ["......", "...44.", ".3.44.", ".3.22.", ".3.22.", "1111.."],
    tray: [8, 0, 1],
    limit: 6,
      goal: 6,
    followups: [[9, 2, 1], [0, 1, 3]],
  },
  "2": {
    board: ["555...", ".5..22", ".44422", "..4111", "....1.", ".3333."],
    tray: [6, 1, 4],
    limit: 7,
      goal: 7,
    followups: [[9, 2, 1], [0, 1, 3], [2, 4, 5]],
  },
  "3": {
    board: [".64444", ".6555.", "7775..", "3.....", "11...2", "11...2"],
    tray: [1, 3, 9],
    limit: 8,
      goal: 8,
    followups: [[9, 2, 1], [0, 1, 3], [2, 4, 5]],
  },
};

function emptyGrid(): Grid {
  return Array.from({ length: N }, () => Array<number>(N).fill(0));
}
function clone(g: Grid): Grid { return g.map((r: number[]) => r.slice()); }
function parseBoard(rows: string[]): { grid: Grid; groups: number[][] } {
  const ids = new Map<string, number>();
  let next = 1;
  const groups = rows.map((s: string) => [...s].map((ch: string) => {
    if (ch === ".") return 0;
    if (!ids.has(ch)) ids.set(ch, next++);
    return ids.get(ch) || 0;
  }));
  const grid = rows.map((s: string, r: number) => [...s].map((ch: string, c: number) => (ch === "." ? 0 : 1 + ((ch.charCodeAt(0) + r + c) % COLORS.length))));
  return { grid, groups };
}
function emptyGroups(): number[][] {
  return Array.from({ length: N }, () => Array<number>(N).fill(0));
}
function cloneGroups(g: number[][]): number[][] { return g.map((r: number[]) => r.slice()); }
function rotateGroups(g: number[][]): number[][] {
  const o = emptyGroups();
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) o[c][N - 1 - r] = g[r][c];
  return o;
}
function applyGroupClears(groups: number[][], clears: Clears): number[][] {
  const o = cloneGroups(groups);
  for (const r of clears.rows) for (let c = 0; c < N; c++) o[r][c] = 0;
  for (const c of clears.cols) for (let r = 0; r < N; r++) o[r][c] = 0;
  return o;
}
function splitFragments(groups: number[][], grid: Grid, nextId: number): number {
  const seen = Array.from({ length: N }, () => Array<boolean>(N).fill(false));
  let id = nextId;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (!grid[r][c] || seen[r][c]) continue;
    const gid = groups[r][c];
    const stack: number[][] = [[r, c]];
    seen[r][c] = true;
    const comp: number[][] = [];
    while (stack.length) {
      const cur = stack.pop() as number[];
      comp.push(cur);
      for (const [dr, dc] of dirs) {
        const nr = cur[0] + dr, nc = cur[1] + dc;
        if (nr < 0 || nc < 0 || nr >= N || nc >= N || seen[nr][nc] || !grid[nr][nc] || groups[nr][nc] !== gid) continue;
        seen[nr][nc] = true;
        stack.push([nr, nc]);
      }
    }
    for (const [cr, cc] of comp) groups[cr][cc] = id;
    id++;
  }
  return id;
}
function rigidGravity(grid: Grid, groups: number[][]): { grid: Grid; groups: number[][]; moves: Move[] } {
  const g = clone(grid);
  const ids = cloneGroups(groups);
  const origin = new Map<string, { r: number; c: number }>();
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (g[r][c]) origin.set(r + "," + c, { r, c });
  let moved = true, guard = 0;
  while (moved && guard++ < 48) {
    moved = false;
    const map = new Map<number, number[][]>();
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (!g[r][c]) continue;
      const id = ids[r][c];
      if (!map.has(id)) map.set(id, []);
      (map.get(id) as number[][]).push([r, c]);
    }
    const list = [...map.entries()].map((entry: [number, number[][]]) => ({ id: entry[0], cs: entry[1], bottom: Math.max(...entry[1].map((x: number[]) => x[0])) }));
    list.sort((a: { bottom: number }, b: { bottom: number }) => b.bottom - a.bottom);
    for (const group of list) {
      let falling = true;
      while (falling) {
        for (const [r, c] of group.cs) {
          const nr = r + 1;
          if (nr >= N) { falling = false; break; }
          const below = g[nr][c];
          if (below && !group.cs.some(([gr, gc]: number[]) => gr === nr && gc === c)) { falling = false; break; }
        }
        if (!falling) break;
        const saved = group.cs.map(([r, c]: number[]) => ({ color: g[r][c], id: ids[r][c], from: origin.get(r + "," + c) }));
        for (const [r, c] of group.cs) { g[r][c] = 0; ids[r][c] = 0; origin.delete(r + "," + c); }
        group.cs = group.cs.map(([r, c]: number[]) => [r + 1, c]);
        group.cs.forEach(([r, c]: number[], i: number) => {
          g[r][c] = saved[i].color;
          ids[r][c] = saved[i].id;
          if (saved[i].from) origin.set(r + "," + c, saved[i].from as { r: number; c: number });
        });
        moved = true;
      }
    }
  }
  const moves: Move[] = [];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (!g[r][c]) continue;
    const from = origin.get(r + "," + c);
    if (from) moves.push({ color: g[r][c], fromR: from.r, fromC: from.c, toR: r, toC: c });
  }
  return { grid: g, groups: ids, moves };
}
function shapeCells(shape: number[][]): number[][] {
  const cells: number[][] = [];
  for (let r = 0; r < shape.length; r++)
    for (let c = 0; c < shape[r].length; c++)
      if (shape[r][c]) cells.push([r, c]);
  return cells;
}
function randomShape(endlessScore?: number): number {
  const difficulty = endlessScore === undefined ? 0 : Math.min(1, endlessScore / 200);
  const weights = WEIGHTS.map((w: number, i: number) => {
    if (endlessScore === undefined) return w;
    const size = SHAPES[i].reduce((a: number, row: number[]) => a + row.reduce((b: number, c: number) => b + c, 0), 0);
    if (size <= 2) return w * (1 - difficulty * 0.85);
    return w * (1 + difficulty * (size === 4 ? 2 : 1));
  });
  const total = weights.reduce((a: number, b: number) => a + b, 0);
  let n = Math.random() * total;
  for (let i = 0; i < SHAPES.length; i++) {
    n -= weights[i];
    if (n <= 0) return i;
  }
  return 0;
}
function makePiece(shapeIndex: number): Piece {
  return { shape: SHAPES[shapeIndex], color: 1 + Math.floor(Math.random() * COLORS.length), used: false };
}
function canPlace(g: Grid, piece: Piece, r0: number, c0: number): boolean {
  for (const [r, c] of shapeCells(piece.shape)) {
    const rr = r0 + r, cc = c0 + c;
    if (rr < 0 || cc < 0 || rr >= N || cc >= N || g[rr][cc]) return false;
  }
  return true;
}
function place(g: Grid, piece: Piece, r0: number, c0: number) {
  for (const [r, c] of shapeCells(piece.shape)) g[r0 + r][c0 + c] = piece.color;
}
function fitsAnywhere(g: Grid, piece: Piece | null): boolean {
  if (!piece || piece.used) return false;
  const h = piece.shape.length, w = piece.shape[0].length;
  for (let r = 0; r <= N - h; r++)
    for (let c = 0; c <= N - w; c++)
      if (canPlace(g, piece, r, c)) return true;
  return false;
}
function findClears(g: Grid): Clears {
  const rows: number[] = [], cols: number[] = [];
  for (let r = 0; r < N; r++) if (g[r].every(Boolean)) rows.push(r);
  for (let c = 0; c < N; c++) if (g.every((row: number[]) => row[c])) cols.push(c);
  return { rows, cols };
}
function applyClears(g: Grid, clears: Clears): Grid {
  const o = clone(g);
  for (const r of clears.rows) for (let c = 0; c < N; c++) o[r][c] = 0;
  for (const c of clears.cols) for (let r = 0; r < N; r++) o[r][c] = 0;
  return o;
}
function rotateCW(g: Grid): Grid {
  const o = emptyGrid();
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) o[c][N - 1 - r] = g[r][c];
  return o;
}
function gravity(g: Grid): { grid: Grid; moves: Move[] } {
  const o = emptyGrid();
  const moves: Move[] = [];
  for (let c = 0; c < N; c++) {
    let w = N - 1;
    for (let r = N - 1; r >= 0; r--) {
      if (!g[r][c]) continue;
      o[w][c] = g[r][c];
      moves.push({ color: g[r][c], fromR: r, fromC: c, toR: w, toC: c });
      w--;
    }
  }
  return { grid: o, moves };
}
type TipFrame = { grid: Grid; groups: number[][]; clears: Clears | null; link: number };
function simulateTip(g: Grid, groups: number[][], nextId: number) {
  const rotated = rotateCW(g);
  const rotatedGroups = rotateGroups(groups);
  const fell = rigidGravity(rotated, rotatedGroups);
  let cur = fell.grid;
  let ids = fell.groups;
  const landed = clone(cur);
  const waves: Clears[] = [];
  const frames: TipFrame[] = [{ grid: clone(cur), groups: cloneGroups(ids), clears: null, link: 0 }];
  let id = nextId;
  for (let i = 0; i < 8; i++) {
    const clears = findClears(cur);
    if (!clears.rows.length && !clears.cols.length) break;
    waves.push(clears);
    frames.push({ grid: clone(cur), groups: cloneGroups(ids), clears, link: waves.length });
    cur = applyClears(cur, clears);
    ids = applyGroupClears(ids, clears);
    id = splitFragments(ids, cur, id);
    const drop = rigidGravity(cur, ids);
    cur = drop.grid;
    ids = drop.groups;
    frames.push({ grid: clone(cur), groups: cloneGroups(ids), clears: null, link: waves.length });
  }
  return { rotated, landed, waves, final: cur, finalGroups: ids, nextId: id, frames, fallMoves: fell.moves };
}


const PUZZLE_IDS: Mode[] = ["1", "2", "3", "4", "5", "6"];
const BUILD_VERSION = "lb-10";
const PROGRESS_KEY = "tipover-spite-tower";
type GoldKind = "chain" | "finishChain" | "overhang" | "setup" | "combo";
const GOLD: Record<string, { kind: GoldKind; text: string }> = {
  "1": { kind: "chain", text: "Gold: use TIP OVER to chain 2+ waves and win." },
  "2": { kind: "chain", text: "Gold: use TIP OVER to chain 2+ waves and win." },
  "3": { kind: "finishChain", text: "Gold: finish the puzzle with a chain." },
  "4": { kind: "overhang", text: "Gold: win with a chain that uses an overhang." },
  "5": { kind: "setup", text: "Gold: TIP OVER without clearing; use it again to chain." },
  "6": { kind: "combo", text: "Gold: TIP OVER to set up, then chain an overhang." },
};
type BoardSnap = { grid: Grid; groups: number[][] };
type Progress = { solved: string[]; gold: string[]; boards: Record<string, BoardSnap>; best: Record<string, number>; pendingCollapse: string | null };
function emptyProgress(): Progress { return { solved: [], gold: [], boards: {}, best: {}, pendingCollapse: null }; }
function readProgress(): Progress {
  const p = emptyProgress();
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return p;
    const v = JSON.parse(raw) as Partial<Progress>;
    if (Array.isArray(v.solved)) p.solved = v.solved.filter((x: string) => PUZZLE_IDS.includes(x as Mode));
    if (Array.isArray(v.gold)) p.gold = v.gold.filter((x: string) => PUZZLE_IDS.includes(x as Mode));
    if (v.boards && typeof v.boards === "object") p.boards = v.boards;
    if (v.best && typeof v.best === "object") p.best = v.best;
    if (typeof v.pendingCollapse === "string") p.pendingCollapse = v.pendingCollapse;
  } catch { /* Start with empty progress. */ }
  return p;
}
function writeProgress(p: Progress) {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch { /* Progress stays in memory. */ }
}
function tipInfo(grid: Grid, groups: number[][], nextId: number) {
  const rg = rotateGroups(groups);
  const rot = rotateCW(grid);
  const land = rigidGravity(rot, rg);
  const over = overhangIds(land.grid, land.groups);
  let g = land.grid, ids = land.groups, id = nextId;
  const waves: number[] = [];
  let overhangUsed = false;
  for (let i = 0; i < 8; i++) {
    const cl = findClears(g);
    const n = cl.rows.length + cl.cols.length;
    if (!n) break;
    const inClear = (r: number, c: number) => cl.rows.includes(r) || cl.cols.includes(c);
    for (const o of overhangIds(g, ids)) {
      for (const [r, c] of o.cells) {
        if (inClear(r, c)) overhangUsed = true;
        if (r < N - 1 && g[r + 1][c] && ids[r + 1][c] !== o.id && inClear(r + 1, c)) overhangUsed = true;
      }
    }
    void over;
    waves.push(n);
    g = applyClears(g, cl);
    ids = applyGroupClears(ids, cl);
    id = splitFragments(ids, g, id);
    const fell = rigidGravity(g, ids);
    g = fell.grid;
    ids = fell.groups;
  }
  return { waves: waves.length, lines: waves.reduce((a: number, b: number) => a + b, 0), overhangUsed };
}
function overhangIds(grid: Grid, groups: number[][]): { id: number; cells: number[][] }[] {
  const map = new Map<number, number[][]>();
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (!grid[r][c]) continue;
    const id = groups[r][c];
    if (!map.has(id)) map.set(id, []);
    (map.get(id) as number[][]).push([r, c]);
  }
  const out: { id: number; cells: number[][] }[] = [];
  for (const [id, cs] of map) {
    if (cs.length < 2) continue;
    let support = false, hanging = 0;
    for (const [r, c] of cs) {
      if (r === N - 1) { support = true; continue; }
      if (!grid[r + 1][c]) hanging++;
      else if (groups[r + 1][c] !== id) support = true;
    }
    if (support && hanging > 0) out.push({ id, cells: cs });
  }
  return out;
}

const ENDLESS_MOVES = 8;

const INITIAL: UI = { mode: "1", score: 0, best: 0, tips: 0, busy: false, gameOver: false, preview: false, hint: "piece", tipPop: 0, tutorial: false, used: 0, won: false, next: [], endlessProgress: 0, moves: 6, cleared: 0, refillPop: 0, cap: 6, capPop: 0, chainPop: 0, chainMult: 0, muted: false, volume: 60, audioRunning: false, presentation: "new", stats: { started: 0, old: 0, newer: 0, endings: {}, endlessMinutes: 0, recent: [] }, progress: emptyProgress(), goldThisRun: false, goals: { done: [], counters: emptyCounters(), theme: "classic", unlocked: ["classic"], toasts: [], runDone: [], runStartDone: 0 } };

const ANIMATION_CSS = `
@keyframes tipover-fill { 0% { transform: scale(0.2); } 65% { transform: scale(1.25); } 100% { transform: scale(1); } }
@keyframes tipover-pop { 0% { opacity: 0; transform: translateY(8px) scale(0.7); } 18% { opacity: 1; transform: translateY(0) scale(1.12); } 70% { opacity: 1; transform: translateY(-10px) scale(1); } 100% { opacity: 0; transform: translateY(-22px) scale(1); } }
@keyframes tipover-arrow { 0%, 100% { transform: translateY(-5px); } 50% { transform: translateY(3px); } }
@keyframes tipover-glow { 0%, 100% { box-shadow: 0 0 0 2px var(--tipover-glow), 0 0 6px 2px var(--tipover-glow); } 50% { box-shadow: 0 0 0 3px var(--tipover-glow), 0 0 18px 6px var(--tipover-glow); } }
@keyframes st-fall { 0% { transform: translate(0, 0) rotate(0deg); opacity: 1; } 35% { transform: translate(6px, 10px) rotate(8deg); opacity: 1; } 100% { transform: translate(28px, 150px) rotate(62deg); opacity: 0; } }
.st-fall { animation: st-fall 1100ms ease-in forwards; }
@keyframes goals-toast { 0% { opacity: 0; transform: translate(-50%, -12px) scale(0.85); } 10% { opacity: 1; transform: translate(-50%, 0) scale(1.04); } 16% { transform: translate(-50%, 0) scale(1); } 82% { opacity: 1; } 100% { opacity: 0; transform: translate(-50%, -6px); } }
.tipover-fill { transform-box: fill-box; transform-origin: center; animation: tipover-fill 380ms ease-out; }
`;

function findContacts(grid: Grid, groups: number[][]): Contact[] {
  const out: Contact[] = [];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    if (!grid[r][c]) continue;
    if (r === N - 1) { out.push({ r, c }); continue; }
    if (grid[r + 1][c] && groups[r + 1][c] !== groups[r][c]) out.push({ r, c });
  }
  return out;
}

type SoundEvent = "enable" | "ui" | "place" | "invalid" | "clear" | "multi" | "tip" | "settle" | "chain" | "cap" | "over" | "win" | "collapse" | "gold";

// Echo: shared procedural sound engine. The same engine renders the review samples offline.
function createTipoverSound(c: BaseAudioContext, initialVolume: number, onEvent?: (event: SoundEvent, played: boolean, step: number) => void) {
  let seed = 0x51f15e;
  function rand(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const high = c.createBiquadFilter();
  high.type = "highpass";
  high.frequency.value = 160;
  high.Q.value = 0.5;
  const low = c.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.value = 2400;
  low.Q.value = 0.5;
  const master = c.createGain();
  master.gain.value = 0.20;
  const volume = c.createGain();
  volume.gain.value = Math.max(0, Math.min(100, initialVolume)) / 100;
  // A static soft limiter avoids the inconsistent automatic makeup gain of the browser compressor.
  const limiter = c.createWaveShaper();
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    const a = Math.abs(x);
    // Transparent below 0.12; smoothly limits anything louder below 0.30.
    const y = a <= 0.12 ? a : 0.12 + 0.18 * Math.tanh((a - 0.12) / 0.18);
    curve[i] = Math.sign(x) * y;
  }
  limiter.curve = curve;
  limiter.oversample = "2x";
  high.connect(low);
  low.connect(master);
  master.connect(volume);
  volume.connect(limiter);
  limiter.connect(c.destination);

  const noise = c.createBuffer(1, Math.floor(c.sampleRate * 1), c.sampleRate);
  const data = noise.getChannelData(0);
  let smooth = 0;
  for (let i = 0; i < data.length; i++) {
    smooth = 0.65 * smooth + 0.35 * (rand() * 2 - 1);
    data[i] = smooth * 1.8;
  }

  type Group = {
    event: SoundEvent;
    priority: number;
    out: GainNode;
    start: number;
    end: number;
    sources: AudioScheduledSourceNode[];
    nodes: AudioNode[];
    level: number;
    initial: number;
    remaining: number;
  };
  let groups: Group[] = [];
  const last: Partial<Record<SoundEvent, number>> = {};
  const priority: Record<SoundEvent, number> = {
    ui: 1, enable: 2, place: 2, settle: 2, invalid: 2,
    tip: 3, cap: 4, clear: 5, multi: 5, chain: 5, over: 6, win: 6, collapse: 6, gold: 6,
  };
  const cooldown: Record<SoundEvent, number> = {
    enable: 0, ui: 0.07, place: 0.045, invalid: 0.16, clear: 0.08,
    multi: 0.08, tip: 0.1, settle: 0.15, chain: 0.08, cap: 0.15, over: 0.3, win: 0.3, collapse: 0.3, gold: 0.3,
  };

  function setLevel(g: Group, level: number, seconds: number) {
    const now = c.currentTime;
    const p = g.out.gain;
    // Use the scheduled target as a conservative starting point only when needed.
    const current = typeof p.value === "number" ? p.value : g.level;
    p.cancelScheduledValues(now);
    p.setValueAtTime(current, now);
    p.linearRampToValueAtTime(level, now + seconds);
    g.level = level;
  }
  function fadeOut(g: Group, seconds = 0.035) {
    setLevel(g, 0, seconds);
    const stop = c.currentTime + seconds + 0.01;
    for (const s of g.sources) {
      try { s.stop(stop); } catch { /* Already stopped. */ }
    }
    g.end = stop;
    groups = groups.filter((x: Group) => x !== g);
  }

  function play(event: SoundEvent, step = 0): boolean {
    const now = c.currentTime;
    groups = groups.filter((g: Group) => g.end > now);
    const pri = priority[event];
    const previous = last[event];
    let duckedSettle = false;
    let skip = previous !== undefined && now - previous >= 0 && now - previous < cooldown[event];
    if (event === "ui" && last.enable !== undefined && now - last.enable < 0.6) skip = true;
    if (pri <= 3) {
      for (const g of groups) {
        // Let the audible body of a bigger event take precedence; ignore its quiet tail.
        const bodyEnd = g.end - Math.min(0.18, (g.end - g.start) * 0.3);
        if (g.priority > pri && now < bodyEnd) {
          // Keep one quiet landing cue under the tail of a clear.
          if (event === "settle" && g.priority < 6) duckedSettle = true;
          else skip = true;
        }
      }
    }
    // A cap reduction yields to a terminal sound.
    if (event === "cap" && groups.some((g: Group) => g.priority >= 6)) skip = true;
    if (skip) {
      if (onEvent) onEvent(event, false, step);
      return false;
    }
    last[event] = now;

    for (const g of groups.slice()) {
      if (g.priority < pri) {
        if (pri >= 6) fadeOut(g, 0.09);
        else setLevel(g, Math.min(g.level, g.initial * 0.35), 0.025);
      } else if (g.event === event || (pri >= 5 && g.priority === pri) || (pri <= 2 && g.priority <= 2)) {
        setLevel(g, Math.min(g.level, g.initial * 0.55), 0.025);
      } else if (event === "cap") {
        setLevel(g, Math.min(g.level, g.initial * 0.7), 0.025);
      }
    }
    while (groups.length >= 5) {
      let victim = groups[0];
      for (const g of groups) if (g.priority < victim.priority) victim = g;
      fadeOut(victim);
    }

    const out = c.createGain();
    const balance: Partial<Record<SoundEvent, number>> = {
      place: 0.85, settle: 0.9, invalid: 1.2, cap: 1.0, clear: 0.81, multi: 0.99, chain: 1.0, tip: 1.14, over: 1.15, win: 1.11, enable: 1.43, collapse: 1.0, gold: 1.0,
    };
    out.gain.value = (0.92 + rand() * 0.16) * (balance[event] ?? 1) * (duckedSettle ? 0.55 : 1);
    out.connect(high);
    const g: Group = { event, priority: pri, out, start: now, end: now, sources: [], nodes: [out], level: out.gain.value, initial: out.gain.value, remaining: 0 };
    groups.push(g);
    const melodic = event === "clear" || event === "multi" || event === "chain" || event === "over" || event === "win" || event === "cap" || event === "enable" || event === "collapse" || event === "gold";
    const pitch = 1 + (rand() * 2 - 1) * (melodic ? 0.004 : 0.02);
    let base = now + 0.003 + rand() * 0.006;
    if (event === "cap") base += 0.1;
    if ((event === "over" || event === "win")) base += 0.08;

    function envelope(at: number, dur: number, peak: number, attack: number): GainNode {
      const e = c.createGain();
      e.gain.setValueAtTime(0, at);
      e.gain.linearRampToValueAtTime(peak, at + attack);
      // A smooth release curve that reaches exactly zero.
      const values = new Float32Array(48);
      for (let i = 0; i < values.length; i++) {
        const x = i / (values.length - 1);
        values[i] = peak * (Math.exp(-4.5 * x) - Math.exp(-4.5)) / (1 - Math.exp(-4.5));
      }
      e.gain.setValueCurveAtTime(values, at + attack, dur - attack);
      e.connect(out);
      g.nodes.push(e);
      return e;
    }
    function run(source: AudioScheduledSourceNode, at: number, dur: number, offset?: number) {
      g.sources.push(source);
      g.remaining++;
      g.end = Math.max(g.end, at + dur + 0.01);
      source.onended = () => {
        source.disconnect();
        g.remaining--;
        if (g.remaining === 0) {
          for (const n of g.nodes) n.disconnect();
          groups = groups.filter((x: Group) => x !== g);
        }
      };
      if (offset !== undefined) (source as AudioBufferSourceNode).start(at, offset);
      else source.start(at);
      source.stop(at + dur + 0.005);
    }
    function note(freq: number, delay: number, dur: number, peak: number, glide = 1, attack = 0.009) {
      const at = base + (delay > 0 ? delay + rand() * 0.005 : 0);
      const f = freq * pitch;
      const e = envelope(at, dur, peak, attack);
      const parts: [number, number, OscillatorType][] = [[1, 0.78, "sine"], [2, 0.16, "sine"], [1, 0.16, "triangle"]];
      for (const [mult, amount, type] of parts) {
        const o = c.createOscillator();
        const w = c.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f * mult, at);
        if (glide !== 1) o.frequency.exponentialRampToValueAtTime(f * mult * glide, at + Math.min(dur, 0.12));
        w.gain.value = amount;
        o.connect(w);
        w.connect(e);
        g.nodes.push(w);
        run(o, at, dur);
      }
    }
    function texture(delay: number, dur: number, peak: number, from: number, to = from, attack = 0.007) {
      const at = base + (delay > 0 ? delay + rand() * 0.005 : 0);
      const s = c.createBufferSource();
      s.buffer = noise;
      const filter = c.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 0.7;
      filter.frequency.setValueAtTime(from * pitch, at);
      if (to !== from) filter.frequency.exponentialRampToValueAtTime(to * pitch, at + dur);
      const e = envelope(at, dur, peak, attack);
      s.connect(filter);
      filter.connect(e);
      g.nodes.push(filter);
      run(s, at, dur, rand() * Math.max(0, 0.95 - dur));
    }

    switch (event) {
      case "enable":
        note(392, 0, 0.13, 0.12);
        note(523.25, 0.075, 0.18, 0.12);
        break;
      case "ui":
        note(520, 0, 0.055, 0.075, 0.92, 0.006);
        texture(0, 0.035, 0.035, 1000);
        break;
      case "place":
        note(340, 0, 0.12, 0.19, 0.85, 0.007);
        texture(0, 0.065, 0.12, 850, 550);
        break;
      case "invalid":
        note(293.66, 0, 0.09, 0.13, 0.96);
        note(261.63, 0.085, 0.105, 0.11, 0.95);
        texture(0, 0.06, 0.06, 600);
        break;
      case "clear":
        note(523.25, 0, 0.25, 0.25);
        note(659.25, 0.085, 0.34, 0.27);
        texture(0, 0.16, 0.09, 900, 1400, 0.025);
        break;
      case "multi":
        note(392, 0, 0.25, 0.20);
        note(523.25, 0.08, 0.27, 0.22);
        note(659.25, 0.16, 0.30, 0.23);
        note(783.99, 0.24, 0.45, 0.27);
        texture(0, 0.22, 0.10, 800, 1500, 0.03);
        break;
      case "tip":
        texture(0, 0.38, 0.25, 450, 1200, 0.12);
        note(261.63, 0, 0.30, 0.11, 1.26, 0.045);
        break;
      case "settle":
        note(300, 0, 0.13, 0.15, 0.87, 0.01);
        texture(0, 0.08, 0.10, 650, 450, 0.009);
        note(375, 0.055, 0.11, 0.055, 0.94, 0.009);
        break;
      case "chain": {
        const ladder = [783.99, 880, 1046.5];
        const index = Math.max(0, Math.min(ladder.length - 1, step - 2));
        const f = ladder[index];
        note(f / 1.5, 0, 0.23, 0.16);
        note(f, 0.065, 0.45, 0.27);
        if (step >= 3) note(f / 2, 0.14, 0.48, 0.15);
        texture(0, 0.17, 0.08, 1000, 1500, 0.025);
        break;
      }
      case "cap":
        note(392, 0, 0.15, 0.17);
        note(329.63, 0.11, 0.19, 0.16);
        break;
      case "over":
        note(659.25, 0, 0.28, 0.17);
        note(523.25, 0.19, 0.30, 0.18);
        note(440, 0.38, 0.55, 0.20);
        texture(0, 0.12, 0.04, 650, 500, 0.02);
        break;
      case "collapse":
        note(392, 0, 0.16, 0.16, 0.9, 0.008);
        note(329.63, 0.11, 0.17, 0.15, 0.9, 0.008);
        note(261.63, 0.23, 0.20, 0.16, 0.88, 0.009);
        note(196, 0.40, 0.42, 0.20, 0.86, 0.012);
        texture(0.02, 0.46, 0.07, 700, 380, 0.06);
        texture(0.40, 0.30, 0.06, 420, 260, 0.03);
        break;
      case "gold":
        note(659.25, 0, 0.24, 0.16);
        note(783.99, 0.10, 0.26, 0.17);
        note(1046.5, 0.20, 0.30, 0.18);
        note(1318.5, 0.32, 0.62, 0.15);
        note(1046.5, 0.32, 0.58, 0.09);
        break;
      case "win":
        note(523.25, 0, 0.27, 0.20);
        note(659.25, 0.12, 0.28, 0.21);
        note(783.99, 0.24, 0.32, 0.22);
        note(1046.5, 0.38, 0.78, 0.19);
        note(783.99, 0.38, 0.76, 0.13);
        note(523.25, 0.38, 0.72, 0.12);
        break;
    }
    if (onEvent) onEvent(event, true, step);
    return true;
  }

  return {
    play,
    output: limiter,
    setVolume(value: number) {
      const now = c.currentTime;
      const current = volume.gain.value;
      volume.gain.cancelScheduledValues(now);
      volume.gain.setValueAtTime(current, now);
      volume.gain.linearRampToValueAtTime(Math.max(0, Math.min(100, value)) / 100, now + 0.025);
    },
    stopAll() {
      for (const g of groups.slice()) fadeOut(g);
    },
  };
}


// ---- Goals (goals-1) -------------------------------------------------------
// The main game is the former Endless mode. One goal is active at a time;
// progress is saved in localStorage and carries across runs.
const GOALS_KEY = "tipover-goals";
type ThemeId = "classic" | "neon" | "pastel" | "wood" | "gold";
type GoalKind = "placed" | "lines" | "tipsEarned" | "tipsUsed" | "runs" | "score" | "chain" | "chains" | "tipLines";
type GoalDef = { id: string; kind: GoalKind; target: number; text: string; reward: { theme: ThemeId } | { badge: string } };
const THEMES: Record<ThemeId, { name: string; colors: string[] }> = {
  classic: { name: "Classic", colors: NEW_COLORS },
  neon: { name: "Neon", colors: ["#ff3d8b", "#ffe600", "#39ff6a", "#00c8ff", "#c04dff", "#ff7a1a", "#00f0d0"] },
  pastel: { name: "Pastel", colors: ["#f4a6a0", "#f6d38b", "#a8dcb8", "#a6c8f0", "#d4b5ea", "#f6bd9a", "#a9e0dc"] },
  wood: { name: "Wood", colors: ["#a0522d", "#c68b4e", "#8b6b3d", "#6f4e37", "#b5651d", "#d2a679", "#7b5e3b"] },
  gold: { name: "Gold", colors: ["#d4a017", "#f2c94c", "#b8860b", "#e6be5a", "#c9971c", "#f7dc8a", "#a67c00"] },
};
const THEME_IDS: ThemeId[] = ["classic", "neon", "pastel", "wood", "gold"];
const GOALS: GoalDef[] = [
  { id: "place3", kind: "placed", target: 3, text: "Place 3 pieces", reward: { badge: "First Steps" } },
  { id: "clear1", kind: "lines", target: 1, text: "Clear a line", reward: { badge: "Line Clearer" } },
  { id: "earn1", kind: "tipsEarned", target: 1, text: "Earn a Tip Over", reward: { badge: "Charged Up" } },
  { id: "use1", kind: "tipsUsed", target: 1, text: "Use Tip Over", reward: { theme: "neon" } },
  { id: "lines10", kind: "lines", target: 10, text: "Clear 10 lines", reward: { badge: "Line Sweeper" } },
  { id: "score300", kind: "score", target: 300, text: "Score 300 in one run", reward: { badge: "Rising Star" } },
  { id: "chain2", kind: "chain", target: 2, text: "Land a chain x2", reward: { theme: "pastel" } },
  { id: "tip2", kind: "tipLines", target: 2, text: "Clear 2 lines with one Tip Over", reward: { badge: "Double Drop" } },
  { id: "runs5", kind: "runs", target: 5, text: "Play 5 runs", reward: { badge: "Regular" } },
  { id: "score600", kind: "score", target: 600, text: "Score 600 in one run", reward: { theme: "wood" } },
  { id: "chains3", kind: "chains", target: 3, text: "Land 3 chains", reward: { badge: "Chain Starter" } },
  { id: "lines150", kind: "lines", target: 150, text: "Clear 150 lines", reward: { badge: "Board Boss" } },
  { id: "score1000", kind: "score", target: 1000, text: "Score 1000 in one run", reward: { theme: "gold" } },
  { id: "runs15", kind: "runs", target: 15, text: "Play 15 runs", reward: { badge: "Veteran" } },
  { id: "chains8", kind: "chains", target: 8, text: "Land 8 chains", reward: { badge: "Chain Master" } },
  { id: "score1400", kind: "score", target: 1400, text: "Score 1400 in one run", reward: { badge: "High Roller" } },
  { id: "lines400", kind: "lines", target: 400, text: "Clear 400 lines", reward: { badge: "Line Legend" } },
  { id: "runs30", kind: "runs", target: 30, text: "Play 30 runs", reward: { badge: "Tipover Fan" } },
];
type GoalCounters = { placed: number; lines: number; tipsEarned: number; tipsUsed: number; runs: number; score: number; chain: number; chains: number; tipLines: number };
type GoalSave = { v: 1; done: string[]; counters: GoalCounters; theme: ThemeId; events: string[] };
type GoalDone = { id: string; text: string; reward: string; theme: boolean };
type GoalsUI = { done: string[]; counters: GoalCounters; theme: ThemeId; unlocked: ThemeId[]; toasts: { key: number; text: string; reward: string; theme: boolean }[]; runDone: GoalDone[]; runStartDone: number };
function emptyCounters(): GoalCounters { return { placed: 0, lines: 0, tipsEarned: 0, tipsUsed: 0, runs: 0, score: 0, chain: 0, chains: 0, tipLines: 0 }; }
function rewardLabel(g: GoalDef): string {
  return "theme" in g.reward ? "New blocks: " + THEMES[g.reward.theme].name + "!" : "Badge: " + g.reward.badge;
}
function readGoals(): GoalSave {
  const save: GoalSave = { v: 1, done: [], counters: emptyCounters(), theme: "classic", events: [] };
  let found = false;
  try {
    const raw = localStorage.getItem(GOALS_KEY);
    if (raw) {
      const v = JSON.parse(raw) as Partial<GoalSave>;
      found = true;
      if (Array.isArray(v.done)) save.done = v.done.filter((id: string) => GOALS.some((g: GoalDef) => g.id === id));
      if (v.counters && typeof v.counters === "object") {
        for (const k of Object.keys(save.counters) as (keyof GoalCounters)[]) {
          const n = Number((v.counters as Record<string, unknown>)[k]);
          if (Number.isFinite(n) && n > 0) save.counters[k] = Math.floor(n);
        }
      }
      if (typeof v.theme === "string" && THEME_IDS.includes(v.theme as ThemeId)) save.theme = v.theme as ThemeId;
      if (Array.isArray(v.events)) save.events = v.events.filter((e: string) => typeof e === "string").slice(-60);
    }
  } catch { /* Start goals fresh. */ }
  if (!found) {
    // Migrate older saves: keep the best score and count finished main-game runs.
    try {
      const best = Number(localStorage.getItem("tipover-best") || 0);
      if (Number.isFinite(best) && best > 0) save.counters.score = Math.floor(best);
      const prog = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "null") as { best?: Record<string, number> } | null;
      if (prog && prog.best && Number(prog.best.free) > save.counters.score) save.counters.score = Math.floor(Number(prog.best.free));
      const runs = JSON.parse(localStorage.getItem("tipover-run-log") || "[]") as RunRecord[];
      if (Array.isArray(runs)) save.counters.runs = runs.filter((r: RunRecord) => r && r.mode === "free" && r.ended && r.ended !== "restart").length;
      if (save.counters.score > 0 || save.counters.runs > 0) save.events.push("migrated older save · best " + save.counters.score + " · runs " + save.counters.runs);
    } catch { /* Nothing to migrate. */ }
  }
  return save;
}
function writeGoals(save: GoalSave) {
  try { localStorage.setItem(GOALS_KEY, JSON.stringify(save)); } catch { /* Goals stay in memory. */ }
}
function activeGoalIndex(save: GoalSave): number {
  return GOALS.findIndex((g: GoalDef) => !save.done.includes(g.id));
}
function goalProgress(save: GoalSave, g: GoalDef): number {
  if (g.kind === "chain") return save.counters.chain >= g.target ? 1 : 0;
  return Math.max(0, Math.min(g.target, save.counters[g.kind]));
}
function goalProgressText(save: GoalSave, g: GoalDef): string {
  if (g.kind === "chain") return goalProgress(save, g) + "/1";
  return goalProgress(save, g) + "/" + g.target;
}
function unlockedThemes(save: GoalSave): ThemeId[] {
  const out: ThemeId[] = ["classic"];
  for (const g of GOALS) if ("theme" in g.reward && save.done.includes(g.id)) out.push(g.reward.theme);
  return out;
}
function goalLine(save: GoalSave): string {
  const i = activeGoalIndex(save);
  if (i < 0) return "All goals complete!";
  return "Goal: " + GOALS[i].text + " · " + goalProgressText(save, GOALS[i]);
}

type AnalyticsPayload = {
  device: string;
  build: string;
  score: number;
  durationMs: number;
  piecesPlaced: number;
  linesCleared: number;
  tipOversEarned: number;
  tipOversUsed: number;
  chains: number;
  maxChain: number;
  endReason: "no_fit" | "out_of_moves" | "quit";
  goalsCompleted: number;
  savedToLeaderboard: boolean;
};
type AnalyticsEntry = {
  percentile: number | null;
  runId: string | number | null;
  saved: boolean;
  savedSent: boolean;
};
let analyticsCurrent: AnalyticsEntry | null = null;
let analyticsDeviceId = "";
const analyticsListeners = new Set<() => void>();

function analyticsNotify() {
  try { analyticsListeners.forEach((listener: () => void) => { try { listener(); } catch { /* Analytics is optional. */ } }); }
  catch { /* Analytics is optional. */ }
}
function analyticsDevice(): string {
  if (analyticsDeviceId) return analyticsDeviceId;
  try {
    const stored = localStorage.getItem("tipover_device");
    if (stored) { analyticsDeviceId = stored; return stored; }
  } catch { /* Use an in-memory id. */ }
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") analyticsDeviceId = crypto.randomUUID();
  } catch { /* Use the fallback below. */ }
  if (!analyticsDeviceId) {
    analyticsDeviceId = "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c: string) => {
      const r = Math.floor(Math.random() * 16);
      return (c === "x" ? r : (r & 3) | 8).toString(16);
    });
  }
  try { localStorage.setItem("tipover_device", analyticsDeviceId); } catch { /* Keep the in-memory id. */ }
  return analyticsDeviceId;
}
function analyticsFetch(url: string, body: string, keepalive: boolean): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    ...(keepalive ? { keepalive: true } : {}),
  } as RequestInit);
}
function analyticsSendSaved(entry: AnalyticsEntry | null) {
  try {
    if (!entry || !entry.saved || entry.savedSent || entry.runId === null) return;
    entry.savedSent = true;
    analyticsFetch("/api/runs/saved", JSON.stringify({ runId: entry.runId }), true).catch(() => {});
  } catch { /* Analytics is optional. */ }
}
function analyticsMarkSaved(entry: AnalyticsEntry | null) {
  try {
    if (!entry) return;
    entry.saved = true;
    analyticsSendSaved(entry);
  } catch { /* Analytics is optional. */ }
}
function analyticsSend(payload: AnalyticsPayload, entry: AnalyticsEntry) {
  try {
    const body = JSON.stringify(payload);
    if (payload.endReason === "quit") {
      try {
        if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" &&
            navigator.sendBeacon("/api/runs", new Blob([body], { type: "application/json" }))) return;
      } catch { /* Fall back to fetch. */ }
      analyticsFetch("/api/runs", body, true).catch(() => {});
      return;
    }
    analyticsFetch("/api/runs", body, false).then(async (res: Response) => {
      if (!res.ok) return;
      const data = await res.json() as { runId?: unknown; percentile?: unknown; completedRuns?: unknown } | null;
      if (!data || typeof data !== "object") return;
      if (typeof data.runId === "string" && data.runId !== "" || typeof data.runId === "number" && Number.isFinite(data.runId)) {
        entry.runId = data.runId as string | number;
      }
      analyticsSendSaved(entry);
      if (typeof data.percentile === "number" && Number.isFinite(data.percentile) &&
          data.percentile >= 0 && data.percentile <= 100 &&
          typeof data.completedRuns === "number" && Number.isFinite(data.completedRuns) && data.completedRuns >= 10) {
        entry.percentile = data.percentile;
        analyticsNotify();
      }
    }).catch(() => {});
  } catch { /* Analytics is optional. */ }
}
// A run left in the background may never come back: phones can drop the page without telling it.
// Its quit is parked on the device and sent on the next visit, unless play resumed first.
const ANALYTICS_PARKED_KEY = "tipover-parked-quit";
function analyticsParkQuit(payload: AnalyticsPayload) {
  try { localStorage.setItem(ANALYTICS_PARKED_KEY, JSON.stringify(payload)); } catch { /* Analytics is optional. */ }
}
function analyticsUnparkQuit() {
  try { localStorage.removeItem(ANALYTICS_PARKED_KEY); } catch { /* Analytics is optional. */ }
}
function analyticsSendParkedQuit() {
  try {
    const raw = localStorage.getItem(ANALYTICS_PARKED_KEY);
    if (!raw) return;
    localStorage.removeItem(ANALYTICS_PARKED_KEY);
    const parked = JSON.parse(raw) as Partial<AnalyticsPayload> | null;
    if (!parked || parked.endReason !== "quit") return;
    analyticsFetch("/api/runs", JSON.stringify(parked), true).catch(() => {});
  } catch { /* Analytics is optional. */ }
}
function RunPercentile({ light = false }: { light?: boolean }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const update = () => setTick((n: number) => n + 1);
    analyticsListeners.add(update);
    update();
    return () => { analyticsListeners.delete(update); };
  }, []);
  const percentile = analyticsCurrent ? analyticsCurrent.percentile : null;
  if (percentile === null) return null;
  return (
    <div data-run-percentile="true" data-grok-keep-colors="true"
      style={{ display: "inline-block", alignSelf: "center", flexShrink: 0, maxWidth: "100%", boxSizing: "border-box",
        textAlign: "center", fontSize: 14, lineHeight: "20px", fontWeight: 800,
        color: "#142039", WebkitTextFillColor: "#142039", background: "#f6e7c8",
        border: "1px solid rgba(255,255,255,0.55)", borderRadius: 999, padding: "7px 16px", margin: 0,
        animation: "tipover-percentile 350ms ease-out both" }}>
      <style>{"@keyframes tipover-percentile { from { opacity: 0; } to { opacity: 1; } } @media (prefers-reduced-motion: reduce) { [data-run-percentile] { animation: none !important; } }"}</style>
      Better than {Math.floor(percentile)}% of completed runs
    </div>
  );
}
try { analyticsDevice(); } catch { /* Analytics is optional. */ }
try { analyticsSendParkedQuit(); } catch { /* Analytics is optional. */ }

function createGame(canvas: HTMLCanvasElement, stage: HTMLElement, root: HTMLElement, ctx: CanvasRenderingContext2D, onUI: (ui: UI) => void): Game {
  let mode: Mode = "1";
  let grid: Grid = emptyGrid();
  let groups: number[][] = emptyGroups();
  let nextGroup = 1;
  let chainPop = 0;
  let chainMult = 0;
  let goalSave: GoalSave = readGoals();
  let goalTheme: ThemeId = unlockedThemes(goalSave).includes(goalSave.theme) ? goalSave.theme : "classic";
  let goalToasts: GoalsUI["toasts"] = [];
  let goalToastKey = 0;
  let goalRunDone: GoalDone[] = [];
  let goalRunStartDone = goalSave.done.length;
  let displayStartBest = 0;
  let goalRunCounted = false;
  let muted = false;
  let volume = 60;
  try {
    const savedVolume = localStorage.getItem("tipover-volume");
    if (savedVolume !== null && savedVolume.trim() !== "") {
      const value = Number(savedVolume);
      if (Number.isFinite(value)) volume = Math.max(0, Math.min(100, value));
    }
  } catch { /* Keep the default volume. */ }
  let soundEngine: ReturnType<typeof createTipoverSound> | null = null;
  let soundContext: AudioContext | null = null;
  let shakeUntil = 0;
  let shakeAmp = 0;
  let particles: { x: number; y: number; vx: number; vy: number; life: number; color: string; size: number }[] = [];
  let audio: AudioContext | null = null;
  let presentation: "old" | "new" = "new";
  try {
    const savedLook = localStorage.getItem("tipover-presentation");
    if (savedLook === "old" || savedLook === "new") presentation = savedLook;
  } catch { /* Keep the new presentation. */ }
  let runs: RunRecord[] = [];
  let runIndex = -1;
  let runStartedAt = 0;
  function readRuns(): RunRecord[] {
    try {
      const raw = localStorage.getItem("tipover-run-log");
      if (!raw) return [];
      const parsed = JSON.parse(raw) as RunRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  }
  function writeRuns() {
    try { localStorage.setItem("tipover-run-log", JSON.stringify(runs.slice(-80))); } catch { /* Log stays in memory. */ }
  }
  function summarizeRuns(): RunStats {
    touchRunClock();
    if (runIndex >= 0 && runs[runIndex] && !runs[runIndex].ended) writeRuns();
    const endings: Record<string, number> = {};
    let old = 0, newer = 0, endlessMs = 0;
    for (const run of runs) {
      if (run.version === "old") old++; else newer++;
      const key = run.ended || "in progress";
      endings[key] = (endings[key] || 0) + 1;
      if (run.mode === "free") endlessMs += run.elapsedMs;
    }
    const recent = runs.slice(-6).reverse().map((run) => {
      const mins = (run.elapsedMs / 60000).toFixed(1);
      const label = run.mode === "free" ? "Tipover" : "Puzzle " + run.mode;
      return label + " · " + run.version + " · " + (run.ended || "in progress") + (run.mode === "free" ? " · " + mins + " min" : "");
    });
    return { started: runs.length, old, newer, endings, endlessMinutes: Math.round(endlessMs / 60) / 1000, recent };
  }
  function closeRun(reason: string) {
    if (runIndex < 0 || !runs[runIndex]) {
      runs.push({ mode, version: presentation, started: runStartedAt || Date.now(), ended: null, elapsedMs: 0 });
      runIndex = runs.length - 1;
    }
    if (runs[runIndex].ended) return;
    runs[runIndex].ended = reason;
    runs[runIndex].elapsedMs = Math.max(0, Date.now() - runStartedAt);
    writeRuns();
  }
  function startRun() {
    if (runIndex >= 0 && runs[runIndex] && !runs[runIndex].ended) closeRun("restart");
    runs.push({ mode, version: presentation, started: Date.now(), ended: null, elapsedMs: 0 });
    runIndex = runs.length - 1;
    runStartedAt = Date.now();
    writeRuns();
  }
  function touchRunClock() {
    if (runIndex < 0 || !runs[runIndex] || runs[runIndex].ended) return;
    runs[runIndex].elapsedMs = Math.max(0, Date.now() - runStartedAt);
  }
  runs = readRuns();
  let tray: (Piece | null)[] = [null, null, null];
  let analyticsEnded = false;
  let analyticsTipsEarned = 0;
  let analyticsTipsUsed = 0;
  let analyticsChains = 0;
  let analyticsMaxChain = 0;
  let score = 0;
  let best = 0;
  let progress: Progress = readProgress();
  let chainSeen = false;
  let overhangChainSeen = false;
  let setupArmed = false;
  let placedSinceSetup = false;
  let setupChainSeen = false;
  let setupOverhangSeen = false;
  let lastTipChained = false;
  let goldThisRun = false;
  let goldSnap: BoardSnap | null = null;
  try {
    const saved = Number(localStorage.getItem("tipover-best") || 0);
    if (Number.isFinite(saved) && saved > 0) best = saved;
  } catch {
    best = 0;
  }
  let tips = 0;
  let busy = false;
  let gameOver = false;
  let drag: Drag | null = null;
  let preview = false;
  let previewStarted = 0;
  let hint: UI["hint"] = "piece";
  let firstClearDone = false;
  let tipPop = 0;
  let tutorial = false;
  let used = 0;
  let moves = 6;
  let cleared = 0;
  let refillPop = 0;
  let capPop = 0;
  function endlessCap() {
    return Math.max(2, ENDLESS_MOVES - Math.floor(used / 25));
  }
  function currentCap() {
    return mode === "free" ? endlessCap() : PUZZLES[mode].limit;
  }
  function noteCap() {
    if (mode !== "free") return;
    const cap = endlessCap();
    if (cap < endlessCapSeen) {
      capPop++;
      sfx("cap");
    }
    endlessCapSeen = cap;
  }
  let endlessCapSeen = ENDLESS_MOVES;
  let won = false;
  let trayNumber = 0;
  let endlessProgress = 0;
  let onboarding = true;
  let onboardingStart = performance.now();
  let nextPieces: Piece[] = [];
  let anim: Anim | null = null;
  let layout: Layout = { cssW: 420, cssH: 580, pad: 8, board: 404, boardH: 404, boardLeft: 8, cellW: 404 / 6, cellH: 404 / 6, trayTop: 422, trayH: 152, traySlot: 140 };
  let pointerId: number | null = null;
  let generation = 0;
  let disposed = false;
  let frame = 0;
  const timers = new Map<number, () => void>();
  let lastUI = "";

  function logGoal(text: string) {
    goalSave.events.push(new Date().toISOString() + " · " + text);
    goalSave.events = goalSave.events.slice(-60);
  }
  function checkGoals() {
    let guard = 0;
    while (guard++ < GOALS.length) {
      const i = activeGoalIndex(goalSave);
      if (i < 0) break;
      const g = GOALS[i];
      const met = g.kind === "chain" ? goalSave.counters.chain >= g.target : goalSave.counters[g.kind] >= g.target;
      if (!met) break;
      goalSave.done.push(g.id);
      const theme = "theme" in g.reward;
      const reward = rewardLabel(g);
      goalRunDone.push({ id: g.id, text: g.text, reward, theme });
      goalToastKey++;
      goalToasts.push({ key: goalToastKey, text: g.text, reward, theme });
      goalToasts = goalToasts.slice(-4);
      logGoal("goal done: " + g.text + " · " + reward);
      sfx(theme ? "gold" : "chain", theme ? 0 : 2);
    }
    writeGoals(goalSave);
  }
  function goalAdd(kind: "placed" | "lines" | "tipsEarned" | "tipsUsed" | "runs", n = 1) {
    if (mode !== "free") return;
    goalSave.counters[kind] += n;
    checkGoals();
  }
  function goalMax(kind: "score" | "chain" | "tipLines", n: number) {
    if (mode !== "free") return;
    if (n > goalSave.counters[kind]) goalSave.counters[kind] = n;
    checkGoals();
  }
  function goalsUI(): GoalsUI {
    return { done: goalSave.done.slice(), counters: { ...goalSave.counters }, theme: goalTheme, unlocked: unlockedThemes(goalSave), toasts: goalToasts.slice(), runDone: goalRunDone.slice(), runStartDone: goalRunStartDone };
  }
  function sync() {
    if (disposed) return;
    touchRunClock();
    const ui: UI = { mode, score, best: progress.best[mode] || 0, tips, busy, gameOver, preview, hint, tipPop, tutorial, used, won, next: mode === "free" ? nextPieces : [], endlessProgress, moves, cleared, refillPop, cap: currentCap(), capPop, chainPop, chainMult, muted, volume, audioRunning: audioRunning(), presentation, stats: summarizeRuns(), progress, goldThisRun, goals: goalsUI(), newBest: score > 0 && score > displayStartBest };
    const key = JSON.stringify(ui);
    if (key !== lastUI) {
      lastUI = key;
      onUI(ui);
    }
  }
  function piecesLeft(): number {
    return Math.max(0, moves);
  }
  function refillMoves() {
    moves = currentCap();
    refillPop++;
  }
  function dealTray(fixed?: number[]) {
    if (!fixed && mode === "free" && nextPieces.length) {
      tray = nextPieces;
    } else {
      const followup = mode === "free" ? undefined : PUZZLES[mode].followups[trayNumber - 1];
      tray = (fixed || followup || (mode === "free"
          ? [randomShape(score), randomShape(score), randomShape(score)]
          : [randomShape(), randomShape(), randomShape()])).map(makePiece);
    }
    trayNumber++;
    if (mode === "free") {
      nextPieces = [randomShape(score), randomShape(score), randomShape(score)].map(makePiece);
    }
  }
  function anyFit() {
    return tray.some((p: Piece | null) => fitsAnywhere(grid, p));
  }
  function addScore(n: number) {
    score += n;
    goalMax("score", score);
    if (score > best) {
      best = score;
      try { localStorage.setItem("tipover-best", String(best)); } catch { /* Keep best score in state. */ }
    }
    if (score > (progress.best[mode] || 0)) {
      progress.best[mode] = score;
      writeProgress(progress);
    }
    sync();
  }
  function setTips(n: number) {
    tips = Math.max(0, Math.min(2, n));
    sync();
  }
  function resize() {
    const viewportH = Math.min(window.innerHeight, window.visualViewport ? window.visualViewport.height : window.innerHeight);
    const full = root.getAttribute("data-play-layout") === "true";
    if (full) {
      root.style.height = Math.max(280, Math.floor(viewportH)) + "px";
    } else {
      const top = Math.max(0, root.getBoundingClientRect().top + window.scrollY);
      let bottom = 0;
      let parent: HTMLElement | null = root.parentElement;
      while (parent) {
        const style = getComputedStyle(parent);
        bottom += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0) + (parseFloat(style.marginBottom) || 0);
        parent = parent.parentElement;
      }
      root.style.height = Math.max(280, Math.floor(viewportH - top - bottom)) + "px";
    }
    const lower = stage.parentElement;
    const bar = lower ? lower.querySelector("[data-tip-bar]") as HTMLElement | null : null;
    const group = lower && bar ? lower.parentElement : null;
    const availW = stage.clientWidth;
    if (availW <= 0) return;
    const cssW = Math.max(1, Math.floor(Math.min(availW, 640)));
    let availableH = Math.max(1, Math.floor(stage.clientHeight));
    const pad = 3;
    let board = Math.max(6, cssW - 16);
    let gap = 10;
    let trayH = 78;
    let bottomPad = 6;
    if (lower && bar && group) {
      // Derive the full available height independently of the previous centered layout.
      const measure = () => {
        const gs = getComputedStyle(group);
        const siblings = Array.from(group.children).filter((el: Element) => el !== lower) as HTMLElement[];
        const usedH = siblings.reduce((sum: number, el: HTMLElement) => sum + el.getBoundingClientRect().height, 0);
        const margins = siblings.reduce((sum: number, el: HTMLElement) => {
          const cs = getComputedStyle(el);
          return sum + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
        }, 0);
        return group.clientHeight - (parseFloat(gs.paddingTop) || 0) - (parseFloat(gs.paddingBottom) || 0)
          - usedH - margins - (parseFloat(gs.rowGap) || 0) * siblings.length - bar.offsetHeight - 10;
      };
      const header = group.querySelector("header") as HTMLElement | null;
      const goal = group.querySelector("[data-goal-strip]") as HTMLElement | null;
      if (header) { header.style.minHeight = "38px"; header.style.paddingTop = "0px"; header.style.paddingBottom = "0px"; }
      if (goal) { goal.style.minHeight = "24px"; goal.style.paddingTop = "2px"; goal.style.paddingBottom = "2px"; goal.style.fontSize = "12px"; }
      group.style.gap = "4px";
      lower.style.marginTop = "0px";
      const baseH = measure();
      const extra = Math.max(0, baseH - board - 78 - 19);

      // Give the header and goal strip some of the space freed by the square board.
      const comfort = Math.min(1, extra / 180);
      if (header) {
        header.style.minHeight = Math.round(38 + 14 * comfort) + "px";
        header.style.paddingTop = Math.round(4 * comfort) + "px";
        header.style.paddingBottom = Math.round(4 * comfort) + "px";
      }
      if (goal) {
        goal.style.minHeight = Math.round(24 + 14 * comfort) + "px";
        goal.style.paddingTop = Math.round(2 + 6 * comfort) + "px";
        goal.style.paddingBottom = Math.round(2 + 6 * comfort) + "px";
        goal.style.fontSize = Math.round(12 + comfort) + "px";
      }
      group.style.gap = Math.round(4 + 4 * comfort) + "px";
      lower.style.marginTop = Math.round(10 * comfort) + "px";

      availableH = Math.max(1, Math.floor(measure()));
      // Preserve full width on short screens by reducing the tray before the board.
      board = Math.max(6, Math.min(board, Math.floor(availableH - pad - 10 - 50 - 6)));
      const cell = board / N;
      const room = Math.max(1, availableH - pad - board);
      const desiredTray = Math.round(cell * 0.82 * 3 + 24);
      trayH = Math.min(desiredTray, Math.max(1, room - 16));
      let spare = Math.max(0, room - trayH - 16);

      // Balance the gaps around the tray before splitting any remainder above and below the group.
      const extraGap = Math.min(Math.round(cell * 0.45) - 16, Math.floor(spare / 2));
      const added = Math.max(0, extraGap);
      gap = 10 + added;
      bottomPad = 6 + added;
      spare -= added * 2;
      // A slightly deeper tray gives larger pieces comfortable space.
      const trayExtra = Math.min(Math.round(cell * 0.35), Math.floor(spare * 0.4));
      trayH += Math.max(0, trayExtra);
    } else {
      board = Math.max(6, Math.min(board, Math.floor(availableH - pad - gap - 78 - bottomPad)));
      trayH = Math.max(1, availableH - pad - board - gap - bottomPad);
    }
    const boardH = board;
    const cellW = board / N;
    const cellH = cellW;
    const boardLeft = (cssW - board) / 2;
    const trayTop = pad + boardH + gap;
    const cssH = Math.min(availableH, Math.ceil(trayTop + trayH + bottomPad));
    if (lower && bar && group) {
      lower.style.flex = "0 0 auto";
      lower.style.height = cssH + bar.offsetHeight + 10 + "px";
    }
    stage.style.height = cssH + "px";
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(canvas.width / cssW, 0, 0, canvas.height / cssH, 0, 0);
    layout = { cssW, cssH, pad, board, boardH, boardLeft, cellW, cellH, trayTop, trayH, traySlot: cssW / 3 };
    if (lower && bar && group && full) {
      const split = lower.getBoundingClientRect().top - root.getBoundingClientRect().top;
      const dark = presentation === "new" ? "#151b24" : "#1b1d22";
      root.style.background = "linear-gradient(180deg, #fcfcfc 0px, #fcfcfc " + split + "px, " + dark + " " + split + "px, " + dark + " 100%)";
    }
    draw(performance.now());
  }
  function cellOrigin(r: number, c: number) {
    return { x: layout.boardLeft + c * layout.cellW, y: layout.pad + r * layout.cellH };
  }
  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function skinColor(color: string) {
    if (presentation !== "new") return color;
    const i = COLORS.indexOf(color);
    return i >= 0 ? THEMES[goalTheme].colors[i] : color;
  }
  function drawCell(x: number, y: number, size: number, sizeH: number, color: string, alpha = 1) {
    const square = Math.min(size, sizeH);
    size = square;
    sizeH = square;
    const short = square;
    const fill = skinColor(color);
    ctx.globalAlpha = alpha;
    const inset = Math.max(Math.min(2, short * 0.08), short * 0.08);
    const bx = x + inset, by = y + inset;
    const bw = Math.max(0, size - inset * 2), bh = Math.max(0, sizeH - inset * 2);
    if (presentation === "new") {
      const radius = Math.max(Math.min(3, short * 0.14), short * 0.14);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      roundRect(bx + short * 0.015, by + short * 0.035, bw, bh, radius);
      ctx.fill();
      ctx.fillStyle = fill;
      roundRect(bx, by, bw, bh, radius);
      ctx.fill();

      // Keep gloss and shading proportional on every square cell.
      ctx.save();
      roundRect(bx, by, bw, bh, radius);
      ctx.clip();
      const glossH = Math.max(1, Math.min(bh, short * 0.30));
      const gloss = ctx.createLinearGradient(0, by, 0, by + glossH);
      gloss.addColorStop(0, "rgba(255,255,255,0.20)");
      gloss.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = gloss;
      ctx.fillRect(bx, by, bw, glossH);

      ctx.fillStyle = "rgba(0,0,0,0.13)";
      const lip = Math.min(bh, short * 0.065);
      ctx.fillRect(bx, by + bh - lip, bw, lip);

      const margin = short * 0.10;
      const highlightH = short * 0.085;
      ctx.fillStyle = "rgba(255,255,255,0.32)";
      roundRect(bx + margin, by + short * 0.055, Math.max(0, bw - margin * 2), highlightH, highlightH / 2);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.lineWidth = 1;
      roundRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1), Math.max(0, radius - 0.5));
      ctx.stroke();
    } else {
      ctx.fillStyle = fill;
      roundRect(bx, by, bw, bh, Math.max(Math.min(3, short * 0.12), short * 0.12));
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function drawEmpty() {
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const { x, y } = cellOrigin(r, c);
        ctx.fillStyle = presentation === "new" ? "#2c3848" : "#313642";
        roundRect(x + 2, y + 2, layout.cellW - 4, layout.cellH - 4, Math.min(layout.cellW, layout.cellH) * 0.14);
        ctx.fill();
      }
    }
  }
  function drawBoardCells(g: Grid, alpha = 1) {
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const { x, y } = cellOrigin(r, c);
        ctx.fillStyle = presentation === "new" ? "#2c3848" : "#313642";
        roundRect(x + 2, y + 2, layout.cellW - 4, layout.cellH - 4, Math.min(layout.cellW, layout.cellH) * 0.14);
        ctx.fill();
        if (g[r][c]) drawCell(x, y, layout.cellW, layout.cellH, COLORS[g[r][c] - 1], alpha);
      }
    }
  }
  function drawGroupOutlines(g: Grid, ids: number[][]) {
    ctx.save();
    ctx.strokeStyle = "#f4efe4";
    ctx.lineWidth = 2;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (!g[r][c]) continue;
      const { x, y } = cellOrigin(r, c);
      const id = ids[r][c];
      const same = (rr: number, cc: number) => rr >= 0 && cc >= 0 && rr < N && cc < N && g[rr][cc] && ids[rr][cc] === id;
      ctx.beginPath();
      if (!same(r - 1, c)) { ctx.moveTo(x + 3, y + 3); ctx.lineTo(x + layout.cellW - 3, y + 3); }
      if (!same(r + 1, c)) { ctx.moveTo(x + 3, y + layout.cellH - 3); ctx.lineTo(x + layout.cellW - 3, y + layout.cellH - 3); }
      if (!same(r, c - 1)) { ctx.moveTo(x + 3, y + 3); ctx.lineTo(x + 3, y + layout.cellH - 3); }
      if (!same(r, c + 1)) { ctx.moveTo(x + layout.cellW - 3, y + 3); ctx.lineTo(x + layout.cellW - 3, y + layout.cellH - 3); }
      ctx.stroke();
    }
    ctx.restore();
  }
  function drawContacts(contacts: Contact[]) {
    ctx.save();
    for (const p of contacts) {
      const { x, y } = cellOrigin(p.r, p.c);
      const yb = y + layout.cellH - 3;
      ctx.fillStyle = "#ffe08a";
      ctx.fillRect(x + layout.cellW * 0.22, yb, layout.cellW * 0.56, 4);
      ctx.beginPath();
      ctx.moveTo(x + layout.cellW / 2, yb + 8);
      ctx.lineTo(x + layout.cellW / 2 - 5, yb + 2);
      ctx.lineTo(x + layout.cellW / 2 + 5, yb + 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  function drawPiece(piece: Piece, x: number, y: number, cellW: number, cellH: number, alpha = 1) {
    for (const [r, c] of shapeCells(piece.shape)) {
      drawCell(x + c * cellW, y + r * cellH, cellW, cellH, COLORS[piece.color - 1], alpha);
    }
  }
  function trayPiecePos(i: number, piece: Piece) {
    const rows = piece.shape.length, cols = piece.shape[0].length;
    // Tray pieces use square cells; only oversized pieces shrink to fit their slot.
    const cell = Math.min(layout.cellW * 0.82,
      Math.max(1, layout.traySlot - 16) / cols,
      Math.max(1, layout.trayH - 22) / rows);
    const w = cols * cell;
    const h = rows * cell;
    const x = i * layout.traySlot + (layout.traySlot - w) / 2;
    const y = layout.trayTop + (layout.trayH - h) / 2;
    return { x, y, cellW: cell, cellH: cell, w, h };
  }
  function pulse(t: number) {
    return 0.55 + 0.45 * Math.sin(t / 180);
  }
  function draw(now: number) {
    ctx.globalAlpha = 1;
    if (presentation === "new") {
      const bg = ctx.createLinearGradient(0, 0, 0, layout.cssH);
      bg.addColorStop(0, "#243044");
      bg.addColorStop(1, "#151b24");
      ctx.fillStyle = bg;
    } else ctx.fillStyle = "#1b1d22";
    ctx.fillRect(0, 0, layout.cssW, layout.cssH);
    ctx.save();
    if (now < shakeUntil) {
      const left = (shakeUntil - now) / 220;
      ctx.translate((Math.random() - 0.5) * shakeAmp * left, (Math.random() - 0.5) * shakeAmp * left);
    }
    const sim = preview && tips > 0 && !busy ? simulateTip(grid, groups, nextGroup) : null;

    if (anim && anim.kind === "rotate") {
      const t = Math.min(1, Math.max(0, (now - anim.t0) / anim.dur));
      const e = t * t * (3 - 2 * t);
      const cx = layout.boardLeft + layout.board / 2;
      const cy = layout.pad + layout.boardH / 2;
      const angle = (e * Math.PI) / 2;
      // Rotate the square board uniformly.
      const co = Math.cos(angle), si = Math.sin(angle);
      const extent = layout.board * (Math.abs(co) + Math.abs(si));
      const scale = Math.min(1, (layout.board + 8) / extent);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);
      drawBoardCells(anim.from);
      if (presentation === "new") drawGroupOutlines(anim.from, anim.groups);
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 3;
      ctx.strokeRect(layout.boardLeft + 1, layout.pad + 1, layout.board - 2, layout.boardH - 2);
      ctx.restore();

      ctx.save();
      const radius = Math.min(layout.board, layout.boardH) * 0.15;
      ctx.fillStyle = "#1b1d22";
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffe08a";
      ctx.fillStyle = "#ffe08a";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -Math.PI * 0.85, Math.PI * 0.15);
      ctx.stroke();
      const end = Math.PI * 0.15;
      const ex = cx + Math.cos(end) * radius;
      const ey = cy + Math.sin(end) * radius;
      ctx.translate(ex, ey);
      ctx.rotate(end + Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-5, -10);
      ctx.lineTo(-5, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (anim && anim.kind === "settle") {
      drawBoardCells(anim.grid, 1);
      drawGroupOutlines(anim.grid, anim.groups);
      drawContacts(anim.contacts);
    } else if (anim && anim.kind === "fall") {
      const t = Math.min(1, (now - anim.t0) / anim.dur);
      const e = t * t;
      drawEmpty();
      for (const m of anim.moves) {
        const x = layout.boardLeft + m.fromC * layout.cellW;
        const y = layout.pad + (m.fromR + (m.toR - m.fromR) * e) * layout.cellH;
        drawCell(x, y, layout.cellW, layout.cellH, COLORS[m.color - 1]);
      }
    } else {
      if (sim) drawEmpty();
      else drawBoardCells(grid, 1);
      if (anim && anim.kind === "clear") {
        const flash = 0.45 + 0.55 * Math.sin((now - anim.t0) / 40);
        ctx.globalAlpha = flash;
        ctx.fillStyle = "#fff6d2";
        for (const r of anim.clears.rows)
          ctx.fillRect(layout.boardLeft, layout.pad + r * layout.cellH, layout.board, layout.cellH);
        for (const c of anim.clears.cols)
          ctx.fillRect(layout.boardLeft + c * layout.cellW, layout.pad, layout.cellW, layout.boardH);
        ctx.globalAlpha = 1;
      }
    }

    if (sim) {
      const frames = sim.frames.length ? sim.frames : [{ grid: sim.landed, groups: sim.finalGroups, clears: null, link: 0 }];
      const step = Math.floor(((now - previewStarted) / 650) % frames.length);
      const frameNow = frames[step];
      const shown = frameNow.grid;
      const clearSet = new Set<string>();
      if (frameNow.clears) {
        for (const r of frameNow.clears.rows) for (let c = 0; c < N; c++) clearSet.add(r + "," + c);
        for (const c of frameNow.clears.cols) for (let r = 0; r < N; r++) clearSet.add(r + "," + c);
      }
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (!shown[r][c]) continue;
          const { x, y } = cellOrigin(r, c);
          drawCell(x, y, layout.cellW, layout.cellH, COLORS[shown[r][c] - 1], 0.35);
          ctx.save();
          ctx.strokeStyle = clearSet.has(r + "," + c) ? "#ffe08a" : COLORS[shown[r][c] - 1];
          ctx.lineWidth = clearSet.has(r + "," + c) ? 2.5 : 1.5;
          ctx.setLineDash([5, 4]);
          roundRect(x + 4, y + 4, layout.cellW - 8, layout.cellH - 8, Math.min(layout.cellW, layout.cellH) * 0.14);
          ctx.stroke();
          ctx.restore();
        }
      }
      if (presentation === "new" && !frameNow.clears) {
        drawGroupOutlines(shown, frameNow.groups);
        drawContacts(findContacts(shown, frameNow.groups));
      }
      ctx.save();
      const cx = layout.boardLeft + layout.board / 2;
      const cy = layout.pad + 30;
      ctx.strokeStyle = "#ffe08a";
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(layout.boardLeft + 1, layout.pad + 1, layout.board - 2, layout.boardH - 2);
      ctx.setLineDash([]);
      ctx.fillStyle = "#1b1d22";
      roundRect(cx - 92, cy - 25, 184, 50, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff4c2";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const font = getComputedStyle(canvas).fontFamily;
      ctx.font = "700 16px " + font;
      const linkLabel = frameNow.link > 0 ? "LINK " + frameNow.link + (sim.waves.length >= 2 ? " / " + sim.waves.length : "") : "PREVIEW";
      ctx.fillText(linkLabel, cx, cy - 8);
      ctx.fillStyle = "#f2f0ea";
      ctx.font = "400 12px " + font;
      ctx.fillText(sim.waves.length >= 2 ? "Chain of " + sim.waves.length : "Confirm or cancel below", cx, cy + 12);
      ctx.restore();
    }

    if (drag && drag.piece) {
      const h = drag.piece.shape.length, w = drag.piece.shape[0].length;
      if (drag.r != null && drag.c != null && canPlace(grid, drag.piece, drag.r, drag.c)) {
        for (const [r, c] of shapeCells(drag.piece.shape)) {
          const { x, y } = cellOrigin(drag.r + r, drag.c + c);
          drawCell(x, y, layout.cellW, layout.cellH, COLORS[drag.piece.color - 1], 0.45);
        }
      }
      const from = trayPiecePos(drag.index, drag.piece);
      const reduced = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const t = reduced || drag.startedAt == null ? 1 : Math.min(1, Math.max(0, (now - drag.startedAt) / 120));
      const e = 1 - (1 - t) * (1 - t);
      const dw = from.cellW + (layout.cellW - from.cellW) * e;
      const dh = from.cellH + (layout.cellH - from.cellH) * e;
      drawPiece(drag.piece, drag.x - (w * dw) / 2, drag.y - (h * dh) / 2, dw, dh, 0.95);
    }

    tray.forEach((piece: Piece | null, i: number) => {
      if (!piece || piece.used) return;
      if (drag && drag.index === i) return;
      const p = trayPiecePos(i, piece);
      const hinting = hint === "piece" && i === 0 && !gameOver;
      if (hinting) {
        ctx.save();
        ctx.globalAlpha = pulse(now);
        ctx.strokeStyle = "#ffe08a";
        ctx.lineWidth = 3;
        roundRect(p.x - 8, p.y - 8, p.w + 16, p.h + 16, 10);
        ctx.stroke();
        ctx.restore();
      }
      const fit = piecesLeft() > 0 && fitsAnywhere(grid, piece);
      drawPiece(piece, p.x, p.y, p.cellW, p.cellH, fit ? 1 : 0.28);
    });
    drawOnboarding(now);
    if (particles.length) {
      const dt = 1 / 60;
      particles = particles.filter((p) => p.life > 0);
      for (const p of particles) {
        p.life -= dt;
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.12;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = p.color;
        ctx.fillRect(p.x, p.y, p.size, p.size);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function drawOnboarding(now: number) {
    if (!onboarding || drag || busy || gameOver || preview || used > 0) return;
    const piece = tray[0];
    if (!piece || piece.used) return;
    let target: { r: number; c: number } | null = null;
    if (mode === "1" && canPlace(grid, piece, 0, 1)) target = { r: 0, c: 1 };
    for (let r = 0; r < N && !target; r++)
      for (let c = 0; c < N && !target; c++)
        if (canPlace(grid, piece, r, c)) target = { r, c };
    if (!target) return;

    const start = trayPiecePos(0, piece);
    const sx = start.x + start.w / 2, sy = start.y + start.h / 2;
    const h = piece.shape.length, w = piece.shape[0].length;
    const dest = cellOrigin(target.r, target.c);
    const tx = dest.x + (w * layout.cellW) / 2;
    const ty = dest.y + (h * layout.cellH) / 2;
    const t = ((now - onboardingStart) % 2400) / 2400;
    const raw = Math.max(0, Math.min(1, (t - 0.15) / 0.55));
    const e = raw * raw * (3 - 2 * raw);
    const x = sx + (tx - sx) * e;
    const y = sy + (ty - sy) * e;
    const alpha = t < 0.1 ? t / 0.1 : t > 0.85 ? Math.max(0, (1 - t) / 0.15) : 1;

    ctx.save();
    ctx.globalAlpha = alpha * 0.8;
    ctx.strokeStyle = "#fff4c2";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    roundRect(dest.x + 3, dest.y + 3, w * layout.cellW - 6, h * layout.cellH - 6, Math.min(layout.cellW, layout.cellH) * 0.14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const sizeW = start.cellW + (layout.cellW - start.cellW) * e;
    const sizeH = start.cellH + (layout.cellH - start.cellH) * e;
    drawPiece(piece, x - (w * sizeW) / 2, y - (h * sizeH) / 2, sizeW, sizeH, alpha * 0.55);

    ctx.globalAlpha = alpha * 0.9;
    ctx.translate(x + 3, Math.min(y + 5, layout.cssH - 51));
    ctx.scale(1.25, 1.25);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(4, -4, 7, 0);
    ctx.lineTo(7, 13);
    ctx.quadraticCurveTo(11, 9, 14, 13);
    ctx.quadraticCurveTo(18, 10, 21, 15);
    ctx.quadraticCurveTo(26, 14, 26, 19);
    ctx.lineTo(25, 29);
    ctx.quadraticCurveTo(23, 37, 15, 37);
    ctx.lineTo(10, 37);
    ctx.lineTo(-5, 22);
    ctx.quadraticCurveTo(-7, 16, -2, 16);
    ctx.lineTo(0, 18);
    ctx.lineTo(-2, 3);
    ctx.quadraticCurveTo(-2, 1, 0, 0);
    ctx.closePath();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#111318";
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  function loop(now: number) {
    if (disposed) return;
    try {
      checkIdleEndThrottled(now);
      draw(now);
    } finally {
      if (!disposed) frame = requestAnimationFrame(loop);
    }
  }
  let lastEndCheck = -Infinity;
  function checkIdleEndThrottled(now: number) {
    if (now - lastEndCheck < 250) return;
    lastEndCheck = now;
    checkIdleEnd();
  }
  function cancelAbandonedInput() {
    drag = null;
    pointerId = null;
    if (preview) {
      preview = false;
      sync();
    }
  }
  function recoverInput(e: Event) {
    const p = e as globalThis.PointerEvent;
    if (e.type === "pointercancel" && preview) {
      preview = false;
      draw(performance.now());
      sync();
    }
    if (drag && p.pointerId === pointerId) {
      drag = null;
      pointerId = null;
    }
  }
  function onVisibilityRecover() {
    cancelAbandonedInput();
    checkIdleEnd();
  }
  function wait(ms: number): Promise<void> {
    return new Promise<void>((resolve: () => void) => {
      const id = window.setTimeout(() => {
        timers.delete(id);
        resolve();
      }, ms);
      timers.set(id, resolve);
    });
  }
  function alive(gen: number) {
    return !disposed && gen === generation;
  }
  async function flashClears(clears: Clears, gen: number, fast = false) {
    anim = { kind: "clear", clears, t0: performance.now() };
    await wait(fast ? 120 : 280);
    if (alive(gen)) anim = null;
  }
  async function animateFalls(moves: Move[], gen: number, fast = false) {
    anim = { kind: "fall", moves, t0: performance.now(), dur: presentation === "new" ? (fast ? 280 : 520) : (fast ? 160 : 440) };
    await wait(presentation === "new" ? (fast ? 300 : 540) : (fast ? 170 : 460));
    if (alive(gen)) anim = null;
  }
  async function showSettle(gen: number) {
    if (presentation !== "new") return;
    anim = { kind: "settle", grid: clone(grid), groups: cloneGroups(groups), contacts: findContacts(grid, groups), t0: performance.now() };
    await wait(520);
    if (alive(gen)) anim = null;
  }
  let silentAudio: HTMLAudioElement | null = null;
  let silentPending = false;
  let needsConfirmation = true;
  let soundGesture: "none" | "enable" | "toggle" = "none";
  const audioEvents = ["pointerdown", "touchstart", "pointerup", "touchend", "click", "keydown"];

  function audioRunning(): boolean {
    return !!audio && audio.state === "running";
  }
  function updateAudioState() {
    if (disposed) return;
    if (!muted && audioRunning() && needsConfirmation) {
      needsConfirmation = false;
      sfx("enable");
    }
    sync();
  }
  function resumeAudio() {
    const c = audio;
    if (!c) return;
    const state = c.state as string;
    if (state !== "running" && state !== "closed") {
      try {
        const p = c.resume();
        if (p) void p.then(updateAudioState, updateAudioState);
      } catch { /* Retry on the next gesture. */ }
    }
  }
  function setAudioSession(type: "playback" | "auto") {
    try {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session && session.type !== type) session.type = type;
    } catch { /* The silent media element is another way to unlock playback. */ }
  }
  function silentWav(): string {
    const samples = 800;
    const bytes = new Uint8Array(44 + samples * 2);
    const v = new DataView(bytes.buffer);
    const tag = (offset: number, text: string) => {
      for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
    };
    tag(0, "RIFF"); v.setUint32(4, bytes.length - 8, true); tag(8, "WAVE");
    tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 16000, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    tag(36, "data"); v.setUint32(40, samples * 2, true);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return "data:audio/wav;base64," + btoa(binary);
  }
  function unlockAudio() {
    if (disposed || muted) return;
    setAudioSession("playback");
    try {
      if (!audio || (audio.state as string) === "closed") {
        const w = window as Window & { webkitAudioContext?: typeof AudioContext };
        const Ctor = window.AudioContext || w.webkitAudioContext;
        if (Ctor) {
          if (audio) audio.removeEventListener("statechange", updateAudioState);
          audio = new Ctor();
          audio.addEventListener("statechange", updateAudioState);
        }
      }
      if (audio) {
        resumeAudio();
        if (!audioRunning()) {
          const c = audio;
          const source = c.createBufferSource();
          source.buffer = c.createBuffer(1, 1, 22050);
          source.connect(c.destination);
          source.start(0);
        }
      }
    } catch { /* Sound is optional. Retry on the next gesture. */ }
    try {
      if (!silentAudio) {
        silentAudio = document.createElement("audio");
        silentAudio.setAttribute("playsinline", "");
        silentAudio.setAttribute("webkit-playsinline", "");
        silentAudio.setAttribute("aria-hidden", "true");
        silentAudio.loop = true;
        silentAudio.preload = "auto";
        silentAudio.hidden = true;
        silentAudio.src = silentWav();
        root.appendChild(silentAudio);
      }
      if (silentAudio.paused && !silentPending) {
        const el = silentAudio;
        silentPending = true;
        const p = el.play();
        if (p) {
          void p.then(() => {
            silentPending = false;
            if (muted || disposed) el.pause();
          }, () => { silentPending = false; });
        } else silentPending = false;
      }
    } catch { silentPending = false; }
    updateAudioState();
  }
  function onAudioGesture(e: Event) {
    if (disposed) return;
    if (e.type === "keydown" && (e as globalThis.KeyboardEvent).repeat) return;
    const target = e.target instanceof Element ? e.target : null;
    const onSound = !!target && !!target.closest("[data-tipover-sound]");
    if (e.type === "pointerdown" || e.type === "keydown" ||
        ((e.type === "touchstart" || e.type === "click") && soundGesture === "none")) {
      soundGesture = onSound ? (!muted && !audioRunning() ? "enable" : "toggle") : "none";
    }
    unlockAudio();
  }
  function stopSilentAudio() {
    try {
      if (silentAudio) silentAudio.pause();
    } catch { /* Sound is optional. */ }
    setAudioSession("auto");
  }

  function sfx(event: SoundEvent, step = 0) {
    if (muted || !audio || disposed) return;
    try {
      resumeAudio();
      if (!soundEngine || soundContext !== audio) {
        soundContext = audio;
        soundEngine = createTipoverSound(audio, volume);
      }
      soundEngine.play(event, step);
    } catch { /* Sound is optional. */ }
  }
  function stopSounds() {
    try { if (soundEngine) soundEngine.stopAll(); } catch { /* Sound is optional. */ }
  }
  function burst(level: number) {
    const count = 8 + level * 8;
    const cx = layout.boardLeft + layout.board / 2;
    const cy = layout.pad + layout.boardH / 2;
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(ang) * (1.2 + level * 0.8),
        vy: Math.sin(ang) * (1.2 + level * 0.8) - 1,
        life: 0.45 + level * 0.12,
        color: level >= 3 ? "#ffe08a" : level === 2 ? "#ffb347" : "#fff4c2",
        size: 3 + level,
      });
    }
    shakeAmp = 2 + level * 2.2;
    shakeUntil = performance.now() + 160 + level * 40;
  }
  function juice(level: number, sound: SoundEvent = "clear", step = 0) {
    if (level <= 0) return;
    burst(presentation === "new" ? Math.max(1, level) : level);
    sfx(sound, step);
  }
  let lastResolveWaves = 0;
  async function resolveClears(fromTip: boolean, gen: number) {
    let lines = 0;
    let waves = 0;
    lastResolveWaves = 0;
    for (let i = 0; i < 8; i++) {
      const clears = findClears(grid);
      const n = clears.rows.length + clears.cols.length;
      if (!n) break;
      lines += n;
      waves++;
      lastResolveWaves = waves;
      await flashClears(clears, gen, fromTip);
      if (!alive(gen)) return lines;
      grid = applyClears(grid, clears);
      groups = applyGroupClears(groups, clears);
      nextGroup = splitFragments(groups, grid, nextGroup);
      const mult = fromTip && waves >= 2 ? Math.min(3, waves) : 1;
      addScore((n * (fromTip ? 18 : 12) + (i > 0 ? 8 : 0)) * mult);
      if (fromTip && waves >= 2) {
        chainMult = mult;
        chainPop++;
        sync();
      }
      const level = fromTip ? waves : n >= 2 ? n : 1;
      const clearSound: SoundEvent = waves >= 2 ? "chain" : n >= 2 ? "multi" : "clear";
      if (presentation === "new") juice(Math.max(1, level), clearSound, waves);
      else if (fromTip ? waves > 0 && (waves > 1 || n >= 2) : n >= 2) juice(fromTip ? waves : n, clearSound, waves);
      else sfx(clearSound, waves);
      if (fromTip) {
        const fell = rigidGravity(grid, groups);
        if (fell.moves.some((m: Move) => m.fromR !== m.toR || m.fromC !== m.toC)) await animateFalls(fell.moves, gen, true);
        if (!alive(gen)) return lines;
        grid = fell.grid;
        groups = fell.groups;
        if (fell.moves.some((m: Move) => m.fromR !== m.toR || m.fromC !== m.toC)) sfx("settle");
        await showSettle(gen);
        if (!alive(gen)) return lines;
      }
    }
    return lines;
  }
  function bankedTipsHelp(): boolean {
    let g = grid, ids = groups, id = nextGroup;
    let futureCleared = cleared;
    for (let k = 0; k < tips; k++) {
      const sim = simulateTip(g, ids, id);
      g = sim.final;
      ids = sim.finalGroups;
      id = sim.nextId;
      for (const wave of sim.waves) futureCleared += wave.rows.length + wave.cols.length;
      if (mode !== "free" && futureCleared >= PUZZLES[mode].goal) return true;
      if (tray.some((p: Piece | null) => fitsAnywhere(g, p))) return true;
    }
    return false;
  }
  function endingReason(): string {
    return won ? "won" : piecesLeft() <= 0 ? "out of moves" : "no room";
  }
  function checkIdleEnd() {
    if (disposed || busy) return;
    if (gameOver) {
      if (runIndex < 0 || !runs[runIndex] || !runs[runIndex].ended) {
        closeRun(endingReason());
        sync();
      }
      return;
    }
    const puzzleWon = mode !== "free" && cleared >= PUZZLES[mode].goal;
    if (puzzleWon || piecesLeft() <= 0 || !anyFit()) refreshEnd();
  }
  function refreshEnd() {
    if (disposed || busy) return;
    if (gameOver) {
      checkIdleEnd();
      sync();
      return;
    }
    // Every exhausted tray is replaced before deciding whether another move is possible.
    if (piecesLeft() > 0 && tray.every((p: Piece | null) => !p || p.used)) dealTray();
    if (mode !== "free" && cleared >= PUZZLES[mode].goal) {
      won = true;
      gameOver = true;
    } else if (piecesLeft() <= 0) {
      gameOver = true;
    } else if (anyFit()) {
      gameOver = false;
    } else if (tips > 0 && bankedTipsHelp()) {
      hint = "tip";
    } else {
      gameOver = true;
    }
    if (gameOver) {
      preview = false;
      drag = null;
      pointerId = null;
      anim = null;
      tutorial = false;
      closeRun(endingReason());
      recordResult();
      if (mode === "free" && !goalRunCounted) { goalRunCounted = true; goalAdd("runs"); }
      sync();
      sfx(won ? "win" : "over");
      if (won && mode !== "free" && goldThisRun) sfx("gold");
      analyticsEnd(piecesLeft() <= 0 ? "out_of_moves" : "no_fit");
    }
    sync();
  }
  async function commitPlace(index: number, r: number, c: number) {
    const piece = tray[index];
    if (!piece || piece.used || !canPlace(grid, piece, r, c) || busy || gameOver || piecesLeft() <= 0) return;
    const gen = generation;
    busy = true;
    setTips(tips);
    place(grid, piece, r, c);
    sfx("place");
    for (const [pr, pc] of shapeCells(piece.shape)) groups[r + pr][c + pc] = nextGroup;
    nextGroup++;
    piece.used = true;
    if (setupArmed) placedSinceSetup = true;
    lastTipChained = false;
    used++;
    moves--;
    goalAdd("placed");
    noteCap();
    addScore(shapeCells(piece.shape).length);
    if (hint === "piece") hint = null;
    const lines = await resolveClears(false, gen);
    if (!alive(gen)) return;
    if (lines > 0) {
      cleared += lines;
      goalAdd("lines", lines);
      refillMoves();
      const before = tips;
      if (mode === "free") {
        endlessProgress++;
        if (endlessProgress >= 2) {
          endlessProgress = 0;
          setTips(tips + 1);
        }
      } else {
        setTips(tips + 1);
      }
      if (tips > before) { analyticsTipsEarned += tips - before; tipPop++; goalAdd("tipsEarned", tips - before); }
      if (!firstClearDone) {
        firstClearDone = true;
        hint = "tip";
        tutorial = true;
      }
    }
    if (tray.every((p: Piece | null) => !p || p.used)) dealTray();
    busy = false;
    setTips(tips);
    refreshEnd();
  }
  async function doTip() {
    if (tips <= 0 || busy || gameOver) return;
    const gen = generation;
    preview = false;
    busy = true;
    tutorial = false;
    setTips(tips - 1);
    analyticsTipsUsed++;
    goalAdd("tipsUsed");
    hint = hint === "tip" ? null : hint;
    const from = clone(grid);
    const tipBefore = mode === "free" ? null : tipInfo(grid, groups, nextGroup);
    sfx("tip");
    anim = { kind: "rotate", from, groups: cloneGroups(groups), t0: performance.now(), dur: presentation === "new" ? 640 : 520 };
    sync();
    await wait(presentation === "new" ? 760 : 720);
    if (!alive(gen)) return;
    anim = null;
    grid = rotateCW(from);
    groups = rotateGroups(groups);
    const fell = rigidGravity(grid, groups);
    await animateFalls(fell.moves, gen);
    if (!alive(gen)) return;
    grid = fell.grid;
    groups = fell.groups;
    sfx("settle");
    await showSettle(gen);
    if (!alive(gen)) return;
    const clearedByTip = await resolveClears(true, gen);
    if (!alive(gen)) return;
    if (tipBefore) {
      const waves = tipBefore.waves;
      lastTipChained = waves >= 2;
      if (waves >= 2) {
        chainSeen = true;
        if (tipBefore.overhangUsed) overhangChainSeen = true;
        if (setupArmed && placedSinceSetup) {
          setupChainSeen = true;
          if (tipBefore.overhangUsed) setupOverhangSeen = true;
        }
      }
      if (waves === 0) { setupArmed = true; placedSinceSetup = false; }
      noteGold();
    }
    if (clearedByTip > 0) {
      cleared += clearedByTip;
      goalAdd("lines", clearedByTip);
      refillMoves();
    }
    if (lastResolveWaves >= 2) analyticsChains++;
    analyticsMaxChain = Math.max(analyticsMaxChain, lastResolveWaves);
    if (mode === "free") {
      if (lastResolveWaves >= 2) goalSave.counters.chains++;
      goalMax("tipLines", clearedByTip);
      goalMax("chain", lastResolveWaves);
    }
    busy = false;
    setTips(tips);
    refreshEnd();
  }
  function cancelTimers() {
    timers.forEach((resolve: () => void, id: number) => {
      window.clearTimeout(id);
      resolve();
    });
    timers.clear();
  }
  function goldMet(): boolean {
    if (mode === "free") return false;
    const kind = GOLD[mode].kind;
    if (kind === "chain") return chainSeen;
    if (kind === "finishChain") return won && lastTipChained;
    if (kind === "overhang") return overhangChainSeen;
    if (kind === "setup") return setupChainSeen;
    return setupOverhangSeen;
  }
  function noteGold() {
    if (mode === "free" || goldThisRun) return;
    const kind = GOLD[mode].kind;
    if (kind === "finishChain") return;
    if (goldMet()) {
      goldThisRun = true;
      goldSnap = { grid: clone(grid), groups: cloneGroups(groups) };
    }
  }
  function recordResult() {
    if (score > (progress.best[mode] || 0)) progress.best[mode] = score;
    if (mode !== "free" && won) {
      if (GOLD[mode].kind === "finishChain" && lastTipChained && !goldThisRun) {
        goldThisRun = true;
        goldSnap = { grid: clone(grid), groups: cloneGroups(groups) };
      }
      if (!progress.solved.includes(mode)) {
        progress.solved.push(mode);
        progress.pendingCollapse = mode;
      }
      if (goldThisRun && !progress.gold.includes(mode)) {
        progress.gold.push(mode);
        if (goldSnap) progress.boards[mode] = goldSnap;
      } else if (goldThisRun && !progress.boards[mode] && goldSnap) {
        progress.boards[mode] = goldSnap;
      }
    }
    writeProgress(progress);
  }
  function analyticsPayload(endReason: AnalyticsPayload["endReason"]): AnalyticsPayload {
    return {
      device: analyticsDevice(),
      build: BUILD_VERSION,
      score,
      durationMs: Math.max(0, Math.round(Date.now() - runStartedAt)),
      piecesPlaced: used,
      linesCleared: cleared,
      tipOversEarned: analyticsTipsEarned,
      tipOversUsed: analyticsTipsUsed,
      chains: analyticsChains,
      maxChain: analyticsMaxChain,
      endReason,
      goalsCompleted: goalSave.done.length,
      savedToLeaderboard: false,
    };
  }
  function analyticsEnd(endReason: AnalyticsPayload["endReason"]) {
    try {
      if (analyticsEnded) return;
      analyticsEnded = true;
      analyticsUnparkQuit();
      if (endReason === "quit" && score <= 0) return;
      const entry: AnalyticsEntry = { percentile: null, runId: null, saved: false, savedSent: false };
      analyticsCurrent = entry;
      analyticsSend(analyticsPayload(endReason), entry);
      analyticsNotify();
    } catch { /* Analytics is optional. */ }
  }
  // Leaving a run unfinished counts as a quit: Home, Restart, or closing the page.
  function analyticsQuit() {
    try { if (!gameOver) analyticsEnd("quit"); } catch { /* Analytics is optional. */ }
  }
  function analyticsPark() {
    try {
      if (gameOver || analyticsEnded || score <= 0) return;
      analyticsParkQuit(analyticsPayload("quit"));
    } catch { /* Analytics is optional. */ }
  }
  function onAnalyticsPageHide(e: PageTransitionEvent) {
    // A page kept for back/forward can return with the run intact, so its quit is only parked.
    if (e.persisted) analyticsPark(); else analyticsQuit();
  }
  function onAnalyticsVisibility() {
    if (document.visibilityState === "hidden") analyticsPark(); else analyticsUnparkQuit();
  }
  function loadMode(next: Mode) {
    try {
      analyticsEnded = false;
      analyticsTipsEarned = 0;
      analyticsTipsUsed = 0;
      analyticsChains = 0;
      analyticsMaxChain = 0;
      analyticsCurrent = null;
      analyticsNotify();
    } catch { /* Analytics is optional. */ }
    goalRunDone = [];
    goalRunCounted = false;
    goalToasts = [];
    checkGoals();
    goalRunStartDone = goalSave.done.length;
    chainSeen = false;
    overhangChainSeen = false;
    setupArmed = false;
    placedSinceSetup = false;
    setupChainSeen = false;
    setupOverhangSeen = false;
    lastTipChained = false;
    goldThisRun = false;
    goldSnap = null;
    stopSounds();
    generation++;
    cancelTimers();
    if (pointerId !== null) {
      try {
        if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      } catch { /* Pointer may already be released. */ }
    }
    mode = next;
    displayStartBest = progress.best[mode] || 0;
    score = 0;
    gameOver = false;
    busy = false;
    preview = false;
    drag = null;
    pointerId = null;
    anim = null;
    firstClearDone = false;
    hint = "piece";
    tips = 0;
    tutorial = false;
    used = 0;
    moves = mode === "free" ? ENDLESS_MOVES : PUZZLES[mode].limit;
    cleared = 0;
    refillPop = 0;
    capPop = 0;
    endlessCapSeen = ENDLESS_MOVES;
    won = false;
    trayNumber = 0;
    nextPieces = [];
    endlessProgress = 0;
    tipPop = 0;
    if (mode === "free") {
      grid = emptyGrid();
      groups = emptyGroups();
      nextGroup = 1;
      dealTray();
    } else {
      const p = PUZZLES[mode];
      const parsed = parseBoard(p.board);
      grid = parsed.grid;
      groups = parsed.groups;
      nextGroup = 20;
      dealTray(p.tray);
    }
    chainPop = 0;
    chainMult = 0;
    particles = [];
    startRun();
    setTips(0);
    draw(performance.now());
  }
  function canvasPoint(ev: Input) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (layout.cssW / (rect.width || layout.cssW)),
      y: (ev.clientY - rect.top) * (layout.cssH / (rect.height || layout.cssH)),
    };
  }
  function hitTray(x: number, y: number) {
    if (y < layout.trayTop || y > layout.cssH || x < 0 || x >= layout.cssW) return -1;
    const i = Math.floor(x / layout.traySlot);
    if (i < 0 || i > 2) return -1;
    const piece = tray[i];
    if (!piece || piece.used || piecesLeft() <= 0 || !fitsAnywhere(grid, piece)) return -1;
    return i;
  }
  function dragTarget(piece: Piece, x: number, y: number) {
    const h = piece.shape.length, w = piece.shape[0].length;
    const left = x - (w * layout.cellW) / 2;
    const top = y - (h * layout.cellH) / 2;
    const c = Math.round((left - layout.boardLeft) / layout.cellW);
    const r = Math.round((top - layout.pad) / layout.cellH);
    return { r, c };
  }
  function down(ev: Input) {
    if (busy || gameOver || preview || drag) return;
    const p = canvasPoint(ev);
    const i = hitTray(p.x, p.y);
    if (i < 0) return;
    const piece = tray[i];
    if (!piece) return;
    onboarding = false;
    pointerId = ev.pointerId;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* Continue tracking the pointer. */ }
    const lift = ev.pointerType === "touch" ? 46 : 18;
    const t = dragTarget(piece, p.x, p.y - lift);
    drag = { index: i, piece, x: p.x, y: p.y - lift, r: t.r, c: t.c, startedAt: performance.now() };
    if (hint === "piece") hint = null;
    sync();
  }
  function move(ev: Input) {
    if (preview || !drag || ev.pointerId !== pointerId) return;
    const p = canvasPoint(ev);
    const lift = ev.pointerType === "touch" ? 46 : 18;
    drag.x = p.x;
    drag.y = p.y - lift;
    const t = dragTarget(drag.piece, drag.x, drag.y);
    drag.r = t.r;
    drag.c = t.c;
  }
  function up(ev: Input) {
    if (!drag || ev.pointerId !== pointerId) return;
    const d = drag;
    drag = null;
    pointerId = null;
    if (preview) return;
    if (d.r != null && d.c != null && canPlace(grid, d.piece, d.r, d.c)) void commitPlace(d.index, d.r, d.c);
    else if (d.x >= layout.boardLeft && d.x < layout.boardLeft + layout.board &&
             d.y >= layout.pad && d.y < layout.pad + layout.boardH) sfx("invalid");
  }
  function startPreview() {
    if (tips <= 0 || busy || gameOver || preview || drag) return;
    onboarding = false;
    preview = true;
    previewStarted = performance.now();
    draw(performance.now());
    sync();
  }
  function endPreview(commit: boolean) {
    // A double tap that opens the preview must not immediately confirm the tip.
    if (commit && preview && performance.now() - previewStarted < 350) return;
    const was = preview;
    preview = false;
    if (commit && was) void doTip();
    sync();
  }

  loadMode("free");
  resize();
  frame = requestAnimationFrame(loop);
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resize()) : null;
  if (observer) observer.observe(stage);
  if (observer) observer.observe(root);
  window.addEventListener("resize", resize);
  window.visualViewport?.addEventListener("resize", resize);
  window.addEventListener("pointerup", recoverInput);
  window.addEventListener("pointercancel", recoverInput);
  window.addEventListener("blur", cancelAbandonedInput);
  window.addEventListener("pageshow", onVisibilityRecover);
  window.addEventListener("focus", checkIdleEnd);
  document.addEventListener("visibilitychange", onVisibilityRecover);
  window.addEventListener("pagehide", onAnalyticsPageHide);
  window.addEventListener("pageshow", analyticsUnparkQuit);
  document.addEventListener("visibilitychange", onAnalyticsVisibility);
  for (const name of audioEvents) document.addEventListener(name, onAudioGesture, { capture: true, passive: true });

  function onUISound(e: Event) {
    if (disposed) return;
    const target = e.target instanceof Element ? e.target : null;
    const b = target ? target.closest("button") : null;
    if (!b || b.disabled || b.matches("[data-tipover-sound]") || b.getAttribute("aria-label")?.startsWith("TIP OVER,")) return;
    sfx("ui");
  }
  root.addEventListener("click", onUISound);

  return {
    playSound: (event: SoundEvent) => sfx(event),
    resize,
    clearPending: () => { progress.pendingCollapse = null; writeProgress(progress); sync(); },
    setTheme: (theme: ThemeId) => {
      if (!unlockedThemes(goalSave).includes(theme)) return;
      goalTheme = theme;
      goalSave.theme = theme;
      logGoal("theme selected: " + THEMES[theme].name);
      writeGoals(goalSave);
      draw(performance.now());
      sync();
    },
    runLog: () => JSON.stringify({ build: BUILD_VERSION, exportedAt: new Date().toISOString(), runs, progress, goals: { done: goalSave.done, counters: goalSave.counters, theme: goalTheme, active: activeGoalIndex(goalSave) < 0 ? null : GOALS[activeGoalIndex(goalSave)].text, events: goalSave.events } }),
    loadMode: (next: Mode) => { onboarding = false; loadMode(next); },
    restart: () => { onboarding = false; analyticsQuit(); loadMode(mode); },
    analyticsQuit,
    down, move, up, startPreview, endPreview,
    toggleMute: () => {
      const previous = soundGesture;
      soundGesture = "none";
      if (!muted && (previous === "enable" || !audioRunning())) {
        unlockAudio();
      } else {
        muted = !muted;
        if (muted) {
          stopSilentAudio();
          stopSounds();
        }
        else {
          needsConfirmation = true;
          unlockAudio();
        }
      }
      sync();
    },
    setVolume: (value: number, previewSound = false) => {
      if (!Number.isFinite(value)) return;
      volume = Math.max(0, Math.min(100, Math.round(value)));
      try {
        if (soundEngine) soundEngine.setVolume(volume);
        localStorage.setItem("tipover-volume", String(volume));
      } catch { /* Sound remains optional. */ }
      if (previewSound) sfx("place");
      sync();
    },
    setPresentation: (next: "old" | "new") => {
      presentation = next;
      try { localStorage.setItem("tipover-presentation", next); } catch { /* Keep choice for this session. */ }
      sync();
    },
    dispose: () => {
      disposed = true;
      generation++;
      cancelAnimationFrame(frame);
      cancelTimers();
      if (observer) observer.disconnect();
      window.removeEventListener("resize", resize);
      window.visualViewport?.removeEventListener("resize", resize);
      window.removeEventListener("pointerup", recoverInput);
      window.removeEventListener("pointercancel", recoverInput);
      window.removeEventListener("blur", cancelAbandonedInput);
      window.removeEventListener("pageshow", onVisibilityRecover);
      window.removeEventListener("focus", checkIdleEnd);
      document.removeEventListener("visibilitychange", onVisibilityRecover);
      window.removeEventListener("pagehide", onAnalyticsPageHide);
      window.removeEventListener("pageshow", analyticsUnparkQuit);
      document.removeEventListener("visibilitychange", onAnalyticsVisibility);
      for (const name of audioEvents) document.removeEventListener(name, onAudioGesture, true);
      root.removeEventListener("click", onUISound);
      stopSounds();
      if (silentAudio) {
        silentAudio.pause();
        silentAudio.remove();
        silentAudio = null;
        setAudioSession("auto");
      }
      if (audio) {
        audio.removeEventListener("statechange", updateAudioState);
        try { void audio.close().catch(() => {}); } catch { /* Already closed. */ }
        audio = null;
      }
    },
  };
}


function inputOf(e: PointerEvent<HTMLElement>): Input {
  const n = e.nativeEvent;
  return { clientX: e.clientX, clientY: e.clientY, pointerId: n.pointerId, pointerType: n.pointerType, buttons: e.buttons };
}

function TipoverLogo({ presentation, small = false }: { presentation: "old" | "new"; small?: boolean }) {
  return (
            <svg aria-hidden="true" viewBox="41 -4 280 216" preserveAspectRatio="xMidYMid meet" style={small ? { display: "block", width: "calc(var(--end-logo-size) * 1.15)", height: "var(--end-logo-size)", flexShrink: 0, overflow: "visible" } : { display: "block", width: "calc(100% + 16px)", maxWidth: "none", height: "auto", aspectRatio: "280 / 216", flex: "0 1 auto", minHeight: 0 }}>
              <ellipse cx="150" cy="204" rx="78" ry="5" fill="#080e1c" />
              <g className="tipover-title-board">
                <rect x="72" y="32" width="160" height="160" rx="18" fill="#151b24" opacity="0.35" />
                <rect x="68" y="24" width="164" height="164" rx="18" fill="#243044" stroke="#151b24" strokeWidth="2" />
                {Array.from({ length: 36 }, (_: unknown, i: number) => {
                  const colors = ["......", "....4.", "....4.", "0...44", "0.222.", "001133"];
                  const r = Math.floor(i / 6), c = i % 6;
                  const x = 78 + c * 24, y = 34 + r * 24;
                  const ch = colors[r][c];
                  const palette = presentation === "new" ? NEW_COLORS : COLORS;
                  return (
                    <g key={i}>
                      <rect x={x + 1.5} y={y + 1.5} width="21" height="21" rx="4" fill={presentation === "new" ? "#2c3848" : "#313642"} />
                      {ch !== "." && <g>
                        <rect x={x + 2.5} y={y + 3.5} width="20" height="20" rx="3.5" fill="#000" opacity="0.28" />
                        <rect x={x + 2} y={y + 2} width="20" height="20" rx="3.5" fill={palette[Number(ch)]} stroke="#fff" strokeOpacity="0.35" strokeWidth="0.8" />
                        <rect x={x + 4} y={y + 4} width="16" height="5" rx="2.5" fill="#fff" opacity="0.28" />
                      </g>}
                    </g>
                  );
                })}
              </g>
              <g fill="none" stroke="#c4d3ec" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M94 13 C 137 -1, 194 0, 231 22" />
                <path d="M216 23 L232 23 L229 8" />
              </g>
              <g className="tipover-title-fall">
                <g transform="translate(249 77) rotate(28)">
                  {[[0,0],[24,0],[48,0],[24,24]].map(([x,y]: number[], i: number) => {
                    const palette = presentation === "new" ? NEW_COLORS : COLORS;
                    return <g key={i}><rect x={x + 1} y={y + 2} width="21" height="21" rx="3.5" fill="#151b24" opacity="0.35" /><rect x={x} y={y} width="21" height="21" rx="3.5" fill={palette[4]} stroke="#fff" strokeOpacity="0.4" /><rect x={x+2} y={y+2} width="17" height="5" rx="2.5" fill="#fff" opacity="0.28" /></g>;
                  })}
                </g>
              </g>
              <g className="tipover-title-fall tipover-title-fall-late">
                <g transform="translate(256 157) rotate(-16)">
                  {[[0,0],[24,0],[0,24],[24,24]].map(([x,y]: number[], i: number) => {
                    const palette = presentation === "new" ? NEW_COLORS : COLORS;
                    return <g key={i}><rect x={x + 1} y={y + 2} width="21" height="21" rx="3.5" fill="#151b24" opacity="0.35" /><rect x={x} y={y} width="21" height="21" rx="3.5" fill={palette[6]} stroke="#fff" strokeOpacity="0.4" /><rect x={x+2} y={y+2} width="17" height="5" rx="2.5" fill="#fff" opacity="0.28" /></g>;
                  })}
                </g>
              </g>
              <g>
                <path d="M283 57v13M298 63v9" stroke="#c4d3ec" strokeWidth="2.5" strokeLinecap="round" opacity="0.65" />
              </g>
            </svg>
  );
}

const END_BRAND_CSS = "\n[data-end-brand]{position:fixed;inset:0;z-index:10;display:flex;justify-content:center;align-items:stretch;box-sizing:border-box;overflow:hidden;background:radial-gradient(ellipse at 50% 25%,#243b60 0%,#172641 45%,#0d1528 100%);color:#fff8e8;color-scheme:dark;padding:max(20px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));--end-logo-size:82px;}\n[data-end-brand] *{box-sizing:border-box;}\n.end-content{position:relative;z-index:1;width:100%;max-width:440px;min-height:0;display:flex;flex-direction:column;align-items:stretch;justify-content:space-between;gap:clamp(10px,1.8dvh,20px);text-align:center;}\n.end-logo{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;gap:8px;flex-shrink:0;}\n.end-wordmark{margin:0;padding:0 4px .12em 0;font-size:52px;line-height:1.05;font-weight:900;letter-spacing:-.04em;color:#fff8e8;text-shadow:0 3px 0 #e36a4a,0 4px 0 #3f86d6;transform:rotate(-3deg);white-space:nowrap;}\n.end-backdrop{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;}\n.end-block{position:absolute;top:-60px;width:28px;height:28px;border-radius:6px;opacity:.16;animation:tipover-end-drift 22s linear infinite;}\n.end-block:before{content:\"\";position:absolute;top:4px;left:5px;right:5px;height:4px;border-radius:3px;background:rgba(255,255,255,.55);}\n.end-headline{margin:0;font-size:34px;line-height:1.08;font-weight:900;letter-spacing:-.025em;color:#fff8e8;}\n.end-score-section{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;flex:1 0 auto;min-height:0;padding:4px 0;}\n.end-label{font-size:12px;line-height:16px;font-weight:800;letter-spacing:.18em;color:#f6e7c8;}\n.end-score{font-size:88px;line-height:1;font-weight:900;letter-spacing:-.045em;font-variant-numeric:tabular-nums;color:#8fd3ca;text-shadow:0 4px 0 rgba(5,10,22,.4);max-width:100%;overflow-wrap:anywhere;}\n.end-best-row{display:flex;align-items:center;justify-content:center;gap:10px;min-height:28px;margin-top:6px;color:#f6e7c8;font-size:16px;font-weight:650;font-variant-numeric:tabular-nums;}\n.end-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;background:#f6e7c8;color:#142039;font-size:12px;line-height:16px;font-weight:900;letter-spacing:.06em;transform:rotate(-3deg);}\n.end-goals{flex-shrink:0;background:#1d2d49;border:1px solid rgba(246,231,200,.24);border-radius:18px;padding:14px 16px;text-align:left;color:#fff8e8;}\n.end-goal-top{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:14px;line-height:19px;font-weight:750;}\n.end-kicker{display:block;color:#c7dbff;font-size:10px;line-height:14px;font-weight:800;letter-spacing:.14em;margin-bottom:2px;}\n.end-progress{height:7px;background:rgba(255,255,255,.12);border-radius:999px;overflow:hidden;margin-top:8px;}\n.end-progress>div{height:100%;background:#8fd3ca;border-radius:999px;}\n.end-completed{display:grid;grid-template-columns:1fr 1fr;gap:5px 10px;margin-top:10px;padding-top:9px;border-top:1px solid rgba(246,231,200,.16);}\n.end-completed span{display:flex;align-items:center;gap:5px;min-width:0;font-size:12px;line-height:17px;font-weight:650;color:#f6e7c8;}\n.end-completed b{color:#8fd3ca;font-weight:900;}\n.end-completed .end-goal-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}\n.end-actions{display:flex;flex-direction:column;gap:10px;flex-shrink:0;}\n.end-secondary-row{display:flex;gap:10px;}\n[data-end-brand] .end-button{font:inherit;display:flex;align-items:center;justify-content:center;width:100%;min-height:46px;padding:8px 12px;border-radius:14px;cursor:pointer;font-size:16px;font-weight:800;touch-action:manipulation;box-shadow:none;}\n[data-end-brand] .end-primary{min-height:58px;background:#8fd3ca;border:1px solid #bfe7e2;color:#142039;-webkit-text-fill-color:#142039;font-size:22px;font-weight:900;box-shadow:0 4px 0 rgba(5,10,22,.48);}\n[data-end-brand] .end-secondary{background:transparent;border:1.5px solid rgba(246,231,200,.75);color:#f6e7c8;-webkit-text-fill-color:#f6e7c8;}\n[data-end-brand] .end-home{min-height:32px;padding:2px 8px;background:transparent;border:0;color:#f6e7c8;-webkit-text-fill-color:#f6e7c8;font-size:14px;font-weight:650;text-decoration:underline;text-underline-offset:4px;}\n[data-end-brand] button:disabled{cursor:default;}\n.end-name-card{flex-shrink:0;display:flex;flex-direction:column;gap:10px;text-align:left;}\n.end-name-card p{margin:0;text-align:center;color:#f6e7c8;font-size:14px;line-height:19px;}\n[data-end-brand] .end-input{width:100%;height:50px;border:1.5px solid #f6e7c8;border-radius:14px;background:#fff8e8;color:#142039;-webkit-text-fill-color:#142039;font:inherit;font-size:17px;padding:0 12px;text-align:center;user-select:text;-webkit-user-select:text;touch-action:manipulation;}\n.end-preview{margin:0;text-align:center;color:#dbe6f7;font-size:11px;line-height:15px;}\n.end-board-content{gap:10px;}\n.end-board-head{display:grid;grid-template-columns:78px minmax(0,1fr) 78px;align-items:center;width:100%;flex-shrink:0;gap:8px;}\n[data-end-brand] .end-board-head .end-button{width:78px;flex-shrink:0;min-height:36px;padding:4px 8px;font-size:14px;}\n.end-board-head h2{margin:0;flex:1;text-align:center;color:#fff8e8;font-size:23px;white-space:nowrap;line-height:1.1;font-weight:900;letter-spacing:-.025em;}\n.end-board-rows{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-start;gap:6px;padding-top:6px;}\n.end-board-row{display:flex;align-items:center;gap:10px;flex:0 1 52px;min-height:0;padding:4px 12px;border-radius:12px;background:rgba(246,231,200,.10);color:#fff8e8;border:1px solid rgba(246,231,200,.18);}\n.end-board-row[data-leaderboard-new=true]{background:#8fd3ca;color:#142039;border-color:#bfe7e2;box-shadow:0 3px 0 rgba(5,10,22,.35);}\n@keyframes tipover-end-drift{from{transform:translateY(0) rotate(12deg);}to{transform:translateY(115vh) rotate(100deg);}}\n@media(max-height:720px){\n [data-end-brand]{--end-logo-size:62px;padding-top:max(12px,env(safe-area-inset-top));padding-bottom:max(10px,env(safe-area-inset-bottom));}\n .end-content{gap:9px;}\n .end-wordmark{font-size:42px;}\n .end-headline{font-size:30px;}\n .end-score{font-size:68px;}\n .end-best-row{margin-top:2px;min-height:24px;font-size:15px;}\n .end-goals{padding:10px 12px;border-radius:15px;}\n .end-progress{margin-top:6px;height:6px;}\n .end-completed{margin-top:8px;padding-top:7px;gap:3px 8px;}\n .end-actions{gap:8px;}\n [data-end-brand] .end-primary{min-height:50px;font-size:20px;}\n [data-end-brand] .end-button{min-height:42px;}\n [data-end-brand] .end-home{min-height:28px;}\n [data-end-brand] .end-input{height:44px;}\n}\n@media(prefers-reduced-motion:reduce){.end-block{animation:none;top:20%;}}\n";
function EndBrandBackdrop() {
  const blocks = [
    { left: "3%", color: "#e36a4a", delay: -4, size: 28 },
    { left: "90%", color: "#e0a13a", delay: -11, size: 34 },
    { left: "5%", color: "#3f86d6", delay: -17, size: 22 },
    { left: "92%", color: "#8fd3ca", delay: -7, size: 24 },
  ];
  return (
    <>
      <style>{END_BRAND_CSS}</style>
      <div className="end-backdrop" aria-hidden="true">
        {blocks.map((b: { left: string; color: string; delay: number; size: number }, i: number) => (
          <div key={i} className="end-block" style={{ left: b.left, background: b.color, width: b.size, height: b.size, animationDelay: b.delay + "s" }} />
        ))}
      </div>
    </>
  );
}
function EndBrandLogo({ presentation = "new" }: { presentation?: "old" | "new" }) {
  const shadowA = presentation === "new" ? NEW_COLORS[0] : COLORS[0];
  const shadowB = presentation === "new" ? NEW_COLORS[3] : COLORS[3];
  return (
    <div className="end-logo" data-end-logo="true" data-grok-keep-colors="true">
      <TipoverLogo presentation={presentation} small />
      <div className="end-wordmark" style={{ textShadow: "0 3px 0 " + shadowA + ", 0 4px 0 " + shadowB }}>Tipover</div>
    </div>
  );
}
function EndScore({ score, best, newBest }: { score: number; best: number; newBest: boolean }) {
  const digits = String(score).length;
  return (
    <div className="end-score-section">
      <div className="end-label">SCORE</div>
      <div className="end-score" data-end-score="true" style={digits > 4 ? { fontSize: digits > 5 ? 44 : 54 } : undefined}>{score}</div>
      <div className="end-best-row">
        <span>BEST <strong>{best}</strong></span>
        {newBest && <span className="end-badge" data-new-best="true">NEW BEST!</span>}
      </div>
    </div>
  );
}
function EndGoals({ goals }: { goals: GoalsUI }) {
  const save: GoalSave = { v: 1, done: goals.done, counters: goals.counters, theme: goals.theme, events: [] };
  const ai = activeGoalIndex(save);
  const goal = ai >= 0 ? GOALS[ai] : null;
  const progress = goal ? goalProgress(save, goal) / (goal.kind === "chain" ? 1 : goal.target) : 1;
  const shown = goals.runDone.length > 4 ? goals.runDone.slice(0, 3) : goals.runDone;
  return (
    <div className="end-goals" data-end-goals="true" data-grok-keep-colors="true">
      <span className="end-kicker">{goal ? "NEXT GOAL" : "GOALS"}</span>
      <div className="end-goal-top">
        <span>{goal ? goal.text : "All goals complete!"}</span>
        {goal && <span style={{ color: "#f6e7c8", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>{goalProgressText(save, goal)}</span>}
      </div>
      <div className="end-progress" role="progressbar" aria-label="Next goal progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
        <div style={{ width: Math.round(progress * 100) + "%" }} />
      </div>
      {goals.runDone.length > 0 && (
        <div className="end-completed">
          {shown.map((g: GoalDone) => (
            <span key={g.id} title={g.text + " · " + g.reward}><b aria-hidden="true">✓</b><span className="end-goal-name">{g.text}</span></span>
          ))}
          {goals.runDone.length > shown.length && <span><b aria-hidden="true">✓</b><span className="end-goal-name">+{goals.runDone.length - shown.length} more completed</span></span>}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [ui, setUI] = useState<UI>(INITIAL);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [view, setView] = useState<"home" | "tower" | "play" | "goals">("home");
  const [goalsFrom, setGoalsFrom] = useState<"home" | "play">("home");
  const [collapseAnim, setCollapseAnim] = useState(false);
  const [copyNote, setCopyNote] = useState("");
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  useEffect(() => {
    if (view !== "tower" || !ui.progress.pendingCollapse) return;
    setCollapseAnim(true);
    gameRef.current?.playSound("collapse");
    const id = window.setTimeout(() => {
      setCollapseAnim(false);
      gameRef.current?.clearPending();
    }, 1200);
    return () => window.clearTimeout(id);
  }, [view, ui.progress.pendingCollapse]);
  useEffect(() => {
    if (!ui.won || !ui.progress.pendingCollapse || ui.progress.pendingCollapse !== ui.mode) return;
    gameRef.current?.playSound("collapse");
  }, [ui.won, ui.progress.pendingCollapse, ui.mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    const root = rootRef.current;
    if (!canvas || !stage || !root) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const game = createGame(canvas, stage, root, ctx, (next: UI) => setUI(next));
    gameRef.current = game;
    return () => {
      game.dispose();
      gameRef.current = null;
    };
  }, []);

  useEffect(() => {
    gameRef.current?.resize();
  }, [view]);
  const tipDisabled = ui.tips <= 0 || ui.busy || ui.gameOver;
  const hot = (ui.tutorial || ui.hint === "tip") && ui.tips > 0 && !ui.gameOver;
  const tutorial = ui.tutorial && ui.tips > 0 && !ui.gameOver;
  const remaining = ui.moves;
  const button: CSSProperties = {
    border: "1px solid " + "#9a9da5",
    borderRadius: 10,
    background: "#ece9e2",
    color: "#142039",
    font: "inherit",
    fontWeight: 650,
    minHeight: 40,
    padding: "0 8px",
    touchAction: "none",
    userSelect: "none",
    cursor: "pointer",
  };
  const refillPopup = ui.refillPop > 0 && !ui.gameOver ? (
    <div key={"refill-" + ui.refillPop} role="status" style={{
      position: "absolute", right: 6, top: "100%", zIndex: 4, pointerEvents: "none",
      background: "#fcfcfc", color: "#142039",
      border: "1px solid " + "#777d89", borderRadius: 10,
      padding: "4px 8px", fontSize: 12, fontWeight: 800, whiteSpace: "nowrap",
      animation: "tipover-pop 1200ms ease-out forwards",
    }}>MOVES REFILLED</div>
  ) : null;

  return (
    <div ref={rootRef} data-grok-keep-colors="true" data-play-layout={view === "play" ? "true" : undefined} style={{
      position: view === "play" ? "fixed" : "relative",
      top: view === "play" ? 0 : undefined,
      left: view === "play" ? 0 : undefined,
      right: view === "play" ? 0 : undefined,
      boxSizing: "border-box",
      width: "100%",
      height: "calc(100dvh - 32px)",
      minHeight: 280,
      display: "flex",
      justifyContent: "center",
      padding: view === "play"
        ? "max(6px, env(safe-area-inset-top)) env(safe-area-inset-right, 0px) max(18px, calc(env(safe-area-inset-bottom, 0px) + 10px)) env(safe-area-inset-left, 0px)"
        : "0 0 max(0px, env(safe-area-inset-bottom))",
      background: view === "play" ? "linear-gradient(180deg, #fcfcfc 0%, #fcfcfc 50%, #151b24 50%, #151b24 100%)" : "#fcfcfc",
      color: "#142039",
      colorScheme: "light",
      overflow: "hidden",
      touchAction: "none",
      userSelect: "none",
    }} onContextMenu={(e: SyntheticEvent<HTMLDivElement>) => e.preventDefault()}
      onTouchEnd={(e: SyntheticEvent<HTMLDivElement>) => {
        const native = e.nativeEvent as TouchEvent;
        const target = e.target as HTMLElement;
        const b = target.closest("button") as HTMLButtonElement | null;
        if (!b || b.disabled || b.getAttribute("aria-label")?.startsWith("TIP OVER,")) return;
        const touch = native.changedTouches[0];
        if (!touch || native.touches.length > 0) return;
        const rect = b.getBoundingClientRect();
        if (touch.clientX < rect.left || touch.clientX > rect.right || touch.clientY < rect.top || touch.clientY > rect.bottom) return;
        if (native.cancelable) e.preventDefault();
        b.click();
      }}>
      <div aria-hidden={view !== "play"} style={{ visibility: view === "play" ? "visible" : "hidden", width: "100%", maxWidth: 640, height: "100%", minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 4 }}>
        <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4, flexShrink: 0, minHeight: 38, padding: "0 8px", boxSizing: "border-box" }}>
          <button type="button" aria-label="Home" title="Home" onClick={() => { gameRef.current?.analyticsQuit(); gameRef.current?.endPreview(false); setSettingsOpen(false); setView("home"); }}
            style={{ ...button, display: "flex", alignItems: "center", gap: 2, flexShrink: 0, minHeight: 38, boxSizing: "border-box", padding: "0 6px", fontSize: 13 }}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#142039" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 18l-6-6 6-6" /></svg>
            Home
          </button>
          <div style={{ position: "relative", flex: 1, minWidth: 0, display: "flex", alignItems: "center", justifyContent: "space-evenly", gap: 4, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
            <div style={{ textAlign: "center", flexShrink: 0 }}>
              <span style={{ display: "block", color: "#3e4656", fontSize: 10, lineHeight: "12px" }}>SCORE</span><strong style={{ fontSize: 18, lineHeight: "20px" }}>{ui.score}</strong>
            </div>
            {ui.mode === "free" && (
              <>
                {refillPopup}
                <div aria-live="polite" aria-label={"Moves " + remaining + " of " + ui.cap} style={{ textAlign: "center", position: "relative", flexShrink: 0 }}>
              <span style={{ display: "block", fontSize: 10, lineHeight: "12px", color: "#3e4656" }}>MOVES</span>
              <strong style={{ fontSize: 18, lineHeight: "20px", fontVariantNumeric: "tabular-nums" }}>{remaining}/{ui.cap}</strong>
              {ui.capPop > 0 && !ui.gameOver && (
                <div key={"cap-" + ui.capPop} role="status" style={{
                  position: "absolute", left: "50%", top: "100%", transform: "translateX(-50%)", zIndex: 4, pointerEvents: "none",
                  background: "#fcfcfc", color: "#142039",
                  border: "1px solid " + "#777d89", borderRadius: 10,
                  padding: "3px 8px", fontSize: 12, fontWeight: 800, whiteSpace: "nowrap",
                  animation: "tipover-pop 1200ms ease-out forwards",
                }}>CAP DOWN</div>
              )}
            </div>
                <div style={{ textAlign: "center", flexShrink: 0 }}>
              <div style={{ fontSize: 10, lineHeight: "12px", color: "#3e4656" }}>Next tray</div>
              <div style={{ display: "flex", gap: 2, alignItems: "center", justifyContent: "center", color: "#142039" }}>

                {ui.next.map((p: Piece, i: number) => (
                  <svg key={i} width={22} height={22} viewBox="0 0 32 32" role="img"
                    aria-label={"Next piece with " + shapeCells(p.shape).length + " blocks"}>
                    {shapeCells(p.shape).map(([r, c]: number[], j: number) => (
                      <rect key={j}
                        x={(32 - p.shape[0].length * 7) / 2 + c * 7}
                        y={(32 - p.shape.length * 7) / 2 + r * 7}
                        width={6} height={6} rx={1} fill="#142039" />
                    ))}
                  </svg>
                ))}
              </div>
</div>
              </>
            )}
          </div>
          <button type="button" aria-label="Settings" title="Settings" aria-expanded={settingsOpen}
            onClick={() => { gameRef.current?.endPreview(false); setSettingsOpen(!settingsOpen); }}
            style={{ ...button, width: 36, height: 38, minHeight: 38, flexShrink: 0, padding: 0, display: "flex", alignItems: "center", justifyContent: "center", border: "none", background: "transparent" }}>
            <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="#142039" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1-1.55 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.3.63.9 1 1.6 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
            </svg>
          </button>
        </header>
        {ui.mode !== "free" ? (
          <div style={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 42, flexShrink: 0 }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>Clear {PUZZLES[ui.mode].goal} lines <span style={{ fontWeight: 500 }}>· {Math.min(ui.cleared, PUZZLES[ui.mode].goal)}/{PUZZLES[ui.mode].goal}</span></div>
              <div data-gold-goal="true" style={{ fontSize: 11, lineHeight: "15px", color: "#3e4656" }}>{GOLD[ui.mode].text}</div>
            </div>
            <div aria-live="polite" aria-label={"Moves " + remaining} style={{ textAlign: "center", whiteSpace: "nowrap", minWidth: 44 }}>
              <div style={{ fontSize: 11, color: "#3e4656" }}>MOVES</div>
              <strong style={{ fontSize: 24, fontVariantNumeric: "tabular-nums" }}>{remaining}</strong>
            </div>
            {refillPopup}
          </div>
        ) : null}
        {ui.mode === "free" && (
          <button type="button" data-goal-strip="true" aria-label={"Goals. " + goalLine({ v: 1, done: ui.goals.done, counters: ui.goals.counters, theme: ui.goals.theme, events: [] })}
            onClick={() => { gameRef.current?.endPreview(false); setGoalsFrom("play"); setSettingsOpen(false); setView("goals"); }}
            style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8, width: "calc(100% - 16px)", margin: "0 8px", lineHeight: "16px", minHeight: 24, padding: "2px 8px", border: "1px solid #d9d4c8", borderRadius: 9, background: "#f6f1e6", color: "#142039", font: "inherit", fontSize: 12, fontWeight: 650, cursor: "pointer", touchAction: "none", boxSizing: "border-box" }}>
            <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left" }}>{goalLine({ v: 1, done: ui.goals.done, counters: ui.goals.counters, theme: ui.goals.theme, events: [] })}</span>
            <span aria-hidden="true" style={{ flexShrink: 0, color: "#3e4656", fontWeight: 600 }}>Goals ›</span>
          </button>
        )}
        <div data-play-lower="true" data-grok-keep-colors="true" style={{ position: "relative", flex: "1 1 auto", minHeight: 0, width: "100%", display: "flex", flexDirection: "column", gap: 10, justifyContent: "flex-start", borderRadius: 10, background: ui.presentation === "new" ? "#151b24" : "#1b1d22" }}>
        <div ref={stageRef} style={{ position: "relative", flex: "0 0 auto", minHeight: 0, width: "100%" }}>
          {view === "play" && ui.goals.toasts.length > 0 && !ui.gameOver && (() => {
            const t = ui.goals.toasts[ui.goals.toasts.length - 1];
            return (
              <div key={"goal-toast-" + t.key} role="status" data-goal-toast="true" data-grok-keep-colors="true" style={{
                position: "absolute", left: "50%", top: 10, transform: "translateX(-50%)", zIndex: 6, pointerEvents: "none",
                width: "min(92%, 340px)", boxSizing: "border-box", textAlign: "center",
                background: "#142039", color: "#fff8e8", border: "2px solid #f2c94c", borderRadius: 14,
                padding: "8px 12px", boxShadow: "0 6px 18px rgba(5,10,22,0.35)",
                animation: "goals-toast 2600ms ease-out forwards",
              }}>
                <div style={{ fontSize: 11, letterSpacing: "0.12em", fontWeight: 800, color: "#f2c94c" }}>GOAL COMPLETE</div>
                <div style={{ fontSize: 15, fontWeight: 750, marginTop: 1 }}>{t.text}</div>
                <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2, color: t.theme ? "#f2c94c" : "#c7dbff" }}>{t.reward}</div>
              </div>
            );
          })()}
          <canvas ref={canvasRef} width={420} height={580}
            aria-label="Tipover 6 by 6 board and three-piece tray"
            style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", display: "block", borderRadius: 10, touchAction: "none", userSelect: "none" }}
            onPointerDown={(e: PointerEvent<HTMLCanvasElement>) => {
              e.preventDefault();
              gameRef.current?.down(inputOf(e));
            }}
            onPointerMove={(e: PointerEvent<HTMLCanvasElement>) => gameRef.current?.move(inputOf(e))}
            onPointerUp={(e: PointerEvent<HTMLCanvasElement>) => gameRef.current?.up(inputOf(e))}
            onPointerCancel={(e: PointerEvent<HTMLCanvasElement>) => gameRef.current?.up(inputOf(e))}
          />
        </div>
        <div data-tip-bar="true" style={{ position: "relative", marginTop: "auto", display: "flex", gap: 8, alignItems: "center", flexShrink: 0, padding: "0 8px", boxSizing: "border-box" }}>
          <style>{ANIMATION_CSS}</style>
          {tutorial && !ui.preview && (
            <div aria-hidden="true" style={{
              position: "absolute", bottom: "calc(100% + 2px)", left: "50%", transform: "translateX(-50%)",
              zIndex: 3, pointerEvents: "none", display: "flex", flexDirection: "column", alignItems: "center",
              color: "#142039",
            }}>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", animation: "tipover-arrow 800ms ease-in-out infinite" }}>
                <div style={{ background: "#fcfcfc", border: "1px solid " + "#777d89", borderRadius: 10, padding: "5px 10px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>
                  Tap TIP OVER to preview
                </div>
                <svg width={32} height={30} viewBox="0 0 32 30">
                  <path d="M16 2V26M6 16L16 27L26 16" fill="none" stroke={"#fcfcfc"} strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M16 2V26M6 16L16 27L26 16" fill="none" stroke={"#0c64c1"} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            </div>
          )}
          {ui.chainPop > 0 && !ui.gameOver && (
            <div key={"chain-" + ui.chainPop} role="status" style={{
              position: "absolute", left: "50%", bottom: "calc(100% + 8px)", transform: "translateX(-50%)",
              zIndex: 4, pointerEvents: "none",
              background: "#fcfcfc", color: "#142039",
              border: "1px solid " + "#777d89", borderRadius: 10,
              padding: "4px 10px", fontSize: 18, fontWeight: 850, whiteSpace: "nowrap",
              animation: "tipover-pop 1200ms ease-out forwards",
            }}>CHAIN x{ui.chainMult}!</div>
          )}
          {ui.tipPop > 0 && !ui.gameOver && (
            <div key={ui.tipPop} role="status" style={{
              position: "absolute", right: 4, top: -30, zIndex: 4, pointerEvents: "none",
              background: "#fcfcfc", color: "#142039",
              border: "1px solid " + "#777d89", borderRadius: 10,
              padding: "3px 8px", fontSize: 14, fontWeight: 800,
              animation: "tipover-pop 1200ms ease-out forwards",
            }}>+1 TIP OVER</div>
          )}
          {ui.preview ? null : <button type="button" disabled={ui.tips === 0 || ui.gameOver}
            aria-disabled={tipDisabled}
            aria-label={"TIP OVER, " + ui.tips + " of 2 available. Turn the board to make blocks fall"}
            style={{
              ...button, flex: 1, minWidth: 0, minHeight: 64,
              display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
              padding: "8px 14px", textAlign: "left", boxSizing: "border-box",
              background: tutorial || ui.preview ? "#dcecfb" : ui.tips > 0 ? "#ece9e2" : "#ece9e2",
              color: ui.tips > 0 ? "#142039" : "#3e4656",
              border: ui.tips === 0 ? "2px dashed " + "#9a9da5" : "2px solid " + (hot ? "#0c64c1" : "#777d89"),
              animation: tutorial ? "tipover-glow 1000ms ease-in-out infinite" : "none",
              ...({ "--tipover-glow": "#0c64c1" } as CSSProperties),
              opacity: 1,
              cursor: tipDisabled ? "default" : "pointer",
            }}
            onClick={() => gameRef.current?.startPreview()}>
              <span style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <span style={{ fontSize: 22, lineHeight: "24px", letterSpacing: "0.08em", fontWeight: 800, whiteSpace: "nowrap" }}>TIP OVER</span>
                <span style={{ fontSize: 12, lineHeight: "16px", fontWeight: 500, whiteSpace: "nowrap" }}>
                  {ui.busy && ui.tips === 0 ? (ui.mode === "free" ? "Clear lines twice to earn one" : "Clear a line to earn one")
                    : ui.tips === 0 ? (ui.mode === "free" ? "Clear lines twice to earn one" : "Clear a line to earn one")
                    : ui.busy ? "Finishing move…"
                    : "Turn the board — blocks fall"}
                </span>
              </span>
              <span aria-hidden="true" style={{ display: "flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
                {[1, 2].map((n: number) => (
                  <svg key={n} width={34} height={38} viewBox="0 0 34 38">
                    <rect x={1.5} y={1.5} width={31} height={35} rx={8}
                      fill="none" stroke={ui.tips >= n ? "#0c64c1" : "#3e4656"}
                      strokeWidth={2} strokeDasharray={ui.tips >= n ? undefined : "4 3"} />
                    {ui.tips >= n && (
                      <g key={ui.tipPop} className="tipover-fill">
                        <rect x={5} y={5} width={24} height={28} rx={5} fill={"#0c64c1"} />
                        <path d="M12 19a5 5 0 1 1 3 4m0 0h-4m4 0v4" fill="none" stroke={"#fcfcfc"} strokeWidth={2} strokeLinecap="round" />
                      </g>
                    )}
                  </svg>
                ))}
                <span style={{ display: "flex", flexDirection: "column", alignItems: "center", fontSize: 14, fontWeight: 750, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                  <span>{ui.tips}/2</span>
                  {ui.tips === 2 && <span style={{ fontSize: 10, fontWeight: 500, color: "#3e4656" }}>Full</span>}
                  {ui.mode === "free" && ui.tips < 2 && ui.endlessProgress === 1 && <span style={{ fontSize: 10, fontWeight: 500, color: "#3e4656" }}>½ charged</span>}
                </span>
              </span>
            </button>}
          {ui.preview && (
            <div data-tip-confirm="true" data-grok-keep-colors="true" style={{ display: "flex", gap: 8, flex: 1, minWidth: 0 }}>
              <button type="button" aria-label="Cancel" data-grok-keep-colors="true"
                onClick={() => gameRef.current?.endPreview(false)}
                style={{ ...button, padding: "8px 14px", flex: 1, minWidth: 0, minHeight: 64, boxSizing: "border-box", background: "#f6e7c8", color: "#142039", WebkitTextFillColor: "#142039", border: "2px solid #777d89", fontSize: 18, fontWeight: 700 }}>
                Cancel
              </button>
              <button type="button" aria-label="Tip Over" data-grok-keep-colors="true"
                onClick={() => gameRef.current?.endPreview(true)}
                style={{ ...button, padding: "8px 14px", flex: 1.6, minWidth: 0, minHeight: 64, boxSizing: "border-box", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, background: "#8fd3ca", color: "#142039", WebkitTextFillColor: "#142039", border: "2px solid #142039", fontSize: 21, fontWeight: 800 }}>
                <span style={{ lineHeight: "24px" }}>Tip Over</span>
                <span style={{ fontSize: 12, lineHeight: "16px", fontWeight: 500 }}>Uses 1 of {ui.tips} available</span>
              </button>
            </div>
          )}
        </div>
        </div>
      </div>
      {settingsOpen && (
        <div role="dialog" aria-label="Settings" style={{
          position: "absolute", inset: 0, zIndex: 12, display: "flex", alignItems: "center", justifyContent: "center",
          background: "#f3f1ec", padding: 12, boxSizing: "border-box",
        }}>
          <div style={{ background: "#fcfcfc", color: "#142039", border: "1px solid " + "#9a9da5", borderRadius: 14, padding: 16, width: "100%", maxWidth: 340, maxHeight: "100%", overflowY: "auto", boxSizing: "border-box" }}>
            <div style={{ fontSize: 18, fontWeight: 750, marginBottom: 10 }}>Settings</div>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <label style={{ flex: 1, minWidth: 0, fontSize: 13, color: "#3e4656" }}>
                <span>Volume {ui.volume}%</span>
                <input type="range" aria-label="Sound volume" min={0} max={100} step={5} value={ui.volume}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => gameRef.current?.setVolume(Number(e.currentTarget.value))}
                  onPointerUp={(e: PointerEvent<HTMLInputElement>) => gameRef.current?.setVolume(Number(e.currentTarget.value), true)}
                  style={{ display: "block", width: "100%", height: 32, margin: 0, touchAction: "none", accentColor: "#142039", colorScheme: "light" }} />
              </label>
              <button type="button" data-tipover-sound="true"
                aria-label={ui.muted ? "Unmute sound" : "Mute sound"}
                aria-pressed={ui.muted}
                onClick={() => gameRef.current?.toggleMute()}
                style={{ ...button, flexShrink: 0, fontSize: 12, padding: "0 10px" }}>
                {ui.muted ? "Unmute" : "Mute"}
              </button>
            </div>
            <div style={{ fontSize: 13, color: "#3e4656", marginBottom: 6 }}>Presentation</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <button type="button" aria-pressed={ui.presentation === "old"} onClick={() => gameRef.current?.setPresentation("old")}
                style={{ ...button, flex: 1, background: ui.presentation === "old" ? "#142039" : "#ece9e2", color: ui.presentation === "old" ? "#fcfcfc" : "#142039" }}>Old</button>
              <button type="button" aria-pressed={ui.presentation === "new"} onClick={() => gameRef.current?.setPresentation("new")}
                style={{ ...button, flex: 1, background: ui.presentation === "new" ? "#142039" : "#ece9e2", color: ui.presentation === "new" ? "#fcfcfc" : "#142039" }}>New</button>
            </div>
            <div style={{ fontSize: 13, color: "#3e4656", marginBottom: 4 }}>Stats</div>
            <div style={{ fontSize: 13, lineHeight: "18px" }}>
              <div>Runs started: {ui.stats.started}</div>
              <div>Old: {ui.stats.old} · New: {ui.stats.newer}</div>
              <div>Play time: {ui.stats.endlessMinutes.toFixed(2)} min</div>
              <div>Ended: {Object.keys(ui.stats.endings).length ? Object.keys(ui.stats.endings).map((k: string) => k + " " + ui.stats.endings[k]).join(", ") : "none yet"}</div>
              {ui.stats.recent.map((line: string, i: number) => <div key={i}>{line}</div>)}
            </div>
            <button type="button" data-copy-run-log="true" onClick={() => {
              const text = gameRef.current ? gameRef.current.runLog() : "";
              const done = () => setCopyNote("Run log copied");
              const fail = () => setCopyNote("Copy failed");
              if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => {
                try {
                  const ta = document.createElement("textarea");
                  ta.value = text; document.body.appendChild(ta); ta.select();
                  const ok = document.execCommand("copy"); ta.remove();
                  if (ok) done(); else fail();
                } catch { fail(); }
              });
              else {
                try {
                  const ta = document.createElement("textarea");
                  ta.value = text; document.body.appendChild(ta); ta.select();
                  const ok = document.execCommand("copy"); ta.remove();
                  if (ok) done(); else fail();
                } catch { fail(); }
              }
            }} style={{ ...button, marginTop: 12, width: "100%" }}>Copy my run log</button>
            {copyNote && <div style={{ fontSize: 12, marginTop: 6 }}>{copyNote}</div>}
            <button type="button" onClick={() => { setSettingsOpen(false); gameRef.current?.restart(); }} style={{ ...button, marginTop: 8, width: "100%" }}>Restart</button>
            <button type="button" onClick={() => setSettingsOpen(false)} style={{ ...button, marginTop: 8, width: "100%" }}>Close</button>
          </div>
        </div>
      )}
      {view === "home" && (
        <div data-tipover-home="true" data-grok-keep-colors="true" style={{ position: "fixed", inset: 0, zIndex: 5, background: "radial-gradient(ellipse at 50% 25%, #243b60 0%, #172641 45%, #0d1528 100%)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "1.5dvh", padding: "max(2dvh, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(2dvh, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left))", boxSizing: "border-box", overflow: "hidden" }}>
          <style>{"div:has(> [data-tipover-home]){overflow:visible !important;}"}</style>
          <svg aria-hidden="true" width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <defs>
              <pattern id="tipover-home-blocks" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="rotate(-18)">
                <g fill="#c7dbff" opacity="0.055">
                  <rect x="4" y="4" width="24" height="24" rx="4" />
                  <rect x="32" y="4" width="24" height="24" rx="4" />
                  <rect x="32" y="32" width="24" height="24" rx="4" />
                  <rect x="76" y="68" width="24" height="24" rx="4" />
                  <rect x="76" y="96" width="24" height="24" rx="4" opacity="0.7" />
                </g>
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#tipover-home-blocks)" />
          </svg>
          <div data-tipover-title="true" style={{ position: "relative", flex: "0 1 auto", minHeight: 0, width: "100%", maxWidth: 560, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "0.5dvh", marginBottom: "0.5dvh" }}>
            <style>{"@keyframes tipover-title-tip { 0%, 12%, 100% { transform: rotate(12deg); } 48%, 62% { transform: rotate(22deg); } }\n@keyframes tipover-title-fall { 0%, 12%, 100% { transform: translateY(-4px); } 48%, 62% { transform: translateY(5px); } }\n.tipover-title-board { transform-origin: 150px 105px; transform: rotate(17deg); animation: tipover-title-tip 4.8s ease-in-out infinite; }\n.tipover-title-fall { animation: tipover-title-fall 4.8s ease-in-out infinite; }\n.tipover-title-fall-late { animation-delay: -1.4s; }\n@media (prefers-reduced-motion: reduce) { .tipover-title-board { animation: none; transform: rotate(17deg); } .tipover-title-fall { animation: none; transform: none; } }"}</style>
            <TipoverLogo presentation={ui.presentation} />
            <h1 style={{ margin: 0, flexShrink: 0, fontSize: "min(24vw, 12.5dvh, 116px)", lineHeight: 1.05, paddingBottom: "0.16em", fontWeight: 900, letterSpacing: "-0.04em", color: "#fff8e8", textShadow: "0 4px 0 " + (ui.presentation === "new" ? NEW_COLORS[0] : COLORS[0]) + ", 0 5px 0 " + (ui.presentation === "new" ? NEW_COLORS[3] : COLORS[3]), transform: "rotate(-3deg)", whiteSpace: "nowrap" }}>Tipover</h1>
          </div>
          <button type="button" aria-label="Play" data-grok-keep-colors="true" onClick={() => { gameRef.current?.loadMode("free"); setView("play"); }}
            style={{ ...button, position: "relative", width: "100%", maxWidth: 560, minHeight: 0, flex: "1.15 1 0", boxSizing: "border-box", background: "#f6e7c8", padding: 8, borderRadius: 20, display: "flex", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: "4vw", fontSize: "min(11vw, 6dvh, 48px)", fontWeight: 850, color: "#142039", WebkitTextFillColor: "#142039", border: "1px solid rgba(255,255,255,0.55)", boxShadow: "0 5px 0 rgba(5,10,22,0.45)" }}>
            <svg aria-hidden="true" width="64" height="64" viewBox="0 0 64 64" style={{ height: "52%", width: "auto", maxHeight: "70%", flexShrink: 1, minHeight: 0 }}>
              <circle cx="32" cy="32" r="30" fill="#142039" />
              <path d="M26 19 L46 32 L26 45 Z" fill="#f6e7c8" />
            </svg>
            Play
          </button>
          <div data-home-goal="true" style={{ position: "relative", width: "100%", maxWidth: 560, flexShrink: 0, textAlign: "center", color: "#dbe6f7", fontSize: "min(4vw, 2.2dvh, 16px)", fontWeight: 650, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {goalLine({ v: 1, done: ui.goals.done, counters: ui.goals.counters, theme: ui.goals.theme, events: [] })}
          </div>
          <div style={{ position: "relative", width: "100%", maxWidth: 560, flexShrink: 0, display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 10 }}>
            <button type="button" aria-label="Goals" data-grok-keep-colors="true" onClick={() => { setGoalsFrom("home"); setView("goals"); }}
              style={{ ...button, minHeight: 44, padding: "0 14px", borderRadius: 14, background: "#bfe7e2", color: "#142039", WebkitTextFillColor: "#142039", fontSize: 17, fontWeight: 800, border: "1px solid rgba(255,255,255,0.55)", boxShadow: "0 3px 0 rgba(5,10,22,0.45)" }}>
              Goals
            </button>
            <button type="button" aria-label="Leaderboard" data-grok-keep-colors="true" onClick={() => setLeaderboardOpen(true)}
              style={{ ...button, minHeight: 44, padding: "0 14px", borderRadius: 14, background: "#bfe7e2", color: "#142039", WebkitTextFillColor: "#142039", fontSize: 17, fontWeight: 800, border: "1px solid rgba(255,255,255,0.55)", boxShadow: "0 3px 0 rgba(5,10,22,0.45)" }}>
              Leaderboard
            </button>
            <span data-home-best="true" style={{ color: "#fff8e8", fontSize: 16, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>Best {ui.best}</span>
          </div>
        </div>
      )}
      {view === "goals" && (
        <GoalsScreen goals={ui.goals} presentation={ui.presentation}
          onBack={() => setView(goalsFrom)}
          onTheme={(t: ThemeId) => gameRef.current?.setTheme(t)} />
      )}
      {view === "play" && ui.gameOver && (
        <div role="dialog" aria-modal="true" aria-label="Game over" data-grok-keep-colors="true" data-goals-end="true" data-end-brand="true">
          <EndBrandBackdrop />
          <div className="end-content">
            <EndBrandLogo presentation={ui.presentation} />
            <h2 className="end-headline">{remaining === 0 ? "Out of moves" : "No room left"}</h2>
            <EndScore score={ui.score} best={ui.best} newBest={!!ui.newBest} />
            <RunPercentile />
            <EndGoals goals={ui.goals} />
            <div className="end-actions">
              <button type="button" className="end-button end-primary" data-grok-keep-colors="true" onClick={() => gameRef.current?.restart()}>Play again</button>
              <div className="end-secondary-row">
                <button type="button" className="end-button end-secondary" data-grok-keep-colors="true" onClick={() => setLeaderboardOpen(true)}>Leaderboard</button>
                <button type="button" className="end-button end-secondary" data-grok-keep-colors="true" onClick={() => { setGoalsFrom("play"); setView("goals"); }}>Goals</button>
              </div>
              <button type="button" className="end-button end-home" data-grok-keep-colors="true" onClick={() => setView("home")}>Home</button>
            </div>
          </div>
        </div>
      )}
      {ui.gameOver && ui.mode === "free" && (
        <LeaderboardEnd score={ui.score} visible={view === "play" && !settingsOpen} ui={ui} />
      )}
      {leaderboardOpen && <LeaderboardScreen onBack={() => setLeaderboardOpen(false)} />}
    </div>
  );
}


function GoalsScreen({ goals, presentation, onBack, onTheme }: { goals: GoalsUI; presentation: "old" | "new"; onBack: () => void; onTheme: (t: ThemeId) => void }) {
  const save: GoalSave = { v: 1, done: goals.done, counters: goals.counters, theme: goals.theme, events: [] };
  const active = activeGoalIndex(save);
  const badges = GOALS.filter((g: GoalDef) => "badge" in g.reward && goals.done.includes(g.id));
  return (
    <div data-goals-screen="true" data-grok-keep-colors="true" style={{ position: "fixed", inset: 0, zIndex: 11, background: "#f3f1ec", color: "#142039", display: "flex", flexDirection: "column", boxSizing: "border-box", overflow: "hidden" }}>
      <style>{"#root [data-goals-screen] [data-goals-scroll], #root [data-goals-screen] [data-goals-scroll] * { touch-action: pan-y; }"}</style>
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "max(8px, env(safe-area-inset-top)) 12px 8px", flexShrink: 0 }}>
        <button type="button" aria-label="Back" onClick={onBack}
          style={{ border: "1px solid #9a9da5", borderRadius: 10, background: "#ece9e2", color: "#142039", font: "inherit", fontWeight: 650, minHeight: 40, padding: "0 12px", cursor: "pointer", touchAction: "none" }}>‹ Back</button>
        <div style={{ flex: 1, textAlign: "center", fontSize: 20, fontWeight: 800 }}>Goals</div>
        <div style={{ width: 76, textAlign: "right", fontSize: 13, color: "#3e4656", fontWeight: 650 }}>{goals.done.length}/{GOALS.length}</div>
      </div>
      <div data-goals-scroll="true" style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 12px max(16px, env(safe-area-inset-bottom))", WebkitOverflowScrolling: "touch", touchAction: "pan-y" }}>
        <div style={{ maxWidth: 480, margin: "0 auto" }}>
          <div style={{ fontSize: 13, fontWeight: 750, color: "#3e4656", letterSpacing: "0.06em", margin: "6px 2px" }}>BLOCK THEMES</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6, marginBottom: 14 }}>
            {THEME_IDS.map((id: ThemeId) => {
              const owned = goals.unlocked.includes(id);
              const selected = goals.theme === id;
              const unlockGoal = GOALS.find((g: GoalDef) => "theme" in g.reward && g.reward.theme === id);
              const palette = id === "classic" && presentation !== "new" ? COLORS : THEMES[id].colors;
              return (
                <button key={id} type="button" data-theme-option={id} aria-pressed={selected} aria-disabled={!owned} disabled={!owned}
                  aria-label={THEMES[id].name + (owned ? (selected ? ", selected" : ", owned") : ", locked")}
                  onClick={() => { if (owned) onTheme(id); }}
                  style={{ minWidth: 0, padding: "7px 3px 6px", borderRadius: 12, border: selected ? "2px solid #142039" : "1px solid #c9c4b8", background: selected ? "#fff8e8" : "#fcfcfc", color: "#142039", font: "inherit", cursor: owned ? "pointer" : "default", opacity: owned ? 1 : 0.62, touchAction: "none" }}>
                  <span aria-hidden="true" style={{ display: "grid", gridTemplateColumns: "repeat(2, 12px)", gap: 2, justifyContent: "center", marginBottom: 4 }}>
                    {palette.slice(0, 4).map((c: string, i: number) => <span key={i} style={{ width: 12, height: 12, borderRadius: 3, background: c, display: "block" }} />)}
                  </span>
                  <span style={{ display: "block", fontSize: 12, fontWeight: 750, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{THEMES[id].name}</span>
                  <span style={{ display: "block", fontSize: 10, color: "#3e4656", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{selected ? "In use" : owned ? "Tap to use" : unlockGoal ? "Goal " + (GOALS.indexOf(unlockGoal) + 1) : ""}</span>
                </button>
              );
            })}
          </div>
          <div style={{ fontSize: 13, fontWeight: 750, color: "#3e4656", letterSpacing: "0.06em", margin: "6px 2px" }}>BADGES · {badges.length}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14, minHeight: 28 }}>
            {badges.length === 0 && <span style={{ fontSize: 13, color: "#3e4656" }}>Complete goals to earn badges.</span>}
            {badges.map((g: GoalDef) => (
              <span key={g.id} data-badge="true" style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#142039", color: "#fff8e8", borderRadius: 999, padding: "4px 10px", fontSize: 12, fontWeight: 700 }}>
                <span aria-hidden="true" style={{ color: "#f2c94c" }}>★</span>{"badge" in g.reward ? g.reward.badge : ""}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 13, fontWeight: 750, color: "#3e4656", letterSpacing: "0.06em", margin: "6px 2px" }}>GOAL LIST</div>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {GOALS.map((g: GoalDef, i: number) => {
              const done = goals.done.includes(g.id);
              const current = i === active;
              const locked = !done && !current;
              return (
                <li key={g.id} data-goal-state={done ? "done" : current ? "current" : "locked"} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 12, background: current ? "#fff8e8" : "#fcfcfc", border: current ? "2px solid #c9971c" : "1px solid #ddd8cc", opacity: locked ? 0.7 : 1 }}>
                  <span aria-hidden="true" style={{ flexShrink: 0, width: 26, height: 26, borderRadius: 13, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 800, background: done ? "#2e8b57" : current ? "#f2c94c" : "#e4e0d6", color: done ? "#ffffff" : "#142039" }}>{done ? "✓" : i + 1}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 14, fontWeight: 700 }}>{g.text}</span>
                    <span style={{ display: "block", fontSize: 12, color: "#3e4656" }}>{"theme" in g.reward ? "Reward: " + THEMES[g.reward.theme].name + " blocks" : "Reward: badge " + g.reward.badge}{current ? " · " + goalProgressText(save, g) : ""}</span>
                  </span>
                  <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 750, color: done ? "#2e8b57" : current ? "#8a6508" : "#6b7080" }}>{done ? "Done" : current ? "Now" : "Locked"}</span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </div>
  );
}

type LBRow = { name: string; score: number; date: string };
type LBData = { rows: LBRow[]; preview: boolean };
const LB_NAME_KEY = "tipover-player-name";
const LB_PREVIEW_KEY = "tipover-leaderboard-preview";

function lbCleanName(value: string): string {
  return value.replace(/<[^>]*>/g, "").replace(/[<>]/g, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 12);
}
function lbParse(value: unknown): LBRow[] {
  if (!Array.isArray(value)) throw new Error("Invalid leaderboard");
  return value.filter((r: unknown): r is LBRow => {
    if (!r || typeof r !== "object") return false;
    const v = r as Record<string, unknown>;
    return typeof v.name === "string" && typeof v.score === "number" && Number.isFinite(v.score) && typeof v.date === "string";
  }).slice(0, 10);
}
function lbIsStandalone(): boolean {
  return false;
}
function lbLocalRead(): LBRow[] {
  const raw = localStorage.getItem(LB_PREVIEW_KEY);
  return raw ? lbParse(JSON.parse(raw)) : [];
}
function lbSavedName(): string {
  try { return lbCleanName(localStorage.getItem(LB_NAME_KEY) || ""); } catch { return ""; }
}
function lbSameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}
// The board keeps one row per name, its best score. Only offer to save a score that would
// change the board: a new best for a player already on it, or a top 10 score for anyone else.
function lbQualifies(score: number, rows: LBRow[], savedName = ""): boolean {
  if (!Number.isInteger(score) || score <= 0 || score > 100000) return false;
  const own = savedName ? rows.find((r: LBRow) => lbSameName(r.name, savedName)) : undefined;
  if (own) return score > own.score;
  return rows.length < 10 || score > rows[9].score;
}
function lbDate(value: string): string {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
async function lbRequest(body?: { name: string; score: number }, previewOnly = false): Promise<LBData> {
  let canFallback = !lbIsStandalone();
  if (!previewOnly) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = window.setTimeout(() => controller?.abort(), 5000);
    try {
      const res = await fetch("/api/scores", {
        method: body ? "POST" : "GET",
        cache: "no-store",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      } as RequestInit);
      if (!res.ok) {
        if (res.status !== 404 && res.status !== 405 && res.status !== 501) canFallback = false;
        throw new Error("Leaderboard request failed: " + res.status);
      }
      const rows = lbParse(await res.json());
      return { rows, preview: false };
    } catch (e) {
      if (!canFallback) throw e;
    } finally {
      window.clearTimeout(timer);
    }
  }
  const rows = lbLocalRead();
  if (!body) return { rows, preview: true };
  const next = rows.concat([{ name: body.name, score: body.score, date: new Date().toISOString() }])
    .sort((a: LBRow, b: LBRow) => b.score - a.score).slice(0, 10);
  localStorage.setItem(LB_PREVIEW_KEY, JSON.stringify(next));
  return { rows: next, preview: true };
}

const lbButton: CSSProperties = {
  border: "1px solid #9a9da5", borderRadius: 10, background: "#ece9e2", color: "#142039",
  WebkitTextFillColor: "#142039", font: "inherit", fontWeight: 700, minHeight: 42,
  padding: "0 16px", cursor: "pointer", touchAction: "none",
};

function LeaderboardPanel({ data, highlight, onBack, showPercentile = false }: { data: LBData | null; highlight: number; onBack: () => void; showPercentile?: boolean }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="Leaderboard" data-leaderboard="true" data-grok-keep-colors="true" data-end-brand="true" style={{ zIndex: 14 }}>
      <EndBrandBackdrop />
      <div className="end-content end-board-content">
        <EndBrandLogo />
        <div className="end-board-head">
          <button type="button" aria-label="Back" className="end-button end-secondary" data-grok-keep-colors="true" onClick={onBack}>‹ Back</button>
          <h2>{showPercentile ? "Score saved!" : "Leaderboard"}</h2>
          <div style={{ width: 78, flexShrink: 0 }} />
          </div>
        {data && data.preview && <div data-leaderboard-preview="true" className="end-preview">preview: scores saved on this device only</div>}
        {showPercentile && <RunPercentile light />}
        <div className="end-board-rows">
          {data && data.rows.map((r: LBRow, i: number) => (
            <div key={i} className="end-board-row" data-leaderboard-row={i + 1} data-leaderboard-new={highlight === i ? "true" : undefined}>
              <span style={{ width: 22, flexShrink: 0, fontWeight: 800, textAlign: "center" }}>{i + 1}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "left", fontSize: 16, fontWeight: 750 }}>{r.name}</span>
              <span style={{ flexShrink: 0, fontSize: 16, fontWeight: 850, fontVariantNumeric: "tabular-nums" }}>{r.score}</span>
              <span style={{ width: 46, flexShrink: 0, textAlign: "right", fontSize: 11 }}>{lbDate(r.date)}</span>
            </div>
          ))}
        </div>
        {showPercentile && <button type="button" className="end-button end-primary" data-grok-keep-colors="true" onClick={onBack}>Continue</button>}
      </div>
    </div>
  );
}

function LeaderboardScreen({ onBack }: { onBack: () => void }) {
  const [data, setData] = useState<LBData | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    lbRequest().then((d: LBData) => { if (active) setData(d); }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, []);
  return (
    <>
      <LeaderboardPanel data={data} highlight={-1} onBack={onBack} />
      {(!data || (data.rows.length === 0)) && (
        <div role="status" data-grok-keep-colors="true" style={{ position: "fixed", top: "40%", left: 24, right: 24, zIndex: 15, textAlign: "center", color: "#fff8e8", fontSize: 16, pointerEvents: "none" }}>
          {failed ? "Leaderboard unavailable right now" : data ? "No scores yet." : "Loading…"}
        </div>
      )}
    </>
  );
}

function LeaderboardEnd({ score, visible, ui }: { score: number; visible: boolean; ui?: UI }) {
  const [stage, setStage] = useState<"closed" | "name" | "board">("closed");
  const [data, setData] = useState<LBData | null>(null);
  const [name, setName] = useState(lbSavedName);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  useEffect(() => {
    let active = true;
    if (score <= 0) return;
    lbRequest().then((d: LBData) => {
      if (!active) return;
      setData(d);
      if (lbQualifies(score, d.rows, lbSavedName())) setStage("name");
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [score]);

  const clean = lbCleanName(name);
  async function save() {
    if (savingRef.current || !clean) return;
    const analyticsEntry = analyticsCurrent;
    savingRef.current = true;
    setSaving(true);
    try {
      const preview = !!data?.preview;
      const d = await lbRequest({ name: clean, score }, preview);
      analyticsMarkSaved(analyticsEntry);
      try { localStorage.setItem(LB_NAME_KEY, clean); } catch { /* Name stays for this session. */ }
      let idx = -1;
      d.rows.forEach((r: LBRow, i: number) => { if (lbSameName(r.name, clean) && r.score === score) idx = i; });
      setData(d);
      setHighlight(idx);
      setStage("board");
    } catch {
      setFailed(true);
      setStage("closed");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (!visible) return null;
  if (stage === "board") {
    // Saved under a name that already holds a higher score: the board keeps that one.
    const kept = data ? data.rows.find((r: LBRow) => lbSameName(r.name, clean) && r.score > score) : undefined;
    return (
      <>
        <LeaderboardPanel data={data} highlight={highlight} onBack={() => setStage("closed")} showPercentile />
        {highlight < 0 && <div role="status" data-grok-keep-colors="true" style={{ position: "fixed", bottom: 16, left: 16, right: 16, zIndex: 15, textAlign: "center", color: "#fff8e8", pointerEvents: "none" }}>{kept ? "Score saved. " + kept.name + "'s best of " + kept.score + " stays on the board." : "Score saved. This score is no longer in the top 10."}</div>}
      </>
    );
  }
  if (failed) return <LeaderboardNotice />;
  if (stage !== "name") return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="New high score!" data-leaderboard-sheet="true" data-grok-keep-colors="true" data-end-brand="true" style={{ zIndex: 14 }}>
      <EndBrandBackdrop />
      <div className="end-content">
        <EndBrandLogo presentation={ui?.presentation} />
        <h2 className="end-headline">{ui ? (ui.moves === 0 ? "Out of moves" : "No room left") : "New high score!"}</h2>
        <EndScore score={score} best={ui ? ui.best : score} newBest={!!ui?.newBest} />
        <RunPercentile />
        {ui && <EndGoals goals={ui.goals} />}
        <div className="end-name-card">
          <p>You made the family top 10. Save your score!</p>
          <input type="text" className="end-input" aria-label="Your name" placeholder="Your name" maxLength={12} autoComplete="off" autoCapitalize="words" enterKeyHint="done"
            value={name} disabled={saving}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value.slice(0, 12))}
            onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} />
          <div className="end-secondary-row">
            <button type="button" className="end-button end-primary" disabled={saving || !clean} onClick={() => { void save(); }}
              style={{ opacity: saving || !clean ? 0.55 : 1, order: 2 }}>{saving ? "Saving…" : "Save"}</button>
            <button type="button" className="end-button end-secondary" disabled={saving} onClick={() => { setStage("closed"); }}>Skip</button>
          </div>
          {data?.preview && <div className="end-preview" data-leaderboard-preview="true">preview: scores saved on this device only</div>}
        </div>
      </div>
    </div>
  );
}

function LeaderboardNotice() {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(false), 4000);
    return () => window.clearTimeout(id);
  }, []);
  if (!visible) return null;
  return <div role="status" data-grok-keep-colors="true" style={{ position: "fixed", bottom: "max(16px, env(safe-area-inset-bottom))", left: 16, right: 16, zIndex: 13, textAlign: "center", background: "#142039", color: "#fff8e8", borderRadius: 10, padding: "10px 12px", fontSize: 13, pointerEvents: "none" }}>Leaderboard unavailable right now</div>;
}
