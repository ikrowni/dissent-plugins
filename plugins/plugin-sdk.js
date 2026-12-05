// plugin-sdk.js — Dissent Plugin SDK boilerplate (shared by all plugins)
// Usage: import { request, storageGet, storageSet, realtimePublish, getIdentity, esc, genId } from './plugin-sdk.js';

const _pending = {};
let _msgId = 0;
let _identity = null;
let _initContext = null;

// Init context from dissent:init (serverId, channelId, coreUrl, installId, hostHostname…).
// Esc inside a frame never reaches the page around it. Forward it; the host decides (the
// overlay closes; in the app it is ignored). Guarded: plugin unit tests import this in Node.
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.__dissentMadeUp) parent.postMessage({ type: 'dissent:escape' }, '*');
  });
}

// On-screen controls (Android app spec 2026-11-23 §10): the host's pad and controller arrive as
// dissent:key {type: 'down'|'up', key} and become real keydown/keyup on this document, so a keyboard game needs no
// code for them. One SDK per page does it (the first to load owns window.__dissentKeys). getInitContext().hostControls
// is true while the host reads the controller: a game that reads navigator.getGamepads() itself should stop then.
const _KEY_CODES = { ' ': 32, Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Shift: 16, Control: 17, Alt: 18,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
function _codeOf(key) {
  if (key === ' ') return 'Space';
  if (/^[a-z]$/i.test(key)) return 'Key' + key.toUpperCase();
  if (/^[0-9]$/.test(key)) return 'Digit' + key;
  if (key === 'Shift' || key === 'Control' || key === 'Alt') return key + 'Left';
  return key;
}
function _pressKey(type, key) {
  const ev = new KeyboardEvent(type === 'down' ? 'keydown' : 'keyup', { key, code: _codeOf(key), bubbles: true, cancelable: true, composed: true });
  const kc = _KEY_CODES[key] ?? (/^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0);
  try { Object.defineProperty(ev, 'keyCode', { get: () => kc }); Object.defineProperty(ev, 'which', { get: () => kc }); } catch { /* read-only here */ }
  Object.defineProperty(ev, '__dissentMadeUp', { value: true });
  const t = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const go = t.dispatchEvent(ev);
  // A real Enter presses a focused button; a made-up one does nothing by itself.
  if (go && type === 'down' && key === 'Enter' && t !== document.body && (t.tagName === 'BUTTON' || t.getAttribute('role') === 'button')) t.click();
}
if (typeof window !== 'undefined' && !window.__dissentKeys) {
  const me = {};
  window.__dissentKeys = me;
  window.addEventListener('message', (e) => {
    if (window.__dissentKeys !== me || e.source !== window.parent || e.data?.type !== 'dissent:key') return;
    const d = e.data.data;
    if (!d || (d.type !== 'down' && d.type !== 'up') || typeof d.key !== 'string' || !d.key || d.key.length > 20) return;
    _pressKey(d.type, d.key);
  });
}

export function getInitContext() { return _initContext; }

// Interactive capabilities (wallet signatures, native confirms) block on a human
// clicking a host modal — pass a generous timeoutMs (e.g. INTERACTIVE_TIMEOUT_MS).
export const INTERACTIVE_TIMEOUT_MS = 120000;

export function request(action, params = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const id = ++_msgId;
    _pending[id] = { resolve, reject };
    parent.postMessage({ type: 'dissent:request', id, action, params }, '*');
    setTimeout(() => { if (_pending[id]) { delete _pending[id]; reject(new Error('timeout')); } }, timeoutMs);
  });
}

// Like request() but transfers ArrayBuffers (zero-copy for large uploads).
export function requestWithTransfer(action, params, transfers, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const id = ++_msgId;
    _pending[id] = { resolve, reject };
    parent.postMessage({ type: 'dissent:request', id, action, params }, '*', transfers || []);
    setTimeout(() => { if (_pending[id]) { delete _pending[id]; reject(new Error('upload timeout')); } }, timeoutMs);
  });
}

// Call once in the bootstrap. onInit receives the full dissent:init message;
// onEvent receives dissent:event messages.
// Change listeners (caching spec 2026-10-01, piece 1): the host says this plugin's stored data or
// friends:link links changed, so a plugin re-reads instead of polling.
const _changeListeners = {
  'storage:changed': [], 'links:changed': [],
  // Games (spec 2026-10-19 §6.3): host cues to a game frame about its own table.
  'game.lobby': [], 'game.message': [], 'game.rate_limited': [],
  // Spec 2026-10-20-tower-plugin-design §5: the app's sound volume and deafen, for a game to follow.
  'game.sound': [],
  // Android app spec §9: the screen turned on a phone (getInitContext().device is 'phone' on the phone layout).
  'orientation': [],
};
/** Called with { scope, key } when this plugin's stored data changes (any writer, a scope you hold).
 *  Never the value — re-read what you need. Keep a slow safety poll: a server module's writes are not announced. */
export function onStorageChange(fn) { _changeListeners['storage:changed'].push(fn); }
/** Called when this install's friends:link links change (invite, accept, decline, stop, auto-match). Re-list them. */
export function onLinksChange(fn) { _changeListeners['links:changed'].push(fn); }
/** The screen turned (phone): fn('portrait' | 'landscape'). getInitContext().orientation follows it. */
export function onOrientationChange(fn) { _changeListeners['orientation'].push((d) => fn(d?.orientation)); }

export function handleSDKMessage(e, onInit, onEvent) {
  if (e.data?.type === 'dissent:init') {
    if (e.data.user?.id) _identity = e.data.user; // pre-cache identity
    if (e.data.context) _initContext = e.data.context;
    if (onInit) onInit(e.data);
    return;
  }
  if (e.data?.type === 'dissent:response') {
    const p = _pending[e.data.id];
    if (p) { delete _pending[e.data.id]; e.data.ok ? p.resolve(e.data.data) : p.reject(new Error(e.data.error)); }
    return;
  }
  if (e.data?.type === 'dissent:event' && e.data.event === 'orientation' && _initContext) {
    const o = e.data.data?.orientation;
    if (o === 'portrait' || o === 'landscape') _initContext = { ..._initContext, orientation: o };
  }
  if (e.data?.type === 'dissent:event' && _changeListeners[e.data.event]) {
    for (const fn of _changeListeners[e.data.event]) {
      try { fn(e.data.data); } catch { /* one listener must not break dispatch */ }
    }
  }
  if (e.data?.type === 'dissent:event' && onEvent) onEvent(e.data);
}

// ── Games (spec 2026-10-19 §6.3) ─────────────────────────────────────────────────────────────────
// Only in a game frame opened at a table (init context contextType 'games', with lobbyId and
// placement 'fullscreen' | 'panel' | 'chat' | 'over_chat'); gameLobbies() also works in the same plugin's sidebar.
// No permission to ask for: it is what every member already sees in the games room.

/** The table: seats, members with names, host, your seat ({ user_id, role, seat } or null), settings. */
export function gameLobby() { return request('games.lobby', {}); }
/** The table changed — re-read it with gameLobby(). `{ closed: true, reason }` when it closed. Returns an unsubscribe. */
export function onGameLobby(fn) { return _addListener('game.lobby', fn); }
/** To everyone else at the table, through the node: at most 1 KB of JSON, 20 a second. Watchers can't send.
 *  Send whole state, not changes: a missed message is not resent. */
export function gameSend(data) { return request('games.send', { data }); }
/** Another player's message, fn(from, data). Never your own. Returns an unsubscribe. */
export function onGameMessage(fn) { return _addListener('game.message', (m) => fn(m.from, m.data)); }
/** Your messages are being dropped for going over 20 a second. */
export function onGameRateLimited(fn) { return _addListener('game.rate_limited', () => fn()); }
/** Host only, before Start: the game's own settings (≤ 4 KB JSON object). */
export function gameSetSettings(settings) { return request('games.setSettings', { settings }); }
/** Host only, after Start: ends the game; the summary (plain text) shows in the room for a while. */
export function gameFinish(summary) { return request('games.finish', summary ? { summary } : {}); }
/** This game's open tables on this server (also from the sidebar). */
export function gameLobbies() { return request('games.lobbies', {}); }

// ── Rounds (spec 2026-10-20-tower-plugin-design §2–5) — for a game whose manifest declares `rounds` ────────
// gameLobby() also carries { seed, round, started_at, result }: build the round's world from seed, count its clock
// from started_at. Older apps answer these calls with an error — carry on without them.

/** Once per round: { round, places: [{ user_id, place, score?, label? }] } — every seated player, ranked, ties
 *  sharing a place (1, 1, 3). Score: higher is better (report a time negative); label is how people see it.
 *  🔴 Rank from what every player SHARED (each one's own finish), never from local timing: copies that order by
 *  what each saw disagree on a close finish, and a round whose reports disagree has no result. */
export function gameReport(report) { return request('games.report', report); }
/** Play again: host only, on an open table. */
export function gameStart() { return request('games.start', {}); }
/** Give up your seat and go back to the games room — the Leave of a game that draws its own menu. */
export function gameLeave() { return request('games.leave', {}); }
/** { volume: 0..1, deafened }: the app's sound volume and the user's deafen. Follow both. */
export function gameSound() { return request('games.sound', {}); }
/** The volume or deafen changed: fn({ volume, deafened }). Returns an unsubscribe. */
export function onGameSound(fn) { return _addListener('game.sound', fn); }
/** This game's leaderboard on this server (spec 2026-10-20-tower-plugin-design §6b): { board, period, boards,
 *  wins: [...], best: [...] }, the top 10 by wins and by best, each with your own row wherever it falls.
 *  opts: { board?, period?: 'all' | 'week' }; no board = the board of your table. Rejects with leaderboards_off. */
export function gameLeaderboard(opts = {}) { return request('games.leaderboard', opts); }

function _addListener(event, fn) {
  _changeListeners[event].push(fn);
  return () => { _changeListeners[event] = _changeListeners[event].filter((f) => f !== fn); };
}

export async function storageGet(key, scope = 'server') {
  try { const r = await request('storage:get', { key, scope }); return r?.value ?? null; } catch { return null; }
}
export async function storageSet(key, value, scope = 'server') {
  try { return await request('storage:set', { key, value, scope }); } catch { return null; }
}
/** Delete one stored value. Used when the thing that owned it is gone
 *  (e.g. a deleted campaign) so the plugin's storage does not leak keys. */
export async function storageDelete(key, scope = 'server') {
  return request('storage:delete', { key, scope });
}

/** Release every uploaded file attached to a context key, so the node can
 *  reclaim them. Pair this with the attachContext passed at upload time. */
export async function releaseFileContext(context) {
  return request('files:releaseContext', { context });
}

export async function storageGetUser(key) { return storageGet(key, 'user'); }
export async function storageSetUser(key, value) { return storageSet(key, value, 'user'); }

// ── Append-only attested log ──────────────────────────────────────────────────
//
// The one place a plugin can record WHO did something and have it believed. The node
// stamps `author_id` from the authenticated session; a plugin cannot set it, forge it, or
// pass one in. Everything else a plugin writes — storage:server, realtime:publish — is
// anonymous and any member can overwrite it.
//
// ⚠️ This is not message access. The log holds only what plugins appended to this channel;
// it never exposes conversation.
//
// ⚠️ Append-only on purpose. There is no edit and no delete, because a rewritable history
// would let whoever forged an entry rewrite the evidence too.

/** Append one entry. Returns { id, author_id, created_at }.
 *
 *  ⚠️ THROWS on failure, deliberately. An earlier version caught and returned null, which
 *  turned every refusal — missing consent, plugin not bound to the channel, log full — into
 *  a UI that simply did nothing. A write path that hides why it failed is worse than one
 *  that fails loudly: the caller cannot tell success from silence. */
export async function logAppend(data) {
  return request('log:append', { data });
}

/** Read entries after `after` (0 = from the beginning). Returns an array, newest last.
 *  Entries look like { id, author_id, data, created_at }. `author_id` is null when the
 *  author has since been erased — the entry survives, unattributed. */
/** ⚠️ THROWS on failure rather than returning []. An empty log and an unreadable one mean
 *  very different things — the first says "no tournament yet", the second says "we could not
 *  tell". Collapsing them into [] renders a confident empty state over an error. */
export async function logRead(after = 0, limit) {
  const r = await request('log:read', { after, ...(limit ? { limit } : {}) });
  return r?.entries ?? [];
}

/** Read the whole log, paging until exhausted. Convenience for plugins that replay history
 *  on load. Stops at `maxPages` so a corrupt cursor cannot spin forever. */
export async function logReadAll(maxPages = 50) {
  const out = [];
  let after = 0;
  for (let i = 0; i < maxPages; i++) {
    const page = await logRead(after, 1000);
    if (!page.length) break;
    out.push(...page);
    after = page[page.length - 1].id;
    if (page.length < 1000) break;
  }
  return out;
}

// Debounced write — coalesces rapid successive writes to the same key into one.
// Use for high-frequency writes (token moves, drag updates) to stay under rate limits.
const _debounceTimers = {};
export function debounceStorageSet(key, value, scope = 'server', delayMs = 350) {
  if (_debounceTimers[key]) clearTimeout(_debounceTimers[key]);
  _debounceTimers[key] = setTimeout(() => {
    delete _debounceTimers[key];
    request('storage:set', { key, value, scope }).catch(() => {});
  }, delayMs);
}

// Two-argument form: realtimePublish(eventName, dataObject)
/**
 * Call this plugin's own server-side module.
 *
 * ⚠️ DO NOT PUT AN IDENTITY IN THE PAYLOAD. The node tells the module who is
 * calling, from the verified session; anything you send here is just page data
 * and a module that trusted it would let any member of the server act as any
 * other.
 *
 * Returns the module's `data` envelope, or throws with its error message.
 */
export async function invokeModule(payload, timeoutMs = 15000) {
  const res = await request('module:invoke', { payload }, timeoutMs);
  // The node wraps the module's own {ok, data|error} envelope in its transport
  // envelope, so a refusal arrives as a SUCCESSFUL call carrying ok:false.
  // Unwrapping it here means callers write one error path, not two.
  // 🔴 `'data' in x`, NEVER `x?.data ?? x`. `??` cannot tell "there is no data
  // key" from "the data key holds null", so an op answering "there is nothing
  // here" used to fall back to THE ENVELOPE ITSELF and reach the caller as a
  // truthy {ok:true, data:null}. On 2026-08-31 nfl-hub's getPlayoffs returned
  // null for a league with no bracket, league-matchup.js branched on it being
  // truthy, and a league in week 1 rendered an empty postseason pane over its
  // regular season — hiding the "Generate schedule" button a freshly drafted
  // league needs. A null answer must arrive as null.
  // ⚠️ CHECKED ON THE ENVELOPE, BEFORE THE UNWRAP, and again after. Reading the
  // refusal only after unwrapping loses it whenever a module answers
  // {ok:false, error, data:null} — the unwrap yields null, null is falsy, and the
  // error vanishes into a successful-looking null. The old `??` masked that by
  // never unwrapping a null; `'data' in` does unwrap it, so the check has to move
  // up to keep the refusal path exactly as reachable as it was.
  if (res && typeof res === 'object' && res.ok === false) {
    throw new Error(res.error || 'module refused the request');
  }
  const inner = res && typeof res === 'object' && 'data' in res ? res.data : res;
  // ⚠️ Pre-existing and deliberately unchanged: this cannot tell a refusal from
  // a legitimate payload that merely carries its own ok:false field, because by
  // here both look identical. Ops whose data has an `ok` key should not use
  // false for it. Tracked in plugin-sdk.test.js.
  if (inner && inner.ok === false) throw new Error(inner.error || 'module refused the request');
  return inner && typeof inner === 'object' && 'data' in inner ? inner.data : inner;
}

export async function realtimePublish(eventName, data) {
  try { return await request('realtime:publish', { event: eventName, data }); } catch { return null; }
}

export async function getIdentity() {
  if (_identity) return _identity;
  try { const r = await request('identity:get', {}); _identity = r; return r; } catch { return null; }
}

/** Route a remote image through the node proxy. Required inside the plugin frame:
 *  the CSP blocks third-party image hosts, and a direct load would leak the
 *  viewer's IP to that host. Relative/local URLs pass through untouched.
 *  Mirrors Dissent.imageUrl() in the built SDK -- keep the two in step. */
export function imageUrl(remoteUrl) {
  if (!/^https?:\/\//i.test(remoteUrl)) return remoteUrl;
  const base = _initContext?.coreUrl ?? '';
  const inst = _initContext?.installId ?? '';
  return `${base}/api/v1/plugins/image?url=${encodeURIComponent(remoteUrl)}&plugin_install_id=${inst}`;
}

export function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
export function fmtDate(iso) { return iso ? new Date(iso).toLocaleDateString() : 'never'; }
export function genId() {
  return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}

export async function realtimePublishCompanion(registryId, eventName, data) {
  try { return await request('realtime:publish-companion', { registryId, event: eventName, data }); } catch { return null; }
}

// Relay an event to a sibling plugin in the same channel via the parent React frame,
// bypassing the server. Instant delivery with no rate-limit exposure.
export async function localPublish(registryId, eventName, data) {
  try { return await request('localRelay:publish', { registryId, event: eventName, data }); } catch { return null; }
}

/**
 * Opens an embedded media player overlay in the host frame, bypassing sandbox
 * restrictions. The overlay renders above the plugin with a visible source-domain
 * header and a dismiss button. Requires the 'media:embed' permission.
 *
 * url   — full https:// URL to embed (build it yourself; use getInitContext().hostHostname
 *         for embeds that need a parent= hostname, e.g. Twitch)
 * title — optional label shown in the overlay header (defaults to the URL's hostname)
 */
export async function mediaEmbed(url, title) {
  try { return await request('media.embed', { url, title }); } catch { return null; }
}

/** Adjust the local playback volume of a voice participant. Requires 'voice' permission. */
export async function voiceSetGain(userId, gain) {
  return request('voice.setGain', { userId, gain });
}

/**
 * Live match data from a game running on the user's own machine. Requires
 * 'game:telemetry'. Broadcasting is DESKTOP-ONLY — status() reports `desktop: false`
 * on web and Android instead of throwing, so render a "needs the desktop app" state
 * rather than a dead button. Watching works everywhere: once bound, the desktop app
 * forwards events to the channel even while your frame is closed.
 *
 * status(game) → { desktop, supported, running, streaming, bound, channelId }
 */
export async function gameTelemetryStatus(game) {
  return request('game.telemetry.status', { game });
}
export async function gameTelemetryBind(game, channelId) {
  return request('game.telemetry.bind', { game, channelId });
}
export async function gameTelemetryUnbind(game) {
  return request('game.telemetry.unbind', { game });
}

/**
 * A game Dissent does not read itself, added by THIS plugin's manifest `game_adapter` (row 18).
 * Dissent's desktop app does the reading; your frame only parses. A live adapter's frames arrive
 * as the plugin event 'game:raw' with data { game, raw } and the message's sender_id — raw is the text the game sent.
 *
 * gameAdapterStatus()  → { game, kind, format, live, consented, paused, desktop, readable }
 * gameAdapterConsent() → draws Dissent's per-game card; same shape back
 */
export async function gameAdapterStatus() {
  return request('game.adapter.status', {});
}
export async function gameAdapterConsent() {
  return request('game.adapter.consent', {});
}
export async function gameAdapterWithdraw() {
  return request('game.adapter.withdraw', {});
}
/** Live kinds, desktop app: send this member's game to a channel (default this one) until gameAdapterStop(). */
export async function gameAdapterStart(channelId) {
  return request('game.adapter.start', channelId ? { channelId } : {});
}
export async function gameAdapterStop() {
  return request('game.adapter.stop', {});
}
/** files: { files: [{ name, modified_ms, size, text, skipped }] }, newest first, on this computer only. */
export async function gameAdapterRead() {
  return request('game.adapter.read', {});
}
/** gsi: Dissent asks the member in its own window, then adds its settings file to the game. */
export async function gameAdapterSetup() {
  return request('game.adapter.setup', {});
}

// `identityExportToken` and `companionInstall` were removed 2026-08-15 along with the
// identity:native permission and POST /auth/companion-token. The host no longer
// implements either action, so calling one now fails with "unknown action". Plugins
// wanting live game state use the gameTelemetry helpers above: the desktop app owns
// the socket and forwards match data only, never a credential.

/** Device-local KV (never leaves this browser). Requires 'storage:local' permission. */
export async function storageLocalGet(key) {
  try { const r = await request('storage:localGet', { key }); return r?.value ?? null; } catch { return null; }
}
export async function storageLocalSet(key, value) {
  return request('storage:localSet', { key, value });
}
export async function storageLocalDelete(key) {
  return request('storage:localDelete', { key });
}

/** net:direct — HTTPS from the user's computer to approved domains. Desktop only.
 *  Answers { status, body, content_type, etag, truncated }; rejects with a "net:direct: …" reason. */
export async function netFetch(url, { method = 'GET', body, headers } = {}) {
  return request('net.fetch', { url, method, body, headers }, 20000);
}

/** friends:link — this same plugin on your Dissent friends' accounts. Personal installs only.
 *  An invite's payload (a JSON object, at most 4 KB) reaches the friend only after they accept. */
export async function friendsList() { return request('friends.list', {}); }
export async function friendLinks() { return request('links.list', {}); }
export async function inviteFriend(friend, payload = {}) { return request('links.invite', { friend, payload }); }
export async function respondToInvite(id, accept) { return request('links.respond', { id, accept: accept === true }); }
export async function removeFriendLink(id) { return request('links.remove', { id }); }
/** Friends in the same game as you (run in progress, or a finished run by id), matched by the desktop app from
 *  this computer's save and their verified Steam accounts; linked automatically. Needs game:saves. No Steam ids. */
export async function matchFriends(game, run) { return request('friends.match', { game, ...(run ? { run } : {}) }); }
export async function setAutoFriendLinks(enabled) { return request('friends.setAuto', { enabled: enabled === true }); }

/**
 * Hand the person a file to keep (files:saveToDevice). Dissent asks in its own dialog every time; resolves
 * { saved, name } on Save, rejects with 'cancelled' on Cancel. At most 50 MB. Older hosts reject (unknown action).
 */
export function saveToDevice(data, name, mime = 'application/octet-stream') {
  return requestWithTransfer('files:saveToDevice', { data, name, mime }, [], 120000);
}

/**
 * Sparks ✦ — this server's play currency. sparksBalance/sparksRules need sparks:read. sparksCharge/sparksStake need
 * sparks:charge and ALWAYS show Dissent's own confirm first; they reject with 'declined' when the member says no and
 * 'busy' while a confirm is already open. A charge resolves a receipt — the plugin's server module must check it
 * (server-sdk sparks.receipt) before delivering anything. A page can never award Sparks; only a server module can.
 */
export async function sparksBalance() { return request('sparks.balance', {}); }
export async function sparksRules() { return request('sparks.rules', {}); }
export function sparksCharge({ amount, reason, key }) {
  return request('sparks.charge', { amount, reason, key }, INTERACTIVE_TIMEOUT_MS);
}
export function sparksStake({ betId, answer, amount, key, reason }) {
  return request('sparks.stake', { betId, answer, amount, key, reason }, INTERACTIVE_TIMEOUT_MS);
}

/** May this plugin send ME notices and reminders? Dissent's card asks once; { allowed }. Needs members:notify (optional). Your server part sends them. */
export async function notifyAsk() {
  try { return await request('notify.ask', {}, INTERACTIVE_TIMEOUT_MS); } catch { return { allowed: false }; }
}

/** This server's tournaments (needs tournaments:read, quiet). view: list | bracket | live | stats | record; id: tournament or member. */
export async function tournamentsRead(view, id) {
  return request('tournaments.read', id ? { view, id } : { view });
}

export async function storageGetCompanion(registryId, key, scope = 'server') {
  try { const r = await request('storage:get-companion', { registryId, key, scope }); return r?.value ?? null; } catch { return null; }
}
export async function storageSetCompanion(registryId, key, scope, value) {
  try { return await request('storage:set-companion', { registryId, key, scope: scope || 'server', value }); } catch { return null; }
}


