import { createServer } from 'node:http';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const env = process.env;
const resource = new URL(required('PARSIWORD_MCP_URL'));
const issuerIdentifier = required('PARSIWORD_OAUTH_ISSUER');
const issuer = new URL(issuerIdentifier);
const introspection = new URL(required('PARSIWORD_INTROSPECTION_URL'));
const deviceSecret = required('PARSIWORD_DEVICE_TOKEN');
const owner = required('PARSIWORD_OAUTH_SUBJECT');
const introspectionId = required('PARSIWORD_INTROSPECTION_CLIENT');
const introspectionSecret = required('PARSIWORD_INTROSPECTION_SECRET');
const secretKey = Buffer.from(required('PARSIWORD_STORAGE_KEY'), 'base64');
if (secretKey.length !== 32) throw new Error('PARSIWORD_STORAGE_KEY must encode 32 random bytes.');
const proposalKey = createHmac('sha256', secretKey).update('parsiword-proposal-fingerprint-v1').digest();
if ([resource, issuer, introspection].some(url => url.protocol !== 'https:') || resource.pathname !== '/mcp' || deviceSecret.length < 32) {
  throw new Error('Use HTTPS URLs, a public /mcp endpoint and a strong device token.');
}
const origins = new Set((env.PARSIWORD_ALLOWED_ORIGINS ?? '').split(',').filter(Boolean));
const metadataUrl = new URL('/.well-known/oauth-protected-resource/mcp', resource);
const readScope = 'documents.read';
const writeScope = 'proposals.write';
const maxSelection = 30_000;
const lifetime = 24 * 60 * 60 * 1000;

process.umask(0o077);
const db = new DatabaseSync(env.PARSIWORD_DATABASE ?? 'private.sqlite');
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA secure_delete = ON;
  CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, share TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    body TEXT NOT NULL, fingerprint TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', UNIQUE(share, fingerprint));
`);

function required(name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function encrypt(value, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey, iv);
  cipher.setAAD(Buffer.from(context));
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}

function decrypt(value, context) {
  const data = Buffer.from(value, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', secretKey, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
}

function prune() {
  db.prepare('DELETE FROM shares WHERE expires <= ?').run(Date.now());
}
const pruneTimer = setInterval(prune, 60_000);
pruneTimer.unref();

function json(response, code, body) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

function matchesSecret(value) {
  const digest = text => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(value), digest(deviceSecret));
}

async function body(request) {
  let size = 0;
  const buffers = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 512_000) throw new RangeError('Request too large');
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

const publishedBody = z.object({ title: z.string().trim().max(120), text: z.string().min(1).max(maxSelection) }).strict();
const statusBody = z.object({ status: z.enum(['applied', 'rejected']) }).strict();
const toolResult = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });
const toolError = message => ({ ...toolResult({ error: message }), isError: true });

async function tokenScopes(token) {
  const credentials = Buffer.from(`${encodeURIComponent(introspectionId)}:${encodeURIComponent(introspectionSecret)}`).toString('base64');
  const response = await fetch(introspection, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, token_type_hint: 'access_token' }),
  });
  if (!response.ok) return [];
  const data = await response.json();
  const audiences = Array.isArray(data.aud) ? data.aud : [data.aud];
  if (data.active !== true || data.sub !== owner || !audiences.includes(resource.href)
    || (data.iss !== undefined && data.iss !== issuerIdentifier)) return [];
  return typeof data.scope === 'string' ? data.scope.split(/\s+/) : [];
}

async function mcp(request, response, token) {
  const scopes = token ? await tokenScopes(token).catch(() => []) : [];
  if (!scopes.includes(readScope)) {
    response.setHeader('WWW-Authenticate', `Bearer resource_metadata="${metadataUrl}", scope="${readScope}"`);
    return json(response, 401, { error: 'Authentication required' });
  }
  if (request.method !== 'POST') return json(response, 405, { error: 'Use POST' });
  const server = new McpServer({ name: 'ParsiWord', version: '1.0.0' });
  server.registerTool('search', {
    title: 'Search shared ParsiWord snapshots', description: 'Find user-published Markdown selections and documents.',
    annotations: { readOnlyHint: true }, inputSchema: { query: z.string().max(150) },
  }, ({ query }) => {
    const term = query.toLowerCase();
    const rows = db.prepare('SELECT id, title, body FROM shares ORDER BY expires DESC LIMIT 100').all();
    const decoded = rows.map(row => ({ ...row, title: decrypt(row.title, row.id + ':title'), body: decrypt(row.body, row.id + ':body') }));
    return toolResult({ results: decoded.filter(row => (row.title + '\n' + row.body).toLowerCase().includes(term)).slice(0, 12).map(row => ({
      id: row.id, title: row.title || 'Shared selection', url: new URL(`/shared/${row.id}`, resource).href,
    })) });
  });
  server.registerTool('fetch', {
    title: 'Read a shared ParsiWord snapshot', description: 'Retrieve the published Markdown text for a search result ID.',
    annotations: { readOnlyHint: true }, inputSchema: { id: z.string().uuid() },
  }, ({ id }) => {
    const row = db.prepare('SELECT title, body FROM shares WHERE id = ?').get(id);
    return row ? toolResult({ id, title: decrypt(row.title, id + ':title') || 'Shared selection', text: decrypt(row.body, id + ':body'), url: new URL(`/shared/${id}`, resource).href })
      : toolError('The snapshot is unavailable.');
  });
  if (scopes.includes(writeScope)) {
    server.registerTool('propose_edit', {
      title: 'Suggest a replacement in ParsiWord', description: 'Send replacement Markdown for the selected snapshot. A person reviews it in ParsiWord.',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      inputSchema: { id: z.string().uuid(), replacement: z.string().max(maxSelection) },
    }, ({ id, replacement }) => {
      if (!db.prepare('SELECT 1 FROM shares WHERE id = ?').get(id)) return toolError('The snapshot is unavailable.');
      const pending = db.prepare("SELECT count(*) AS total FROM proposals WHERE share = ? AND status = 'pending'").get(id);
      if (pending.total >= 30) return toolError('The snapshot already has 30 pending proposals.');
      const fingerprint = createHmac('sha256', proposalKey).update(id + ':' + replacement).digest('base64url');
      const proposal = randomUUID();
      db.prepare('INSERT INTO proposals(id, share, body, fingerprint) VALUES (?, ?, ?, ?) ON CONFLICT(share, fingerprint) DO NOTHING')
        .run(proposal, id, encrypt(replacement, proposal), fingerprint);
      return toolResult(db.prepare('SELECT id, status FROM proposals WHERE share = ? AND fingerprint = ?').get(id, fingerprint));
    });
  }
  const payload = await body(request);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.once('close', () => { void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(request, response, payload);
}

async function device(request, response, path, token) {
  if (!matchesSecret(token)) return json(response, 401, { error: 'Authentication required' });
  if (path === '/device/shares' && request.method === 'POST') {
    const { title, text } = publishedBody.parse(await body(request));
    if (db.prepare('SELECT count(*) AS total FROM shares').get().total >= 100) return json(response, 409, { error: 'Too many active snapshots' });
    const id = randomUUID();
    db.prepare('INSERT INTO shares VALUES (?, ?, ?, ?)').run(id, encrypt(title, id + ':title'), encrypt(text, id + ':body'), Date.now() + lifetime);
    return json(response, 201, { id });
  }
  const match = /^\/device\/shares\/([0-9a-f-]{36})(?:\/proposals(?:\/([0-9a-f-]{36}))?)?$/.exec(path);
  if (!match) return json(response, 404, { error: 'Unknown operation' });
  const [, id, proposal] = match;
  if (request.method === 'DELETE' && path.endsWith(id)) {
    db.prepare('DELETE FROM shares WHERE id = ?').run(id);
    return json(response, 200, {});
  }
  if (!db.prepare('SELECT 1 FROM shares WHERE id = ?').get(id)) return json(response, 404, { error: 'Snapshot expired or revoked' });
  if (request.method === 'GET' && path.endsWith('/proposals')) {
    return json(response, 200, db.prepare("SELECT id, body FROM proposals WHERE share = ? AND status = 'pending' ORDER BY rowid").all(id).map(row => ({ id: row.id, text: decrypt(row.body, row.id) })));
  }
  if (proposal && request.method === 'PATCH') {
    const { status } = statusBody.parse(await body(request));
    db.prepare("UPDATE proposals SET status = ? WHERE id = ? AND share = ? AND status = 'pending'").run(status, proposal, id);
    return json(response, 200, {});
  }
  return json(response, 405, { error: 'Unsupported method' });
}

createServer(async (request, response) => {
  const origin = request.headers.origin;
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1] ?? '';
  if (origin && !origins.has(origin)) return json(response, 403, { error: 'Origin not allowed' });
  if (origin) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version');
  }
  if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
  try {
    const path = new URL(request.url, resource).pathname;
    prune();
    if (path === metadataUrl.pathname || path === '/.well-known/oauth-protected-resource') return json(response, 200, {
      resource: resource.href, authorization_servers: [issuerIdentifier],
      scopes_supported: [readScope, writeScope], bearer_methods_supported: ['header'],
    });
    if (path === '/mcp') return await mcp(request, response, token);
    if (path.startsWith('/device/')) return await device(request, response, path, token);
    const shared = /^\/shared\/([0-9a-f-]{36})$/.exec(path);
    if (shared && request.method === 'GET') {
      const scopes = token ? await tokenScopes(token).catch(() => []) : [];
      if (!scopes.includes(readScope)) return json(response, 401, { error: 'Open this snapshot through the ParsiWord connector.' });
      const snapshot = db.prepare('SELECT body FROM shares WHERE id = ?').get(shared[1]);
      if (!snapshot) return json(response, 404, { error: 'The snapshot is unavailable.' });
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return response.end(decrypt(snapshot.body, shared[1] + ':body'));
    }
    return json(response, 404, { error: 'Use the ParsiWord connector to view a shared snapshot.' });
  } catch (error) {
    if (!response.headersSent) json(response, error instanceof z.ZodError || error instanceof SyntaxError || error instanceof RangeError ? 400 : 500, { error: 'Request failed' });
    else response.end();
  }
}).listen(Number(env.PORT ?? 8787), env.PARSIWORD_BIND ?? '127.0.0.1');
