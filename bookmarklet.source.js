(function (HELPER) {
  "use strict";
  var W = window;
  if (W.__sfxBM) { W.__sfxBM.stop(); return; }           // second click = switch off

  var ORIGIN = new URL(HELPER).origin;
  var pop = W.open(HELPER, "sfxhelper", "width=340,height=470");
  if (!pop) { alert("Popup blocked. Allow popups for this site, then click the bookmark again."); return; }

  var START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  var boardEl = null, svg = null, poly = null;
  var candidate = null, analyzed = null, prevGrid = null, lost = {}, current = null, timer = null;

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

  // ----- arrow -----
  function center(i, flipped) { var f = i % 8, r = i >> 3; return [(flipped ? 7 - f : f) * 100 + 50, (flipped ? r : 7 - r) * 100 + 50]; }
  function arrow(x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy); if (len < 1) return "";
    var ux = dx / len, uy = dy / len, px = -uy, py = ux, w = 11, hw = 30, hl = 40, t = 8;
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
    poly = document.createElementNS(NS, "polygon");
    poly.setAttribute("fill", "#ffffff"); poly.setAttribute("fill-opacity", "0.85");
    poly.setAttribute("stroke", "#000000"); poly.setAttribute("stroke-opacity", "0.8"); poly.setAttribute("stroke-width", "2");
    svg.appendChild(poly); boardEl.appendChild(svg);
    return true;
  }
  function drawMove(uci) {
    if (!current || !uci || uci.length < 4 || !ensureOverlay()) return;
    var a = center(sqIndex(uci.substr(0, 2)), current.flipped), b = center(sqIndex(uci.substr(2, 2)), current.flipped);
    poly.setAttribute("points", arrow(a[0], a[1], b[0], b[1]));
  }
  function clearArrow() { if (poly) poly.setAttribute("points", ""); }

  // ----- talking to the helper window -----
  function send(msg) { try { pop.postMessage(msg, ORIGIN); } catch (e) {} }
  function onMessage(ev) {
    if (ev.source !== pop || ev.origin !== ORIGIN || !ev.data) return;
    var m = ev.data;
    if (m.type === "sfx-ready") { if (current) send(current.msg); }
    else if (m.type === "sfx-move" && current && m.key === current.key) {
      if (m.uci && m.uci !== "(none)") drawMove(m.uci); else clearArrow();
    }
  }
  W.addEventListener("message", onMessage);

  // ----- main loop -----
  function handle(read, board) {
    var g = read.grid, isStart = placement(g) === START;
    var mv = lastMove(g, highlights(board)), mover = mv ? mv.mover : null, ep = epSquare(g, mv);
    var jumped = !prevGrid || diff(prevGrid, g).length > 4;
    if (!mover && prevGrid && !jumped) mover = moverFromDiff(prevGrid, g);
    if (isStart || jumped) lost = {};
    var cast = castling(g), turn = mover ? (mover === "w" ? "b" : "w") : "w";
    prevGrid = g;
    var msg = { type: "sfx-position", placement: placement(g), turn: turn, castling: cast, ep: ep, flipped: read.flipped };
    msg.key = [msg.placement, turn, cast, ep].join(" ");
    current = { key: msg.key, msg: msg, flipped: read.flipped };
    send(msg);
  }
  function tick() {
    if (pop.closed) { stop(); return; }
    var b = findBoard();
    if (!b) { if (boardEl) { boardEl = svg = null; prevGrid = candidate = analyzed = current = null; } return; }
    if (b !== boardEl) { boardEl = b; svg = null; prevGrid = candidate = analyzed = null; lost = {}; }
    var read = readBoard(b); if (!read) return;
    var place = placement(read.grid);
    if (current && current.flipped !== read.flipped) { current.flipped = read.flipped; current.msg.flipped = read.flipped; send(current.msg); }
    if (place !== candidate) { candidate = place; return; }   // same position on two ticks = not mid-move
    if (place === analyzed) return;
    analyzed = place; clearArrow(); handle(read, b);
  }
  function stop() {
    clearInterval(timer); W.removeEventListener("message", onMessage);
    if (svg && svg.parentNode) svg.parentNode.removeChild(svg);
    try { pop.close(); } catch (e) {}
    delete W.__sfxBM;
  }
  W.__sfxBM = { stop: stop };
  timer = setInterval(tick, 150);
})("__HELPER__");
