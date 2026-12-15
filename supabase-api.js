// Supabase-backed API mode (Project A: identity). Enabled when SUPABASE_A_URL,
// SUPABASE_A_PUBLISHABLE_KEY and SUPABASE_A_SECRET_KEY are set.
// The secret key is used only by this server and is never sent to the browser.
const { isLimited, recordFail, clearFails, loginKey } = require('./limiter');
const CONFIG = require('./config');
const BOT = require('./support-bot');

// Profile flags a user may choose. '' means "initial only". Must match the frontend FLAG_CODES.
const FLAG_CODES = ['', 'PH', 'US', 'JP', 'ID', 'DE', 'FR', 'IT', 'IE', 'NG', 'AE'];

const json = async (url, options = {}) => {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.msg || data.message || data.error_description || data.error || 'Supabase request failed');
    error.status = response.status;
    error.code = data.error_code || data.code || data.error || null;
    throw error;
  }
  return data;
};

// An error whose message is written for the browser and may be shown as-is
const exposed = (status, message) => Object.assign(new Error(message), { status, expose: true });

const createSupabaseApi = ({ url, publishableKey, secretKey, appUrl, rewards }) => {
  const base = url.replace(/\/$/, '');
  // Refresh token lives only in an HttpOnly cookie. The browser never exposes it to page scripts.
  const COOKIE = 'pxs_rt';
  const secureAttr = String(appUrl || '').startsWith('https://') ? '; Secure' : '';
  const cookieFor = rt => `${COOKIE}=${encodeURIComponent(rt)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=2592000${secureAttr}`;
  const clearCookie = `${COOKIE}=; Path=/api; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr}`;
  const readCookie = req => {
    const m = String(req.headers?.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
    try { return m ? decodeURIComponent(m[1]) : ''; } catch { return ''; }
  };
  const cookieHeaders = s => ({ 'Set-Cookie': s && s.refresh_token ? cookieFor(s.refresh_token) : clearCookie });
  // Supabase publishable keys identify the app; a real user access token is the Bearer credential.
  const authHeaders = (key, token) => ({
    apikey: key,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'Content-Type': 'application/json'
  });
  // Modern sb_secret_* keys are not JWTs. Send them only as apikey, never as Authorization: Bearer.
  const serverKeyHeaders = key => ({ apikey: key, 'Content-Type': 'application/json' });
  const adminHeaders = () => serverKeyHeaders(secretKey);
  const rest = async (table, query = '') => json(`${base}/rest/v1/${table}${query}`, { headers: adminHeaders() });
  const adminPatch = async (table, query, body) => json(`${base}/rest/v1/${table}${query}`, {
    method: 'PATCH', headers: { ...adminHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(body)
  });
  const adminPost = async (table, body) => json(`${base}/rest/v1/${table}`, {
    method: 'POST', headers: { ...adminHeaders(), Prefer: 'return=representation' }, body: JSON.stringify(body)
  });
  // One reset or verification email per address per minute. In-memory: each server instance keeps its own count.
  const mailLast = new Map();
  const mailThrottled = (key, ms = 60 * 1000) => {
    const now = Date.now();
    if (mailLast.size > 10000) mailLast.clear();
    if (now - (mailLast.get(key) || 0) < ms) return true;
    mailLast.set(key, now);
    return false;
  };
  // Best-effort audit trail for sensitive account actions. Recording never blocks the user action.
  const logEvent = (userId, event, detail = {}) =>
    adminPost('account_security_events', { user_id: userId, event, detail })
      .catch(e => console.error('[security-event] not recorded:', e.message));
  const userAuth = async token => {
    if (!token) return null;
    try { return await json(`${base}/auth/v1/user`, { headers: authHeaders(publishableKey, token) }); }
    catch { return null; }
  };
  const callRpc = (name, token, payload = {}) => json(`${base}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: authHeaders(publishableKey, token),
    body: JSON.stringify(payload)
  });
  // Project B (rewards). Reached only with its secret key, from the server. Never from the browser.
  const rewardsOn = !!(rewards && rewards.url && rewards.secretKey);
  const rewardsRead = (table, query) => {
    if (!rewardsOn) throw exposed(503, 'Rewards are not available right now. Nothing was changed. Try again shortly.');
    return json(`${rewards.url.replace(/\/$/, '')}/rest/v1/${table}${query}`, { headers: serverKeyHeaders(rewards.secretKey) }).catch(e => { throw rewardsError(e); });
  };
  const rewardsCall = (name, payload) => {
    if (!rewardsOn) throw exposed(503, 'Rewards are not available right now. Nothing was changed. Try again shortly.');
    return json(`${rewards.url.replace(/\/$/, '')}/rest/v1/rpc/${name}`, { method: 'POST', headers: serverKeyHeaders(rewards.secretKey), body: JSON.stringify(payload) })
      .catch(e => { throw rewardsError(e); });
  };
  // A refusal written by the database (e.g. "Next bonus in 5 hours") is shown as-is. Outages are not.
  function rewardsError(e) {
    if (e.status && e.status < 500) return e;
    return exposed(503, 'Rewards are temporarily unavailable. Nothing was credited. Try again shortly.');
  }
  const userRest = (table, query, token) => json(`${base}/rest/v1/${table}${query}`, { headers: authHeaders(publishableKey, token) });
  const profileFor = async (id, token) => (await userRest('profiles', `?id=eq.${encodeURIComponent(id)}&select=*`, token))[0] || null;
  const userView = async (authUser, token) => {
    const p = await profileFor(authUser.id, token);
    if (!p) throw exposed(503, 'Your PXS profile is still being created. Please try again.');
    const flagRows = await userRest('user_settings', `?user_id=eq.${encodeURIComponent(authUser.id)}&select=flag_code&limit=1`, token).catch(() => []);
    const id = authUser.id;
    let r = null;
    try {
      await rewardsCall('rewards_ensure_player', { p_player_id: id, p_username: p.username });
      const [wallet, active, daily, referrals] = await Promise.all([
        rewardsRead('wallets', `?player_id=eq.${id}&select=available_balance,pending_balance`),
        rewardsRead('mining_sessions', `?player_id=eq.${id}&status=eq.active&select=started_at,ends_at&order=started_at.desc&limit=1`),
        rewardsRead('daily_reward_claims', `?player_id=eq.${id}&select=claimed_at&order=claimed_at.desc&limit=1`),
        rewardsRead('referral_rewards', `?referrer_id=eq.${id}&select=id`)
      ]);
      r = { wallet: wallet[0] || {}, active, daily, referrals };
    } catch { r = null; }   // dashboard still loads; the app shows that rewards are unavailable
    const w = r?.wallet || {};
    return {
      flagCode: flagRows[0]?.flag_code || '',
      username: p.username || authUser.user_metadata?.username || authUser.email?.split('@')[0] || 'member',
      email: authUser.email || '',
      rewardsAvailable: !!r,
      balance: Number(w.available_balance || 0),
      pendingBalance: Number(w.pending_balance || 0),
      miningSince: r?.active?.[0] ? Date.parse(r.active[0].started_at) : null,
      miningEndsAt: r?.active?.[0] ? Date.parse(r.active[0].ends_at) : null,
      lastDaily: r?.daily?.[0] ? Date.parse(r.daily[0].claimed_at) : 0,
      referrals: r ? r.referrals.length : 0,
      referralCode: p.referral_code,
      emailVerified: !!authUser.email_confirmed_at
    };
  };
  // Checks the password. Returns the Supabase session, or null for an unknown account or a wrong password.
  // Other failures throw, so the caller reports them as server errors.
  const signIn = async (name, password) => {
    const profiles = await rest('profiles', `?username=eq.${encodeURIComponent(name)}&select=id&limit=1`);
    if (!profiles.length) {
      // Spend about the same time as a real password check, so response timing does not reveal which usernames exist.
      await json(`${base}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: authHeaders(publishableKey),
        body: JSON.stringify({ email: `nobody-${crypto.randomUUID()}@pxs.invalid`, password })
      }).catch(() => {});
      return null;
    }
    let authUser;
    try {
      authUser = await json(`${base}/auth/v1/admin/users/${profiles[0].id}`, { headers: authHeaders(secretKey) });
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    try {
      return await json(`${base}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: authHeaders(publishableKey), body: JSON.stringify({ email: authUser.email, password })
      });
    } catch (e) {
      if (e.code === 'email_not_confirmed') throw exposed(403, 'Please confirm your email first. Check your inbox for the link.');
      if (e.status === 429) throw exposed(429, 'Too many attempts. Try again in 15 minutes.');
      if (e.status >= 400 && e.status < 500) return null;
      throw e;
    }
  };
  const response = async (res, status, data, extra = {}) => {
    res.writeHead(status, {
      'Content-Type': 'application/json', 'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', ...extra
    });
    res.end(JSON.stringify(data));
  };

  // ---------- live support ----------
  // Authorisation lives in PostgreSQL (row-level security and role-checked functions).
  // These handlers only pass the caller's own token through, so a forged role here cannot help.
  const SUPPORT_LIMIT = { max: 20, windowMs: 60 * 1000 };
  const supportHits = new Map();
  const supportLimited = userId => {
    const now = Date.now();
    const recent = (supportHits.get(userId) || []).filter(ts => now - ts < SUPPORT_LIMIT.windowMs);
    if (recent.length >= SUPPORT_LIMIT.max) { supportHits.set(userId, recent); return true; }
    recent.push(now);
    supportHits.set(userId, recent);
    return false;
  };
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const STATUSES = ['bot', 'waiting', 'assigned', 'resolved'];
  const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

  const supportState = async (userId, token) => {
    const rows = await userRest('support_conversations', `?user_id=eq.${userId}&select=id,status,priority,user_unread,created_at,updated_at&order=created_at.desc&limit=1`, token);
    const conversation = rows[0] || null;
    const messages = conversation
      ? await userRest('support_messages', `?conversation_id=eq.${conversation.id}&select=id,sender,kind,body,created_at&order=created_at.asc&limit=200`, token)
      : [];
    return { conversation, messages, categories: BOT.CATEGORIES, humanLabel: BOT.CONTACT_LINE };
  };

  const postSupportMessage = async (userId, token, text) => {
    if (supportLimited(userId)) throw exposed(429, 'You are sending messages too quickly. Please wait a minute and try again.');
    const raw = String(text ?? '');
    if (raw.length > 1000) throw exposed(400, 'Message is too long (1000 characters maximum)');
    const result = BOT.answer(raw);

    // Two unknown answers in a row: stop repeating and offer a human instead.
    let streak = false;
    if (result.kind === 'unknown') {
      const before = await supportState(userId, token);
      const lastBot = before.messages.filter(m => m.sender === 'bot').slice(-2);
      streak = lastBot.length === 2 && lastBot.every(m => m.kind === 'unknown');
    }

    const sent = await callRpc('support_send_user_message', token, { p_body: raw });
    const convId = sent.conversation_id;

    if (result.kind === 'human') {
      await callRpc('support_request_human', token, { p_conversation: convId });
      return supportState(userId, token);
    }
    // Once a human has the conversation, the automated helper stays quiet.
    if (sent.status !== 'bot') return supportState(userId, token);

    if (result.kind === 'answer' || result.kind === 'greeting' || result.kind === 'thanks') {
      await adminPost('support_messages', { conversation_id: convId, sender: 'bot', kind: result.kind === 'answer' ? 'answer' : 'text', body: result.text });
    } else if (result.kind === 'unknown') {
      await adminPost('support_messages', streak
        ? { conversation_id: convId, sender: 'bot', kind: 'handover', body: BOT.HANDOVER_OFFER_TEXT }
        : { conversation_id: convId, sender: 'bot', kind: 'unknown', body: BOT.UNKNOWN_TEXT });
    }
    return supportState(userId, token);
  };

  const requestHuman = async (userId, token) => {
    const open = await userRest('support_conversations', `?user_id=eq.${userId}&status=neq.resolved&select=id&limit=1`, token);
    let convId = open[0]?.id;
    if (!convId) {
      const sent = await callRpc('support_send_user_message', token, { p_body: 'I would like to talk to a human administrator.' });
      convId = sent.conversation_id;
    }
    await callRpc('support_request_human', token, { p_conversation: convId });
    return supportState(userId, token);
  };

  // ---------- support attachments: private bucket, admin-only viewing, deletion after resolve ----------
  const ATTACH_BUCKET = 'support-attachments';
  const ATTACH_MAX_BYTES = 2 * 1024 * 1024; // the 1 GB free storage quota holds about 500 files at this size
  const SIGNED_URL_SECONDS = 300;
  const ATTACH_TYPES = {
    'image/png': { ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
    'image/jpeg': { ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
    'application/pdf': { ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] }
  };
  const attachHits = new Map();
  const attachLimited = userId => {
    const now = Date.now();
    if (attachHits.size > 10000) {
      for (const [key, values] of attachHits) {
        const live = values.filter(ts => now - ts < 10 * 60 * 1000);
        if (live.length) attachHits.set(key, live);
        else attachHits.delete(key);
      }
    }
    const recent = (attachHits.get(userId) || []).filter(ts => now - ts < 10 * 60 * 1000);
    if (recent.length >= 5) { attachHits.set(userId, recent); return true; }
    recent.push(now);
    attachHits.set(userId, recent);
    return false;
  };
  // Keep only the base name, without paths or control characters.
  const sanitizeFileName = raw => {
    const name = String(raw || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return (name || 'attachment').slice(0, 120);
  };
  // The file's own bytes must match the claimed type, so a renamed script cannot pass as a PDF.
  const sniffType = (buf, claimed) => {
    const spec = Object.prototype.hasOwnProperty.call(ATTACH_TYPES, claimed) ? ATTACH_TYPES[claimed] : null;
    return spec && spec.magic.every((b, i) => buf[i] === b) ? claimed : null;
  };

  // Remove standard photo metadata containers that may carry GPS coordinates or device details.
  // PNG chunks retain their original CRCs; only complete, structurally bounded chunks are copied.
  const stripPngMetadata = buf => {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buf.length < 20 || !buf.subarray(0, 8).equals(signature)) return null;
    const remove = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
    const chunks = [buf.subarray(0, 8)];
    let offset = 8, first = true, ended = false;
    while (offset + 12 <= buf.length) {
      const size = buf.readUInt32BE(offset);
      const end = offset + 12 + size;
      if (end > buf.length) return null;
      const type = buf.toString('ascii', offset + 4, offset + 8);
      if (first && (type !== 'IHDR' || size !== 13)) return null;
      first = false;
      if (!remove.has(type)) chunks.push(buf.subarray(offset, end));
      offset = end;
      if (type === 'IEND') {
        if (size !== 0 || offset !== buf.length) return null;
        ended = true;
        break;
      }
    }
    return ended ? Buffer.concat(chunks) : null;
  };

  // EXIF/XMP commonly live in JPEG APP1; IPTC is commonly APP13. Strip both, plus comments.
  // The compressed image scan is retained byte-for-byte after its SOS marker.
  const stripJpegMetadata = buf => {
    if (buf.length < 8 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf.at(-2) !== 0xff || buf.at(-1) !== 0xd9) return null;
    const chunks = [buf.subarray(0, 2)];
    let offset = 2, foundScan = false;
    while (offset < buf.length) {
      const start = offset;
      if (buf[offset] !== 0xff) return null;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) return null;
      const marker = buf[offset++];
      if (marker === 0xda) {
        if (offset + 2 > buf.length) return null;
        const segmentLength = buf.readUInt16BE(offset);
        if (segmentLength < 2 || offset + segmentLength > buf.length) return null;
        chunks.push(buf.subarray(start));
        foundScan = true;
        break;
      }
      if (marker === 0xd9) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        chunks.push(buf.subarray(start, offset));
        continue;
      }
      if (offset + 2 > buf.length) return null;
      const segmentLength = buf.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buf.length) return null;
      const end = offset + segmentLength;
      if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) chunks.push(buf.subarray(start, end));
      offset = end;
    }
    return foundScan ? Buffer.concat(chunks) : null;
  };

  const sanitizeAttachmentBytes = (buf, mime) => {
    if (mime === 'image/png') return stripPngMetadata(buf);
    if (mime === 'image/jpeg') return stripJpegMetadata(buf);
    return buf; // PDFs are accepted as-is; their document metadata is not rewritten.
  };
  const storageRequest = (method, path, { body, contentType, extra = {} } = {}) => json(`${base}/storage/v1${path}`, {
    method,
    headers: { ...serverKeyHeaders(secretKey), ...(contentType ? { 'Content-Type': contentType } : {}), ...extra },
    body
  });
  // A retry after Storage deleted the object but a following metadata write failed
  // returns NoSuchKey. Treat that as already removed, but do not hide NoSuchBucket.
  const isMissingStorageObject = e => e?.status === 404 && (
    e.code === 'NoSuchKey' || e.code === 'NotFound' ||
    (e.code === 'not_found' && /object.*not found/i.test(e.message || ''))
  );
  const attachmentView = row => ({
    id: row.id, fileName: row.file_name, mimeType: row.mime_type, sizeBytes: row.size_bytes, createdAt: row.created_at,
    deleteAfter: row.delete_after || null, deletionRequested: Boolean(row.delete_requested_by_user)
  });

  const uploadAttachment = async (uid, token, body) => {
    if (attachLimited(uid)) throw exposed(429, 'Too many attachments. Please wait a few minutes and try again.');
    const state = await supportState(uid, token);
    if (!state.conversation || state.conversation.status === 'resolved') {
      throw exposed(400, 'Send a message first, then attach a file to your open conversation.');
    }
    const raw = String(body.dataBase64 ?? '');
    if (raw.length > Math.ceil(ATTACH_MAX_BYTES * 4 / 3) + 4) throw exposed(413, 'That file is larger than 2 MB.');
    if (!raw || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw)) {
      throw exposed(400, 'The uploaded file could not be read. Please try again.');
    }
    const original = Buffer.from(raw, 'base64');
    if (!original.length) throw exposed(400, 'The file is empty.');
    if (original.length > ATTACH_MAX_BYTES) throw exposed(413, 'That file is larger than 2 MB.');
    const mime = sniffType(original, String(body.mimeType ?? ''));
    if (!mime) throw exposed(400, 'Only PNG, JPEG, or PDF files are accepted, and the file contents must match the type.');
    const buf = sanitizeAttachmentBytes(original, mime);
    if (!buf || !buf.length) throw exposed(400, 'The image file is malformed or could not be safely processed.');
    if (buf.length > ATTACH_MAX_BYTES) throw exposed(413, 'That file is larger than 2 MB.');
    const existing = await rest('support_attachments', `?uploader_id=eq.${uid}&status=eq.active&select=id&limit=20`);
    if (existing.length >= 20) throw exposed(429, 'You have reached your 20 active attachment limit.');
    const fileName = sanitizeFileName(body.fileName);
    const id = crypto.randomUUID();
    const path = `${uid}/${state.conversation.id}/${id}.${ATTACH_TYPES[mime].ext}`;
    await storageRequest('POST', `/object/${ATTACH_BUCKET}/${path}`, { body: buf, contentType: mime, extra: { 'x-upsert': 'false' } });
    try {
      await adminPost('support_attachments', {
        id, conversation_id: state.conversation.id, uploader_id: uid, storage_path: path,
        file_name: fileName, mime_type: mime, size_bytes: buf.length, status: 'active'
      });
    } catch (e) {
      // Delete the object if metadata recording fails; queue it if Storage is temporarily unavailable.
      try {
        await storageRequest('DELETE', `/object/${ATTACH_BUCKET}`, { body: JSON.stringify({ prefixes: [path] }) });
      } catch (cleanupError) {
        if (!isMissingStorageObject(cleanupError)) {
          await adminPost('support_attachment_cleanup_queue', { storage_path: path, uploader_id: uid })
            .catch(queueError => console.error('[attachments] orphan cleanup could not be queued:', queueError.message));
          console.error('[attachments] immediate orphan cleanup failed:', cleanupError.message);
        }
      }
      throw e;
    }
    logEvent(uid, 'attachment_uploaded', { mime_type: mime, size_bytes: buf.length });
    return { attachment: { ...attachmentView({ id, file_name: fileName, mime_type: mime, size_bytes: buf.length, created_at: new Date().toISOString() }) } };
  };

  const listUserAttachments = async uid => {
    // Include the user's active files from all conversations, not only the latest ticket,
    // so an earlier attachment can still be reviewed for an early-deletion request.
    const rows = await rest('support_attachments', `?uploader_id=eq.${uid}&status=eq.active&select=id,file_name,mime_type,size_bytes,created_at,delete_after,delete_requested_by_user&order=created_at.asc&limit=50`);
    return { attachments: rows.map(attachmentView) };
  };

  // Users may ask for early deletion of their own file. The server purge runs every 15 minutes.
  const requestOwnDelete = async (uid, id) => {
    if (!UUID.test(id)) throw exposed(404, 'Attachment not found');
    const rows = await rest('support_attachments', `?id=eq.${id}&uploader_id=eq.${uid}&status=eq.active&select=id,delete_requested_by_user&limit=1`);
    if (!rows.length) throw exposed(404, 'Attachment not found');
    if (rows[0].delete_requested_by_user) return { ok: true, note: 'Deletion is already requested and is awaiting cleanup.' };
    await adminPatch('support_attachments', `?id=eq.${id}`, { delete_after: new Date().toISOString(), delete_requested_by_user: true });
    logEvent(uid, 'attachment_delete_requested', { requested_by_user: true });
    return { ok: true, note: 'Deletion is queued. It should be removed within 15 minutes while the app server is running.' };
  };

  const listConversationAttachments = async convId => {
    const rows = await rest('support_attachments', `?conversation_id=eq.${convId}&status=eq.active&select=id,file_name,mime_type,size_bytes,created_at,delete_after&order=created_at.asc&limit=200`);
    return { attachments: rows.map(attachmentView) };
  };

  // Admin-only: a short-lived signed link. The file itself is never public.
  const adminAttachmentLink = async (adminId, id) => {
    if (!UUID.test(id)) throw exposed(404, 'Attachment not found');
    const rows = await rest('support_attachments', `?id=eq.${id}&status=eq.active&select=storage_path&limit=1`);
    if (!rows.length) throw exposed(404, 'Attachment not found');
    const signed = await storageRequest('POST', `/object/sign/${ATTACH_BUCKET}/${rows[0].storage_path}`, { body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS }) });
    logEvent(adminId, 'attachment_viewed', { attachment_id: id });
    return { url: `${base}/storage/v1${signed.signedURL}`, expiresIn: SIGNED_URL_SECONDS };
  };

  const purgeDueAttachments = async (now = new Date()) => {
    const due = await rest('support_attachments',
      `?status=eq.active&delete_after=lte.${encodeURIComponent(now.toISOString())}&select=id,storage_path,uploader_id&limit=200`);
    const orphaned = await rest('support_attachment_cleanup_queue',
      '?select=storage_path,uploader_id&order=created_at.asc&limit=200');
    let removed = 0;
    for (const row of due) {
      try {
        try {
          await storageRequest('DELETE', `/object/${ATTACH_BUCKET}`, { body: JSON.stringify({ prefixes: [row.storage_path] }) });
        } catch (e) {
          if (!isMissingStorageObject(e)) throw e;
        }
        await adminPatch('support_attachments', `?id=eq.${row.id}`, { status: 'deleted', deleted_at: now.toISOString() });
        logEvent(row.uploader_id, 'attachment_deleted', { automatic: true });
        removed++;
      } catch (e) {
        console.error('[attachments] could not remove one file:', e.message);
      }
    }
    for (const row of orphaned) {
      try {
        try {
          await storageRequest('DELETE', `/object/${ATTACH_BUCKET}`, { body: JSON.stringify({ prefixes: [row.storage_path] }) });
        } catch (e) {
          if (!isMissingStorageObject(e)) throw e;
        }
        await json(`${base}/rest/v1/support_attachment_cleanup_queue?storage_path=eq.${encodeURIComponent(row.storage_path)}`, {
          method: 'DELETE', headers: adminHeaders()
        });
        if (row.uploader_id) logEvent(row.uploader_id, 'attachment_deleted', { automatic: true, orphan_cleanup: true });
        removed++;
      } catch (e) {
        console.error('[attachments] could not clean an orphaned file:', e.message);
      }
    }
    return { due: due.length + orphaned.length, removed };
  };

  const adminRoleOf = async token => {
    const rows = await userRest('support_admin_roles', '?select=role&limit=1', token);
    return rows[0]?.role || null;
  };

  const adminRoutes = async (req, res, url, body, token, uid) => {
    const role = await adminRoleOf(token);
    if (!role) throw exposed(403, 'Administrator access required');
    const path = url.pathname;
    const method = req.method;

    if (method === 'GET' && path === '/api/admin/support/conversations') {
      const status = url.searchParams.get('status');
      const priority = url.searchParams.get('priority');
      let q = '?select=id,user_id,status,priority,assigned_to,user_unread,admin_unread,created_at,updated_at,profiles(username,referral_code)&order=updated_at.desc&limit=200';
      if (status && STATUSES.includes(status)) q += `&status=eq.${status}`;
      if (priority && PRIORITIES.includes(priority)) q += `&priority=eq.${priority}`;
      return response(res, 200, { role, conversations: await userRest('support_conversations', q, token) });
    }

    if (method === 'POST' && path === '/api/admin/support/grant') {
      const email = String(body.email ?? '').slice(0, 254);
      return response(res, 200, await callRpc('support_admin_grant', token, { p_email: email, p_role: String(body.role ?? '') }));
    }
    if (method === 'POST' && path === '/api/admin/support/revoke') {
      const email = String(body.email ?? '').slice(0, 254);
      return response(res, 200, await callRpc('support_admin_revoke', token, { p_email: email }));
    }

    const listM = path.match(/^\/api\/admin\/support\/conversations\/([0-9a-f-]{36})\/attachments$/i);
    if (method === 'GET' && listM && UUID.test(listM[1])) return response(res, 200, await listConversationAttachments(listM[1]));
    const linkM = path.match(/^\/api\/admin\/support\/attachments\/([0-9a-f-]{36})\/link$/i);
    if (method === 'POST' && linkM && UUID.test(linkM[1])) return response(res, 200, await adminAttachmentLink(uid, linkM[1]));
    const m = path.match(/^\/api\/admin\/support\/conversations\/([0-9a-f-]{36})(?:\/(reply|note|assign|priority|status|read))?$/i);
    if (!m || !UUID.test(m[1])) return response(res, 404, { error: 'Not found' });
    const convId = m[1];
    const action = m[2];

    if (method === 'GET' && !action) {
      const [conversation] = await userRest('support_conversations', `?id=eq.${convId}&select=*,profiles(username,referral_code,created_at)`, token);
      if (!conversation) throw exposed(404, 'Conversation not found');
      const messages = await userRest('support_messages', `?conversation_id=eq.${convId}&select=id,sender,kind,author_id,body,created_at&order=created_at.asc&limit=500`, token);
      return response(res, 200, { role, conversation, messages });
    }
    if (method !== 'POST' || !action) return response(res, 404, { error: 'Not found' });

    if (action === 'reply' || action === 'note') {
      const text = String(body.text ?? '');
      if (text.length > 2000) throw exposed(400, 'Reply must be 2000 characters or fewer');
      const fn = action === 'reply' ? 'support_admin_reply' : 'support_admin_note';
      return response(res, 200, await callRpc(fn, token, { p_conversation: convId, p_body: text }));
    }
    if (action === 'assign') {
      return response(res, 200, await callRpc('support_admin_assign', token, { p_conversation: convId, p_agent: body.agent || uid }));
    }
    if (action === 'priority') {
      return response(res, 200, await callRpc('support_admin_set_priority', token, { p_conversation: convId, p_priority: String(body.priority ?? '') }));
    }
    if (action === 'status') {
      const status = String(body.status ?? '');
      // Retention is scheduled atomically by a database trigger in the same transaction as this RPC.
      return response(res, 200, await callRpc('support_admin_set_status', token, { p_conversation: convId, p_status: status }));
    }
    if (action === 'read') {
      await callRpc('support_admin_mark_read', token, { p_conversation: convId });
      return response(res, 200, { ok: true });
    }
    return response(res, 404, { error: 'Not found' });
  };

  const supportRoutes = async (req, res, url, body, token, authUser) => {
    const path = url.pathname;
    const method = req.method;
    const uid = authUser.id;
    if (method === 'POST' && path === '/api/support/attachments') return response(res, 200, await uploadAttachment(uid, token, body));
    if (method === 'GET' && path === '/api/support/attachments') return response(res, 200, await listUserAttachments(uid));
    const delM = path.match(/^\/api\/support\/attachments\/([0-9a-f-]{36})\/delete$/i);
    if (method === 'POST' && delM) return response(res, 200, await requestOwnDelete(uid, delM[1]));
    if (method === 'GET' && path === '/api/support/state') return response(res, 200, await supportState(uid, token));
    if (method === 'POST' && path === '/api/support/message') return response(res, 200, await postSupportMessage(uid, token, body.text));
    if (method === 'POST' && path === '/api/support/human') return response(res, 200, await requestHuman(uid, token));
    if (method === 'POST' && path === '/api/support/read') {
      const st = await supportState(uid, token);
      if (st.conversation) await callRpc('support_mark_read_user', token, { p_conversation: st.conversation.id });
      return response(res, 200, { ok: true });
    }
    if (method === 'GET' && path === '/api/admin/support/me') {
      const role = await adminRoleOf(token);
      if (!role) throw exposed(403, 'Administrator access required');
      return response(res, 200, { role });
    }
    if (path.startsWith('/api/admin/support/')) return adminRoutes(req, res, url, body, token, uid);
    return response(res, 404, { error: 'Not found' });
  };

  const handler = async (req, res, url, body, token) => {
    const route = `${req.method} ${url.pathname}`;
    try {
      if (route === 'POST /api/register') {
        const username = String(body.username || '').trim().toLowerCase();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!/^[a-z0-9_]{3,20}$/.test(username)) return response(res, 400, { error: 'Username: 3-20 letters, numbers or _' });
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(res, 400, { error: 'Enter a valid email' });
        if (password.length < 8 || password.length > 128) return response(res, 400, { error: 'Password needs 8-128 characters' });
        const existing = await rest('profiles', `?username=eq.${encodeURIComponent(username)}&select=id&limit=1`);
        if (existing.length) return response(res, 409, { error: 'Username already taken' });
        const signup = await json(`${base}/auth/v1/signup?redirect_to=${encodeURIComponent(appUrl + '/')}`, {
          method: 'POST', headers: authHeaders(publishableKey),
          body: JSON.stringify({ email, password, data: { username } })
        });
        if (signup.user?.id) {
          try { await rewardsCall('rewards_ensure_player', { p_player_id: signup.user.id, p_username: username }); }
          catch (e) { console.error('[rewards] ensure player deferred:', e.message); }
        }
        if (signup.user?.id && body.referral) {
          const ref = (await rest('profiles', `?referral_code=eq.${encodeURIComponent(String(body.referral).trim())}&select=id&limit=1`))[0];
          if (ref && ref.id !== signup.user.id) {
            await adminPatch('profiles', `?id=eq.${signup.user.id}`, { referred_by: ref.id });
            try { await rewardsCall('rewards_register_referral', { p_referrer: ref.id, p_referred: signup.user.id }); }
            catch (e) { console.error('[rewards] referral registration deferred:', e.message); }
          }
        }
        if (!signup.session?.access_token) return response(res, 201, { pendingVerification: true, message: 'Check your email to confirm your account, then log in.' });
        const u = await userView(signup.user, signup.session.access_token);
        return response(res, 201, { token: signup.session.access_token, user: u, config: CONFIG }, cookieHeaders(signup.session));
      }
      if (route === 'POST /api/login') {
        const name = String(body.username || '').trim().toLowerCase();
        const key = loginKey(req, name);
        if (isLimited(key)) return response(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
        const session = await signIn(name, String(body.password || ''));
        if (!session) {
          recordFail(key);
          return response(res, 401, { error: 'Wrong username or password' });
        }
        clearFails(key);
        logEvent(session.user.id, 'login');
        return response(res, 200, { token: session.access_token, user: await userView(session.user, session.access_token), config: CONFIG }, cookieHeaders(session));
      }
      if (route === 'POST /api/forgot') {
        const email = String(body.email || '').trim().toLowerCase();
        if (email && !mailThrottled('forgot:' + email)) await json(`${base}/auth/v1/recover`, { method: 'POST', headers: authHeaders(publishableKey), body: JSON.stringify({ email, redirect_to: appUrl + '/' }) });
        return response(res, 200, { ok: true });
      }
      if (route === 'POST /api/logout') {
        if (token) { try { await json(`${base}/auth/v1/logout`, { method: 'POST', headers: authHeaders(publishableKey, token) }); } catch {} }
        return response(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
      }
      // The link-based verify endpoint is retired in Supabase mode: Supabase confirms email itself.
      if (route === 'POST /api/verify') {
        return response(res, 410, { error: 'This confirmation link is no longer valid. Log in, or request a new email from the login screen.' });
      }
      // Renew the session from the HttpOnly cookie. Supabase rotates the refresh token on every use.
      if (route === 'POST /api/refresh') {
        const rt = readCookie(req);
        if (!rt) return response(res, 401, { error: 'Session expired. Please log in again.' }, { 'Set-Cookie': clearCookie });
        let session = null;
        try {
          session = await json(`${base}/auth/v1/token?grant_type=refresh_token`, {
            method: 'POST', headers: authHeaders(publishableKey), body: JSON.stringify({ refresh_token: rt })
          });
        } catch { session = null; }
        if (!session?.access_token || !session.user) {
          return response(res, 401, { error: 'Session expired. Please log in again.' }, { 'Set-Cookie': clearCookie });
        }
        return response(res, 200, { token: session.access_token, user: await userView(session.user, session.access_token), config: CONFIG }, cookieHeaders(session));
      }
      const authUser = await userAuth(token);
      if (!authUser) return response(res, 401, { error: 'Please log in' });
      if (route === 'GET /api/me') return response(res, 200, { user: await userView(authUser, token), config: CONFIG });
      if (route === 'GET /api/settings') {
        const rows = await userRest('user_settings', `?user_id=eq.${encodeURIComponent(authUser.id)}&select=flag_code,notify_rewards,notify_support&limit=1`, token);
        const s = rows[0] || {};
        return response(res, 200, { flagCode: s.flag_code || '', notifyRewards: s.notify_rewards ?? true, notifySupport: s.notify_support ?? true });
      }
      if (route === 'POST /api/settings') {
        const flagCode = String(body.flagCode ?? '');
        if (!FLAG_CODES.includes(flagCode)) return response(res, 400, { error: 'Choose a flag from the list, or Initial only.' });
        // RLS lets a user write only their own row. The user id comes from the verified token, never from the browser.
        await json(`${base}/rest/v1/user_settings?on_conflict=user_id`, {
          method: 'POST',
          headers: { ...authHeaders(publishableKey, token), Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: authUser.id, flag_code: flagCode, updated_at: new Date().toISOString() })
        });
        logEvent(authUser.id, 'settings_changed', { field: 'flag_code' });
        return response(res, 200, { flagCode });
      }
      if (route === 'POST /api/reset') {
        const password = String(body.password || '');
        if (password.length < 8 || password.length > 128) return response(res, 400, { error: 'Password needs 8-128 characters' });
        await json(`${base}/auth/v1/user`, { method: 'PUT', headers: authHeaders(publishableKey, token), body: JSON.stringify({ password }) });
        logEvent(authUser.id, 'password_reset');
        return response(res, 200, { ok: true });
      }
      if (route === 'POST /api/resend-verification') {
        if (authUser.email_confirmed_at) return response(res, 200, { ok: true });
        if (mailThrottled('resend:' + authUser.id)) return response(res, 429, { error: 'Please wait a minute before requesting another email.' });
        await json(`${base}/auth/v1/resend`, { method: 'POST', headers: authHeaders(publishableKey), body: JSON.stringify({ type: 'signup', email: authUser.email, options: { emailRedirectTo: appUrl + '/' } }) });
        return response(res, 200, { ok: true });
      }
      if (url.pathname.startsWith('/api/support/') || url.pathname.startsWith('/api/admin/support')) {
        return await supportRoutes(req, res, url, body, token, authUser);
      }
      if (route === 'GET /api/wallet') {
        // Totals and history are computed in Project B from recorded rows only. Nothing is estimated here.
        const s = await rewardsCall('rewards_wallet_summary', { p_player_id: authUser.id });
        const label = { mining: 'Mining Reward', daily: 'Daily Reward', referral: 'Referral Bonus', adjustment: 'Adjustment' };
        const bySource = s.by_kind || {};
        return response(res, 200, {
          available: Number(s.available || 0),
          pending: Number(s.pending || 0),
          totalEarned: Number(s.total_earned || 0),
          bySource: {
            mining: Number(bySource.mining || 0),
            daily: Number(bySource.daily || 0),
            referral: Number(bySource.referral || 0),
            other: Number(bySource.adjustment || 0)
          },
          recent: (s.recent || []).map(r => ({
            reference: 'PXS-' + String(r.id).replace(/-/g, '').slice(0, 8).toUpperCase(),
            type: label[r.kind] || r.kind,
            kind: r.kind,
            amount: Number(r.amount),
            createdAt: Date.parse(r.created_at),
            status: 'Completed'
          })),
          emailVerified: !!authUser.email_confirmed_at,
          launchDate: CONFIG.launchDate
        });
      }
      if (route === 'POST /api/mine') {
        // The browser sends no amount and no player id. Both come from the verified token and the database.
        const verified = !!authUser.email_confirmed_at;
        const p = await profileFor(authUser.id, token);
        await rewardsCall('rewards_ensure_player', { p_player_id: authUser.id, p_username: p?.username || 'member' });
        const active = await rewardsRead('mining_sessions', `?player_id=eq.${authUser.id}&status=eq.active&select=id&limit=1`);
        if (active.length) {
          // One claim per session: the key is the session id, so a repeated request cannot pay twice.
          const claimed = await rewardsCall('rewards_claim_mining', { p_player_id: authUser.id, p_idem: `claim:${active[0].id}`, p_verified: verified });
          return response(res, 200, { user: await userView(authUser, token), collected: Number(claimed.amount || 0) });
        }
        await rewardsCall('rewards_start_mining', { p_player_id: authUser.id, p_idem: `start:${authUser.id}:${Date.now()}` });
        return response(res, 200, { user: await userView(authUser, token), collected: 0 });
      }
      if (route === 'POST /api/daily') {
        const p = await profileFor(authUser.id, token);
        await rewardsCall('rewards_ensure_player', { p_player_id: authUser.id, p_username: p?.username || 'member' });
        const day = new Date().toISOString().slice(0, 10);   // UTC date: one daily key per player per day
        await rewardsCall('rewards_claim_daily', { p_player_id: authUser.id, p_idem: `daily:${authUser.id}:${day}` });
        return response(res, 200, { user: await userView(authUser, token) });
      }
      return response(res, 404, { error: 'Not found' });
    } catch (e) {
      // Only messages written for the browser, or upstream 4xx responses, reach the client.
      // Anything else (network failures, 5xx, bugs) is logged and returned as a generic error.
      if (e.expose || (e.status >= 400 && e.status < 500)) return response(res, e.status || 400, { error: e.message });
      console.error(`[supabase] ${route} failed:`, e.message);
      return response(res, 500, { error: 'Server error' });
    }
  };
  handler.purgeDueAttachments = purgeDueAttachments;
  return handler;
};
module.exports = { createSupabaseApi };
