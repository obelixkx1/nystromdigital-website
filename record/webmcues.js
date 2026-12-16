// Screen recordings have a keyframe only every couple of seconds, but the seek index written by the duration fix points at every
// cluster. Seeking to a cluster that does not start on a keyframe breaks playback, so this blanks those index entries in place.
window.pruneWebmCues = async function (blob) {
  const rd = async (o, n) => new Uint8Array(await blob.slice(o, Math.min(blob.size, o + n)).arrayBuffer());
  const el = (b, p) => { // element header at p: id, content size, header length
    if (p >= b.length) return null;
    let l = 1, m = 0x80; while (l <= 4 && !(b[p] & m)) { l++; m >>= 1; } if (l > 4 || p + l >= b.length) return null;
    let id = 0; for (let i = 0; i < l; i++) id = id * 256 + b[p + i];
    let q = p + l, sl = 1, sm = 0x80; while (sl <= 8 && !(b[q] & sm)) { sl++; sm >>= 1; } if (sl > 8 || q + sl > b.length) return null;
    let size = b[q] & (sm - 1), unknown = size === sm - 1; for (let i = 1; i < sl; i++) { size = size * 256 + b[q + i]; if (b[q + i] !== 0xff) unknown = false; }
    return { id, size: unknown ? -1 : size, head: l + sl };
  };
  const uint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
  let b = await rd(0, 64); const eh = el(b, 0); if (!eh || eh.id !== 0x1a45dfa3) return blob;
  const sg = el(b, eh.head + eh.size); if (!sg || sg.id !== 0x18538067) return blob;
  const segStart = eh.head + eh.size + sg.head;
  let pos = segStart, video = null, cuesAt = -1, cues = null;
  for (let guard = 0; pos < blob.size && guard < 200000; guard++) {
    b = await rd(pos, 16); const e = el(b, 0); if (!e || e.size < 0) break;
    if (e.id === 0x1654ae6b) { // Tracks
      const t = await rd(pos + e.head, e.size); let p = 0;
      while (p < t.length) { const te = el(t, p); if (!te) break; if (te.id === 0xae) { let q = p + te.head, endq = q + te.size, num = null, type = null;
        while (q < endq) { const f = el(t, q); if (!f) break; if (f.id === 0xd7) num = uint(t, q + f.head, f.size); if (f.id === 0x83) type = uint(t, q + f.head, f.size); q += f.head + f.size; }
        if (type === 1 && video === null) video = num; } p += te.head + te.size; }
    } else if (e.id === 0x1c53bb6b) { cuesAt = pos + e.head; cues = await rd(cuesAt, e.size); }
    if (cues && video !== null) break;
    pos += e.head + e.size;
  }
  if (!cues || video === null) return blob;
  const startsOnKeyframe = async (cpos) => {
    let h = await rd(cpos, 16); const c = el(h, 0); if (!c || c.id !== 0x1f43b675) return false;
    let p = cpos + c.head; const end = c.size < 0 ? blob.size : p + c.size;
    for (let i = 0; i < 400 && p < end; i++) {
      h = await rd(p, 24); const e = el(h, 0); if (!e || e.size < 0) return false;
      if (e.id === 0xa3) { const d = e.head; if ((h[d] & 0x7f) === video && (h[d] & 0x80)) return !!(h[d + 3] & 0x80); }
      else if (e.id === 0xa0) return false;
      else if (e.id === 0x1f43b675 || e.id === 0x1c53bb6b) return false;
      p += e.head + e.size;
    }
    return false;
  };
  const kill = []; let p = 0, kept = 0;
  while (p < cues.length) {
    const cp = el(cues, p); if (!cp) break;
    if (cp.id === 0xbb) { let q = p + cp.head, endq = q + cp.size, cl = null;
      while (q < endq) { const f = el(cues, q); if (!f) break; if (f.id === 0xb7) { let r = q + f.head, endr = r + f.size; while (r < endr) { const g = el(cues, r); if (!g) break; if (g.id === 0xf1) cl = uint(cues, r + g.head, g.size); r += g.head + g.size; } } q += f.head + f.size; }
      if (cl !== null && await startsOnKeyframe(segStart + cl)) kept++; else kill.push(cuesAt + p); }
    p += cp.head + cp.size;
  }
  if (!kept || !kill.length) return blob;
  const parts = []; let at = 0; const voidId = new Uint8Array([0xec]);
  for (const k of kill) { parts.push(blob.slice(at, k), voidId); at = k + 1; }
  parts.push(blob.slice(at));
  const out = new Blob(parts, { type: blob.type }); out.cuesKept = kept; out.cuesRemoved = kill.length; return out;
};
