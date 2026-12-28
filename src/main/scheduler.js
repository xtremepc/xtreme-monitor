// Scheduler dei task periodici. Ogni task ha il suo timer; un run lento non si sovrappone a sé stesso
// (il prossimo giro parte a run finito) e un errore in un task non ferma gli altri.
// A finestra nascosta restano attivi solo i task con hiddenEveryMs, a quell'intervallo.
function createScheduler({ tasks, send, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const state = new Map(); // nome -> { timer, running }
  let started = false;
  let hidden = false;

  const intervalOf = (task) => (hidden ? task.hiddenEveryMs : task.everyMs);

  function schedule(name) {
    const st = state.get(name);
    const task = tasks[name];
    if (!started || !st || st.timer != null || st.running) return;
    const ms = intervalOf(task);
    if (ms == null) return; // nascosto e senza intervallo: in pausa
    st.timer = setTimer(() => { st.timer = null; execute(name); }, ms);
  }

  async function execute(name) {
    const st = state.get(name);
    const task = tasks[name];
    if (!st || !task || st.running) return;
    st.running = true;
    try {
      const data = await task.run({ now: now() });
      if (task.channel && data !== undefined && data !== null) send(task.channel, data);
    } catch {
      // un errore non ferma lo scheduler: il giro successivo riprova
    } finally {
      st.running = false;
      schedule(name);
    }
  }

  function stopTimer(st) {
    if (st.timer != null) { clearTimer(st.timer); st.timer = null; }
  }

  return {
    start() {
      if (started) return;
      started = true;
      for (const name of Object.keys(tasks)) {
        state.set(name, { timer: null, running: false });
        if (intervalOf(tasks[name]) != null) execute(name);
      }
    },
    stop() {
      started = false;
      for (const st of state.values()) stopTimer(st);
      state.clear();
    },
    setHidden(value) {
      const h = Boolean(value);
      if (h === hidden) return;
      hidden = h;
      if (!started) return;
      for (const [name, st] of state) {
        stopTimer(st);
        // Tornati visibili i dati si aggiornano subito; nascosti si aspetta il primo intervallo lento.
        if (!hidden && !st.running) execute(name);
        else schedule(name);
      }
    },
    runNow(name) {
      if (!tasks[name]) return Promise.resolve();
      if (!state.has(name)) state.set(name, { timer: null, running: false });
      return execute(name);
    },
  };
}

module.exports = { createScheduler };
