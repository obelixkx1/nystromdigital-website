// Worker for the recorder: puts the camera, as a round bubble, into the corner of the screen video.
// Used when a window or a tab is shared, where the floating panel itself is not part of the picture.
// It gets the screen frames and the camera frames as streams and writes the combined frames out.
let canvas = null, ctx = null, screenFrame = null, camFrame = null, camOn = true, corner = "bl", writer = null, lastEmit = 0, closed = false;

async function pump(readable, take) {
  const r = readable.getReader();
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done || closed) { if (value) value.close(); break; }
      take(value);
    }
  } catch (e) { /* the track ended */ }
}
function emit() {
  if (!screenFrame || closed || !writer) return;
  const now = performance.now();
  if (now - lastEmit < 28) return;               // about 30 pictures a second at most
  if (writer.desiredSize !== null && writer.desiredSize <= 0) return; // the recorder is busy: skip this one
  lastEmit = now;
  let w = screenFrame.displayWidth, h = screenFrame.displayHeight;
  const s = Math.min(1, 1920 / w); w = Math.round(w * s / 2) * 2; h = Math.round(h * s / 2) * 2;
  if (!canvas || canvas.width !== w || canvas.height !== h) { canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext("2d", { alpha: false }); }
  ctx.drawImage(screenFrame, 0, 0, w, h);
  if (camOn && camFrame) {
    const d = Math.round(Math.min(w, h) * 0.24), m = Math.round(Math.min(w, h) * 0.03), x = corner[1] === "l" ? m : w - d - m, y = corner[0] === "b" ? h - d - m : m;
    const cw = camFrame.displayWidth, ch = camFrame.displayHeight, k = Math.max(d / cw, d / ch), dw = cw * k, dh = ch * k;
    ctx.save();
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
    ctx.translate(x + d, y); ctx.scale(-1, 1);   // mirrored, like the preview
    ctx.drawImage(camFrame, (d - dw) / 2, (d - dh) / 2, dw, dh);
    ctx.restore();
    ctx.lineWidth = Math.max(2, d * 0.02); ctx.strokeStyle = "#ffffff";
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.stroke();
  }
  const out = new VideoFrame(canvas, { timestamp: Math.round(now * 1000) });
  writer.write(out).catch(() => { try { out.close(); } catch (e) {} });
}
onmessage = (e) => {
  const m = e.data;
  if (m.type === "start") {
    writer = m.out.getWriter();
    pump(m.screen, (f) => { if (screenFrame) screenFrame.close(); screenFrame = f; emit(); });
    // The screen only sends a picture when something changes, so the camera also drives the output.
    if (m.cam) pump(m.cam, (f) => { if (camFrame) camFrame.close(); camFrame = f; emit(); });
  } else if (m.type === "cam") { camOn = !!m.on; emit(); }
  else if (m.type === "corner") { if (["bl", "br", "tl", "tr"].includes(m.corner)) corner = m.corner; emit(); }
  else if (m.type === "stop") {
    closed = true;
    try { if (screenFrame) screenFrame.close(); if (camFrame) camFrame.close(); } catch (e2) {}
    screenFrame = camFrame = null;
    try { writer && writer.close(); } catch (e3) {}
  }
};
