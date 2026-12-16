(function bookmarklet(HELPER) {
  "use strict";
  var W = window;
  if (W.__sfxBM) { W.__sfxBM.stop(); return; }

  var VER = 4;                                   // must match BV in helper.html
  var ORIGIN = new URL(HELPER).origin;
  HELPER += (HELPER.indexOf("?") < 0 ? "?" : "&") + "v=" + VER;   // bypass a cached old helper
  var panel = null, frame = null, pop = null, hidden = false, barEl = null;
  var PANEL_H = Math.max(420, Math.min(800, W.innerHeight - 32));
  var START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  // best -> second -> third : green, yellow, red  [fill, stroke, size]
  var RANKS = [
    ["#7fc46a", "#2d5a1e", 1],
    ["#ffd84a", "#8a6d00", 0.8],
    ["#ff5c5c", "#8f1f1f", 0.65]
  ];
  var boardEl = null, svg = null, polys = null, badge = null, badgeC = null, badgeI = null;
  var candidate = null, analyzed = null, prevGrid = null, lost = {}, current = null, timer = null;

  /* ---------- helper window: floating panel (popup as fallback) ---------- */
  function target() { return frame ? frame.contentWindow : pop; }

  function openPopup() {
    pop = W.open(HELPER, "sfxhelper", "width=360,height=820");
    if (!pop) alert("Popup blocked. Allow popups for this site, then click the bookmark again.");
    return !!pop;
  }

  function buildPanel() {
    panel = document.createElement("div");
    panel.style.cssText = "position:fixed;top:16px;right:16px;width:340px;height:" + PANEL_H + "px;z-index:2147483647;" +
      "background:#262421;border:1px solid #4d4944;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.55);overflow:hidden;";
    var bar = barEl = document.createElement("div");
    bar.textContent = "Ch3ckmatr \u00b7 Ctrl+E hide";
    bar.style.cssText = "height:24px;line-height:24px;padding:0 10px;background:#1f1d1b;color:#9a9794;" +
      "font:12px -apple-system,Segoe UI,Roboto,Arial,sans-serif;cursor:move;user-select:none;touch-action:none;";
    frame = document.createElement("iframe");
    frame.src = HELPER;
    frame.style.cssText = "display:block;border:0;width:100%;height:" + (PANEL_H - 24) + "px;background:#262421;";
    panel.appendChild(bar); panel.appendChild(frame);
    document.documentElement.appendChild(panel);

    var drag = null;
    bar.addEventListener("pointerdown", function (e) {
      var r = panel.getBoundingClientRect();
      drag = { x: e.clientX - r.left, y: e.clientY - r.top };
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener("pointermove", function (e) {
      if (!drag) return;
      var x = Math.max(0, Math.min(W.innerWidth - 60, e.clientX - drag.x));
      var y = Math.max(0, Math.min(W.innerHeight - 30, e.clientY - drag.y));
      panel.style.left = x + "px"; panel.style.top = y + "px"; panel.style.right = "auto";
    });
    bar.addEventListener("pointerup", function () { drag = null; });
  }

  function fallbackToPopup() {
    if (!frame) return;
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = frame = null;
    openPopup();
  }

  // chess.com's CSP may refuse the frame -> use the popup instead
  function onCsp(e) {
    if (frame && String(e.blockedURI || "").indexOf(ORIGIN) === 0) fallbackToPopup();
  }
  document.addEventListener("securitypolicyviolation", onCsp);

  buildPanel();

  /* ---------- show / hide (Ctrl+E) ---------- */
  function applyHidden() {
    if (panel) panel.style.display = hidden ? "none" : "block";
    if (svg) svg.style.display = hidden ? "none" : "";
  }
  function toggleHidden() { hidden = !hidden; applyHidden(); }
  function onKey(e) {
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && (e.key === "e" || e.key === "E")) {
      e.preventDefault(); e.stopPropagation(); toggleHidden();
    }
  }
  W.addEventListener("keydown", onKey, true);

  /* ---------- board reading ---------- */
  function idx(f, r) { return r * 8 + f; }
  function sqName(i) { return "abcdefgh"[i % 8] + ((i >> 3) + 1); }
  function sqIndex(n) { return idx(n.charCodeAt(0) - 97, n.charCodeAt(1) - 49); }
  function colorOf(p) { return p === p.toUpperCase() ? "w" : "b"; }
  function emptyGrid() { var g = []; for (var i = 0; i < 64; i++) g.push(""); return g; }

  function parsePiece(cls) {
    var letter = null, file = -1, rank = -1, m;
    for (var i = 0; i < cls.length; i++) {
      if ((m = /^([wb])([pnbrqk])$/.exec(cls[i]))) letter = m[1] === "w" ? m[2].toUpperCase() : m[2];
      else if ((m = /^square-(\d)(\d)$/.exec(cls[i]))) { file = +m[1] - 1; rank = +m[2] - 1; }
    }
    if (!letter || file < 0 || file > 7 || rank < 0 || rank > 7) return null;
    return { letter: letter, index: idx(file, rank) };
  }
  function squareOf(cls) {
    for (var i = 0; i < cls.length; i++) { var m = /^square-(\d)(\d)$/.exec(cls[i]); if (m) return idx(+m[1] - 1, +m[2] - 1); }
    return -1;
  }
  function placement(g) {
    var rows = [];
    for (var r = 7; r >= 0; r--) {
      var row = "", e = 0;
      for (var f = 0; f < 8; f++) { var p = g[idx(f, r)]; if (!p) { e++; continue; } if (e) { row += e; e = 0; } row += p; }
      if (e) row += e;
      rows.push(row);
    }
    return rows.join("/");
  }
  function validKings(g) {
    var w = 0, b = 0;
    for (var i = 0; i < 64; i++) { if (g[i] === "K") w++; else if (g[i] === "k") b++; }
    return w === 1 && b === 1;
  }
  function diff(a, b) { var o = []; for (var i = 0; i < 64; i++) if (a[i] !== b[i]) o.push(i); return o; }
  function moverFromDiff(prev, cur) {
    var ch = diff(prev, cur); if (!ch.length || ch.length > 4) return null;
    var c = null;
    for (var i = 0; i < ch.length; i++) { var p = cur[ch[i]]; if (!p) continue; var k = colorOf(p); if (c && c !== k) return null; c = k; }
    return c;
  }
  // true if prev -> cur is one move by `mover`: every changed square is empty or holds a mover piece afterwards
  function singleMove(prev, cur, mover) {
    var ch = diff(prev, cur); if (!ch.length || ch.length > 4) return false;
    for (var i = 0; i < ch.length; i++) { var p = cur[ch[i]]; if (p && colorOf(p) !== mover) return false; }
    return true;
  }
  function lastMove(g, hs) {
    var seen = {}, u = [];
    hs.forEach(function (h) { if (h >= 0 && !seen[h]) { seen[h] = 1; u.push(h); } });
    if (u.length !== 2) return null;
    var occ = u.filter(function (s) { return g[s]; });
    if (occ.length !== 1) return null;
    var to = occ[0], from = u[0] === to ? u[1] : u[0];
    return { from: from, to: to, mover: colorOf(g[to]) };
  }
  function epSquare(g, mv) {
    if (!mv) return "-";
    var p = g[mv.to];
    if ((p !== "P" && p !== "p") || mv.from % 8 !== mv.to % 8 || Math.abs((mv.to >> 3) - (mv.from >> 3)) !== 2) return "-";
    return sqName((mv.to + mv.from) / 2);
  }
  function castling(g) {
    var cur = { K: g[4] === "K" && g[7] === "R", Q: g[4] === "K" && g[0] === "R", k: g[60] === "k" && g[63] === "r", q: g[60] === "k" && g[56] === "r" }, s = "";
    ["K", "Q", "k", "q"].forEach(function (k) { if (!cur[k]) lost[k] = true; if (!lost[k]) s += k; });
    return s || "-";
  }
  function findBoard() {
    var list = document.querySelectorAll("wc-chess-board, chess-board"), best = null, area = 0;
    for (var i = 0; i < list.length; i++) { var r = list[i].getBoundingClientRect(), a = r.width * r.height; if (a > area) { area = a; best = list[i]; } }
    return best;
  }
  function readBoard(b) {
    var g = emptyGrid(), ps = b.querySelectorAll(".piece"), n = 0;
    for (var i = 0; i < ps.length; i++) {
      if (ps[i].closest(".promotion-window")) continue;
      var p = parsePiece([].slice.call(ps[i].classList));
      if (p) { g[p.index] = p.letter; n++; }
    }
    if (!n || !validKings(g)) return null;
    return { grid: g, flipped: b.classList.contains("flipped") };
  }
  function highlights(b) {
    return [].map.call(b.querySelectorAll(".highlight"), function (h) { return squareOf([].slice.call(h.classList)); });
  }

  /* ---------- arrows (best = green, 2nd = yellow, 3rd = red) ---------- */
  function center(i, flipped) { var f = i % 8, r = i >> 3; return [(flipped ? 7 - f : f) * 100 + 50, (flipped ? r : 7 - r) * 100 + 50]; }
  function arrow(x1, y1, x2, y2, k) {
    var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy); if (len < 1) return "";
    var ux = dx / len, uy = dy / len, px = -uy, py = ux, w = 11 * k, hw = 30 * k, hl = 40, t = 8;
    var sx = x1 + ux * t, sy = y1 + uy * t, bx = x2 - ux * hl, by = y2 - uy * hl;
    function p(x, y) { return x.toFixed(1) + "," + y.toFixed(1); }
    return [p(sx + px * w, sy + py * w), p(bx + px * w, by + py * w), p(bx + px * hw, by + py * hw), p(x2, y2),
            p(bx - px * hw, by - py * hw), p(bx - px * w, by - py * w), p(sx - px * w, sy - py * w)].join(" ");
  }
  function ensureOverlay() {
    if (!boardEl) return false;
    if (svg && svg.parentNode === boardEl) return true;
    var NS = "http://www.w3.org/2000/svg";
    svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 800 800");
    svg.setAttribute("style", "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:150");
    polys = [];
    // add red first and green last so the best move sits on top
    for (var i = RANKS.length - 1; i >= 0; i--) {
      var p = document.createElementNS(NS, "polygon");
      p.setAttribute("fill", RANKS[i][0]); p.setAttribute("fill-opacity", "0.85");
      p.setAttribute("stroke", RANKS[i][1]); p.setAttribute("stroke-opacity", "0.6"); p.setAttribute("stroke-width", "2");
      svg.appendChild(p);
      polys[i] = p;
    }
    // rating badge (Best, Blunder, ...) shown on the square the last move went to
    badge = document.createElementNS(NS, "g"); badge.setAttribute("visibility", "hidden");
    badgeC = document.createElementNS(NS, "circle");
    badgeC.setAttribute("r", "25"); badgeC.setAttribute("stroke", "#fff"); badgeC.setAttribute("stroke-width", "3");
    badgeI = document.createElementNS(NS, "g");
    badge.appendChild(badgeC); badge.appendChild(badgeI); svg.appendChild(badge);
    boardEl.appendChild(svg);
    applyHidden();
    return true;
  }
  function drawMoves(moves) {
    if (!current || !ensureOverlay()) return;
    for (var i = 0; i < RANKS.length; i++) {
      var uci = moves[i];
      if (!uci || uci.length < 4) { polys[i].setAttribute("points", ""); continue; }
      var a = center(sqIndex(uci.substr(0, 2)), current.flipped), b = center(sqIndex(uci.substr(2, 2)), current.flipped);
      polys[i].setAttribute("points", arrow(a[0], a[1], b[0], b[1], RANKS[i][2]));
    }
  }
  function clearArrow() {
    if (polys) for (var i = 0; i < polys.length; i++) polys[i].setAttribute("points", "");
    if (badge) badge.setAttribute("visibility", "hidden");
  }
  function drawBadge(m) {
    if (!current || typeof m.uci !== "string" || m.uci.length < 4 || !m.icon || !ensureOverlay()) return;
    if (!/^#[0-9a-f]{6}$/i.test(m.color)) return;
    var NS = "http://www.w3.org/2000/svg", el;
    while (badgeI.firstChild) badgeI.removeChild(badgeI.firstChild);
    if (typeof m.icon.t === "string" && /^[!?]{1,2}$/.test(m.icon.t)) {            // !! ! ?! ? ??
      el = document.createElementNS(NS, "text");
      el.setAttribute("text-anchor", "middle"); el.setAttribute("dominant-baseline", "central");
      el.setAttribute("font-size", m.icon.t.length > 1 ? "23" : "30"); el.setAttribute("font-weight", "800");
      el.setAttribute("fill", "#fff"); el.setAttribute("font-family", "Arial,sans-serif");
      el.textContent = m.icon.t;
    } else if (typeof m.icon.d === "string" && m.icon.d.length < 700 && /^[MmLlHhVvCcSsQqTtAaZz0-9 .,\-]+$/.test(m.icon.d)) {   // vector icon
      el = document.createElementNS(NS, "path");
      el.setAttribute("d", m.icon.d); el.setAttribute("fill", "#fff"); el.setAttribute("fill-rule", "evenodd");
      el.setAttribute("transform", "translate(-15 -15) scale(1.25)");
    } else return;
    badgeI.appendChild(el);
    var c = center(sqIndex(m.uci.substr(2, 2)), current.flipped);
    var x = Math.min(772, c[0] + 36), y = Math.max(28, c[1] - 36);
    badge.setAttribute("transform", "translate(" + x + "," + y + ")");
    badgeC.setAttribute("fill", m.color);
    badge.setAttribute("visibility", "visible");
  }

  /* ---------- talking to the helper ---------- */
  function send(msg) { try { target().postMessage(msg, ORIGIN); } catch (e) {} }
  function onMessage(ev) {
    var t = target();
    if (!t || ev.source !== t || ev.origin !== ORIGIN || !ev.data) return;
    var m = ev.data;
    if (m.type === "sfx-ready") {
      if (m.ver !== VER) { if (barEl) { barEl.textContent = "Ch3ckmatr \u00b7 old helper.html - refresh the page / re-upload"; barEl.style.color = "#ff7769"; } }
      if (current) send(current.msg);
    }
    else if (m.type === "sfx-toggle") toggleHidden();
    else if (m.type === "sfx-move" && current && m.key === current.key) {
      if (Array.isArray(m.moves) && m.moves.length) drawMoves(m.moves.slice(0, 3).map(String)); else clearArrow();
    }
    else if (m.type === "sfx-class" && current && m.key === current.key) { if (m.clear) { if (badge) badge.setAttribute("visibility", "hidden"); } else drawBadge(m); }
  }
  W.addEventListener("message", onMessage);

  /* ---------- main loop ---------- */
  function handle(read, board) {
    var g = read.grid, isStart = placement(g) === START;
    var mv = lastMove(g, highlights(board)), mover = mv ? mv.mover : null, ep = epSquare(g, mv);
    var jumped = !prevGrid || diff(prevGrid, g).length > 4;
    if (!mover && prevGrid && !jumped) mover = moverFromDiff(prevGrid, g);
    if (isStart || jumped) lost = {};
    var cast = castling(g), turn = mover ? (mover === "w" ? "b" : "w") : "w";
    var played = null, prevKey = current ? current.key : null;
    if (mv && prevGrid && !jumped && !isStart && singleMove(prevGrid, g, mv.mover)) {
      var pp = prevGrid[mv.from], cp = g[mv.to];
      if (pp && !g[mv.from] && cp && colorOf(pp) === mv.mover && colorOf(cp) === mv.mover) {
        var promo = (pp === "P" || pp === "p") && cp.toLowerCase() !== "p" ? cp.toLowerCase() : "";
        played = { uci: sqName(mv.from) + sqName(mv.to) + promo, mover: mv.mover, captured: !!prevGrid[mv.to] };
      }
    }
    prevGrid = g;
    var msg = { type: "sfx-position", placement: placement(g), turn: turn, castling: cast, ep: ep, flipped: read.flipped,
                bv: VER, start: isStart, page: location.pathname, prevKey: played ? prevKey : null, played: played };
    msg.key = [msg.placement, turn, cast, ep].join(" ");
    current = { key: msg.key, msg: msg, flipped: read.flipped };
    send(msg);
  }
  function tick() {
    if (pop && pop.closed) { stop(); return; }
    var b = findBoard();
    if (!b) { if (boardEl) { boardEl = svg = polys = null; prevGrid = candidate = analyzed = current = null; } return; }
    if (b !== boardEl) { boardEl = b; svg = polys = null; prevGrid = candidate = analyzed = null; lost = {}; }
    var read = readBoard(b); if (!read) return;
    var place = placement(read.grid);
    if (current && current.flipped !== read.flipped) { current.flipped = read.flipped; current.msg.flipped = read.flipped; send(current.msg); }
    if (place !== candidate) { candidate = place; return; }
    if (place === analyzed) return;
    analyzed = place; clearArrow(); handle(read, b);
  }
  function stop() {
    clearInterval(timer);
    W.removeEventListener("message", onMessage);
    W.removeEventListener("keydown", onKey, true);
    document.removeEventListener("securitypolicyviolation", onCsp);
    if (svg && svg.parentNode) svg.parentNode.removeChild(svg);
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    try { if (pop) pop.close(); } catch (e) {}
    delete W.__sfxBM;
  }
  W.__sfxBM = { stop: stop };
  timer = setInterval(tick, 150);
})("__HELPER__");
