import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameError, type GameRequest } from '../lib/game.js';
import { getRoom, postRoom, closeStore } from './store.js';
import { attachCommunications } from './comms.js';

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
const hostname = process.env.HOST || '0.0.0.0';
const staticRoot = resolve(process.env.STATIC_DIR || resolve(dirname(fileURLToPath(import.meta.url)), 'client'));
const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : undefined;
const MAX_BODY_BYTES = 4096;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

function json(response: ServerResponse, status: number, data: unknown) {
  const text = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(text);
}

function allowedOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin) return request.headers['sec-fetch-site'] !== 'cross-site';
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    if (publicOrigin) return parsed.origin === publicOrigin;
    // A reverse proxy may terminate HTTPS while passing HTTP to this process.
    // Comparing the complete Host (including port) retains same-site protection.
    const host = request.headers.host;
    return typeof host === 'string' && parsed.host.toLowerCase() === host.toLowerCase();
  } catch { return false; }
}

function readBody(request: IncomingMessage): Promise<GameRequest> {
  const contentLength = request.headers['content-length'];
  if (contentLength && Number(contentLength) > MAX_BODY_BYTES) throw new GameError('请求太大。', 413);
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    const cleanup = () => { request.off('data', onData); request.off('end', onEnd); request.off('error', onError); request.off('aborted', onAborted); };
    const fail = (error: Error) => { cleanup(); request.resume(); reject(error); };
    const onData = (part: Buffer | string) => {
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) { fail(new GameError('请求太大。', 413)); return; }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      let result: unknown;
      try { result = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { reject(new GameError('请求格式不正确。')); return; }
      if (!result || typeof result !== 'object' || Array.isArray(result)) { reject(new GameError('请求格式不正确。')); return; }
      resolveBody(result as GameRequest);
    };
    const onError = (error: Error) => fail(error);
    const onAborted = () => fail(new GameError('请求已中断。', 400));
    request.on('data', onData); request.once('end', onEnd); request.once('error', onError); request.once('aborted', onAborted);
  });
}

async function serveFile(request: IncomingMessage, response: ServerResponse, pathname: string) {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); }
  catch { throw new GameError('地址格式不正确。', 400); }
  if (decoded.includes('\0') || decoded.split(/[\\/]/).some(segment => segment.startsWith('.'))) throw new GameError('页面不存在。', 404);
  let file = resolve(staticRoot, `.${decoded === '/' ? '/index.html' : decoded}`);
  if (file !== staticRoot && !file.startsWith(staticRoot + sep)) throw new GameError('页面不存在。', 404);
  let info;
  try { info = await stat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // Browser navigation to client routes uses the SPA document. Missing assets
    // remain 404s, rather than being served HTML as JavaScript.
    if (extname(decoded) || decoded.startsWith('/assets/')) throw new GameError('资源不存在。', 404);
    file = resolve(staticRoot, 'index.html');
    try { info = await stat(file); }
    catch { throw new GameError('网页尚未构建，请先运行 npm run build。', 503); }
  }
  if (!info.isFile()) throw new GameError('页面不存在。', 404);
  const actualPath = await realpath(file);
  const actualRoot = await realpath(staticRoot);
  if (!actualPath.startsWith(actualRoot + sep)) throw new GameError('页面不存在。', 404);
  const extension = extname(file).toLowerCase();
  const hashedAsset = decoded.startsWith('/assets/') && /[-.][\w-]{8,}\./.test(decoded);
  response.writeHead(200, {
    'Content-Type': MIME[extension] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': extension === '.html' ? 'no-store' : hashedAsset ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  if (request.method === 'HEAD') { response.end(); return; }
  const stream = createReadStream(actualPath);
  stream.on('error', () => response.destroy());
  response.on('close', () => stream.destroy());
  stream.pipe(response);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname === '/healthz') {
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.setHeader('Allow', 'GET, HEAD'); json(response, 405, { error: 'Method not allowed' }); return; }
      if (request.method === 'HEAD') { response.writeHead(200, { 'Cache-Control': 'no-store' }); response.end(); return; }
      json(response, 200, { status: 'ok' }); return;
    }
    if (url.pathname === '/api/game') {
      if (request.method === 'GET') { json(response, 200, getRoom(url.searchParams.get('code'), url.searchParams.get('token'))); return; }
      if (request.method === 'POST') {
        if (!allowedOrigin(request)) throw new GameError('请从游戏页面操作。', 403);
        const body = await readBody(request);
        const result = postRoom(body);
        if (body.action === 'leave') communications.revalidate(body.code);
        json(response, 200, result); return;
      }
      response.setHeader('Allow', 'GET, POST'); json(response, 405, { error: '请求方法不支持。' }); return;
    }
    if (url.pathname.startsWith('/api/')) throw new GameError('接口不存在。', 404);
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.setHeader('Allow', 'GET, HEAD'); json(response, 405, { error: '请求方法不支持。' }); return; }
    await serveFile(request, response, url.pathname);
  } catch (error) {
    if (response.headersSent || response.destroyed) return;
    if (error instanceof GameError) {
      if (error.status === 413) response.setHeader('Connection', 'close');
      json(response, error.status, { error: error.message });
    } else {
      console.error('Request failed:', error instanceof Error ? error.message : 'unknown');
      json(response, 503, { error: '房间连接暂时中断，请稍后重试。' });
    }
  }
});
const communications = attachCommunications(server, allowedOrigin);
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.listen(port, hostname, () => console.log(`Backrooms 404 listening on http://${hostname}:${port}`));

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  communications.close();
  server.close(() => { closeStore(); process.exit(0); });
  server.closeIdleConnections();
  const force = setTimeout(() => { server.closeAllConnections(); closeStore(); process.exit(0); }, 5000);
  force.unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('error', error => { console.error('Server failed:', error.message); communications.close(); closeStore(); process.exit(1); });
