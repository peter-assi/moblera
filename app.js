(async () => {
  'use strict';

  // Before the planner handled several plans, its state was stored under
  // LEGACY_KEY and belonged to LEGACY_PLAN.
  const KEY = 'moblera-v2', LEGACY_KEY = 'himlabacken-planner-v1', LEGACY_PLAN = 'himlabacken-7';
  const DEFAULT_PX_PER_M = 100;
  // publish.sh stamps the script URLs with a version so browsers refetch them.
  const VERSION = new URL(document.currentScript.src).search;
  const COLORS = ['#c9b79c', '#8fa3b8', '#9bb89f', '#d9a7a0', '#e3cf8d', '#b3a2c7', '#a8a8a8', '#7d6b5d'];
  const SVG = 'http://www.w3.org/2000/svg';

  const $ = id => document.getElementById(id);
  const svg = $('plan'), itemsG = $('items'), overlayG = $('overlay'), form = $('form'), F = form.elements;
  const uid = () => Math.random().toString(36).slice(2, 10);
  const el = (name, attrs = {}, parent) => {
    const n = document.createElementNS(SVG, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const fmt = n => String(Math.round(n * 10) / 10).replace('.', ',');

  // ---------- plans ----------
  const planIds = window.MOBLERA_PLAN_IDS || [];
  await Promise.all(planIds.map(id => new Promise(done => {
    const s = document.createElement('script');
    s.src = `plans/${id}/plan.js${VERSION}`;
    s.onload = s.onerror = done;
    document.head.append(s);
  })));
  const PLANS = planIds
    .filter(id => (window.MOBLERA_PLANS || {})[id])
    .map(id => {
      const p = window.MOBLERA_PLANS[id];
      return { ...p, id, name: p.name || id, src: `plans/${id}/${p.image || 'plan.png'}${VERSION}` };
    });
  await Promise.all(PLANS.filter(p => !(p.width > 0 && p.height > 0)).map(p => new Promise(done => {
    const img = new Image();
    img.onload = () => { p.width = img.naturalWidth; p.height = img.naturalHeight; done(); };
    img.onerror = done;
    img.src = p.src;
  })));
  for (let i = PLANS.length - 1; i >= 0; i--) if (!(PLANS[i].width > 0 && PLANS[i].height > 0)) PLANS.splice(i, 1);
  for (const p of PLANS) if (p.mask) p.mask = { ...p.mask, bits: Uint8Array.from(atob(p.mask.data), c => c.charCodeAt(0)) };
  if (!PLANS.length) {
    document.querySelector('main').textContent = 'Inga planritningar hittades. Se README.md för hur du lägger till en.';
    return;
  }

  // ---------- state ----------
  const newLayout = name => ({ id: uid(), name, items: [] });
  const freshState = () => ({ version: 2, wallSnap: true, furniture: [], plan: PLANS[0].id, plans: {} });
  const normalize = s => {
    if (s && Array.isArray(s.layouts) && Array.isArray(s.furniture)) {
      s = {
        version: 2, wallSnap: s.wallSnap, showDims: s.showDims, furniture: s.furniture, plan: LEGACY_PLAN,
        plans: { [LEGACY_PLAN]: { pxPerM: s.pxPerM, layouts: s.layouts, active: s.active } },
      };
    }
    if (!s || !Array.isArray(s.furniture) || !s.plans || typeof s.plans !== 'object') s = freshState();
    if (!PLANS.some(p => p.id === s.plan)) s.plan = PLANS[0].id;
    for (const p of PLANS) {
      const ps = s.plans[p.id] || (s.plans[p.id] = {});
      if (!(ps.pxPerM > 0)) ps.pxPerM = p.pxPerM > 0 ? p.pxPerM : DEFAULT_PX_PER_M;
      if (!Array.isArray(ps.layouts) || !ps.layouts.length) ps.layouts = [newLayout('Möblering 1')];
      if (!ps.layouts.some(l => l.id === ps.active)) ps.active = ps.layouts[0].id;
    }
    return s;
  };
  const mergeSeeds = s => {
    (window.MY_FURNITURE || []).forEach((seed, i) => {
      if (!seed || !(seed.w > 0) || !(seed.d > 0)) return;
      const id = 'file:' + (seed.id || seed.name || i);
      const existing = s.furniture.find(f => f.id === id);
      const f = {
        id,
        name: seed.name || String(seed.id || 'Möbel'),
        w: +seed.w, d: +seed.d,
        qty: Math.max(1, Math.round(seed.qty || 1)),
        shape: seed.shape === 'ellipse' ? 'ellipse' : 'rect',
        color: seed.color || (existing && existing.color) || COLORS[i % COLORS.length],
      };
      if (existing) Object.assign(existing, f); else s.furniture.push(f);
    });
    return s;
  };

  let state;
  try { state = normalize(JSON.parse(localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY))); } catch { state = normalize(null); }
  mergeSeeds(state);

  let last = JSON.stringify(state);
  const undoStack = [], redoStack = [];
  const persist = () => { try { localStorage.setItem(KEY, last); } catch { /* storage unavailable */ } };
  const commit = () => {
    const now = JSON.stringify(state);
    if (now === last) return;
    undoStack.push(last);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
    last = now;
    persist();
  };
  const timeTravel = (from, to) => {
    if (!from.length) return;
    to.push(last);
    last = from.pop();
    const before = state.plan;
    state = JSON.parse(last);
    persist();
    selected = null;
    if (state.plan !== before) { measure = null; fitView(); }
    renderAll();
  };
  persist();

  let selected = null;      // id of the selected placed item
  let editing = null;       // id of the furniture being edited in the form
  let formColor = COLORS[0];
  let measuring = false;
  let measure = null;       // {a:{x,y}, b:{x,y}} in cm
  let drag = null;
  const view = { x: 0, y: 0, w: 1000 };

  const plan = () => PLANS.find(p => p.id === state.plan);
  const planState = () => state.plans[state.plan];
  const layout = () => planState().layouts.find(l => l.id === planState().active);
  const furn = id => state.furniture.find(f => f.id === id);
  const selItem = () => layout().items.find(i => i.id === selected) || null;
  const planW = () => plan().width / planState().pxPerM * 100;
  const planH = () => plan().height / planState().pxPerM * 100;

  // ---------- walls ----------
  const blocked = (mask, k, x, y) => {
    const cx = Math.floor(x * k), cy = Math.floor(y * k);
    if (cx < 0 || cy < 0 || cx >= mask.w || cy >= mask.h) return true;
    const i = cy * mask.w + cx;
    return (mask.bits[i >> 3] >> (7 - (i & 7)) & 1) === 1;
  };
  const hitsWall = (f, x, y, rot) => {
    const mask = plan().mask;
    if (!mask) return false;
    const k = planState().pxPerM / 100 / mask.cell;
    const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const hw = Math.max(f.w / 2 - 1.5, 0.5), hd = Math.max(f.d / 2 - 1.5, 0.5);
    const nx = Math.max(1, Math.ceil(hw / 2)), ny = Math.max(1, Math.ceil(hd / 2));
    for (let i = 0; i <= nx; i++) {
      const lx = -hw + 2 * hw * i / nx;
      for (let j = 0; j <= ny; j++) {
        const ly = -hd + 2 * hd * j / ny;
        if (f.shape === 'ellipse' && (lx / hw) ** 2 + (ly / hd) ** 2 > 1) continue;
        if (blocked(mask, k, x + lx * c - ly * s, y + lx * s + ly * c)) return true;
      }
    }
    return false;
  };
  // Move towards (tx,ty) but stop flush against walls. Pushing well past a wall goes through it.
  const resolveMove = (it, f, tx, ty) => {
    if (!hitsWall(f, tx, ty, it.rot) || hitsWall(f, it.x, it.y, it.rot)) return [tx, ty];
    const advance = (x0, y0, x1, y1) => {
      if (!hitsWall(f, x1, y1, it.rot)) return [x1, y1];
      let lo = 0, hi = 1;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (hitsWall(f, x0 + (x1 - x0) * mid, y0 + (y1 - y0) * mid, it.rot)) hi = mid; else lo = mid;
      }
      return [x0 + (x1 - x0) * lo, y0 + (y1 - y0) * lo];
    };
    let [x, y] = advance(it.x, it.y, tx, ty);
    [x, y] = advance(x, y, tx, y);
    [x, y] = advance(x, y, x, ty);
    return Math.hypot(tx - x, ty - y) > 45 ? [tx, ty] : [x, y];
  };

  // ---------- view ----------
  const cmPerPx = () => view.w / (svg.clientWidth || 1);
  const toWorld = e => {
    const r = svg.getBoundingClientRect(), u = cmPerPx();
    return { x: view.x + (e.clientX - r.left) * u, y: view.y + (e.clientY - r.top) * u };
  };
  const fitView = () => {
    const cw = svg.clientWidth || 1, ch = svg.clientHeight || 1, pw = planW(), ph = planH();
    view.w = Math.max(pw, ph * cw / ch) * 1.04;
    view.x = (pw - view.w) / 2;
    view.y = (ph - view.w * ch / cw) / 2;
  };
  const renderView = () => {
    const cw = svg.clientWidth || 1, ch = svg.clientHeight || 1;
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.w * ch / cw}`);
    $('planimg').setAttribute('width', planW());
    $('planimg').setAttribute('height', planH());
    const pxPerM = 100 / cmPerPx();
    const m = [0.1, 0.25, 0.5, 1, 2, 5, 10].find(v => v * pxPerM >= 60) || 10;
    $('scalebar').querySelector('span').textContent = m < 1 ? `${m * 100} cm` : `${m} m`;
    $('scalebar').querySelector('i').style.width = m * pxPerM + 'px';
  };

  // ---------- rendering ----------
  const renderItems = () => {
    itemsG.textContent = '';
    for (const it of layout().items) {
      const f = furn(it.fid);
      if (!f) continue;
      const bad = hitsWall(f, it.x, it.y, it.rot);
      const g = el('g', { class: 'item' + (bad ? ' bad' : ''), transform: `translate(${it.x} ${it.y}) rotate(${it.rot})`, 'data-id': it.id }, itemsG);
      if (f.shape === 'ellipse') el('ellipse', { class: 'shape', rx: f.w / 2, ry: f.d / 2, fill: f.color }, g);
      else el('rect', { class: 'shape', x: -f.w / 2, y: -f.d / 2, width: f.w, height: f.d, rx: Math.min(3, f.w / 6, f.d / 6), fill: f.color }, g);

      const along = f.d > f.w ? 90 : 0, long = Math.max(f.w, f.d), short = Math.min(f.w, f.d);
      const total = ((it.rot + along) % 360 + 360) % 360;
      const textRot = along + (total > 90 && total <= 270 ? 180 : 0);
      const fs = Math.max(2, Math.min(long * 0.9 / (Math.max(f.name.length, 3) * 0.56), short * 0.4, 22));
      const showDim = fs * 2.1 < short;
      const tg = el('g', { transform: `rotate(${textRot})` }, g);
      el('text', { 'font-size': fs, y: showDim ? -fs * 0.15 : fs * 0.35 }, tg).textContent = f.name;
      if (showDim) el('text', { class: 'dim', 'font-size': fs * 0.7, y: fs * 0.8 }, tg).textContent = `${fmt(f.w)}×${fmt(f.d)}`;
    }
  };

  const renderDims = () => {
    const g = $('dims');
    g.textContent = '';
    if (state.showDims === false) return;
    const k = 100 / planState().pxPerM, u = cmPerPx(), tick = 5 * u, fs = Math.max(11, 12 * u);
    for (const [px1, py1, px2, py2] of plan().dims || []) {
      const x1 = px1 * k, y1 = py1 * k, x2 = px2 * k, y2 = py2 * k, horiz = py1 === py2;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      el('line', { class: 'dimline', x1, y1, x2, y2 }, g);
      for (const [x, y] of [[x1, y1], [x2, y2]]) {
        el('line', { class: 'dimline', x1: x - (horiz ? 0 : tick), y1: y - (horiz ? tick : 0), x2: x + (horiz ? 0 : tick), y2: y + (horiz ? tick : 0) }, g);
      }
      el('text', {
        class: 'dimtext', 'font-size': fs, 'stroke-width': fs / 4,
        transform: horiz ? `translate(${mx} ${my - fs * 0.35})` : `translate(${mx - fs * 0.35} ${my}) rotate(-90)`,
      }, g).textContent = Math.round(Math.hypot(x2 - x1, y2 - y1));
    }
  };

  const renderOverlay = () => {
    overlayG.textContent = '';
    const u = cmPerPx();
    const it = selItem(), f = it && furn(it.fid);
    if (f) {
      const g = el('g', { transform: `translate(${it.x} ${it.y}) rotate(${it.rot})` }, overlayG);
      el('rect', { class: 'selbox', x: -f.w / 2, y: -f.d / 2, width: f.w, height: f.d }, g);
      const hy = -f.d / 2 - 26 * u;
      el('line', { class: 'rotline', x1: 0, y1: -f.d / 2, x2: 0, y2: hy }, g);
      el('circle', { class: 'rothandle', cx: 0, cy: hy, r: 7 * u }, g);
    }
    if (measure) {
      const { a, b } = measure, len = Math.hypot(b.x - a.x, b.y - a.y);
      el('line', { class: 'mline', x1: a.x, y1: a.y, x2: b.x, y2: b.y }, overlayG);
      el('circle', { class: 'mdot', cx: a.x, cy: a.y, r: 3.5 * u }, overlayG);
      el('circle', { class: 'mdot', cx: b.x, cy: b.y, r: 3.5 * u }, overlayG);
      el('text', { class: 'mtext', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 8 * u, 'font-size': 14 * u, 'stroke-width': 4 * u }, overlayG)
        .textContent = `${Math.round(len)} cm`;
    }
  };

  const renderPlan = () => {
    const p = plan(), sel = $('plansel');
    if (sel.options.length !== PLANS.length) {
      sel.textContent = '';
      for (const o of PLANS) sel.add(new Option(o.name, o.id));
    }
    sel.value = p.id;
    if ($('planimg').getAttribute('href') !== p.src) $('planimg').setAttribute('href', p.src);
    $('compass').style.display = typeof p.north === 'number' ? '' : 'none';
    $('north').setAttribute('transform', `rotate(${p.north || 0})`);
    const link = $('planlink');
    if (p.url) link.href = p.url; else link.removeAttribute('href');
    link.hidden = !p.url;
    document.title = `${p.name} – Möblera`;
  };

  const renderTabs = () => {
    const tabs = $('tabs'), ps = planState();
    tabs.textContent = '';
    for (const l of ps.layouts) {
      const t = document.createElement('div');
      t.className = 'tab' + (l.id === ps.active ? ' active' : '');
      t.title = 'Dubbelklicka för att byta namn';
      t.append(l.name);
      t.onclick = () => { if (l.id === ps.active) return; ps.active = l.id; selected = null; commit(); renderAll(); };
      t.ondblclick = () => {
        const name = prompt('Möbleringens namn', l.name);
        if (name && name.trim()) { l.name = name.trim(); commit(); renderTabs(); }
      };
      if (l.id === ps.active && ps.layouts.length > 1) {
        const x = document.createElement('small');
        x.textContent = '✕';
        x.title = 'Ta bort den här möbleringen';
        x.onclick = e => {
          e.stopPropagation();
          if (!confirm(`Ta bort ”${l.name}”?`)) return;
          ps.layouts = ps.layouts.filter(o => o !== l);
          ps.active = ps.layouts[0].id;
          selected = null; commit(); renderAll();
        };
        t.append(x);
      }
      tabs.append(t);
    }
    const mk = (label, title, fn) => {
      const b = document.createElement('button');
      b.textContent = label; b.title = title; b.onclick = fn;
      tabs.append(b);
    };
    const add = (name, items) => {
      const l = newLayout(name);
      l.items = items;
      ps.layouts.push(l);
      ps.active = l.id;
      selected = null; commit(); renderAll();
    };
    mk('+ Ny', 'Ny tom möblering', () => add(`Möblering ${ps.layouts.length + 1}`, []));
    mk('⧉ Kopiera', 'Kopiera den här möbleringen för att testa en variant', () =>
      add(layout().name + ' kopia', layout().items.map(i => ({ ...i, id: uid() }))));
  };

  const placedCount = fid => layout().items.filter(i => i.fid === fid).length;

  const renderFurniture = () => {
    const ul = $('furniture');
    ul.textContent = '';
    $('empty').hidden = state.furniture.length > 0;
    for (const f of state.furniture) {
      const n = placedCount(f.id), li = document.createElement('li');
      if (n >= f.qty) li.className = 'used';
      li.title = n >= f.qty ? 'Alla är placerade i den här möbleringen' : 'Klicka för att placera på planritningen';
      const sw = document.createElement('span');
      sw.className = 'sw ' + f.shape;
      sw.style.background = f.color;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = f.name;
      const dim = document.createElement('span');
      dim.className = 'dim';
      dim.textContent = `${fmt(f.w)}×${fmt(f.d)}` + (f.qty > 1 || n > 1 ? ` · ${n}/${f.qty}` : n ? ' · ✓' : '');
      const edit = document.createElement('button');
      edit.className = 'edit';
      edit.textContent = '✎';
      edit.title = 'Redigera';
      edit.onclick = e => { e.stopPropagation(); startEdit(f); };
      li.append(sw, name, dim, edit);
      li.onclick = () => place(f);
      ul.append(li);
    }
  };

  const renderPanels = () => {
    const it = selItem(), f = it && furn(it.fid);
    $('selpanel').hidden = !f;
    if (f) {
      $('selname').textContent = `${f.name} — ${fmt(f.w)} × ${fmt(f.d)} cm`;
      if (document.activeElement !== $('selrot')) $('selrot').value = Math.round(it.rot);
      $('dup').disabled = placedCount(f.id) >= f.qty;
    }
    $('measurepanel').hidden = !measure;
    if (measure) {
      const len = Math.hypot(measure.b.x - measure.a.x, measure.b.y - measure.a.y);
      $('measuretext').textContent = `${Math.round(len)} cm (${(len / 100).toFixed(2).replace('.', ',')} m)`;
    }
    $('measure').classList.toggle('on', measuring);
    svg.classList.toggle('measuring', measuring);
    $('wallsnap').checked = !!state.wallSnap;
    $('showdims').checked = state.showDims !== false;
    $('undo').disabled = !undoStack.length;
    $('redo').disabled = !redoStack.length;
  };

  const renderScene = () => { renderView(); renderDims(); renderItems(); renderOverlay(); renderPanels(); };
  const renderAll = () => { renderPlan(); renderTabs(); renderFurniture(); renderScene(); };

  // ---------- actions ----------
  const place = f => {
    if (placedCount(f.id) >= f.qty) return;
    const cw = svg.clientWidth || 1, ch = svg.clientHeight || 1;
    const n = layout().items.length % 6;
    const it = { id: uid(), fid: f.id, x: view.x + view.w / 2 + n * 8, y: view.y + view.w * ch / cw / 2 + n * 8, rot: 0 };
    layout().items.push(it);
    selected = it.id;
    commit(); renderAll();
  };
  const removeSelected = () => {
    if (!selItem()) return;
    layout().items = layout().items.filter(i => i.id !== selected);
    selected = null;
    commit(); renderAll();
  };
  const rotateSelected = deg => {
    const it = selItem();
    if (!it) return;
    it.rot = ((it.rot + deg) % 360 + 360) % 360;
    commit(); renderScene();
  };
  const duplicateSelected = () => {
    const it = selItem(), f = it && furn(it.fid);
    if (!f || placedCount(f.id) >= f.qty) return;
    const copy = { ...it, id: uid(), x: it.x + 15, y: it.y + 15 };
    layout().items.push(copy);
    selected = copy.id;
    commit(); renderAll();
  };

  // ---------- furniture form ----------
  const renderSwatches = () => {
    const box = $('swatches');
    box.textContent = '';
    for (const c of COLORS) {
      const b = document.createElement('b');
      b.style.background = c;
      if (c === formColor) b.className = 'active';
      b.onclick = () => { formColor = c; renderSwatches(); };
      box.append(b);
    }
  };
  const resetForm = () => {
    editing = null;
    form.reset();
    formColor = COLORS[state.furniture.length % COLORS.length];
    $('formtitle').textContent = 'Lägg till möbel';
    $('formsubmit').textContent = 'Lägg till';
    $('formcancel').hidden = $('formdelete').hidden = true;
    renderSwatches();
  };
  const startEdit = f => {
    editing = f.id;
    F.name.value = f.name; F.w.value = f.w; F.d.value = f.d; F.qty.value = f.qty; F.shape.value = f.shape;
    formColor = f.color;
    $('formtitle').textContent = 'Redigera möbel';
    $('formsubmit').textContent = 'Spara';
    $('formcancel').hidden = $('formdelete').hidden = false;
    renderSwatches();
    F.name.focus();
  };
  form.onsubmit = e => {
    e.preventDefault();
    const data = {
      name: F.name.value.trim(), w: +F.w.value, d: +F.d.value,
      qty: Math.max(1, Math.round(+F.qty.value || 1)), shape: F.shape.value, color: formColor,
    };
    if (!data.name || !(data.w > 0) || !(data.d > 0)) return;
    const f = editing && furn(editing);
    if (f) Object.assign(f, data); else state.furniture.push({ id: uid(), ...data });
    commit(); resetForm(); renderAll();
    if (!f) F.name.focus();
  };
  $('formcancel').onclick = resetForm;
  $('formdelete').onclick = () => {
    const f = furn(editing);
    if (!f || !confirm(`Ta bort ”${f.name}” från dina möbler och från alla möbleringar?`)) return;
    state.furniture = state.furniture.filter(o => o !== f);
    for (const ps of Object.values(state.plans)) for (const l of ps.layouts || []) l.items = l.items.filter(i => i.fid !== f.id);
    commit(); resetForm(); renderAll();
  };

  // ---------- pointer ----------
  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.button !== 1) return;
    const p = toWorld(e);
    const itemEl = e.target.closest && e.target.closest('.item');
    if (e.button === 1) {
      drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    } else if (measuring) {
      measure = { a: p, b: { ...p } };
      drag = { type: 'measure' };
    } else if (e.target.classList.contains('rothandle')) {
      drag = { type: 'rotate', it: selItem() };
    } else if (itemEl) {
      selected = itemEl.dataset.id;
      const it = selItem();
      drag = { type: 'move', it, start: p, ox: it.x, oy: it.y };
      renderOverlay(); renderPanels();
    } else {
      drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y, click: true };
    }
    svg.setPointerCapture(e.pointerId);
    if (drag.type === 'pan') svg.classList.add('panning');
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  });

  svg.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = toWorld(e);
    if (drag.type === 'pan') {
      const u = cmPerPx();
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 3) drag.click = false;
      view.x = drag.vx - (e.clientX - drag.sx) * u;
      view.y = drag.vy - (e.clientY - drag.sy) * u;
      renderView();
    } else if (drag.type === 'move') {
      const it = drag.it, f = furn(it.fid);
      const tx = drag.ox + p.x - drag.start.x, ty = drag.oy + p.y - drag.start.y;
      [it.x, it.y] = state.wallSnap && !e.altKey ? resolveMove(it, f, tx, ty) : [tx, ty];
      renderItems(); renderOverlay();
    } else if (drag.type === 'rotate') {
      const it = drag.it;
      let a = Math.atan2(p.y - it.y, p.x - it.x) * 180 / Math.PI + 90;
      a = (a % 360 + 360) % 360;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      else {
        const q = Math.round(a / 90) * 90;
        a = Math.abs(a - q) < 5 ? q : Math.round(a);
      }
      it.rot = a % 360;
      renderItems(); renderOverlay(); renderPanels();
    } else if (drag.type === 'measure') {
      let b = p;
      if (e.shiftKey) {
        const { a } = measure;
        b = Math.abs(p.x - a.x) > Math.abs(p.y - a.y) ? { x: p.x, y: a.y } : { x: a.x, y: p.y };
      }
      measure.b = b;
      renderOverlay(); renderPanels();
    }
  });

  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    svg.classList.remove('panning');
    if (d.type === 'pan' && d.click) selected = null;
    if (d.type === 'measure' && Math.hypot(measure.b.x - measure.a.x, measure.b.y - measure.a.y) < 1) measure = null;
    if (d.type === 'move' || d.type === 'rotate') commit();
    renderScene();
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const p = toWorld(e), cw = svg.clientWidth || 1;
    const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const w = Math.min(Math.max(view.w * k, cw * 0.05), planW() * 4);
    const r = w / view.w;
    view.x = p.x - (p.x - view.x) * r;
    view.y = p.y - (p.y - view.y) * r;
    view.w = w;
    renderView(); renderDims(); renderOverlay();
  }, { passive: false });

  // ---------- keyboard ----------
  window.addEventListener('keydown', e => {
    if (e.target.closest('input, select, textarea')) return;
    const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    const it = selItem();
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? timeTravel(redoStack, undoStack) : timeTravel(undoStack, redoStack); }
    else if (mod && k === 'y') { e.preventDefault(); timeTravel(redoStack, undoStack); }
    else if (mod && k === 'd') { e.preventDefault(); duplicateSelected(); }
    else if (mod) return;
    else if (k === 'escape') {
      if (measuring) measuring = false; else if (measure) measure = null; else selected = null;
      renderScene();
    }
    else if (k === 'm') { measuring = !measuring; renderPanels(); }
    else if (k === 'f') { fitView(); renderScene(); }
    else if (k === 'r') rotateSelected(e.shiftKey ? -90 : 90);
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); removeSelected(); }
    else if (it && k.startsWith('arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      if (k === 'arrowleft') it.x -= step;
      if (k === 'arrowright') it.x += step;
      if (k === 'arrowup') it.y -= step;
      if (k === 'arrowdown') it.y += step;
      commit(); renderScene();
    }
  });

  // ---------- toolbar ----------
  $('undo').onclick = () => timeTravel(undoStack, redoStack);
  $('redo').onclick = () => timeTravel(redoStack, undoStack);
  $('measure').onclick = () => { measuring = !measuring; renderPanels(); };
  $('fit').onclick = () => { fitView(); renderScene(); };
  $('wallsnap').onchange = e => { state.wallSnap = e.target.checked; commit(); };
  $('showdims').onchange = e => { state.showDims = e.target.checked; commit(); renderDims(); };
  $('plansel').onchange = e => {
    state.plan = e.target.value;
    selected = null; measure = null;
    commit(); fitView(); renderAll();
  };
  $('rot90').onclick = () => rotateSelected(90);
  $('dup').onclick = duplicateSelected;
  $('remove').onclick = removeSelected;
  $('toback').onclick = () => {
    const it = selItem();
    if (!it) return;
    layout().items = [it, ...layout().items.filter(i => i !== it)];
    commit(); renderScene();
  };
  $('selrot').oninput = e => {
    const it = selItem(), v = parseFloat(e.target.value);
    if (!it || !isFinite(v)) return;
    it.rot = (v % 360 + 360) % 360;
    renderItems(); renderOverlay();
  };
  $('selrot').onchange = () => { commit(); renderPanels(); };
  $('clearmeasure').onclick = () => { measure = null; renderScene(); };
  $('calibrate').onclick = () => {
    if (!measure) return;
    const len = Math.hypot(measure.b.x - measure.a.x, measure.b.y - measure.a.y);
    const real = parseFloat((prompt(`Linjen mäter just nu ${Math.round(len)} cm.\nVad är den verkliga längden i cm?`) || '').replace(',', '.'));
    if (!(real > 0)) return;
    const k = real / len;
    planState().pxPerM /= k;
    for (const l of planState().layouts) for (const i of l.items) { i.x *= k; i.y *= k; }
    for (const p of [measure.a, measure.b]) { p.x *= k; p.y *= k; }
    view.x *= k; view.y *= k; view.w *= k;
    commit(); renderScene();
  };

  $('export').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
    a.download = `moblera-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('import').onclick = () => $('importfile').click();
  $('importfile').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.furniture) || !(Array.isArray(data.layouts) || data.plans)) throw new Error('inte en fil från planeraren');
      state = mergeSeeds(normalize(data));
      selected = null; measure = null;
      commit(); resetForm(); fitView(); renderAll();
    } catch (err) {
      alert('Kunde inte importera filen: ' + err.message);
    }
  };

  new ResizeObserver(renderScene).observe(svg);
  resetForm();
  fitView();
  renderAll();
})();
