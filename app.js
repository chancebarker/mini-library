/* Mini Library: everything runs in the browser. Photos are stored in IndexedDB and never uploaded. */
"use strict";

// ---------- Book geometry (mm) and print resolution ----------
const MM = { cover: 28, spine: 11, height: 43 };
const DPI = 600;
const PX = (mm) => Math.round((mm * DPI) / 25.4);
const SIZE = { cover: PX(MM.cover), spine: PX(MM.spine), height: PX(MM.height) }; // 661, 260, 1016
const PER_SHELF = 12;
const PAPER = { letter: [279.4, 215.9], a4: [297, 210] }; // landscape

const FONTS = {
  serif: 'bold {s}px Georgia, "Times New Roman", "Nimbus Roman", serif',
  sans: 'bold {s}px "Helvetica Neue", Arial, "Liberation Sans", sans-serif',
  condensed: 'bold {s}px "Arial Narrow", "Roboto Condensed", "Nimbus Sans Narrow", "Liberation Sans Narrow", sans-serif',
  mono: 'bold {s}px "Courier New", "Nimbus Mono PS", monospace',
};

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => n.append(k));
  return n;
};
const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });

// ---------- Storage (IndexedDB, with an in-memory fallback) ----------
const store = (() => {
  let dbp = null;
  const mem = new Map();
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve) => {
      if (!("indexedDB" in window)) return resolve(null);
      const req = indexedDB.open("mini-library", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("books", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const db = await open();
    if (!db) { const r = fn(null); return r && r.result !== undefined ? r.result : r; }
    return new Promise((resolve, reject) => {
      const t = db.transaction("books", mode);
      const os = t.objectStore("books");
      const out = fn(os);
      t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out);
      t.onerror = () => reject(t.error);
    });
  }
  return {
    all: () => tx("readonly", (os) => (os ? os.getAll() : { result: [...mem.values()] })),
    put: (b) => tx("readwrite", (os) => (os ? os.put(b) : mem.set(b.id, b))),
    del: (id) => tx("readwrite", (os) => (os ? os.delete(id) : mem.delete(id))),
  };
})();

const settings = {
  get shelf() { return Number(localStorage.getItem("ml.shelf") || 1); },
  set shelf(n) { try { localStorage.setItem("ml.shelf", String(n)); } catch (e) { /* private mode */ } },
  get paper() {
    const saved = localStorage.getItem("ml.paper");
    if (saved) return saved;
    return /^(en-US|en-CA|es-MX|fil|en-PH)/i.test(navigator.language || "") ? "letter" : "a4";
  },
  set paper(p) { try { localStorage.setItem("ml.paper", p); } catch (e) { /* private mode */ } },
};

// ---------- Image helpers ----------
async function loadImageFile(file, maxSide = 2400) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (e) {
    bmp = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("That file doesn't look like a photo."));
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const c = canvas(Math.round(w * k), Math.round(h * k));
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

function blobToCanvas(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = canvas(img.naturalWidth, img.naturalHeight);
      c.getContext("2d").drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      resolve(c);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(blob);
  });
}

const toBlob = (c, type = "image/jpeg", q = 0.92) => new Promise((r) => c.toBlob(r, type, q));
const blobToDataURL = (b) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
const dataURLToBlob = (d) => fetch(d).then((r) => r.blob());

// Solve the perspective transform that maps the output rectangle (w x h) onto the 4 picked corners.
function homography(w, h, q) {
  const src = [[0, 0], [w, 0], [w, h], [0, h]];
  const A = [], B = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i], [x, y] = q[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); B.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); B.push(y);
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [B[c], B[p]] = [B[p], B[c]];
    if (Math.abs(A[c][c]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      B[r] -= f * B[c];
    }
  }
  return B.map((b, i) => b / A[i][i]);
}

function warp(srcCanvas, srcData, quad, w, h) {
  const out = canvas(w, h);
  const H = homography(w, h, quad);
  if (!H) return out;
  const [a, b, c, d, e, f, g, hh] = H;
  const sw = srcCanvas.width, sh = srcCanvas.height, s = srcData.data;
  const img = out.getContext("2d").createImageData(w, h);
  const o = img.data;
  let i = 0;
  for (let y = 0; y < h; y++) {
    const v = y + 0.5;
    for (let x = 0; x < w; x++, i += 4) {
      const u = x + 0.5;
      const den = g * u + hh * v + 1;
      let sx = (a * u + b * v + c) / den - 0.5;
      let sy = (d * u + e * v + f) / den - 0.5;
      if (sx < 0) sx = 0; else if (sx > sw - 1) sx = sw - 1;
      if (sy < 0) sy = 0; else if (sy > sh - 1) sy = sh - 1;
      const x0 = sx | 0, y0 = sy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fx = sx - x0, fy = sy - y0;
      const p00 = (y0 * sw + x0) * 4, p10 = (y0 * sw + x1) * 4, p01 = (y1 * sw + x0) * 4, p11 = (y1 * sw + x1) * 4;
      for (let k = 0; k < 3; k++) {
        const top = s[p00 + k] + (s[p10 + k] - s[p00 + k]) * fx;
        const bot = s[p01 + k] + (s[p11 + k] - s[p01 + k]) * fx;
        o[i + k] = top + (bot - top) * fy;
      }
      o[i + 3] = 255;
    }
  }
  out.getContext("2d").putImageData(img, 0, 0);
  return out;
}

// ---------- Straightener: drag four dots onto a photo's corners ----------
class Straightener {
  constructor(root, onChange) {
    this.root = root;
    this.onChange = onChange;
    this.drop = $(".drop", root);
    this.input = $("input[type=file]", root);
    this.help = root.nextElementSibling && root.nextElementSibling.classList.contains("st-help") ? root.nextElementSibling : null;
    this.reuseBox = $(".reuse", root);
    this.src = null;
    this.data = null;
    this.quad = null;
    this.drag = -1;
    this.input.addEventListener("change", () => this.input.files[0] && this.load(this.input.files[0]));
    ["dragenter", "dragover"].forEach((t) => this.drop.addEventListener(t, (e) => { e.preventDefault(); this.drop.classList.add("over"); }));
    ["dragleave", "drop"].forEach((t) => this.drop.addEventListener(t, () => this.drop.classList.remove("over")));
    this.drop.addEventListener("drop", (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) this.load(f); });
    if (this.help) {
      $("[data-rotate]", this.help).addEventListener("click", () => this.rotate());
      $("[data-replace]", this.help).addEventListener("click", () => this.input.click());
    }
  }
  get ready() { return !!this.src; }

  async load(file) {
    try {
      const c = await loadImageFile(file);
      const ix = c.width * 0.08, iy = c.height * 0.06;
      this.setSource(c, [[ix, iy], [c.width - ix, iy], [c.width - ix, c.height - iy], [ix, c.height - iy]]);
    } catch (err) {
      alert(err.message || "Couldn't open that photo.");
    }
    this.input.value = "";
  }

  // Use an already-straight image (when editing a saved book).
  setStraight(c) {
    this.setSource(c, [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]]);
  }

  setSource(c, quad) {
    this.src = c;
    this.data = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    this.quad = quad;
    if (!this.stage) this.buildStage();
    const k = Math.min(1, 1000 / Math.max(c.width, c.height));
    this.view.width = Math.round(c.width * k);
    this.view.height = Math.round(c.height * k);
    this.drop.hidden = true;
    if (this.reuseBox) this.reuseBox.hidden = true;
    this.stage.hidden = false;
    if (this.help) this.help.hidden = false;
    this.draw();
    this.onChange();
  }

  clear() {
    this.src = this.data = this.quad = null;
    this.drop.hidden = false;
    if (this.reuseBox) this.reuseBox.hidden = false;
    if (this.stage) this.stage.hidden = true;
    if (this.help) this.help.hidden = true;
  }

  rotate() {
    if (!this.src) return;
    const s = this.src, r = canvas(s.height, s.width), ctx = r.getContext("2d");
    ctx.translate(r.width, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(s, 0, 0);
    // rotate the corners with the photo, then re-order so the first is top-left again
    const q = this.quad.map(([x, y]) => [s.height - y, x]);
    this.setSource(r, [q[3], q[0], q[1], q[2]]);
  }

  buildStage() {
    this.view = canvas(10, 10);
    this.view.setAttribute("aria-label", "Photo with four draggable corner handles");
    this.stage = el("div", { className: "st-stage" }, this.view);
    this.root.append(this.stage);
    const pos = (e) => {
      const r = this.view.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * this.src.width, ((e.clientY - r.top) / r.height) * this.src.height];
    };
    this.view.addEventListener("pointerdown", (e) => {
      if (!this.src) return;
      const [x, y] = pos(e);
      let best = 0, bd = Infinity;
      this.quad.forEach(([qx, qy], i) => { const d = (qx - x) ** 2 + (qy - y) ** 2; if (d < bd) { bd = d; best = i; } });
      this.drag = best;
      this.quad[best] = [x, y];
      this.view.setPointerCapture(e.pointerId);
      this.draw(); this.onChange(true);
      e.preventDefault();
    });
    this.view.addEventListener("pointermove", (e) => {
      if (this.drag < 0) return;
      let [x, y] = pos(e);
      x = Math.max(0, Math.min(this.src.width, x));
      y = Math.max(0, Math.min(this.src.height, y));
      this.quad[this.drag] = [x, y];
      this.draw(); this.onChange(true);
    });
    const end = () => { if (this.drag >= 0) { this.drag = -1; this.draw(); this.onChange(); } };
    this.view.addEventListener("pointerup", end);
    this.view.addEventListener("pointercancel", end);
  }

  draw() {
    const v = this.view, ctx = v.getContext("2d"), ds = v.width / this.src.width;
    const rect = v.getBoundingClientRect();
    const k = rect.width ? v.width / rect.width : 1; // canvas px per screen px
    const q = this.quad.map(([x, y]) => [x * ds, y * ds]);
    ctx.clearRect(0, 0, v.width, v.height);
    ctx.drawImage(this.src, 0, 0, v.width, v.height);
    // dim everything outside the picked cover
    ctx.beginPath();
    ctx.rect(0, 0, v.width, v.height);
    ctx.moveTo(...q[0]); q.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.fillStyle = "rgba(20,10,5,.5)";
    ctx.fill("evenodd");
    ctx.beginPath(); ctx.moveTo(...q[0]); q.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.lineWidth = 2 * k; ctx.strokeStyle = "#ffd27a"; ctx.stroke();
    q.forEach(([x, y], i) => {
      ctx.beginPath(); ctx.arc(x, y, 11 * k, 0, Math.PI * 2);
      ctx.fillStyle = i === this.drag ? "rgba(255,210,122,.55)" : "rgba(255,255,255,.35)"; ctx.fill();
      ctx.lineWidth = 2.5 * k; ctx.strokeStyle = "#ffd27a"; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 2 * k, 0, Math.PI * 2); ctx.fillStyle = "#ffd27a"; ctx.fill();
    });
    // magnifier while dragging, so the corner can be placed precisely under a finger
    if (this.drag >= 0) {
      const [cx, cy] = this.quad[this.drag];
      const R = 62 * k, pad = 10 * k;
      const lx = cx * ds < v.width / 2 ? v.width - R - pad : R + pad, ly = R + pad;
      const rs = R / (ds * 3);
      ctx.save();
      ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = "#111"; ctx.fillRect(lx - R, ly - R, 2 * R, 2 * R);
      ctx.drawImage(this.src, cx - rs, cy - rs, 2 * rs, 2 * rs, lx - R, ly - R, 2 * R, 2 * R);
      ctx.strokeStyle = "#ffd27a"; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.moveTo(lx - R, ly); ctx.lineTo(lx + R, ly); ctx.moveTo(lx, ly - R); ctx.lineTo(lx, ly + R); ctx.stroke();
      ctx.restore();
      ctx.beginPath(); ctx.arc(lx, ly, R, 0, Math.PI * 2); ctx.lineWidth = 3 * k; ctx.strokeStyle = "#fff"; ctx.stroke();
    }
  }

  output(w, h) {
    return this.src ? warp(this.src, this.data, this.quad, w, h) : null;
  }
}

// Guess where the spine or back sits in the same photo: next to the front cover's left edge.
// from/to are measured in cover widths to the left of the front's left edge.
function besideFront(q, from, to, w, h) {
  const [tl, tr, br, bl] = q;
  const top = [tr[0] - tl[0], tr[1] - tl[1]], bot = [br[0] - bl[0], br[1] - bl[1]];
  const at = (p, v, k) => [Math.max(0, Math.min(w, p[0] - v[0] * k)), Math.max(0, Math.min(h, p[1] - v[1] * k))];
  return [at(tl, top, to), at(tl, top, from), at(bl, bot, from), at(bl, bot, to)];
}

// ---------- Drawing the spine, back and full wrap ----------
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const toHex = (r, g, b) => "#" + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

// Average color of the cover's left edge, which usually continues onto the spine.
function pickSpineColor(front) {
  const w = Math.max(2, Math.round(front.width * 0.06));
  const d = front.getContext("2d").getImageData(0, 0, w, front.height).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 16) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  r /= n; g /= n; b /= n;
  // deepen slightly so the spine reads as a solid binding
  return toHex(r * 0.88, g * 0.88, b * 0.88);
}
const contrastText = (bg) => (luminance(bg) > 0.33 ? "#231a14" : "#f6eedf");

function fitFont(ctx, style, text, maxLen, maxSize, minSize) {
  let s = maxSize;
  ctx.font = FONTS[style].replace("{s}", s);
  const w = ctx.measureText(text).width;
  if (w > maxLen) s = Math.max(minSize, (s * maxLen) / w);
  ctx.font = FONTS[style].replace("{s}", s);
  return s;
}

function renderSpine(o, scale = 1) {
  const W = Math.round(SIZE.spine * scale), H = Math.round(SIZE.height * scale);
  const c = canvas(W, H), ctx = c.getContext("2d");
  ctx.fillStyle = o.bg; ctx.fillRect(0, 0, W, H);
  // gentle shading so it looks rounded
  const sh = ctx.createLinearGradient(0, 0, W, 0);
  sh.addColorStop(0, "rgba(0,0,0,.22)"); sh.addColorStop(0.18, "rgba(0,0,0,0)");
  sh.addColorStop(0.5, "rgba(255,255,255,.07)"); sh.addColorStop(0.82, "rgba(0,0,0,0)"); sh.addColorStop(1, "rgba(0,0,0,.22)");
  ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
  const gold = luminance(o.bg) > 0.45 ? "#8a6a22" : "#d6b25e";
  if (o.bands) {
    ctx.fillStyle = gold;
    [0.045, 0.062, 0.938, 0.955].forEach((t, i) => ctx.fillRect(0, H * t - (i % 2 ? 0 : W * 0.012), W, W * (i % 2 ? 0.02 : 0.035)));
  }
  // text runs top to bottom: rotate so +x goes down the spine
  ctx.save();
  ctx.translate(W, 0);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = o.fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const title = (o.title || "").trim() || "Title";
  const author = (o.author || "").trim();
  const t0 = H * 0.1, t1 = author ? H * 0.66 : H * 0.9;
  const tLen = t1 - t0, mid = W / 2;
  let size = fitFont(ctx, o.font, title, tLen, W * 0.46, W * 0.2);
  const words = title.split(/\s+/);
  if (ctx.measureText(title).width > tLen * 1.01 && words.length > 1) {
    // two lines: split at the word nearest the middle
    let best = 1, bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const d = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length);
      if (d < bestDiff) { bestDiff = d; best = i; }
    }
    const lines = [words.slice(0, best).join(" "), words.slice(best).join(" ")];
    const longest = lines.reduce((a, b) => (a.length > b.length ? a : b));
    size = fitFont(ctx, o.font, longest, tLen, W * 0.33, W * 0.14);
    lines.forEach((ln, i) => ctx.fillText(ln, t0 + tLen / 2, mid + (i ? 1 : -1) * size * 0.56));
  } else {
    ctx.fillText(title, t0 + tLen / 2, mid + size * 0.04);
  }
  if (author) {
    const a0 = H * 0.7, a1 = H * 0.9;
    fitFont(ctx, o.font, author, a1 - a0, W * 0.24, W * 0.1);
    ctx.globalAlpha = 0.92;
    ctx.fillText(author, (a0 + a1) / 2, mid);
  }
  ctx.restore();
  return c;
}

function monthYear(dateStr) {
  if (!dateStr) return "";
  const [y, m] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function renderBack(o, front, backPhoto, scale = 1) {
  const W = Math.round(SIZE.cover * scale), H = Math.round(SIZE.height * scale);
  const c = canvas(W, H), ctx = c.getContext("2d");
  let ink = "#f6eedf";
  if (o.mode === "photo" && backPhoto) {
    ctx.drawImage(backPhoto, 0, 0, W, H);
    ink = null;
  } else if (o.mode === "blur" && front) {
    const tiny = canvas(12, 18);
    tiny.getContext("2d").drawImage(front, 0, 0, 12, 18);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(tiny, 0, 0, W, H);
    ctx.fillStyle = "rgba(20,12,6,.28)"; ctx.fillRect(0, 0, W, H);
  } else {
    ctx.fillStyle = o.bg; ctx.fillRect(0, 0, W, H);
    const vg = ctx.createRadialGradient(W / 2, H / 2, W * 0.2, W / 2, H / 2, H * 0.75);
    vg.addColorStop(0, "rgba(255,255,255,.06)"); vg.addColorStop(1, "rgba(0,0,0,.25)");
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    ink = contrastText(o.bg);
  }
  if (o.note && o.finished) {
    const text = "Finished " + monthYear(o.finished);
    const y = H * 0.86, s = W * 0.065;
    ctx.font = `italic ${s}px Georgia, "Times New Roman", serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    if (!ink) { // photo back: put the note on a small label so it stays readable
      const tw = ctx.measureText(text).width + s * 1.6;
      ctx.fillStyle = "rgba(250,244,232,.9)";
      ctx.fillRect(W / 2 - tw / 2, y - s * 0.95, tw, s * 1.9);
      ink = "#2b211a";
    } else {
      ctx.strokeStyle = ink; ctx.globalAlpha = 0.6; ctx.lineWidth = Math.max(1, W * 0.004);
      ctx.beginPath(); ctx.moveTo(W * 0.38, y - s * 1.3); ctx.lineTo(W * 0.62, y - s * 1.3); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = ink;
    ctx.fillText(text, W / 2, y);
  }
  return c;
}

function composeWrap(back, spine, front, scale = 1) {
  const cw = Math.round(SIZE.cover * scale), sw = Math.round(SIZE.spine * scale), h = Math.round(SIZE.height * scale);
  const c = canvas(cw * 2 + sw, h), ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(back, 0, 0, cw, h);
  ctx.drawImage(spine, cw, 0, sw, h);
  ctx.drawImage(front, cw + sw, 0, cw, h);
  return c;
}

// ---------- App state and shelf view ----------
let books = [];

async function refresh() {
  books = (await store.all()).sort((a, b) => a.createdAt - b.createdAt);
  // keep the current shelf pointing at the newest shelf that has room
  const maxShelf = books.reduce((m, b) => Math.max(m, b.shelf), 1);
  if (settings.shelf < maxShelf) settings.shelf = maxShelf;
  renderShelves();
}

function spineThumb(b) {
  const img = el("img", { alt: "" });
  img.src = b._spineURL || (b._spineURL = URL.createObjectURL(b.spine));
  return img;
}

function renderShelves() {
  const cur = settings.shelf;
  const onShelf = books.filter((b) => b.shelf === cur);
  $("#shelfCount").textContent = `${onShelf.length} of ${PER_SHELF}`;
  $("#fullBanner").hidden = onShelf.length < PER_SHELF;
  $("#printShelf").disabled = onShelf.length === 0;
  $("#addBook").textContent = onShelf.length >= PER_SHELF ? "Start the next shelf" : "Add a book";

  const shelf = $("#shelf");
  shelf.replaceChildren();
  // two rows of six, like a real little bookcase
  for (let r = 0; r < 2; r++) {
    const row = el("div", { className: "shelf-row" });
    for (let i = r * 6; i < r * 6 + 6; i++) {
      const b = onShelf[i];
      if (b) {
        const btn = el("button", { className: "spine-slot filled", type: "button", title: `${b.title}${b.author ? " by " + b.author : ""}` }, spineThumb(b));
        btn.setAttribute("aria-label", `Edit ${b.title}`);
        btn.addEventListener("click", () => openEditor(b));
        row.append(btn);
      } else {
        const btn = el("button", { className: "spine-slot empty", type: "button", textContent: "+" });
        btn.setAttribute("aria-label", "Add a book");
        btn.addEventListener("click", () => openEditor());
        row.append(btn);
      }
    }
    shelf.append(row, el("div", { className: "shelf-board" }));
  }

  const past = $("#pastShelves");
  past.replaceChildren();
  for (let s = cur - 1; s >= 1; s--) {
    const list = books.filter((b) => b.shelf === s);
    if (!list.length) continue;
    const box = el("div", { className: "past" });
    const head = el("div", { className: "section-head" }, el("h3", { textContent: `Shelf ${s} · ${list.length} books` }));
    const pbtn = el("button", { className: "btn", type: "button", textContent: "Print again" });
    pbtn.addEventListener("click", () => printBooks(list));
    head.append(pbtn);
    const row = el("div", { className: "shelf-row" });
    list.forEach((b) => {
      const btn = el("button", { className: "spine-slot filled", type: "button", title: b.title }, spineThumb(b));
      btn.addEventListener("click", () => openEditor(b));
      row.append(btn);
    });
    box.append(head, el("div", { className: "bookcase" }, row, el("div", { className: "shelf-board" })));
    past.append(box);
  }
}

// ---------- Editor ----------
const dlg = $("#editor");
const f = {
  title: $("#fTitle"), author: $("#fAuthor"), date: $("#fDate"), font: $("#fFont"),
  bg: $("#fSpineBg"), fg: $("#fSpineFg"), bands: $("#fBands"), note: $("#fBackNote"),
};
let editing = null;      // book being edited, or null for a new one
let colorTouched = false;
let spinePhotoMode = false;

const frontSt = new Straightener($("#frontSt"), (live) => {
  if (!live && frontSt.ready && !colorTouched) autoColor();
  schedulePreview(live);
});
const spineSt = new Straightener($("#spineSt"), (live) => schedulePreview(live));
const backSt = new Straightener($("#backSt"), (live) => schedulePreview(live));

const backMode = () => (dlg.querySelector("input[name=backMode]:checked") || {}).value || "blur";
const spineOpts = () => ({ title: f.title.value, author: f.author.value, font: f.font.value, bg: f.bg.value, fg: f.fg.value, bands: f.bands.checked });
const backOpts = () => ({ mode: backMode(), bg: f.bg.value, note: f.note.checked, finished: f.date.value });

function autoColor() {
  const front = frontSt.output(Math.round(SIZE.cover / 4), Math.round(SIZE.height / 4));
  if (!front) return;
  f.bg.value = pickSpineColor(front);
  f.fg.value = contrastText(f.bg.value);
}

function setSpinePhotoMode(on) {
  spinePhotoMode = on;
  $("#spineBox").hidden = !on;
  $("#useSpinePhoto").textContent = on ? "Make the spine from the title instead" : "Use a photo of the spine instead";
  ["font", "bg", "fg", "bands"].forEach((k) => (f[k].disabled = on));
  schedulePreview();
}

let previewQueued = false;
function schedulePreview() {
  if (previewQueued) return;
  previewQueued = true;
  requestAnimationFrame(() => { previewQueued = false; drawPreview(); });
}

function drawPreview() {
  const pv = $("#wrapPreview"), ctx = pv.getContext("2d");
  const s = pv.width / (SIZE.cover * 2 + SIZE.spine);
  const cw = SIZE.cover * s, sw = SIZE.spine * s;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, pv.width, pv.height);
  const front = frontSt.output(Math.round(SIZE.cover * s), Math.round(SIZE.height * s));
  const spine = spinePhotoMode && spineSt.ready ? spineSt.output(Math.round(SIZE.spine * s), Math.round(SIZE.height * s)) : renderSpine(spineOpts(), s);
  const backPhoto = backMode() === "photo" ? backSt.output(Math.round(SIZE.cover * s), Math.round(SIZE.height * s)) : null;
  const back = renderBack(backOpts(), front, backPhoto, s);
  ctx.drawImage(back, 0, 0, cw, pv.height);
  ctx.drawImage(spine, cw, 0, sw, pv.height);
  if (front) ctx.drawImage(front, cw + sw, 0, cw, pv.height);
  else {
    ctx.fillStyle = "#f1e9da"; ctx.fillRect(cw + sw, 0, cw, pv.height);
    ctx.fillStyle = "#9a8b7c"; ctx.font = "16px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("front cover", cw + sw + cw / 2, pv.height / 2);
  }
  ctx.setLineDash([4, 4]); ctx.strokeStyle = "rgba(0,0,0,.45)"; ctx.lineWidth = 1;
  [cw, cw + sw].forEach((x) => { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, pv.height); ctx.stroke(); });
  ctx.setLineDash([]);
}

async function openEditor(book = null) {
  const onShelf = books.filter((b) => b.shelf === settings.shelf).length;
  if (!book && onShelf >= PER_SHELF) {
    settings.shelf = settings.shelf + 1;
    renderShelves();
  }
  editing = book;
  colorTouched = !!book;
  $("#editorError").hidden = true;
  $("#editorTitle").textContent = book ? `Edit "${book.title}"` : "Add a finished book";
  $("#deleteBook").hidden = !book;
  $("#saveBook").textContent = book ? "Save changes" : "Put it on the shelf";
  [frontSt, spineSt, backSt].forEach((s) => s.clear());
  f.title.value = book ? book.title : "";
  f.author.value = book ? book.author : "";
  f.date.value = book ? book.finished : new Date().toISOString().slice(0, 10);
  f.font.value = book ? book.spineStyle.font : "serif";
  f.bg.value = book ? book.spineStyle.bg : "#5b3a29";
  f.fg.value = book ? book.spineStyle.fg : "#f4ead5";
  f.bands.checked = book ? book.spineStyle.bands : true;
  f.note.checked = book ? book.backNote : true;
  const mode = book ? book.backMode : "blur";
  dlg.querySelector(`input[name=backMode][value=${mode}]`).checked = true;
  $("#backBox").hidden = mode !== "photo";
  setSpinePhotoMode(book ? !!book.spineStyle.photo : false);
  dlg.showModal();
  if (book) {
    frontSt.setStraight(await blobToCanvas(book.front));
    if (book.spineStyle.photo) spineSt.setStraight(await blobToCanvas(book.spine));
    if (book.backMode === "photo") backSt.setStraight(await blobToCanvas(book.back));
  }
  schedulePreview();
}

async function saveBook() {
  const err = (m) => { const e = $("#editorError"); e.textContent = m; e.hidden = false; };
  if (!frontSt.ready) return err("Add a photo of the front cover first.");
  if (!spinePhotoMode && !f.title.value.trim()) { f.title.focus(); return err("Type the book's title for the spine, or use a photo of the spine."); }
  if (spinePhotoMode && !spineSt.ready) return err("Add a photo of the spine, or switch back to a made spine.");
  if (backMode() === "photo" && !backSt.ready) return err("Add a photo of the back cover, or pick another back.");
  const btn = $("#saveBook");
  btn.disabled = true; btn.textContent = "Saving…";
  await new Promise((r) => setTimeout(r, 30)); // let the button repaint before the full-size render
  try {
    const front = frontSt.output(SIZE.cover, SIZE.height);
    const spine = spinePhotoMode ? spineSt.output(SIZE.spine, SIZE.height) : renderSpine(spineOpts(), 1);
    const back = renderBack(backOpts(), front, backMode() === "photo" ? backSt.output(SIZE.cover, SIZE.height) : null, 1);
    const rec = {
      id: editing ? editing.id : (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()),
      title: f.title.value.trim() || "Untitled",
      author: f.author.value.trim(),
      finished: f.date.value,
      shelf: editing ? editing.shelf : settings.shelf,
      createdAt: editing ? editing.createdAt : Date.now(),
      spineStyle: { ...spineOpts(), photo: spinePhotoMode },
      backMode: backMode(),
      backNote: f.note.checked,
      front: await toBlob(front),
      spine: await toBlob(spine),
      back: await toBlob(back),
    };
    delete rec.spineStyle.title; delete rec.spineStyle.author;
    await store.put(rec);
    dlg.close();
    await refresh();
  } catch (e) {
    console.error(e);
    err("Something went wrong saving this book. Try again, or try a smaller photo.");
  } finally {
    btn.disabled = false;
    btn.textContent = editing ? "Save changes" : "Put it on the shelf";
  }
}

// ---------- Print sheet ----------
async function printBooks(list) {
  const paper = settings.paper;
  const [PW, PH] = PAPER[paper];
  const wrapW = MM.cover * 2 + MM.spine, wrapH = MM.height;
  const cols = 3, rows = 4, gx = 10, gy = 8;
  const left = (PW - (cols * wrapW + (cols - 1) * gx)) / 2;
  const top = (PH - (rows * wrapH + (rows - 1) * gy)) / 2;

  $("#page-style").textContent = `@page { size: ${PW}mm ${PH}mm; margin: 0; } @media print { #printSheet { width: ${PW}mm; height: ${PH}mm; } }`;
  const sheet = $("#printSheet");
  sheet.replaceChildren();
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${PW} ${PH}`);
  svg.setAttribute("width", `${PW}mm`); svg.setAttribute("height", `${PH}mm`);
  const line = (x1, y1, x2, y2) => {
    const l = document.createElementNS(svgNS, "line");
    Object.entries({ x1, y1, x2, y2, stroke: "#555", "stroke-width": 0.15 }).forEach(([k, v]) => l.setAttribute(k, v));
    svg.append(l);
  };

  const urls = [];
  const loads = list.slice(0, cols * rows).map(async (b, i) => {
    const [bk, sp, fr] = await Promise.all([b.back, b.spine, b.front].map(blobToCanvas));
    const wrap = composeWrap(bk, sp, fr);
    const url = URL.createObjectURL(await toBlob(wrap, "image/jpeg", 0.95));
    urls.push(url);
    const x = left + (i % cols) * (wrapW + gx), y = top + Math.floor(i / cols) * (wrapH + gy);
    const img = el("img", { src: url, alt: "" });
    Object.assign(img.style, { left: `${x}mm`, top: `${y}mm`, width: `${wrapW}mm`, height: `${wrapH}mm` });
    sheet.append(img);
    // corner cut marks, kept 1 mm clear of the cover
    [[x, y, -1, -1], [x + wrapW, y, 1, -1], [x, y + wrapH, -1, 1], [x + wrapW, y + wrapH, 1, 1]].forEach(([cx, cy, dx, dy]) => {
      line(cx + dx * 1, cy, cx + dx * 3.5, cy);
      line(cx, cy + dy * 1, cx, cy + dy * 3.5);
    });
    // spine fold ticks above and below
    [x + MM.cover, x + MM.cover + MM.spine].forEach((fx) => { line(fx, y - 1, fx, y - 3); line(fx, y + wrapH + 1, fx, y + wrapH + 3); });
    await img.decode().catch(() => {});
  });
  await Promise.all(loads);
  sheet.append(svg);
  window.print();
  setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 60000);
}

// ---------- Backup ----------
async function exportLibrary() {
  const out = { app: "mini-library", version: 1, shelf: settings.shelf, books: [] };
  for (const b of books) {
    const { _spineURL, ...rest } = b;
    out.books.push({ ...rest, front: await blobToDataURL(b.front), spine: await blobToDataURL(b.spine), back: await blobToDataURL(b.back) });
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  const a = el("a", { href: url, download: `mini-library-backup-${new Date().toISOString().slice(0, 10)}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function importLibrary(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== "mini-library" || !Array.isArray(data.books)) throw new Error("bad file");
    const have = new Set(books.map((b) => b.id));
    let added = 0;
    for (const b of data.books) {
      if (have.has(b.id)) continue;
      await store.put({ ...b, front: await dataURLToBlob(b.front), spine: await dataURLToBlob(b.spine), back: await dataURLToBlob(b.back) });
      added++;
    }
    if (data.shelf > settings.shelf) settings.shelf = data.shelf;
    await refresh();
    alert(added ? `Added ${added} book${added > 1 ? "s" : ""} from the backup.` : "Those books are already in your library.");
  } catch (e) {
    alert("That doesn't look like a Mini Library backup file.");
  }
}

// ---------- Wire up ----------
// The editor is a form only for layout: never let Enter or a button submit (and close) it.
$("#editorForm").addEventListener("submit", (e) => e.preventDefault());
dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
[[spineSt, MM.spine / MM.cover, 0], [backSt, (MM.spine + MM.cover) / MM.cover, MM.spine / MM.cover]].forEach(([st, to, from]) => {
  st.reuseBox.querySelector("[data-reuse]").addEventListener("click", () => {
    if (!frontSt.ready) { alert("Add the front cover photo first."); return; }
    const src = frontSt.src;
    st.setSource(src, besideFront(frontSt.quad, from, to, src.width, src.height));
  });
});
$("#heroAdd").addEventListener("click", () => openEditor());
$("#addBook").addEventListener("click", () => openEditor());
$("#saveBook").addEventListener("click", saveBook);
$("#printShelf").addEventListener("click", () => printBooks(books.filter((b) => b.shelf === settings.shelf)));
$("#paper").value = settings.paper;
$("#paper").addEventListener("change", (e) => (settings.paper = e.target.value));
$("#deleteBook").addEventListener("click", async () => {
  if (!editing || !confirm(`Remove "${editing.title}" from your library? This can't be undone.`)) return;
  await store.del(editing.id);
  dlg.close();
  await refresh();
});
$("#repickColor").addEventListener("click", () => { autoColor(); colorTouched = false; schedulePreview(); });
$("#useSpinePhoto").addEventListener("click", () => setSpinePhotoMode(!spinePhotoMode));
[f.bg, f.fg].forEach((i) => i.addEventListener("input", () => { colorTouched = true; }));
f.bg.addEventListener("input", () => { f.fg.value = contrastText(f.bg.value); });
dlg.addEventListener("input", () => schedulePreview());
dlg.addEventListener("change", (e) => {
  if (e.target.name === "backMode") $("#backBox").hidden = backMode() !== "photo";
  schedulePreview();
});
$("#exportLib").addEventListener("click", exportLibrary);
$("#importLib").addEventListener("change", (e) => { if (e.target.files[0]) importLibrary(e.target.files[0]); e.target.value = ""; });
window.addEventListener("resize", () => [frontSt, spineSt, backSt].forEach((s) => s.ready && s.draw()));

refresh();
