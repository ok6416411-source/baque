// "My beats": kept in this browser and, when signed in, the same on every device. The latest change of a beat wins.
import { store } from './ui.js';
import { account, pull, push, onRemoteChange } from './account.js';

const KEY = 'baque.library', GONE = 'baque.deleted';
const parse = k => { try { const v = JSON.parse(store.get(k)); return Array.isArray(v) ? v : []; } catch { return []; } };
const newKey = () => crypto.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// entry: { id, q, at, up?, upAt? }  q: the beat as a link, at: last change, up: account that has it, upAt: the version it has
export function createLibrary(onChange) {
  let all = parse(KEY).filter(x => x && typeof x.q === 'string').map(x => /-/.test(x.id) ? x : { ...x, id: newKey() });
  let gone = parse(GONE), timer = 0, running = false, again = false;
  const state = { synced: false };
  const keep = () => { const ok = store.set(KEY, JSON.stringify(all)); store.set(GONE, JSON.stringify(gone)); return ok; };
  const mine = x => !x.up || x.up === account()?.uid;
  keep();

  const soon = (ms = 1200) => { if (account()) { clearTimeout(timer); timer = setTimeout(sync, ms); } };
  async function sync() {
    clearTimeout(timer);
    const uid = account()?.uid;
    if (!uid) return;
    if (running) { again = true; return; }
    running = true;
    const changed = [], still = () => account()?.uid === uid;
    try {
      const there = await pull();
      if (!still()) return;
      for (const [id, d] of Object.entries(there)) {
        const x = all.find(y => y.id === id);
        if (d.gone) { if (x && d.at >= x.at) { all = all.filter(y => y !== x); changed.push(id); } continue; }
        if (typeof d.q !== 'string' || !(d.at > 0) || gone.includes(id)) continue;
        if (!x) { all.push({ id, q: d.q, at: d.at, up: uid }); changed.push(id); }
        else { x.up = uid; if (d.at > x.at) { if (x.q !== d.q) changed.push(id); x.q = d.q; x.at = d.at; } }
      }
      keep();
      for (const id of [...gone]) { if (there[id] && !there[id].gone) await push(id, { gone: true, at: Date.now() }); gone = gone.filter(g => g !== id); }
      // Whatever the account lacks goes up, also if the relays should have lost it.
      for (const x of all.filter(y => mine(y) && !(there[y.id]?.at >= y.at))) {
        const at = x.at;
        await push(x.id, { q: x.q, at });
        if (!still()) return;
        x.up = uid; x.upAt = at;
      }
      for (const x of all) if (x.up === uid && there[x.id]?.at === x.at) x.upAt = x.at;
      state.synced = true;
    } catch (e) { console.warn('sync', e); state.synced = false; }
    finally {
      running = false; keep(); onChange(changed);
      if (again) { again = false; soon(200); }
    }
  }
  onRemoteChange(() => soon(300));
  setInterval(() => { if (!document.hidden) sync(); }, 45000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); else if (all.some(x => mine(x) && x.upAt !== x.at)) sync(); });
  addEventListener('online', () => sync());

  return {
    state, sync,
    list: () => all.filter(mine).sort((a, b) => b.at - a.at),
    get: id => all.find(x => x.id === id && mine(x)),
    // Saves under the given id, or as a new beat. Returns the id, or null when the browser stores nothing.
    // Empties the account: every beat in it is replaced by a deletion mark.
    async wipe() { for (const [id, d] of Object.entries(await pull())) if (!d.gone) await push(id, { gone: true, at: Date.now() }); },
    save(q, id) {
      let x = id && all.find(y => y.id === id);
      if (x && x.q === q) return id;
      if (!x) { x = { id: newKey() }; all.push(x); }
      x.q = q; x.at = Math.max(Date.now(), (x.at || 0) + 1);
      soon();
      return keep() ? x.id : null;
    },
    remove(id) { const x = all.find(y => y.id === id); all = all.filter(y => y !== x); if (x?.up) gone.push(id); keep(); soon(0); },
    // After signing out nothing of the account stays behind; what was not uploaded yet does.
    forget(uid) { all = all.filter(x => x.up !== uid || x.upAt !== x.at); all.forEach(x => { if (x.up === uid) delete x.up; }); gone = []; state.synced = false; keep(); },
  };
}
