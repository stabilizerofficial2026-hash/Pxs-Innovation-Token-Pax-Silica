// Adapters that let the existing Node-style handler (req/res objects) run on Web Request/Response.
export const MAX_BODY = 16 * 1024;
export const ATTACH_MAX_BODY = 3 * 1024 * 1024; // base64 of a 2 MB file plus JSON overhead

// Same limits and parsing rules as readBody() in server.js.
export async function readJsonBody(request, pathname) {
  const max = pathname.startsWith('/api/support/attachments') ? ATTACH_MAX_BODY : MAX_BODY;
  if (Number(request.headers.get('content-length') || 0) > max) return { tooLarge: true };
  const raw = await request.text();
  if (raw.length > max) return { tooLarge: true };
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
  return { body: body && typeof body === 'object' ? body : {} };
}

// The handler reads req.method, req.headers (lowercase, plain object) and req.socket.remoteAddress.
// The client address comes from CF-Connecting-IP, which Cloudflare sets itself. Clients cannot forge it.
export function nodeRequest(request, url, ip) {
  return {
    method: request.method,
    url: url.pathname + url.search,
    headers: Object.fromEntries(request.headers.entries()),
    socket: { remoteAddress: ip }
  };
}

// Runs a handler that writes through res.writeHead()/res.end() and returns the captured Response.
export async function collectNodeResponse(run) {
  let status = 500, headers = {}, body = '', ended = false;
  const res = {
    headersSent: false,
    writeHead(code, h = {}) { status = code; headers = { ...headers, ...h }; this.headersSent = true; },
    end(data = '') { if (!ended) { ended = true; body = data; } }
  };
  try {
    await run(res);
  } catch (e) {
    console.error('[worker] handler failed:', e && e.message);
  }
  if (!ended) {
    return new Response(JSON.stringify({ error: 'Server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
  return new Response(body, { status, headers });
}
