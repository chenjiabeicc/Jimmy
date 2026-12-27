type Point = { x: number; z: number };
type Move = Point & { id: number; sprint: boolean };
type Snapshot = { through: number };
const RADIUS = 0.18;

export function canOccupy(grid: string[], x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  for (const dx of [-RADIUS, 0, RADIUS]) for (const dz of [-RADIUS, 0, RADIUS]) {
    if (grid[Math.floor(z + dz)]?.[Math.floor(x + dx)] !== '.') return false;
  }
  return true;
}

export function moveAlong(grid: string[], origin: Point, dx: number, dz: number): Point {
  const point = { ...origin };
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.06));
  for (let i = 0; i < steps; i++) {
    if (canOccupy(grid, point.x + dx / steps, point.z)) point.x += dx / steps;
    if (canOccupy(grid, point.x, point.z + dz / steps)) point.z += dz / steps;
  }
  return point;
}

function clearSegment(grid: string[], from: Point, to: Point): boolean {
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 0.045));
  for (let i = 1; i <= steps; i++) {
    if (!canOccupy(grid, from.x + (to.x - from.x) * i / steps, from.z + (to.z - from.z) * i / steps)) return false;
  }
  return true;
}

/** Replays unacknowledged local movement, never an already-acknowledged offset. */
export class MovementPrediction {
  position: Point = { x: 0, z: 0 };
  private anchor: Point = { x: 0, z: 0 };
  private moves: Move[] = [];
  private sent = new Map<number, Snapshot>();
  private nextId = 0;
  private acknowledged = 0;

  reset(point: Point, seq = 0) {
    this.position = { x: point.x, z: point.z };
    this.anchor = { ...this.position };
    this.moves = [];
    this.sent.clear();
    this.nextId = 0;
    this.acknowledged = seq;
  }

  move(grid: string[], dx: number, dz: number, sprint: boolean): Point {
    const next = moveAlong(grid, this.position, dx, dz);
    const movedX = next.x - this.position.x, movedZ = next.z - this.position.z;
    if (Math.hypot(movedX, movedZ) > 0.000001) {
      this.moves.push({ id: ++this.nextId, x: movedX, z: movedZ, sprint });
    }
    this.position = next;
    return next;
  }

  packet(seq: number, grid: string[]) {
    let position = { ...this.anchor };
    const points = this.moves.map(move => {
      position = moveAlong(grid, position, move.x, move.z);
      return { ...position, id: move.id, sprint: move.sprint };
    });
    const path: Point[] = [];
    let from = this.anchor, cursor = 0, through = 0;
    let sprint = false;
    // Preserve turns around walls instead of turning a whole network interval
    // into a diagonal that the authoritative collision check must reject.
    while (cursor < points.length && path.length < 12) {
      let last = points.length - 1;
      while (last > cursor && !clearSegment(grid, from, points[last])) last--;
      const point = points[last];
      path.push({ x: Number(point.x.toFixed(5)), z: Number(point.z.toFixed(5)) });
      for (let i = cursor; i <= last; i++) sprint ||= points[i].sprint;
      through = point.id;
      from = point;
      cursor = last + 1;
    }
    if (!path.length) path.push({ ...this.position });
    const target = path[path.length - 1];
    this.sent.set(seq, { through });
    // A timeout is followed by GET resynchronization, so only a small number of
    // uncertain responses can coexist. Keep a bounded recovery history.
    while (this.sent.size > 32) this.sent.delete(this.sent.keys().next().value!);
    return { ...target, path, sprint, seq };
  }

  acknowledge(point: Point, seq: number, grid: string[]): boolean {
    if (seq <= this.acknowledged) return false;
    const snapshot = this.sent.get(seq);
    if (!snapshot) { this.reset(point, seq); return true; }
    this.acknowledged = seq;
    this.anchor = { x: point.x, z: point.z };
    this.moves = this.moves.filter(move => move.id > snapshot.through);
    let predicted = { ...this.anchor };
    this.moves = this.moves.map(move => {
      const next = moveAlong(grid, predicted, move.x, move.z);
      const replayed = { ...move, x: next.x - predicted.x, z: next.z - predicted.z };
      predicted = next;
      return replayed;
    });
    this.position = predicted;
    for (const sentSeq of this.sent.keys()) if (sentSeq <= seq) this.sent.delete(sentSeq);
    return true;
  }

  pendingSprintCost() {
    return this.moves.reduce((cost, move) => cost + (move.sprint ? Math.hypot(move.x, move.z) / 3.4 * 22 : 0), 0);
  }
}
