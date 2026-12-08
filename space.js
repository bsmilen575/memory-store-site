// The second view: the society's collective memory as one space. Every dot is one memory of
// one character, placed so that memories close in meaning sit close together, whatever
// language they were told in (the layout is made by society/space.py). Type a cue to see
// which memories, across everyone, lie nearest it: the same similarity a daydream starts from.
const Space = (() => {
  const canvas = $("space"), ctx = canvas.getContext("2d");
  const TRACKS = { named: "#7d9370", anonymized: "#6f93a8", fictional: "#b9837c", object: "#b79a4e" };
  const TONGUES = ["#7d9370", "#b9837c", "#6f93a8", "#b79a4e", "#8f7fa8", "#5f9a94", "#a8747f", "#888"];
  const NAMES = { en: "english", fr: "french", es: "spanish", grc: "ancient greek", da: "danish", id: "indonesian", it: "italian", ja: "japanese",
                  named: "named people", anonymized: "people without a name", fictional: "play characters", object: "museum objects" };

  let data = null, width = 0, height = 0, on = false;
  let view = { k: 1, x: 0, y: 0 };            // zoom, and the offset of the plane on the canvas
  let colourBy = "language", colours = {}, found = [], chosen = null, hover = null;
  const key = new Map();                       // "character id#memory number" -> point

  function fit() {
    const box = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    if (!box.width) return;
    width = box.width; height = box.height;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }
  new ResizeObserver(fit).observe(canvas);

  // The plane is a square, drawn to the right of the search panel with a margin round it.
  const frame = () => { const left = 330, side = Math.max(100, Math.min(width - left - 30, height - 150)); return { left: left + (width - left - 30 - side) / 2, top: 110 + (height - 150 - side) / 2, side }; };
  const sx = x => { const f = frame(); return (f.left + x * f.side) * view.k + view.x; };
  const sy = y => { const f = frame(); return (f.top + y * f.side) * view.k + view.y; };

  function colourOf(i) {
    const person = society[data.characters[data.whose[i]]] || {};
    return colours[colourBy === "language" ? person.language : person.track] || "#999";
  }

  function legend() {
    const counts = {};
    for (const who of data.whose) {
      const person = society[data.characters[who]] || {}, value = colourBy === "language" ? person.language : person.track;
      counts[value] = (counts[value] || 0) + 1;
    }
    const order = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    colours = Object.fromEntries(order.map((value, i) => [value, colourBy === "language" ? TONGUES[Math.min(i, TONGUES.length - 1)] : TRACKS[value]]));
    $("legend").innerHTML = order.map(value => `<span><i style="background:${colours[value]}"></i>${esc(NAMES[value] || value)} <small>${counts[value].toLocaleString()}</small></span>`).join("");
  }

  function draw() {
    if (!on || !data || !width) return;
    ctx.clearRect(0, 0, width, height);
    const size = Math.max(1.1, Math.min(4, 0.9 * Math.sqrt(view.k)));
    ctx.globalAlpha = found.length ? 0.16 : 0.42;
    for (let i = 0; i < data.x.length; i++) {
      const x = sx(data.x[i]), y = sy(data.y[i]);
      if (x < 0 || y < 0 || x > width || y > height) continue;
      ctx.fillStyle = colourOf(i);
      ctx.fillRect(x, y, size, size);
    }
    ctx.globalAlpha = 1;

    // The daydreams of the team now on stage: each member's memories, joined in the order they came.
    for (const member of run.final?.members || []) {
      const path = (member.daydream_trace || []).map(d => key.get(`${member.id}#${d.passage}`)).filter(i => i != null);
      if (path.length < 1) continue;
      ctx.strokeStyle = "rgba(22, 22, 22, .55)"; ctx.lineWidth = 1; ctx.beginPath();
      path.forEach((i, step) => step ? ctx.lineTo(sx(data.x[i]), sy(data.y[i])) : ctx.moveTo(sx(data.x[i]), sy(data.y[i])));
      ctx.stroke();
      ctx.fillStyle = "#161616";
      for (const i of path) { ctx.beginPath(); ctx.arc(sx(data.x[i]), sy(data.y[i]), 2.4, 0, 7); ctx.fill(); }
      ctx.font = "11px Menlo, Consolas, monospace";
      ctx.fillText(label(member.id, member.name).name, sx(data.x[path[0]]) + 6, sy(data.y[path[0]]) - 6);
    }

    // What the cue found.
    ctx.strokeStyle = "#161616"; ctx.lineWidth = 1;
    for (const hit of found) {
      const x = sx(data.x[hit.i]), y = sy(data.y[hit.i]);
      ctx.fillStyle = colourOf(hit.i); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); ctx.stroke();
    }
    for (const [i, r] of [[hover, 6], [chosen, 8]]) {
      if (i == null) continue;
      ctx.beginPath(); ctx.arc(sx(data.x[i]), sy(data.y[i]), r, 0, 7); ctx.stroke();
    }
  }

  function nearest(px, py, within = 9) {
    let best = null, bestD = within * within;
    for (let i = 0; i < data.x.length; i++) {
      const dx = sx(data.x[i]) - px, dy = sy(data.y[i]) - py, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  const who = i => { const id = data.characters[data.whose[i]], text = label(id); return `${esc(text.name)} <small>${esc(text.sub)}</small>`; };

  async function open(i) {
    chosen = i; draw();
    if (STATIC) {   // the static copy carries the map, not the 133,000 texts
      const id = data.characters[data.whose[i]];
      $("one").hidden = false;
      $("one").innerHTML = `<p>${who(i)} <small>· memory ${data.n[i]}</small></p><p class="sub">this copy carries the map only; the full platform shows the memory's words.</p>
        <p><button class="link" type="button" data-id="${esc(id)}">open this character</button></p>`;
      return;
    }
    const memory = await fetch(`/space/memory?i=${i}`).then(r => r.json());
    $("one").hidden = false;
    $("one").innerHTML = `<p>${who(i)} <small>· memory ${memory.n}</small></p><p class="text">${esc(tidy(memory.text))}</p>
      <p><button class="link" type="button" data-id="${esc(memory.id)}">open this character</button> · <button class="link" type="button" data-cue="1">use as the cue</button></p>`;
    $("one").dataset.text = memory.text;
  }

  async function search(cue) {
    if (!cue.trim()) { found = []; $("hits").innerHTML = ""; draw(); return; }
    $("hits").innerHTML = `<li class="sub">searching…</li>`;
    found = await fetch(`/space/search?k=40&q=${encodeURIComponent(cue)}`).then(r => r.json());
    $("hits").innerHTML = found.map(hit => `<li><button type="button" data-i="${hit.i}">${who(hit.i)} <small>· ${hit.score.toFixed(2)}</small><br><span class="sub">${esc(short(tidy(hit.text), 150))}</span></button></li>`).join("");
    draw();
  }

  // Looking around: scroll to zoom towards the pointer, drag to move.
  let drag = null;
  canvas.addEventListener("wheel", event => {
    event.preventDefault();
    const box = canvas.getBoundingClientRect(), px = event.clientX - box.left, py = event.clientY - box.top;
    const k = Math.max(0.8, Math.min(60, view.k * Math.exp(-event.deltaY * 0.0022)));
    view.x = px - (px - view.x) * k / view.k; view.y = py - (py - view.y) * k / view.k; view.k = k;
    draw();
  }, { passive: false });
  canvas.addEventListener("pointerdown", event => { drag = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: false }; canvas.setPointerCapture(event.pointerId); });
  canvas.addEventListener("pointermove", event => {
    const box = canvas.getBoundingClientRect();
    if (drag) {
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      view.x = drag.vx + dx; view.y = drag.vy + dy; draw();
    } else if (data) {
      const i = nearest(event.clientX - box.left, event.clientY - box.top);
      if (i !== hover) { hover = i; canvas.style.cursor = i == null ? "grab" : "pointer"; draw(); }
    }
  });
  canvas.addEventListener("pointerup", event => {
    const box = canvas.getBoundingClientRect();
    if (drag && !drag.moved && data) { const i = nearest(event.clientX - box.left, event.clientY - box.top); if (i != null) open(i); }
    drag = null;
  });

  let typing = null;
  $("cue").addEventListener("input", event => { clearTimeout(typing); typing = setTimeout(() => search(event.target.value), 350); });
  $("hits").addEventListener("click", event => { const i = event.target.closest("button")?.dataset.i; if (i != null) open(Number(i)); });
  $("one").addEventListener("click", event => {
    if (event.target.dataset.id) openCard(event.target.dataset.id);
    if (event.target.dataset.cue) { $("cue").value = short($("one").dataset.text, 200); search($("cue").value); }
  });
  $("colour").addEventListener("change", event => { colourBy = event.target.value; legend(); draw(); });

  return {
    async show(yes) {
      on = yes;
      $("spaceview").hidden = !yes;
      if (!yes) return;
      if (!data) {
        $("spacenote").textContent = "loading the memories…";
        const response = await fetch(api("/space/points"));
        if (STATIC) $("cue").hidden = true;      // searching by meaning needs the embedding model on a server
        if (!response.ok) { $("spacenote").textContent = "the memory space has not been laid out yet: run python society/space.py"; return; }
        data = await response.json();
        data.whose.forEach((who, i) => key.set(`${data.characters[who]}#${data.n[i]}`, i));
        $("spacenote").textContent = `${data.x.length.toLocaleString()} memories of ${data.characters.length.toLocaleString()} characters. each dot is one memory; near dots are close in meaning. scroll to zoom, drag to move, click a dot to ${STATIC ? "see whose it is" : "read it"}.`;
        legend();
      }
      fit();
    },
    redraw: draw,
  };
})();
