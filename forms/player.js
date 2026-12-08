/* Nystrom Digital forms: a small Typeform-style player.
   Reads a form definition (Typeform JSON shape) from window.FORM and posts
   answers to the form-submit function. */
(function () {
  "use strict";
  var FORM = window.FORM;
  var ENDPOINT = "https://mtrrwfxmbewibsqrgtgu.supabase.co/functions/v1/form-submit";
  var STORE = "ndform:" + FORM.id;
  var root = document.getElementById("tf");

  // ---------- theme ----------
  var c = (FORM.theme && FORM.theme.colors) || {};
  var accent = c.answer || c.button || "#0445AF";
  function rgba(hex, a) {
    var h = hex.replace("#", ""); if (h.length === 3) h = h.replace(/./g, "$&$&");
    var n = parseInt(h, 16); return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
  }
  var rs = document.documentElement.style;
  rs.setProperty("--bg", c.background || "#fff");
  rs.setProperty("--q", c.question || "#000");
  rs.setProperty("--qsoft", rgba(c.question || "#000000", .6));
  rs.setProperty("--accent", accent);
  rs.setProperty("--accent-soft", rgba(accent, .3));
  rs.setProperty("--accent-mid", rgba(accent, .6));
  rs.setProperty("--accent-faint", rgba(accent, .1));
  rs.setProperty("--accent-hover", rgba(accent, .3));

  // ---------- flatten fields into screens ----------
  var screens = [], byRef = {}, top = 0;
  function add(f, parent, label) {
    var s = { f: f, ref: f.ref, type: f.type, parent: parent, label: label };
    byRef[f.ref] = screens.length; screens.push(s);
    if (f.type === "group") {
      var kids = (f.properties && f.properties.fields) || [], li = 0;
      kids.forEach(function (k) {
        var kl = k.type === "statement" ? null : label + String.fromCharCode(97 + li++);
        add(k, f.ref, kl);
      });
      s.lastChild = kids.length ? kids[kids.length - 1].ref : null;
    }
  }
  (FORM.fields || []).forEach(function (f) { add(f, null, f.type === "statement" ? null : String(++top)); });
  var endings = {}; (FORM.thankyou_screens || []).forEach(function (t) { if (t.ref !== "default_tys") endings[t.ref] = t; });
  var logic = {}; (FORM.logic || []).forEach(function (l) { logic[l.ref] = l.actions || []; });
  var questionCount = screens.filter(function (s) { return s.type !== "statement" && s.type !== "group"; }).length;

  // ---------- state ----------
  var hidden = {}; var qs = new URLSearchParams(location.search);
  (FORM.hidden || []).forEach(function (h) { if (qs.get(h)) hidden[h] = qs.get(h); });
  // Who is filling this in: Stripe customer (c) and product (p) when the link carries them, plus a random
  // per-browser id (k). Kept across forms so a client's submissions can be matched to each other.
  var CTX = {}; try { CTX = JSON.parse(localStorage.getItem("nd:ctx") || "{}") || {}; } catch (e) {}
  var qc = qs.get("c"), qp = qs.get("p");
  if (qc && /^cus_[A-Za-z0-9]{6,40}$/.test(qc)) {
    if (CTX.c && CTX.c !== qc) { CTX = {}; try { localStorage.removeItem("nd:done"); } catch (e) {} }
    CTX.c = qc;
  }
  if (qp && /^prod_[A-Za-z0-9]{6,40}(,prod_[A-Za-z0-9]{6,40}){0,5}$/.test(qp)) CTX.p = qp;
  if (!CTX.k) CTX.k = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2);
  try { localStorage.setItem("nd:ctx", JSON.stringify(CTX)); } catch (e) {}
  var SLUG = location.pathname.split("/").filter(Boolean).pop();
  var state = { answers: {}, path: [], started: new Date().toISOString() };
  try { var saved = JSON.parse(localStorage.getItem(STORE) || "null"); if (saved && saved.answers) state = saved; } catch (e) {}
  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) {} }
  var welcome = (FORM.welcome_screens || [])[0];
  var cur = typeof state.cur === "number" ? state.cur : (welcome ? "welcome" : 0);

  // ---------- text helpers ----------
  function esc(s) { return String(s).replace(/[&<>"]/g, function (m) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[m]; }); }
  function answerText(v) {
    if (v == null) return "";
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "object") return v.name || "";
    return String(v);
  }
  function recall(s) {
    return String(s || "").replace(/\{\{field:([^}]+)\}\}/g, function (_, r) { return answerText(state.answers[r]); })
      .replace(/\{\{hidden:([^}]+)\}\}/g, function (_, h) { return hidden[h] || ""; });
  }
  function md(s) {
    var t = esc(recall(s)).replace(/\\([_*\[\]()#-])/g, "$1");
    var links = [];
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, a, u) { links.push('<a href="' + u + '" target="_blank" rel="noopener">' + a + "</a>"); return "\u0000" + (links.length - 1) + "\u0000"; });
    t = t.replace(/(https?:\/\/[^\s<]+[^\s<.,)])/g, function (u) { links.push('<a href="' + u + '" target="_blank" rel="noopener">' + u + "</a>"); return "\u0000" + (links.length - 1) + "\u0000"; });
    t = t.replace(/\*([^*\n]+)\*/g, "<b>$1</b>").replace(/(^|\s)_([^_\n]+)_/g, "$1<i>$2</i>");
    t = t.replace(/\u0000(\d+)\u0000/g, function (_, i) { return links[+i]; });
    return t.replace(/\n/g, "<br>");
  }
  function img(att) {
    if (!att || att.type !== "image" || !att.local) return "";
    return '<div class="tf-img"><img src="' + att.local + '" alt="" loading="eager"></div>';
  }

  // ---------- logic ----------
  function evalCond(c) {
    if (!c) return false;
    if (c.op === "always") return true;
    if (c.op === "and") return c.vars.every(evalCond);
    if (c.op === "or") return c.vars.some(evalCond);
    var a = c.vars[0], b = c.vars[1], val = a.type === "field" ? state.answers[a.value] : a.type === "hidden" ? hidden[a.value] : a.value;
    var want = b.type === "choice" ? choiceLabel(a.value, b.value) : b.value;
    var v = Array.isArray(val) ? val : [val];
    switch (c.op) {
      case "is": case "equal": return v.some(function (x) { return x === want; });
      case "is_not": case "not_equal": return v.every(function (x) { return x !== want; });
      case "contains": return answerText(val).toLowerCase().indexOf(String(want).toLowerCase()) >= 0;
      case "not_contains": return answerText(val).toLowerCase().indexOf(String(want).toLowerCase()) < 0;
      case "begins_with": return answerText(val).toLowerCase().indexOf(String(want).toLowerCase()) === 0;
      case "answered": return val != null && val !== "";
      case "not_answered": return val == null || val === "";
      default: return false;
    }
  }
  function choiceLabel(fieldRef, choiceRef) {
    var s = screens[byRef[fieldRef]]; if (!s) return choiceRef;
    var ch = (s.f.properties.choices || []).filter(function (x) { return x.ref === choiceRef; })[0];
    return ch ? ch.label : choiceRef;
  }
  function jumpFrom(ref) {
    var acts = logic[ref] || [];
    for (var i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a.action === "jump" && evalCond(a.condition)) return a.details.to;
    }
    return null;
  }
  function nextIndex(i) {
    var s = screens[i];
    var j = jumpFrom(s.ref);
    if (!j && s.parent) {
      // leaving the last question of a group also runs the group's own logic
      var g = screens[byRef[s.parent]];
      if (g.lastChild === s.ref) j = jumpFrom(g.ref);
    }
    if (j) {
      if (j.type === "thankyou") return { end: j.value };
      if (byRef[j.value] != null) return byRef[j.value];
    }
    return i + 1 < screens.length ? i + 1 : { end: null };
  }

  // ---------- rendering ----------
  var progressEl = document.createElement("div"); progressEl.className = "tf-progress"; progressEl.innerHTML = "<span></span>";
  document.body.appendChild(progressEl);
  var nav = document.createElement("div"); nav.className = "tf-nav";
  nav.innerHTML = '<button type="button" aria-label="Previous">&#8963;</button><button type="button" aria-label="Next">&#8964;</button>';
  document.body.appendChild(nav);
  nav.children[0].onclick = back; nav.children[1].onclick = function () { submitCurrent(); };

  function setProgress() {
    var answered = Object.keys(state.answers).filter(function (r) { var s = screens[byRef[r]]; return s && s.type !== "statement" && s.type !== "group"; }).length;
    progressEl.firstChild.style.width = Math.min(100, Math.round(answered / Math.max(1, questionCount) * 100)) + "%";
    nav.children[0].disabled = !state.path.length;
  }

  var card, err, getValue, done = false;
  function mount(html, center) {
    var old = card;
    var el = document.createElement("div"); el.className = "tf-card" + (center ? " tf-center" : "");
    el.innerHTML = html;
    function put() { root.innerHTML = ""; root.appendChild(el); card = el; err = el.querySelector(".tf-err"); var a = el.querySelector("input,textarea"); if (a && window.innerWidth > 600) a.focus(); }
    if (old) { old.classList.add("out"); setTimeout(put, 180); } else put();
    window.scrollTo(0, 0);
  }
  function titleHtml(s, f) {
    var req = f.validations && f.validations.required;
    var num = s.label ? '<span class="tf-num">' + s.label + " &rarr;</span>" : "";
    return '<h1 class="tf-title">' + num + '<span class="t">' + md(f.title) + (req ? ' <span class="tf-req">*</span>' : "") + "</span></h1>" +
      (f.properties && f.properties.description ? '<p class="tf-desc">' + md(f.properties.description) + "</p>" : "") + img(f.attachment);
  }
  function okBtn(label) {
    return '<div class="tf-actions"><button type="button" class="tf-btn" data-ok>' + esc(label || "OK") + ' &#10003;</button><span class="tf-hint">press <b>Enter &#8629;</b></span></div><div class="tf-err"></div>';
  }

  function showWelcome() {
    var w = welcome, p = w.properties || {};
    mount('<h1 class="tf-title" style="display:block">' + md(w.title) + "</h1>" + (p.description ? '<p class="tf-desc">' + md(p.description) + "</p>" : "") + img(w.attachment) +
      '<div class="tf-actions"><button type="button" class="tf-btn" data-ok>' + esc(p.button_text || "Start") + "</button><span class=\"tf-hint\">press <b>Enter &#8629;</b></span></div>", true);
    getValue = function () { return { ok: true }; };
    setTimeout(bindOk, 200); setProgress();
  }

  function show(i) {
    cur = i; state.cur = i; save(); setProgress();
    var s = screens[i], f = s.f, p = f.properties || {}, html = "", center = false;
    if (s.parent) {
      var g = screens[byRef[s.parent]].f;
      html += '<p class="tf-group-label">' + md(g.title) + "</p>";
    }
    var prev = state.answers[s.ref];
    switch (f.type) {
      case "group":
      case "statement":
        html += '<h1 class="tf-title">' + (s.label ? '<span class="tf-num">' + s.label + " &rarr;</span>" : "") + '<span class="t">' + md(f.title) + "</span></h1>" +
          (p.description ? '<p class="tf-desc">' + md(p.description) + "</p>" : "") + img(f.attachment) + okBtn(p.button_text || "Continue");
        getValue = function () { return { ok: true, skip: true }; };
        break;
      case "short_text": case "website": case "email": case "number": case "phone_number":
        var it = f.type === "email" ? "email" : f.type === "website" ? "url" : f.type === "number" ? "number" : f.type === "phone_number" ? "tel" : "text";
        html += titleHtml(s, f) + '<input class="tf-input" type="' + it + '" placeholder="' + (f.type === "website" ? "https://" : f.type === "email" ? "name@example.com" : "Type your answer here...") + '" value="' + esc(prev || "") + '">' + okBtn();
        getValue = function () {
          var v = card.querySelector("input").value.trim();
          if (f.type === "email" && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { error: "Hmm... that email doesn't look quite right" };
          if (f.type === "website" && v && !/^(https?:\/\/)?[^\s.]+\.[^\s]{2,}/i.test(v)) return { error: "Hmm... that address doesn't look quite right" };
          return { ok: true, value: v };
        };
        break;
      case "long_text":
        html += titleHtml(s, f) + '<textarea class="tf-input" rows="1" placeholder="Type your answer here...">' + esc(prev || "") + "</textarea>" +
          '<div class="tf-actions"><button type="button" class="tf-btn" data-ok>OK &#10003;</button><span class="tf-hint"><b>Shift &#8679; + Enter &#8629;</b> to make a line break</span></div><div class="tf-err"></div>';
        getValue = function () { return { ok: true, value: card.querySelector("textarea").value.trim() }; };
        break;
      case "yes_no":
        html += titleHtml(s, f) + '<div class="tf-choices" style="max-width:220px">' +
          '<button type="button" class="tf-choice' + (prev === true ? " sel" : "") + '" data-v="1"><span class="tf-key">Y</span>Yes</button>' +
          '<button type="button" class="tf-choice' + (prev === false ? " sel" : "") + '" data-v="0"><span class="tf-key">N</span>No</button></div><div class="tf-err"></div>';
        getValue = function () { var sel = card.querySelector(".tf-choice.sel"); return { ok: true, value: sel ? sel.dataset.v === "1" : undefined }; };
        break;
      case "multiple_choice":
        var multi = !!p.allow_multiple_selection, pv = Array.isArray(prev) ? prev : prev != null ? [prev] : [];
        html += titleHtml(s, f) + (multi ? '<p class="tf-desc" style="font-size:14px;margin-top:-10px">Choose as many as you like</p>' : "") + '<div class="tf-choices">' +
          (p.choices || []).map(function (ch, k) {
            return '<button type="button" class="tf-choice' + (pv.indexOf(ch.label) >= 0 ? " sel" : "") + '" data-l="' + esc(ch.label) + '"><span class="tf-key">' + String.fromCharCode(65 + k) + "</span>" + md(ch.label) + '<span class="chk">&#10003;</span></button>';
          }).join("") + (p.allow_other_choice ? '<button type="button" class="tf-choice" data-other><span class="tf-key">' + String.fromCharCode(65 + (p.choices || []).length) + "</span>Other</button>" : "") +
          "</div>" + (p.allow_other_choice ? '<input class="tf-input tf-other" style="display:none;font-size:20px" placeholder="Type your answer...">' : "") +
          (multi ? okBtn() : '<div class="tf-err"></div>');
        getValue = function () {
          var v = Array.prototype.map.call(card.querySelectorAll(".tf-choice.sel[data-l]"), function (b) { return b.dataset.l; });
          var o = card.querySelector(".tf-other"); if (o && o.style.display !== "none" && o.value.trim()) v.push(o.value.trim());
          return { ok: true, value: multi ? (v.length ? v : undefined) : v[0] };
        };
        break;
      case "file_upload":
        html += titleHtml(s, f) + '<label class="tf-drop"><input type="file" hidden><div><b>Choose file</b> or drag here</div><div class="tf-hint" style="margin-top:6px">Size limit: 15MB</div></label><div class="tf-file">' +
          (prev && prev.name ? "&#128206; " + esc(prev.name) : "") + "</div>" + okBtn();
        getValue = function () { return { ok: true, value: state.answers[s.ref] }; };
        break;
      default:
        html += titleHtml(s, f) + '<input class="tf-input" type="text" value="' + esc(prev || "") + '">' + okBtn();
        getValue = function () { return { ok: true, value: card.querySelector("input").value.trim() }; };
    }
    mount(html, center);
    setTimeout(function () { bindOk(); bindField(s); }, 200);
  }

  function bindOk() {
    var b = card && card.querySelector("[data-ok]"); if (b) b.onclick = function () { submitCurrent(); };
    if (card) card.addEventListener("input", function () { if (err) err.classList.remove("on"); });
    var ta = card && card.querySelector("textarea");
    if (ta) { var fit = function () { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; }; ta.oninput = fit; fit(); }
  }
  function bindField(s) {
    var f = s.f, p = f.properties || {};
    if (f.type === "yes_no" || f.type === "multiple_choice") {
      var multi = !!p.allow_multiple_selection;
      Array.prototype.forEach.call(card.querySelectorAll(".tf-choice"), function (b) {
        b.onclick = function () {
          if (b.hasAttribute("data-other")) {
            var o = card.querySelector(".tf-other"); b.classList.toggle("sel"); o.style.display = b.classList.contains("sel") ? "block" : "none"; if (o.style.display === "block") o.focus();
            if (!multi) Array.prototype.forEach.call(card.querySelectorAll(".tf-choice[data-l]"), function (x) { x.classList.remove("sel"); });
            return;
          }
          if (!multi) Array.prototype.forEach.call(card.querySelectorAll(".tf-choice"), function (x) { if (x !== b) x.classList.remove("sel"); });
          if (err) err.classList.remove("on");
          b.classList.toggle("sel", multi ? !b.classList.contains("sel") : true);
          if (!multi) { var o2 = card.querySelector(".tf-other"); if (o2) o2.style.display = "none"; setTimeout(function () { submitCurrent(); }, 350); }
        };
      });
    }
    if (f.type === "file_upload") {
      var input = card.querySelector("input[type=file]"), drop = card.querySelector(".tf-drop"), out = card.querySelector(".tf-file");
      var up = function (file) {
        if (!file) return; if (file.size > 15 * 1024 * 1024) { showErr("File is larger than 15MB"); return; }
        out.textContent = "Uploading " + file.name + "..."; card.querySelector("[data-ok]").disabled = true;
        var fd = new FormData(); fd.append("form_id", FORM.id); fd.append("file", file);
        fetch(ENDPOINT + "?upload=1", { method: "POST", body: fd }).then(function (r) { return r.json(); }).then(function (j) {
          card.querySelector("[data-ok]").disabled = false;
          if (!j.ok) { out.textContent = ""; showErr(j.error || "Upload failed, please try again"); return; }
          state.answers[s.ref] = { name: j.name, path: j.path, size: j.size }; save(); out.innerHTML = "&#128206; " + esc(j.name) + " uploaded";
        }).catch(function () { card.querySelector("[data-ok]").disabled = false; out.textContent = ""; showErr("Upload failed, please try again"); });
      };
      input.onchange = function () { up(input.files[0]); };
      drop.ondragover = function (e) { e.preventDefault(); drop.classList.add("drag"); };
      drop.ondragleave = function () { drop.classList.remove("drag"); };
      drop.ondrop = function (e) { e.preventDefault(); drop.classList.remove("drag"); up(e.dataTransfer.files[0]); };
    }
  }
  function showErr(m) { if (!err) return; err.textContent = m; err.classList.add("on"); }

  function submitCurrent() {
    if (done) return;
    if (cur === "welcome") { cur = 0; show(0); return; }
    var s = screens[cur], f = s.f, r = getValue();
    if (r.error) { showErr(r.error); return; }
    if (!r.skip) {
      var empty = r.value == null || r.value === "" || (Array.isArray(r.value) && !r.value.length);
      if (empty && f.validations && f.validations.required) { showErr(f.type === "file_upload" ? "Please upload a file" : "Please fill this in"); return; }
      if (empty) delete state.answers[s.ref]; else state.answers[s.ref] = r.value;
    } else state.answers[s.ref] = state.answers[s.ref] || true;
    var n = nextIndex(cur);
    state.path.push(cur); save();
    if (typeof n === "object") finish(n.end); else show(n);
  }
  function back() {
    if (done || !state.path.length) return;
    var p = state.path.pop(); save(); show(p);
  }

  function finish(endRef) {
    done = true; nav.style.display = "none";
    var seen = {}, list = [];
    state.path.concat([cur]).forEach(function (i) {
      if (typeof i !== "number" || seen[i]) return; seen[i] = 1;
      var s = screens[i]; if (s.type === "statement" || s.type === "group") return;
      var v = state.answers[s.ref]; if (v === undefined) return;
      list.push({ ref: s.ref, title: recall(s.f.title).replace(/[*_\\]/g, "").trim(), type: s.type, value: v });
    });
    mount('<h1 class="tf-title" style="display:block">Submitting...</h1>', true);
    progressEl.firstChild.style.width = "100%";
    var sent = {}; Object.keys(hidden).forEach(function (h) { sent[h] = hidden[h]; });
    ["c", "p", "k"].forEach(function (h) { if (CTX[h]) sent[h] = CTX[h]; });
    var payload = { form_id: FORM.id, answers: list, hidden: sent, ending: endRef, started_at: state.started, hp: (document.getElementById("tf-hp") || {}).value || "" };
    var attempt = 0;
    (function send() {
      fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function () { try { localStorage.removeItem(STORE); } catch (e) {} showEnding(endRef); })
        .catch(function () {
          if (++attempt < 3) return setTimeout(send, 1500 * attempt);
          mount('<h1 class="tf-title" style="display:block">We couldn\'t submit your answers</h1><p class="tf-desc">Please check your connection and try again. Your answers are saved on this device.</p><div class="tf-actions"><button class="tf-btn" type="button" data-retry>Try again</button></div>', true);
          setTimeout(function () { card.querySelector("[data-retry]").onclick = function () { attempt = 0; send(); }; }, 250);
        });
    })();
  }
  // ---------- onboarding checklist (ending screen) ----------
  var OB = {
    "meta-access": "Meta Business Manager access", "google-ads-ecom-access": "Google Ads access", "google-ads-leadgen-access": "Google Ads access",
    "tiktok-access": "TikTok Ads access", "linkedin-ads-access": "LinkedIn Ads access",
    "brand-discovery": "Brand Discovery", "customer-profile": "Customer Profile", "creative-discovery": "Creative Discovery",
    "business-discovery-leadgen": "Business Discovery", "customer-profile-b2b": "Customer Profile", "customer-profile-b2c": "Customer Profile",
    "creative-discovery-leadgen": "Creative Discovery"
  };
  var CODES = {
    GE: ["google-ads-ecom-access"], GL: ["google-ads-leadgen-access"], M: ["meta-access"], T: ["tiktok-access"], L: ["linkedin-ads-access"],
    E: ["brand-discovery", "customer-profile", "creative-discovery"],
    B: ["business-discovery-leadgen", "customer-profile-b2b", "creative-discovery-leadgen"]
  };
  var KICKOFF = "https://calendly.com/nystromdigital/kick-off-call";
  function getDone() { try { return JSON.parse(localStorage.getItem("nd:done") || "{}") || {}; } catch (e) { return {}; } }
  function markDone(slug) { var d = getDone(); d[slug] = new Date().toISOString(); try { localStorage.setItem("nd:done", JSON.stringify(d)); } catch (e) {} return d; }
  // The list of forms this client was asked to fill in: exact when the link carried the product, otherwise worked out from the forms seen so far.
  function resolveSet(done, cb) {
    var seen = Object.keys(done);
    function infer() {
      var isE = seen.some(function (s) { return CODES.E.indexOf(s) >= 0 || s === "google-ads-ecom-access"; });
      var isB = seen.some(function (s) { return CODES.B.indexOf(s) >= 0 || s === "customer-profile-b2c" || s === "google-ads-leadgen-access" || s === "linkedin-ads-access"; });
      if (isE === isB) return null;
      var acc = seen.filter(function (s) { return /-access$/.test(s); });
      return acc.concat(isE ? CODES.E : CODES.B);
    }
    if (!CTX.p) return cb(infer());
    fetch("/forms/sets.json").then(function (r) { return r.json(); }).then(function (j) {
      var out = [];
      CTX.p.split(",").forEach(function (prod) {
        var id = prod.replace(/^prod_/, "");
        Object.keys(j.sets || {}).forEach(function (key) {
          if ((" " + j.sets[key] + " ").indexOf(" " + id + " ") < 0) return;
          key.split("+").forEach(function (code) { (CODES[code] || []).forEach(function (s) { if (out.indexOf(s) < 0) out.push(s); }); });
        });
      });
      cb(out.length ? out : infer());
    }).catch(function () { cb(infer()); });
  }
  // Forms this client finished on another device, when the link identified them.
  function serverDone(cb) {
    if (!CTX.c) return cb([]);
    fetch(ENDPOINT + "?status=1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ c: CTX.c, k: CTX.k }) })
      .then(function (r) { return r.ok ? r.json() : {}; }).then(function (j) { cb(Array.isArray(j.done) ? j.done : []); }).catch(function () { cb([]); });
  }
  function showChecklist(e) {
    var done = markDone(SLUG), p = (e && e.properties) || {};
    serverDone(function (extra) {
      extra.forEach(function (s) { if (OB[s] && !done[s]) done[s] = true; });
      if (done["customer-profile-b2c"]) done["customer-profile-b2b"] = done["customer-profile-b2b"] || true;
      resolveSet(done, function (set) {
        var known = !!set;
        if (!set) set = Object.keys(done).filter(function (s) { return OB[s] && s !== "customer-profile-b2c"; });
        if (set.indexOf(SLUG) < 0 && SLUG !== "customer-profile-b2c") set.unshift(SLUG);
        var left = set.filter(function (s) { return !done[s]; });
        var title = e ? md(e.title) : "Thanks, this form is done.";
        var html = '<h1 class="tf-title" style="display:block">' + title + "</h1>";
        if (known && !left.length) {
          html += '<p class="tf-desc">That was the last one. All ' + set.length + " of your onboarding forms are complete. The final step is to schedule your kick-off call.</p>";
        } else if (known) {
          html += '<p class="tf-desc">You have completed ' + (set.length - left.length) + " of " + set.length + " onboarding forms. Choose the one you want to do next.</p>";
        } else {
          html += '<p class="tf-desc">' + (p.description ? md(p.description) : "Remember to fill out the other onboarding forms in the email you received, then schedule your kick-off call.") + "</p>";
        }
        html += '<div class="tf-list">' + set.map(function (s) {
          return done[s]
            ? '<div class="tf-item done"><span class="tf-tick">&#10003;</span><span class="tf-name">' + esc(OB[s]) + '</span><span class="tf-state">Completed</span></div>'
            : '<a class="tf-item" href="/f/' + s + '/"><span class="tf-tick"></span><span class="tf-name">' + esc(OB[s]) + '</span><span class="tf-state">Start &rarr;</span></a>';
        }).join("") + "</div>";
        if (known && !left.length) html += '<div class="tf-actions"><a class="tf-btn" style="text-decoration:none" href="' + KICKOFF + '" target="_blank" rel="noopener">Schedule your kick-off call</a></div>';
        mount(html, true);
      });
    });
  }
  function showEnding(ref) {
    var e = (ref && endings[ref]) || endings[Object.keys(endings)[0]];
    if (OB[SLUG]) return showChecklist(e);
    if (!e) { mount('<h1 class="tf-title" style="display:block">Thanks for completing this form</h1><p class="tf-desc">We\'ve received your answers.</p>', true); return; }
    var p = e.properties || {};
    if (p.redirect_url) { location.href = recall(p.redirect_url); return; }
    mount('<h1 class="tf-title" style="display:block">' + md(e.title) + "</h1>" + (p.description ? '<p class="tf-desc">' + md(p.description) + "</p>" : "") + img(e.attachment), true);
  }

  // ---------- keyboard ----------
  document.addEventListener("keydown", function (e) {
    if (done) return;
    var t = e.target;
    if (e.key === "Enter" && !e.shiftKey) {
      if (t && t.tagName === "TEXTAREA") { e.preventDefault(); submitCurrent(); return; }
      if (t && t.type === "file") return;
      e.preventDefault(); submitCurrent(); return;
    }
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    if (cur === "welcome") return;
    var s = screens[cur]; if (!s) return;
    var k = e.key.toUpperCase();
    if (s.type === "yes_no" && (k === "Y" || k === "N")) { var b = card.querySelector('.tf-choice[data-v="' + (k === "Y" ? 1 : 0) + '"]'); if (b) b.click(); }
    if (s.type === "multiple_choice" && /^[A-Z]$/.test(k)) { var bs = card.querySelectorAll(".tf-choice"); var bb = bs[k.charCodeAt(0) - 65]; if (bb) bb.click(); }
  });

  var hp = document.createElement("input"); hp.id = "tf-hp"; hp.className = "tf-hp"; hp.tabIndex = -1; hp.autocomplete = "off"; hp.setAttribute("aria-hidden", "true");
  document.body.appendChild(hp);
  if (cur === "welcome") showWelcome(); else show(typeof cur === "number" && screens[cur] ? cur : 0);
})();
