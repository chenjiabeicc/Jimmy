import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import {
  GameError, type Room, type GameRequest, createRoom, joinRoom,
  touchPlayer, advanceRoom, applyAction, publicRoom,
  authenticate as authenticatePlayer,
} from '../lib/game.js';

const dataDirectory = resolve(process.env.DATA_DIR || './data');
mkdirSync(dataDirectory, { recursive: true });
const database = new DatabaseSync(join(dataDirectory, 'rooms.sqlite'));
database.exec('PRAGMA journal_mode = WAL');
database.exec('PRAGMA synchronous = NORMAL');
database.exec('PRAGMA busy_timeout = 5000');
database.exec(`CREATE TABLE IF NOT EXISTS game_rooms (
  code TEXT PRIMARY KEY NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
)`);
database.exec('CREATE INDEX IF NOT EXISTS game_rooms_expiry ON game_rooms(expires_at)');

const findRoom = database.prepare('SELECT data, version, expires_at FROM game_rooms WHERE code = ?');
const writeRoom = database.prepare('UPDATE game_rooms SET data = ?, version = version + 1, expires_at = ? WHERE code = ?');
const insertRoom = database.prepare('INSERT OR IGNORE INTO game_rooms (code, data, version, expires_at) VALUES (?, ?, 0, ?)');
const removeExpired = database.prepare('DELETE FROM game_rooms WHERE code IN (SELECT code FROM game_rooms WHERE expires_at < ? LIMIT 200)');
let closed = false;
type StoredRoom = { data: string; version: number; expires_at: number };

function normalizedCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-HJ-NP-Z2-9]{6}$/.test(value.toUpperCase())) {
    throw new GameError('请输入六位房间码。');
  }
  return value.toUpperCase();
}

function randomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte % alphabet.length]).join('');
}

// Communications authenticate against the same room membership without ticking
// the simulation, keeping a player online, or making any database writes.
export function authenticate(code: unknown, token: unknown) {
  if (typeof token !== 'string' || token.length > 128) throw new GameError('房间身份已失效，请重新加入。', 403);
  const normalized = normalizedCode(code);
  const row = findRoom.get(normalized) as StoredRoom | undefined;
  if (!row || row.expires_at <= Date.now()) throw new GameError('房间不存在或已经过期。', 404);
  const room = JSON.parse(row.data) as Room;
  const player = authenticatePlayer(room, token);
  return { code: room.code, roomCreatedAt: room.createdAt, playerId: player.id, name: player.name };
}

// SQLite transactions are synchronous: a room change is committed as one unit,
// including the simulation tick. Independent HTTP requests never lose joins or inputs.
function updateRoom<T>(code: string, operation: (room: Room, now: number) => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const row = findRoom.get(code) as StoredRoom | undefined;
    const now = Date.now();
    if (!row || row.expires_at <= now) throw new GameError('房间不存在或已经过期，请重新创建。', 404);
    const room = JSON.parse(row.data) as Room;
    const result = operation(room, now);
    writeRoom.run(JSON.stringify(room), room.expiresAt, code);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

export function getRoom(code: unknown, token: unknown) {
  return updateRoom(normalizedCode(code), (room, now) => {
    const player = touchPlayer(room, token, now);
    advanceRoom(room, now);
    return { room: publicRoom(room, player.token, now) };
  });
}

export function postRoom(request: GameRequest) {
  if (request.action === 'create') {
    for (let attempt = 0; attempt < 12; attempt++) {
      const code = randomCode();
      const { room, token } = createRoom(code, request.name ?? '');
      const result = insertRoom.run(code, JSON.stringify(room), room.expiresAt);
      if (Number(result.changes) === 1) {
        return { room: publicRoom(room, token), token };
      }
    }
    throw new GameError('暂时无法创建房间，请再试一次。', 503);
  }
  return updateRoom(normalizedCode(request.code), (room, now) => {
    if (request.action === 'join') {
      const token = joinRoom(room, request.name ?? '', now);
      return { room: publicRoom(room, token, now), token };
    }
    applyAction(room, request.token, request, now);
    if (request.action === 'leave') return { room: null };
    return { room: publicRoom(room, request.token!, now) };
  });
}

const cleanup = setInterval(() => {
  try { if (!closed) removeExpired.run(Date.now()); }
  catch (error) { console.error('Room cleanup failed:', error instanceof Error ? error.message : 'unknown'); }
}, 10 * 60 * 1000);
cleanup.unref();

export function closeStore() {
  if (closed) return;
  closed = true;
  clearInterval(cleanup);
  database.close();
}
