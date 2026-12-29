// Login with a name and a password, without a server of our own. Both together yield the account's keys, on the device.
// Beats are encrypted here and kept on several independent public Nostr relays, which only ever see scrambled text.
// Consequence: nobody can reset a password, and a wrong one simply leads to an account that does not exist.
import { store } from './ui.js';
import { embedded } from './export.js';

const RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://offchain.pub', 'wss://nostr.bitcoiner.social', 'wss://relay.nostr.net'];
const KEY = 'baque.account', KIND = 30078, ROUNDS = 600000, WAIT = 7000, PROFILE = 'account';
export const hasLogin = !embedded && !!globalThis.crypto?.subtle && !!globalThis.WebSocket;

const enc = new TextEncoder(), hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join(''), unhex = s => Uint8Array.from(s.match(/../g), x => parseInt(x, 16));
const b64 = b => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); }, unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const fail = code => Object.assign(Error(code), { code });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let me = null, aes = null, live = () => {};
try { const m = hasLogin && JSON.parse(store.get(KEY)); if (m?.uid && m.sk && m.ak) me = m; } catch { /* damaged */ }
export const account = () => me;  // { uid, name, sk, ak }
export const onRemoteChange = fn => { live = fn; };

async function keysFor(name, password) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const salt = enc.encode('baque/1/' + name.trim().normalize('NFKC').toLowerCase());
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, 512));
  const { schnorr } = await import('../vendor/schnorr.js'), sk = bits.slice(0, 32);
  return { uid: hex(schnorr.getPublicKey(sk)), name: name.trim(), sk: hex(sk), ak: hex(bits.slice(32)) };
}
const cipher = async () => aes ||= await crypto.subtle.importKey('raw', unhex(me.ak), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(d, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(d) }, await cipher(), enc.encode(JSON.stringify(value))));
  return `${b64(iv)}.${b64(box)}`;
}
async function open(d, text) {
  const [iv, box] = text.split('.').map(unb64);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(d) }, await cipher(), box)));
}

// ---- relays ----

let links = [], events = new Map(), values = new Map();  // d → newest event; d → its decrypted value
const dOf = e => e.tags.find(t => t[0] === 'd')?.[1];
function take(e) {
  const d = dOf(e), old = events.get(d);
  if (!d || e.pubkey !== me?.uid || e.kind !== KIND || old && (old.created_at > e.created_at || old.id === e.id)) return false;
  events.set(d, e); values.delete(d);
  return true;
}
function connect(url) {
  const link = { url, has: new Set(), acks: new Map(), up: false }, uid = me.uid;
  link.ready = new Promise(done => {
    let ws, n = 0, oldest = Infinity, batch = 0;
    const end = ok => { link.up = ok; done(ok); };
    try { ws = link.ws = new WebSocket(url); } catch { return end(false); }
    const ask = until => { batch = 0; ws.send(JSON.stringify(['REQ', 'b' + n++, { kinds: [KIND], authors: [uid], limit: 500, ...(until && { until }) }])); };
    setTimeout(() => { if (!link.up) { end(false); ws.close(); } }, WAIT);
    ws.onopen = () => ask();
    ws.onerror = ws.onclose = () => { link.dead = true; end(false); };
    ws.onmessage = m => {
      let p; try { p = JSON.parse(m.data); } catch { return; }
      if (me?.uid !== uid) return ws.close();
      if (p[0] === 'EVENT' && p[2]?.tags) { link.has.add(p[2].id); batch++; oldest = Math.min(oldest, p[2].created_at); if (take(p[2]) && link.up) live(); }
      else if (p[0] === 'EOSE') { if (!link.up && batch >= 100 && n < 20) ask(oldest - 1); else end(true); }
      else if (p[0] === 'OK') link.acks.get(p[1])?.(p[2]);
      else if (p[0] === 'CLOSED' && !link.up) { ws.close(); }
    };
  });
  return link;
}
// Makes sure the relays are connected and read. Returns how many answered.
async function reach() {
  links = RELAYS.map((url, i) => { const l = links[i]; return l && !l.dead && l.ws?.readyState <= 1 ? l : connect(url); });
  return (await Promise.all(links.map(l => l.ready))).filter(Boolean).length;
}
function send(link, e) {
  return new Promise(done => {
    const end = ok => { link.acks.delete(e.id); if (ok) link.has.add(e.id); done(!!ok); };
    link.acks.set(e.id, end); setTimeout(() => end(false), WAIT);
    try { link.ws.send(JSON.stringify(['EVENT', e])); } catch { end(false); }
  });
}
let healing = false;
async function heal() {  // relays that lost or never got something receive it again from the others
  if (healing) return; healing = true;
  for (const l of links.filter(x => x.up)) { let n = 0; for (const e of events.values()) if (!l.has.has(e.id) && n++ < 25 && l.ws.readyState === 1) { l.has.add(e.id); await send(l, e); await sleep(120); } }
  healing = false;
}

// Everything in the account: { id: { q, at } } or { id: { gone: true, at } } for deleted beats.
export async function pull() {
  if (!me) throw fail('SIGNED_OUT');
  const uid = me.uid;
  if (!await reach()) throw fail('OFFLINE');
  for (const [d, e] of events) if (!values.has(d)) { try { values.set(d, await open(d, e.content)); } catch { values.set(d, null); } if (me?.uid !== uid) throw fail('SIGNED_OUT'); }
  heal();
  return Object.fromEntries([...values].filter(([d, v]) => d !== PROFILE && v));
}
// Resolves once at least one relay has confirmed it.
export async function push(d, value) {
  if (!me) throw fail('SIGNED_OUT');
  if (!await reach()) throw fail('OFFLINE');
  const { schnorr } = await import('../vendor/schnorr.js');
  const e = { pubkey: me.uid, created_at: Math.max(Math.floor(Date.now() / 1000), (events.get(d)?.created_at || 0) + 1), kind: KIND, tags: [['d', d]], content: await seal(d, value) };
  const id = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))));
  e.id = hex(id); e.sig = hex(schnorr.sign(id, unhex(me.sk)));
  const all = links.filter(l => l.up).map(l => send(l, e));
  if (!await Promise.any(all.map(p => p.then(ok => ok || Promise.reject()))).catch(() => false)) throw fail('REFUSED');
  events.set(d, e); values.set(d, value);
  return Promise.race([Promise.all(all), sleep(1500)]);  // give the others a moment too
}

function leave() { links.forEach(l => { l.dead = true; try { l.ws.close(); } catch { /* closed */ } }); links = []; events = new Map(); values = new Map(); me = null; aes = null; }
export function signOut() { leave(); store.set(KEY, 'null'); }

export async function signIn(name, password, create) {
  const keys = await keysFor(name, password);
  leave(); me = keys;
  try {
    const n = await reach();
    if (!events.size && n < 2) throw fail('OFFLINE');  // too few answers to say that it does not exist
    if (create && !events.size) await push(PROFILE, { made: Date.now() });
    else if (!events.size) throw fail('UNKNOWN');
    store.set(KEY, JSON.stringify(me));
  } catch (e) { leave(); throw e; }
}
