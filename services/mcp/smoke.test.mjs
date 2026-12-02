import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createTcpServer } from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const scratch = mkdtempSync(join(tmpdir(), 'parsiword-mcp-'));
const key = join(scratch, 'key.pem'), cert = join(scratch, 'cert.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'ignore' });
const unusedPort = createTcpServer();
await new Promise(resolve => unusedPort.listen(0, '127.0.0.1', resolve));
const port = unusedPort.address().port;
await new Promise(resolve => unusedPort.close(resolve));
const resource = `https://127.0.0.1:${port}/mcp`;
let issuer;
const deviceToken = 'smoke-test-device-token-32-characters';
const front = createServer({
  key: readFileSync(key),
  cert: readFileSync(cert),
}, async (req, res) => {
  if (req.url !== '/introspect') { res.writeHead(404).end(); return; }
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  const token = new URLSearchParams(Buffer.concat(parts).toString()).get('token');
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ active: true, aud: token === 'wrong-aud' ? issuer : resource, sub: token === 'wrong-owner' ? 'other' : 'owner',
    scope: token === 'reader' ? 'documents.read' : 'documents.read proposals.write', iss: issuer }));
});
await new Promise(resolve => front.listen(0, '127.0.0.1', resolve));
issuer = `https://localhost:${front.address().port}`;
const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
  stdio: 'inherit', env: { ...process.env, NODE_EXTRA_CA_CERTS: cert, PORT: String(port), PARSIWORD_DATABASE: ':memory:', PARSIWORD_MCP_URL: resource,
    PARSIWORD_OAUTH_SUBJECT: 'owner', PARSIWORD_OAUTH_ISSUER: issuer, PARSIWORD_INTROSPECTION_URL: issuer + '/introspect',
    PARSIWORD_STORAGE_KEY: Buffer.alloc(32, 17).toString('base64'), PARSIWORD_INTROSPECTION_CLIENT: 'client', PARSIWORD_INTROSPECTION_SECRET: 'secret', PARSIWORD_DEVICE_TOKEN: deviceToken },
});
const url = `http://127.0.0.1:${port}`;
const request = (path, options = {}) => fetch(url + path, options);
const device = (path, method, value) => request(path, { method, headers: { authorization: 'Bearer ' + deviceToken, 'content-type': 'application/json' },
  body: value === undefined ? undefined : JSON.stringify(value) });
const client = async token => {
  const client = new Client({ name: 'Smoke', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp'), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  return client;
};
try {
  for (let tries = 0; tries < 30; tries++) {
    try { await request('/.well-known/oauth-protected-resource/mcp'); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  assert.equal((await request('/mcp', { method: 'POST' })).status, 401);
  assert.equal((await request('/device/shares', { method: 'POST', headers: { origin: 'https://untrusted.example' } })).status, 403);
  const metadata = await (await request('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(metadata.resource, resource);
  for (const token of ['wrong-aud', 'wrong-owner']) {
    assert.equal((await request('/mcp', { method: 'POST', headers: { authorization: 'Bearer ' + token } })).status, 401);
  }
  const share = await (await device('/device/shares', 'POST', { title: '', text: 'فقط این بند به اشتراک گذاشته شده' })).json();
  const reader = await client('reader');
  assert.deepEqual((await reader.listTools()).tools.map(tool => tool.name), ['search', 'fetch']);
  const found = await reader.callTool({ name: 'search', arguments: { query: 'بند' } });
  assert.equal(JSON.parse(found.content[0].text).results[0].id, share.id);
  const writer = await client('writer');
  const result = await writer.callTool({ name: 'propose_edit', arguments: { id: share.id, replacement: 'نسخهٔ پیشنهادی' } });
  const id = JSON.parse(result.content[0].text).id;
  const repeated = await writer.callTool({ name: 'propose_edit', arguments: { id: share.id, replacement: 'نسخهٔ پیشنهادی' } });
  assert.equal(JSON.parse(repeated.content[0].text).id, id);
  const queue = await (await device('/device/shares/' + share.id + '/proposals', 'GET')).json();
  assert.equal(queue[0].text, 'نسخهٔ پیشنهادی');
  assert.equal((await device('/device/shares/' + share.id + '/proposals/' + id, 'PATCH', { status: 'applied' })).status, 200);
  assert.deepEqual(await (await device('/device/shares/' + share.id + '/proposals', 'GET')).json(), []);
  assert.equal((await device('/device/shares/' + share.id, 'DELETE')).status, 200);
  assert.equal((await reader.callTool({ name: 'fetch', arguments: { id: share.id } })).isError, true);
  await reader.close(); await writer.close();
  console.log('OAuth discovery, authentication, scoped tools, proposals and revocation passed.');
} finally {
  child.kill();
  await new Promise(resolve => front.close(resolve));
  rmSync(scratch, { recursive: true, force: true });
}
