// Support attachments: validation, private storage, admin-only links, deletion after resolve, purge.
// Supabase is replaced by a fake fetch. No network, no real keys.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createSupabaseApi } = require('../supabase-api');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const U1 = { id: '00000000-0000-4000-8000-000000000001', email: 'alice@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };
const ADMIN = { id: '00000000-0000-4000-8000-000000000002', email: 'admin@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };
const CONV = '11111111-1111-4111-8111-111111111111';
const ATT = '22222222-2222-4222-8222-222222222222';
const ATT_OTHER = '33333333-3333-4333-8333-333333333333';
const pngChunk = (type, data = Buffer.alloc(0)) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
};
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG = Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', Buffer.alloc(13)), pngChunk('IDAT', Buffer.from([1, 2, 3])), pngChunk('IEND')]);
const b64 = buf => buf.toString('base64');

// Filters the fake attachment rows the way PostgREST would for simple eq./lte. parameters.
function filterRows(rows, url) {
  const u = new URL(url);
  return rows.filter(r => {
    for (const [k, v] of u.searchParams) {
      if (k === 'select' || k === 'order' || k === 'limit') continue;
      if (k === 'delete_after' && v.startsWith('lte.')) {
        if (!r.delete_after || !(r.delete_after <= v.slice(4))) return false;
        continue;
      }
      if (v.startsWith('eq.') && k in r && String(r[k]) !== v.slice(3)) return false;
    }
    return true;
  });
}

function fake({ conversation = { id: CONV, status: 'waiting' }, rows = [] } = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    const method = o.method || 'GET';
    const headers = o.headers || {};
    const body = typeof o.body === 'string' && o.body.startsWith('{') ? JSON.parse(o.body) : o.body;
    calls.push({ url, method, body, headers });
    const auth = headers.Authorization || '';
    if (url.endsWith('/auth/v1/user')) {
      if (auth === 'Bearer access-user') return reply(200, U1);
      if (auth === 'Bearer access-admin') return reply(200, ADMIN);
      return reply(401, {});
    }
    if (url.includes('/rest/v1/support_admin_roles')) return reply(200, auth === 'Bearer access-admin' ? [{ role: 'SUPER_ADMIN' }] : []);
    if (url.includes('/rest/v1/support_conversations')) return reply(200, conversation ? [{ ...conversation, priority: 'normal', user_unread: 0, admin_unread: 0, created_at: '2026-01-01', updated_at: '2026-01-01' }] : []);
    if (url.includes('/rest/v1/support_messages')) return reply(200, []);
    if (url.includes('/storage/v1/object/sign/')) return reply(200, { signedURL: '/object/sign/support-attachments/x.png?token=t' });
    if (url.includes('/storage/v1/object/support-attachments/') && method === 'POST') return reply(200, { Key: 'ok' });
    if (url.includes('/storage/v1/object/support-attachments') && method === 'DELETE') return reply(200, []);
    if (url.includes('/rest/v1/support_attachments')) {
      if (method === 'GET') return reply(200, filterRows(rows, url));
      if (method === 'POST') return reply(201, [{}]);
      if (method === 'PATCH') return reply(200, []);
    }
    if (url.includes('/rest/v1/account_security_events')) return reply(201, []);
    if (url.includes('/rest/v1/rpc/')) return reply(200, {});
    return reply(200, []);
  };
  return calls;
}

const handler = () => createSupabaseApi({ url: 'https://x.supabase.co', publishableKey: 'pub', secretKey: 'sec', appUrl: 'https://app.test' });

let ip = 0;
async function call(h, method, p, { body = {}, token = 'access-user' } = {}) {
  ip++;
  const req = { method, headers: { cookie: '' }, url: p, socket: { remoteAddress: '198.51.100.' + (ip % 250) } };
  const res = { status: 0, headers: {}, data: null,
    writeHead(s, hdrs) { this.status = s; this.headers = hdrs; },
    end(b) { this.data = b ? JSON.parse(b) : null; } };
  await h(req, res, new URL('https://app.test' + p), body, token);
  return res;
}

const uploads = calls => calls.filter(c => c.url.includes('/storage/v1/object/support-attachments/') && c.method === 'POST');
const inserts = calls => calls.filter(c => c.url.includes('/rest/v1/support_attachments') && c.method === 'POST');

test('a PNG with matching bytes is stored privately under the uploader and recorded with the server-side owner', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'screen.png', mimeType: 'image/png', dataBase64: b64(PNG) } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.attachment.fileName, 'screen.png');
  const up = uploads(calls);
  assert.strictEqual(up.length, 1);
  assert.match(up[0].url, new RegExp(`/support-attachments/${U1.id}/${CONV}/[0-9a-f-]{36}\\.png$`));
  assert.strictEqual(up[0].headers['x-upsert'], 'false', 'never overwrite');
  assert.strictEqual(up[0].headers['Content-Type'], 'image/png');
  const row = inserts(calls)[0].body;
  assert.strictEqual(row.uploader_id, U1.id, 'owner comes from the verified token');
  assert.strictEqual(row.conversation_id, CONV);
  assert.strictEqual(row.status, 'active');
});

test('bytes that do not match the claimed type are refused and nothing is stored', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'x.pdf', mimeType: 'application/pdf', dataBase64: b64(Buffer.from('<script>alert(1)</script>')) } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(uploads(calls).length, 0);
});

test('unsupported types are refused', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'x.html', mimeType: 'text/html', dataBase64: b64(PNG) } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(uploads(calls).length, 0);
});

test('files over 2 MB are refused before storage is touched', async () => {
  const calls = fake();
  const big = Buffer.concat([PNG_SIGNATURE, Buffer.alloc(5 * 1024 * 1024)]);
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'big.png', mimeType: 'image/png', dataBase64: b64(big) } });
  assert.strictEqual(res.status, 413);
  assert.strictEqual(uploads(calls).length, 0);
});

test('invalid base64 is refused before storage is touched', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'a.png', mimeType: 'image/png', dataBase64: '%%%not-base64%%%' } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(uploads(calls).length, 0);
});

test('JPEG EXIF/IPTC metadata and PNG EXIF/text chunks are stripped before storage', async () => {
  const pngExif = Buffer.from('GPS-LOCATION-SECRET');
  const pngText = Buffer.from('Comment\0private-note');
  const withPngMetadata = Buffer.concat([
    PNG_SIGNATURE, pngChunk('IHDR', Buffer.alloc(13)), pngChunk('eXIf', pngExif),
    pngChunk('tEXt', pngText), pngChunk('IDAT', Buffer.from([1, 2, 3])), pngChunk('IEND')
  ]);
  const pngCalls = fake();
  const pngResult = await call(handler(), 'POST', '/api/support/attachments', {
    body: { fileName: 'photo.png', mimeType: 'image/png', dataBase64: b64(withPngMetadata) }
  });
  assert.strictEqual(pngResult.status, 200);
  const cleanPng = uploads(pngCalls)[0].body;
  assert.ok(Buffer.isBuffer(cleanPng));
  assert.ok(cleanPng.includes(Buffer.from('IDAT')));
  assert.ok(!cleanPng.includes(pngExif));
  assert.ok(!cleanPng.includes(pngText));

  const jpegSegment = (marker, data) => {
    const len = Buffer.alloc(2); len.writeUInt16BE(data.length + 2);
    return Buffer.concat([Buffer.from([0xff, marker]), len, data]);
  };
  const jpegExif = Buffer.from('Exif\0\0GPS-LOCATION-SECRET');
  const jpegIptc = Buffer.from('IPTC-LOCATION-SECRET');
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8]), jpegSegment(0xe1, jpegExif), jpegSegment(0xed, jpegIptc),
    Buffer.from([0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9])
  ]);
  const jpegCalls = fake();
  const jpegResult = await call(handler(), 'POST', '/api/support/attachments', {
    body: { fileName: 'photo.jpg', mimeType: 'image/jpeg', dataBase64: b64(jpeg) }
  });
  assert.strictEqual(jpegResult.status, 200);
  const cleanJpeg = uploads(jpegCalls)[0].body;
  assert.ok(Buffer.isBuffer(cleanJpeg));
  assert.ok(!cleanJpeg.includes(jpegExif));
  assert.ok(!cleanJpeg.includes(jpegIptc));
  assert.ok(cleanJpeg.includes(Buffer.from([0xff, 0xda])));
});

test('a file name with path parts is reduced to its base name', async () => {
  const calls = fake();
  await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: '../../etc/evil.png', mimeType: 'image/png', dataBase64: b64(PNG) } });
  assert.strictEqual(inserts(calls)[0].body.file_name, 'evil.png');
  assert.doesNotMatch(uploads(calls)[0].url, /\.\./);
});

test('an upload needs an open conversation, so no orphan files are created', async () => {
  const calls = fake({ conversation: null });
  const res = await call(handler(), 'POST', '/api/support/attachments', { body: { fileName: 'a.png', mimeType: 'image/png', dataBase64: b64(PNG) } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(uploads(calls).length, 0);
});

test('uploads are rate limited per user', async () => {
  fake();
  const h = handler();
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await call(h, 'POST', '/api/support/attachments', { body: { fileName: 'a.png', mimeType: 'image/png', dataBase64: b64(PNG) } })).status);
  }
  assert.deepStrictEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
  assert.strictEqual(statuses[5], 429);
});

test('an account cannot accumulate more than 20 active attachments across conversations', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`,
    conversation_id: '55555555-5555-4555-8555-555555555555', uploader_id: U1.id, status: 'active'
  }));
  const calls = fake({ rows });
  const res = await call(handler(), 'POST', '/api/support/attachments', {
    body: { fileName: 'a.png', mimeType: 'image/png', dataBase64: b64(PNG) }
  });
  assert.strictEqual(res.status, 429);
  assert.strictEqual(res.data.error, 'You have reached your 20 active attachment limit.');
  assert.strictEqual(uploads(calls).length, 0);
});

test('a user sees only their own attachments and cannot request deletion of someone else\'s', async () => {
  const rows = [
    { id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'mine.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p1', created_at: '2026-01-01', delete_after: null, delete_requested_by_user: false },
    { id: '55555555-5555-4555-8555-555555555555', conversation_id: '44444444-4444-4444-8444-444444444444', uploader_id: U1.id, file_name: 'older-ticket.pdf', mime_type: 'application/pdf', size_bytes: 20, status: 'active', storage_path: 'p2', created_at: '2026-01-02', delete_after: null, delete_requested_by_user: false },
    { id: '33333333-3333-4333-8333-333333333333', conversation_id: CONV, uploader_id: ADMIN.id, file_name: 'theirs.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p3', created_at: '2026-01-01' }
  ];
  const calls = fake({ rows });
  const h = handler();
  const list = await call(h, 'GET', '/api/support/attachments');
  assert.deepStrictEqual(list.data.attachments.map(a => a.fileName), ['mine.png', 'older-ticket.pdf']);
  assert.strictEqual(list.data.attachments[0].deletionRequested, false);
  assert.strictEqual(list.data.attachments[0].deleteAfter, null);
  const listRequest = calls.find(c => c.method === 'GET' && c.url.includes('/rest/v1/support_attachments'));
  assert.match(listRequest.url, /delete_after,delete_requested_by_user/);
  const other = await call(h, 'POST', '/api/support/attachments/33333333-3333-4333-8333-333333333333/delete');
  assert.strictEqual(other.status, 404);
});

test('the owner can request early deletion, which schedules the purge', async () => {
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'mine.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p1', created_at: '2026-01-01' }];
  const calls = fake({ rows });
  const res = await call(handler(), 'POST', `/api/support/attachments/${ATT}/delete`);
  assert.strictEqual(res.status, 200);
  const patch = calls.find(c => c.method === 'PATCH' && c.url.includes(`id=eq.${ATT}`));
  assert.ok(patch, 'row scheduled');
  assert.ok(new Date(patch.body.delete_after) <= new Date());
  assert.strictEqual(patch.body.delete_requested_by_user, true, 'early deletion is distinguished from the resolution schedule');
  assert.match(res.data.note, /within 15 minutes/);
  assert.ok(calls.some(c => c.url.includes('/rest/v1/account_security_events') && c.body?.event === 'attachment_delete_requested'));
});

test('an early-deletion request is idempotent and does not keep moving the purge time', async () => {
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'mine.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p1', created_at: '2026-01-01', delete_after: '2026-01-01T00:00:00.000Z', delete_requested_by_user: true }];
  const calls = fake({ rows });
  const res = await call(handler(), 'POST', `/api/support/attachments/${ATT}/delete`);
  assert.strictEqual(res.status, 200);
  assert.match(res.data.note, /already requested/);
  assert.ok(!calls.some(c => c.method === 'PATCH' && c.url.includes(`/rest/v1/support_attachments?id=eq.${ATT}`)));
});

test('admins get a 5-minute signed link, and a non-admin is refused', async () => {
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'mine.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p1', created_at: '2026-01-01' }];
  const calls = fake({ rows });
  const h = handler();
  const denied = await call(h, 'POST', `/api/admin/support/attachments/${ATT}/link`, { token: 'access-user' });
  assert.strictEqual(denied.status, 403);
  const ok = await call(h, 'POST', `/api/admin/support/attachments/${ATT}/link`, { token: 'access-admin' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.data.expiresIn, 300);
  assert.match(ok.data.url, /\/storage\/v1\/object\/sign\/support-attachments\/.*token=/);
  const signCall = calls.find(c => c.url.includes('/object/sign/'));
  assert.strictEqual(signCall.body.expiresIn, 300);
  assert.ok(calls.some(c => c.url.includes('/rest/v1/account_security_events') && c.body?.event === 'attachment_viewed'), 'viewing is logged');
});

test('admins can list conversation attachments, and non-admins cannot', async () => {
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'mine.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'p1', created_at: '2026-01-01', delete_after: null }];
  fake({ rows });
  const h = handler();
  assert.strictEqual((await call(h, 'GET', `/api/admin/support/conversations/${CONV}/attachments`, { token: 'access-user' })).status, 403);
  const ok = await call(h, 'GET', `/api/admin/support/conversations/${CONV}/attachments`, { token: 'access-admin' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.data.attachments[0].fileName, 'mine.png');
});

test('ticket status uses the database RPC; retention is not a second, failure-prone HTTP write', async () => {
  const calls = fake();
  const h = handler();
  const resolved = await call(h, 'POST', `/api/admin/support/conversations/${CONV}/status`, { token: 'access-admin', body: { status: 'resolved' } });
  assert.strictEqual(resolved.status, 200);
  const rpc = calls.find(c => c.url.endsWith('/rest/v1/rpc/support_admin_set_status'));
  assert.strictEqual(rpc.body.p_status, 'resolved');
  assert.ok(!calls.some(c => c.method === 'PATCH' && c.url.includes('/rest/v1/support_attachments')));
  const reopened = await call(h, 'POST', `/api/admin/support/conversations/${CONV}/status`, { token: 'access-admin', body: { status: 'waiting' } });
  assert.strictEqual(reopened.status, 200);
  assert.strictEqual(calls.filter(c => c.url.endsWith('/rest/v1/rpc/support_admin_set_status')).at(-1).body.p_status, 'waiting');
});

test('the purge removes only due files, marks them deleted, and logs the removal', async () => {
  const past = '2026-01-01T00:00:00.000Z';
  const rows = [
    { id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'due.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'due/path.png', delete_after: past, created_at: past },
    { id: ATT_OTHER, conversation_id: CONV, uploader_id: U1.id, file_name: 'keep.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'keep/path.png', delete_after: '2099-01-01T00:00:00.000Z', created_at: past }
  ];
  const calls = fake({ rows });
  const api = handler();
  const result = await api.purgeDueAttachments(new Date('2026-06-01T00:00:00.000Z'));
  assert.deepStrictEqual(result, { due: 1, removed: 1 });
  const del = calls.find(c => c.method === 'DELETE' && c.url.includes('/storage/v1/object/support-attachments'));
  assert.deepStrictEqual(del.body.prefixes, ['due/path.png'], 'only the due file is removed');
  assert.ok(calls.some(c => c.method === 'PATCH' && c.url.includes(`id=eq.${ATT}`) && c.body.status === 'deleted'));
  assert.ok(!calls.some(c => c.url.includes(`id=eq.${ATT_OTHER}`) && c.method === 'PATCH'), 'future-dated file untouched');
});

test('the purge finalizes metadata when Storage reports the object was already removed', async () => {
  const past = '2026-01-01T00:00:00.000Z';
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'due.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'due/path.png', delete_after: past, created_at: past }];
  const calls = fake({ rows });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/storage/v1/object/support-attachments') && o.method === 'DELETE') {
      calls.push({ url, method: 'DELETE', body: JSON.parse(o.body), headers: o.headers || {} });
      return reply(404, { code: 'NoSuchKey', message: 'Object not found' });
    }
    return previousFetch(url, o);
  };
  const result = await handler().purgeDueAttachments(new Date('2026-06-01T00:00:00.000Z'));
  assert.deepStrictEqual(result, { due: 1, removed: 1 });
  assert.ok(calls.some(c => c.method === 'PATCH' && c.url.includes(`id=eq.${ATT}`) && c.body.status === 'deleted'));
});

test('a missing bucket is not mistaken for a successfully removed object', async () => {
  const past = '2026-01-01T00:00:00.000Z';
  const rows = [{ id: ATT, conversation_id: CONV, uploader_id: U1.id, file_name: 'due.png', mime_type: 'image/png', size_bytes: 10, status: 'active', storage_path: 'due/path.png', delete_after: past, created_at: past }];
  const calls = fake({ rows });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/storage/v1/object/support-attachments') && o.method === 'DELETE') {
      calls.push({ url, method: 'DELETE', body: JSON.parse(o.body), headers: o.headers || {} });
      return reply(404, { code: 'NoSuchBucket', message: 'Bucket not found' });
    }
    return previousFetch(url, o);
  };
  const result = await handler().purgeDueAttachments(new Date('2026-06-01T00:00:00.000Z'));
  assert.deepStrictEqual(result, { due: 1, removed: 0 });
  assert.ok(!calls.some(c => c.method === 'PATCH' && c.url.includes(`id=eq.${ATT}`) && c.body.status === 'deleted'));
});

test('the purge also deletes queued orphan objects created by cascading metadata deletion', async () => {
  const calls = fake();
  // Override the fake response for the cleanup queue with one queued Storage path.
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/storage/v1/object/support-attachments') && o.method === 'DELETE') {
      calls.push({ url, method: 'DELETE', body: JSON.parse(o.body), headers: o.headers || {} });
      return reply(404, { code: 'NoSuchKey', message: 'Object not found' });
    }
    if (url.includes('/rest/v1/support_attachment_cleanup_queue') && (o.method || 'GET') === 'GET') {
      calls.push({ url, method: 'GET', body: null, headers: o.headers || {} });
      return reply(200, [{ storage_path: 'deleted-user/deleted-ticket/orphan.png', uploader_id: U1.id }]);
    }
    if (url.includes('/rest/v1/support_attachment_cleanup_queue') && o.method === 'DELETE') {
      calls.push({ url, method: 'DELETE', body: null, headers: o.headers || {} });
      return reply(204, {});
    }
    return previousFetch(url, o);
  };
  const api = handler();
  const result = await api.purgeDueAttachments(new Date('2026-06-01T00:00:00.000Z'));
  assert.deepStrictEqual(result, { due: 1, removed: 1 });
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url.includes('/object/support-attachments') && c.body?.prefixes?.[0] === 'deleted-user/deleted-ticket/orphan.png'));
  assert.ok(calls.some(c => c.method === 'DELETE' && c.url.includes('/rest/v1/support_attachment_cleanup_queue')));
  assert.ok(calls.some(c => c.url.includes('/rest/v1/account_security_events') && c.body?.detail?.orphan_cleanup === true));
});

test('the migration keeps the bucket private, restricts types and size, and leaves browser roles without access', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'identity', '09_support_attachments.sql'), 'utf8');
  assert.match(sql, /'support-attachments', 'support-attachments', false, 2097152/);
  assert.match(sql, /array\['image\/png', 'image\/jpeg', 'application\/pdf'\]/);
  assert.match(sql, /revoke all on public\.support_attachments from anon, authenticated;/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /using \(\(select public\.is_support_admin\(\)\)\)/);
  assert.match(sql, /on storage\.objects as restrictive for all to anon, authenticated/i);
  assert.match(sql, /using \(bucket_id <> 'support-attachments'\)/i);
  assert.match(sql, /with check \(bucket_id <> 'support-attachments'\)/i);
  assert.match(sql, /before insert on public\.support_attachments/i);
  assert.match(sql, /perform 1 from public\.profiles where id = new\.uploader_id for update/i, 'account row serializes concurrent uploads across app instances');
  assert.match(sql, /count\(\*\).*from public\.support_attachments/is);
  assert.match(sql, /active_count >= 20/i, 'database enforces the account-wide active attachment cap');
  assert.match(sql, /where id = new\.conversation_id and user_id = new\.uploader_id\s+for update/i, 'the attachment conversation must belong to the uploader');
  assert.match(sql, /for update/i, 'attachment insert locks the conversation row against a concurrent resolve');
  assert.match(sql, /after update of status on public\.support_conversations/i);
  assert.match(sql, /new\.status = 'resolved'.*interval '7 days'/is);
  assert.match(sql, /else null/i, 'reopening cancels the deletion schedule unless the user requested early deletion');
  assert.match(sql, /when delete_requested_by_user then delete_after/i, 'reopening must not cancel an explicit early-deletion request');
  assert.match(sql, /support_attachment_cleanup_queue/i, 'cascaded metadata deletion must retain a storage cleanup path');
  assert.match(sql, /before delete on public\.support_attachments/i, 'metadata cascades enqueue the object path for deletion');
  for (const ev of ['attachment_uploaded', 'attachment_viewed', 'attachment_delete_requested', 'attachment_deleted']) assert.match(sql, new RegExp(ev));
  assert.match(sql, /drop constraint if exists account_security_events_event_check/);
});

test('the browser never sees a storage path or a permanent link, and users can request early deletion', () => {
  const index = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin', 'support.html'), 'utf8');
  assert.match(index, /accept="image\/png,image\/jpeg,application\/pdf"/);
  assert.doesNotMatch(index, /support-attachments|storage\/v1/);
  assert.match(index, /loadUserAttachments\(\)/);
  assert.match(index, /requestAttachmentDeletion\(a\.id\)/);
  assert.match(index, /if \(a\.deletionRequested\)/);
  assert.match(index, /del\.disabled = true/);
  assert.match(index, /Deletion requested/);
  assert.match(index, /deletion requested; cleanup pending/);
  assert.match(index, /scheduled for deletion/);
  assert.match(index, /Your attachments \(only support staff can open the files\)/);
  assert.match(admin, /5 min link/);
  assert.match(admin, /user requested deletion/);
  assert.doesNotMatch(admin, /storage_path/);
  const open = admin.slice(admin.indexOf('async function openAttachment'), admin.indexOf('async function act'));
  assert.ok(open.indexOf("window.open('about:blank'") < open.indexOf("await api("), 'popup is opened synchronously before the network request');
  assert.match(open, /popup\.location\.replace\(d\.url\)/);
});
