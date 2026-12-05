import { normalizeCode, isValidCode, randomCode } from '../../shared/protocol.ts';
import { Room } from './Room.ts';

export { Room };

interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  /** comma-separated origins allowed to call the HTTP API (the Pages site); empty = any */
  ALLOWED_ORIGINS?: string;
}

/** Browser requests from other sites are refused when ALLOWED_ORIGINS is set (non-browser clients send no Origin). */
function originAllowed(req: Request, env: Env) {
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return !allowed.length || !origin || allowed.includes(origin);
}

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  return originAllowed(req, env) && origin
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' }
    : {};
}

function json(body: unknown, status: number, headers: Record<string, string>) {
  return Response.json(body, { status, headers });
}

/**
 * HTTP + WebSocket entry:
 *   POST /api/rooms              -> { code }      create a room
 *   GET  /api/rooms/:code        -> room summary  (404 if no such room)
 *   GET  /api/rooms/:code/ws     -> WebSocket     join (handled by the room's Durable Object)
 */
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const h = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (!originAllowed(req, env)) return new Response('origin not allowed', { status: 403 });
    const parts = url.pathname.split('/').filter(Boolean); // ["api", "rooms", code?, "ws"?]
    if (parts[0] !== 'api' || parts[1] !== 'rooms') {
      if (url.pathname === '/' || url.pathname === '/health') return new Response('apex-drive-3d server ok', { headers: h });
      return new Response('not found', { status: 404, headers: h });
    }

    if (parts.length === 2 && req.method === 'POST') {
      // pick an unused code (collisions are rare: 31^6 ≈ 887M codes)
      for (let attempt = 0; attempt < 6; attempt++) {
        const code = randomCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch(`https://room/init?code=${code}`, { method: 'POST' });
        if (res.ok) return json({ code }, 201, h);
      }
      return json({ error: 'could not allocate a room' }, 503, h);
    }

    const code = normalizeCode(parts[2] ?? '');
    if (!isValidCode(code)) return json({ error: 'invalid code' }, 404, h);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));

    if (parts.length === 3 && req.method === 'GET') {
      const res = await stub.fetch('https://room/info');
      return new Response(res.body, { status: res.status, headers: { ...h, 'Content-Type': 'application/json' } });
    }
    if (parts.length === 4 && parts[3] === 'ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426, headers: h });
      return stub.fetch(req);
    }
    return new Response('not found', { status: 404, headers: h });
  },
} satisfies ExportedHandler<Env>;
