/* Storage. Two back ends with the same methods:
   - Vercel: /api/data (see api/data.js), shared by everyone.
   - Local: the browser's localStorage, when there's no /api/data (opened from a file or a plain static server).
     Handy for trying things out: nothing touches the live data.

   load()                          -> { season:{rev,data}, coaches:{rev,data}, modules:{rev,data}, avail:{"date|id":answer}, plans:{date:{rev,data}} }
   setAvail(date, coachId, value)  value: 'yes' | 'maybe' | 'no' | null
   saveDoc(name, rev, data)        -> new rev; throws an Error with .conflict = true if someone saved first
   savePlan(date, rev, plan)       -> new rev; plan null deletes; same conflict rule */
window.Store = (function () {
  const conflict = msg => Object.assign(new Error(msg || 'Changed by someone else'), { conflict: true });

  function remote() {
    const LAST = 'gu-coaches-last';
    const post = async body => {
      const r = await fetch('/api/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 409) throw conflict(j.error);
      if (!r.ok) throw new Error(j.error || 'Save failed (' + r.status + ')');
      return j;
    };
    return {
      mode: 'shared',
      // keeps the last copy on the phone, so the plan still opens pitchside with no signal
      load: async () => {
        let r;
        try { r = await fetch('/api/data', { cache: 'no-store' }); }
        catch (e) {
          const last = JSON.parse(localStorage.getItem(LAST) || 'null');
          if (last) return Object.assign(last, { offline: true });
          throw new Error('No connection, and nothing saved on this phone yet.');
        }
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Could not load (' + r.status + ')');
        try { localStorage.setItem(LAST, JSON.stringify(j)); } catch (e) {}
        return j;
      },
      setAvail: (date, coachId, value) => post({ action: 'avail', date, coachId, value }),
      saveDoc: async (name, rev, data) => (await post({ action: 'doc', name, rev, data })).rev,
      savePlan: async (date, rev, plan) => (await post({ action: 'plan', date, rev, plan })).rev
    };
  }

  function local() {
    const LS = 'gu-coaches-local';
    const empty = () => ({ season: { rev: 0, data: null }, coaches: { rev: 0, data: null }, modules: { rev: 0, data: null }, avail: {}, plans: {} });
    const get = () => { try { return JSON.parse(localStorage.getItem(LS)) || empty(); } catch (e) { return empty(); } };
    const put = d => localStorage.setItem(LS, JSON.stringify(d));
    return {
      mode: 'local',
      load: async () => get(),
      setAvail: async (date, coachId, value) => {
        const d = get(), k = date + '|' + coachId;
        if (value == null) delete d.avail[k]; else d.avail[k] = value;
        put(d);
      },
      saveDoc: async (name, rev, data) => {
        const d = get();
        if (d[name].rev !== rev) throw conflict();
        d[name] = { rev: rev + 1, data }; put(d); return rev + 1;
      },
      savePlan: async (date, rev, plan) => {
        const d = get(), cur = d.plans[date] || { rev: 0 };
        if (cur.rev !== rev) throw conflict();
        d.plans[date] = { rev: rev + 1, data: plan }; put(d); return rev + 1;
      }
    };
  }

  // Use the API if it answers as JSON; otherwise fall back to this browser.
  async function pick() {
    try {
      const r = await fetch('/api/data', { cache: 'no-store' });
      if ((r.headers.get('content-type') || '').includes('json')) return remote();
    } catch (e) {
      if (localStorage.getItem('gu-coaches-last')) return remote();   // the shared app, opened with no signal
    }
    return local();
  }
  return { pick };
})();
