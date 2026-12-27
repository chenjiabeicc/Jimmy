import type { IncomingMessage, Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticate } from './store.js';

export type Peer = { playerId: string; name: string; mic: boolean };
type Identity = ReturnType<typeof authenticate> & { token: string };
type Limits = { voiceTimes: number[]; lastSeq: number };
type RoomChannel = { code: string; createdAt: number; clients: Map<string, Client>; limits: Map<string, Limits>; touchedAt: number };
type Client = { socket: WebSocket; identity?: Identity; mic: boolean; alive: boolean; removed: boolean; authTimer: ReturnType<typeof setTimeout>; pendingVoice: Map<string, { data: string; at: number }> };
const CHANNEL_IDLE_TTL = 10 * 60 * 1000;
const VOICE_QUEUE_LIMIT = 8 * 1024;
const CONTROL_QUEUE_LIMIT = 128 * 1024;

export function attachCommunications(server: Server, allowedOrigin: (request: IncomingMessage) => boolean) {
  const channels = new Map<string, RoomChannel>();
  const clients = new Set<Client>();
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: false });
  let closed = false;

  function channelFor(client: Client) {
    const identity = client.identity;
    const channel = identity && channels.get(identity.code);
    return channel?.createdAt === identity?.roomCreatedAt ? channel : undefined;
  }

  function detach(client: Client, publish = true) {
    if (client.removed) return;
    client.mic = false;
    client.removed = true;
    clearTimeout(client.authTimer);
    clients.delete(client);
    client.pendingVoice.clear();
    const channel = channelFor(client);
    if (channel && client.identity && channel.clients.get(client.identity.playerId) === client) {
      channel.clients.delete(client.identity.playerId);
      channel.touchedAt = Date.now();
      for (const peer of channel.clients.values()) peer.pendingVoice.delete(client.identity.playerId);
      if (publish) broadcastPeers(channel);
    }
  }

  function disconnect(client: Client, code: number, reason: string, publish = true) {
    detach(client, publish);
    if (client.socket.readyState === WebSocket.OPEN || client.socket.readyState === WebSocket.CONNECTING) {
      client.socket.close(code, reason);
      const timer = setTimeout(() => client.socket.terminate(), 1000);
      timer.unref();
    }
  }

  function valid(client: Client): boolean {
    if (client.removed || !client.identity || client.socket.readyState !== WebSocket.OPEN) return false;
    try {
      const current = authenticate(client.identity.code, client.identity.token);
      if (current.playerId !== client.identity.playerId || current.roomCreatedAt !== client.identity.roomCreatedAt) throw new Error('Membership changed');
      client.identity.name = current.name;
      return true;
    } catch {
      disconnect(client, 4401, 'Room membership ended', false);
      return false;
    }
  }

  function send(client: Client, data: string) {
    if (client.removed || client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > CONTROL_QUEUE_LIMIT) { disconnect(client, 1013, 'Connection too slow'); return; }
    client.socket.send(data, { binary: false }, error => { if (error) detach(client); });
  }

  function error(client: Client, message: string) { send(client, JSON.stringify({ type: 'error', message })); }

  function peers(channel: RoomChannel): Peer[] {
    return [...channel.clients.values()].filter(valid).map(client => ({ playerId: client.identity!.playerId, name: client.identity!.name, mic: client.mic }));
  }

  function broadcastPeers(channel: RoomChannel) {
    const data = JSON.stringify({ type: 'peers', peers: peers(channel) });
    for (const client of channel.clients.values()) send(client, data);
  }

  function flushVoice(client: Client, now: number, alreadyValidated = false) {
    if (!client.pendingVoice.size || (!alreadyValidated && !valid(client))) return;
    for (const [playerId, packet] of client.pendingVoice) {
      if (now - packet.at > 200) { client.pendingVoice.delete(playerId); continue; }
      if (client.socket.bufferedAmount > VOICE_QUEUE_LIMIT) break;
      client.pendingVoice.delete(playerId);
      send(client, packet.data);
    }
  }

  function subscribe(client: Client, message: Record<string, unknown>) {
    try {
      const identity = authenticate(message.code, message.token);
      let channel = channels.get(identity.code);
      if (channel && channel.createdAt !== identity.roomCreatedAt) {
        for (const old of [...channel.clients.values()]) disconnect(old, 4401, 'Room membership ended', false);
        channels.delete(identity.code);
        channel = undefined;
      }
      if (!channel) {
        channel = { code: identity.code, createdAt: identity.roomCreatedAt, clients: new Map(), limits: new Map(), touchedAt: Date.now() };
        channels.set(identity.code, channel);
      }
      const previous = channel.clients.get(identity.playerId);
      if (previous) disconnect(previous, 4409, 'Replaced by another connection', false);
      client.identity = { ...identity, token: message.token as string };
      clearTimeout(client.authTimer);
      channel.clients.set(identity.playerId, client);
      channel.touchedAt = Date.now();
      // Sequence numbers belong to a socket. Rate budgets survive reconnection.
      const limits = channel.limits.get(identity.playerId);
      if (limits) limits.lastSeq = -1;
      else channel.limits.set(identity.playerId, { voiceTimes: [], lastSeq: -1 });
      send(client, JSON.stringify({ type: 'ready', ownId: identity.playerId, peers: peers(channel) }));
      broadcastPeers(channel);
    } catch {
      error(client, '房间身份已失效，请重新加入。');
      disconnect(client, 4401, 'Invalid room credentials');
    }
  }

  function receive(client: Client, raw: Buffer | ArrayBuffer | Buffer[], binary: boolean) {
    if (client.removed) return;
    if (binary) { error(client, '请使用 JSON 消息。'); disconnect(client, 1003, 'JSON messages required'); return; }
    let message: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(raw.toString());
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid message');
      message = value as Record<string, unknown>;
    } catch { error(client, '消息格式不正确。'); return; }
    if (!client.identity) {
      if (message.type !== 'auth') { error(client, '请先连接房间。'); disconnect(client, 4401, 'Authentication required'); return; }
      subscribe(client, message);
      return;
    }
    if (!valid(client)) return;
    const channel = channelFor(client)!;
    const limits = channel.limits.get(client.identity.playerId)!;
    const now = Date.now();
    channel.touchedAt = now;
    if (message.type === 'mic') {
      if (typeof message.enabled !== 'boolean') { error(client, '麦克风状态不正确。'); return; }
      client.mic = message.enabled;
      if (!client.mic) for (const peer of channel.clients.values()) peer.pendingVoice.delete(client.identity.playerId);
      broadcastPeers(channel);
    } else if (message.type === 'voice') {
      if (!client.mic) { error(client, '请先开启麦克风。'); return; }
      if (typeof message.seq !== 'number' || !Number.isSafeInteger(message.seq) || message.seq < 0 || message.seq <= limits.lastSeq) { error(client, '语音序号不正确。'); return; }
      const audio = message.audio;
      if (typeof audio !== 'string' || audio.length < 428 || audio.length > 8536 || audio.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(audio)) { error(client, '语音格式不正确。'); return; }
      const bytes = Buffer.from(audio, 'base64');
      if (bytes.length < 320 || bytes.length > 6400 || bytes.length % 2 !== 0 || bytes.toString('base64') !== audio) { error(client, '语音格式不正确。'); return; }
      limits.voiceTimes = limits.voiceTimes.filter(at => at > now - 1000);
      if (limits.voiceTimes.length >= 20) { error(client, '语音发送太快。'); return; }
      limits.voiceTimes.push(now);
      limits.lastSeq = message.seq;
      const data = JSON.stringify({ type: 'voice', playerId: client.identity.playerId, audio, seq: message.seq });
      for (const peer of channel.clients.values()) {
        if (peer === client || !valid(peer)) continue;
        // Keep only the newest unsent packet per speaker. Slow receivers never
        // accumulate seconds of stale speech or block the other room members.
        peer.pendingVoice.set(client.identity.playerId, { data, at: now });
        flushVoice(peer, now, true);
      }
    } else { error(client, '不支持的通信操作。'); }
  }

  wss.on('connection', socket => {
    const client: Client = { socket, mic: false, alive: true, removed: false, pendingVoice: new Map(), authTimer: setTimeout(() => disconnect(client, 4408, 'Authentication timeout'), 5000) };
    client.authTimer.unref();
    clients.add(client);
    socket.on('message', (data, binary) => receive(client, data, binary));
    socket.on('pong', () => { client.alive = true; });
    socket.on('close', () => detach(client));
    socket.on('error', () => detach(client));
  });

  const upgrade = (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    let pathname: string;
    try { pathname = new URL(request.url || '/', 'http://localhost').pathname; }
    catch { socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    const status = closed ? 503 : pathname !== '/api/comms' ? 404 : !allowedOrigin(request) ? 403 : 0;
    if (status) { socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); return; }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
  };
  server.on('upgrade', upgrade);

  const flush = setInterval(() => { const now = Date.now(); for (const client of clients) flushVoice(client, now); }, 25);
  const check = setInterval(() => {
    const now = Date.now();
    for (const channel of channels.values()) {
      const before = channel.clients.size;
      for (const client of channel.clients.values()) valid(client);
      if (channel.clients.size !== before) broadcastPeers(channel);
      if (!channel.clients.size && now - channel.touchedAt > CHANNEL_IDLE_TTL) channels.delete(channel.code);
    }
  }, 5000);
  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) { detach(client); client.socket.terminate(); continue; }
      client.alive = false;
      if (client.socket.readyState === WebSocket.OPEN) client.socket.ping();
    }
  }, 15000);
  flush.unref(); check.unref(); heartbeat.unref();

  return {
    revalidate(code: unknown) {
      if (typeof code !== 'string') return;
      const channel = channels.get(code.toUpperCase());
      if (channel) broadcastPeers(channel);
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(flush); clearInterval(check); clearInterval(heartbeat);
      server.off('upgrade', upgrade);
      for (const client of [...clients]) { detach(client, false); client.socket.terminate(); }
      channels.clear();
      wss.close();
    },
  };
}
