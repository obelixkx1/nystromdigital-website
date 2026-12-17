// Worker for the recorder: keeps in touch with the small Windows helper "Recorder controls"
// (the Pause/Stop bar that is on the screen but never in the video). It runs in a worker so it
// keeps working while the recorder tab is in the background. The helper answers on this computer only.
const URL_ = "http://127.0.0.1:47821/sync";
let state = { recording: false, paused: false, elapsed: 0, cam: false };
onmessage = (e) => { state = e.data; };
(async () => {
  for (;;) {
    try {
      const r = await fetch(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(state) });
      const j = await r.json();
      postMessage({ ok: true, version: j.version, commands: j.commands || [] });
    } catch (e) {
      postMessage({ ok: false });
      await new Promise((r) => setTimeout(r, state.recording ? 1500 : 6000));
    }
  }
})();
