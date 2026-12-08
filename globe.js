// The globe: an orthographic sphere painted as a loose watercolour, with one faint mark for
// every life in the society. Drawn on a plain 2D canvas; d3-geo does the projection only.
//
//   Globe.people(list)        the society: [{id, lat, lon}, ...]
//   Globe.spin(ms)            one full turn; resolves when it comes to rest
//   Globe.where(lon, lat)     where a place is on the stage right now, in % of the stage
//   Globe.rest(size, x, y)    settle to a size (1 = full) and a centre, in % of the stage
//   Globe.spot(id), .disc()   where one life's mark is, and where the globe is, in pixels (for the faces round it)
const Globe = (() => {
  const canvas = document.getElementById("globe");
  const ctx = canvas.getContext("2d");
  const projection = d3.geoOrthographic().clipAngle(90).precision(0.6);
  const path = d3.geoPath(projection, ctx);
  const sphere = { type: "Sphere" };

  let land = null, society = [];
  const byId = new Map();
  let width = 0, height = 0;
  let turn = 20;                      // degrees of longitude facing the viewer
  const tilt = -16;
  const now = { size: 1, x: 50, y: 54 }, goal = { size: 1, x: 50, y: 54 };
  let spinning = null;                // {from, start, ms, done}
  let lastPaint = 0;
  let held = false, stillUntil = 0;   // held: no drift while the person is choosing; still for a while after a drag

  // Drag to turn the world by hand. A press that does not move is a click on a place.
  let drag = null;
  canvas.addEventListener("pointerdown", event => {
    if (spinning) return;
    drag = { x: event.clientX, turn, moved: false };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    if (Math.abs(dx) > 3) drag.moved = true;
    turn = drag.turn + dx * 60 / Math.max(60, radius());
    stillUntil = performance.now() + 6000;
    paint();
  });
  canvas.addEventListener("pointerup", event => {
    if (drag && !drag.moved) {
      const box = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new CustomEvent("place", { detail: api.near(event.clientX - box.left, event.clientY - box.top) }));
    }
    drag = null;
  });

  fetch("vendor/land-110m.json").then(r => r.json()).then(world => {
    land = topojson.feature(world, world.objects.land);
  });

  // Granulation: pigment settles unevenly into the paper. Made once, laid over the globe
  // each time it is painted, and fixed to the page (it does not turn with the world).
  const grain = document.createElement("canvas");
  grain.width = grain.height = 512;
  {
    const g = grain.getContext("2d");
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    g.fillStyle = "#fff"; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 220; i++) {       // soft blooms where water pooled
      const x = rand() * 512, y = rand() * 512, r = 14 + rand() * 70;
      const bloom = g.createRadialGradient(x, y, 0, x, y, r);
      const tint = ["120, 150, 160", "170, 160, 120", "140, 160, 130"][i % 3];
      bloom.addColorStop(0, `rgba(${tint}, ${0.05 + rand() * 0.07})`); bloom.addColorStop(1, `rgba(${tint}, 0)`);
      g.fillStyle = bloom; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let i = 0; i < 9000; i++) {      // the tooth of the paper
      g.fillStyle = `rgba(90, 100, 100, ${rand() * 0.07})`;
      g.fillRect(rand() * 512, rand() * 512, 1.2, 1.2);
    }
  }

  // The globe carries the faintest suggestion of a brain: soft folds wandering over its surface
  // (they turn with the world), a shallow groove down the middle (it does not), a touch of rose
  // in the wash, and a slightly wider shape. /ui/?look=globe draws the plain globe instead.
  const brain = new URLSearchParams(location.search).get("look") !== "globe";
  const folds = { type: "MultiLineString", coordinates: [] };
  if (brain) {
    let seed = 29;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 46; i++) {
      // Each fold is a slow, wandering line: it keeps turning a little, the way a gyrus does.
      let lon = rand() * 360 - 180, lat = Math.asin(rand() * 1.7 - 0.85) * 180 / Math.PI;
      let heading = rand() * 2 * Math.PI, bend = (rand() - 0.5) * 0.5;
      const line = [];
      for (let step = 0; step < 16 + rand() * 14; step++) {
        line.push([lon, lat]);
        bend += (rand() - 0.5) * 0.55; bend *= 0.86;
        heading += bend + Math.sin(step * 0.9 + i) * 0.35;
        lat = Math.max(-80, Math.min(80, lat + 2.6 * Math.sin(heading)));
        lon += 2.6 * Math.cos(heading) / Math.max(0.3, Math.cos(lat * Math.PI / 180));
      }
      folds.coordinates.push(line);
    }
  }

  function fit() {
    const box = canvas.getBoundingClientRect(), ratio = window.devicePixelRatio || 1;
    width = box.width; height = box.height;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  new ResizeObserver(fit).observe(canvas);
  fit();

  const radius = () => Math.min(width, height) * 0.34 * now.size;
  const centre = () => [width * now.x / 100, height * now.y / 100];

  function paint() {
    const r = radius(), [cx, cy] = centre();
    projection.scale(r).translate([cx, cy]).rotate([turn, tilt]);
    ctx.clearRect(0, 0, width, height);
    if (r < 2) return;
    ctx.save();
    if (brain) { ctx.translate(cx, cy); ctx.scale(1.05, 0.96); ctx.translate(-cx, -cy); }   // a little wider than it is tall

    // A soft shadow on the paper beneath.
    const shadow = ctx.createRadialGradient(cx, cy + r * 1.08, 0, cx, cy + r * 1.08, r * 0.9);
    shadow.addColorStop(0, "rgba(60, 70, 80, .10)"); shadow.addColorStop(1, "rgba(60, 70, 80, 0)");
    ctx.save(); ctx.translate(0, cy + r * 1.08); ctx.scale(1, 0.16); ctx.translate(0, -(cy + r * 1.08));
    ctx.fillStyle = shadow; ctx.beginPath(); ctx.arc(cx, cy + r * 1.08, r * 0.9, 0, 7); ctx.fill(); ctx.restore();

    // Sea: one pale wash, lighter where the light falls.
    const sea = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
    sea.addColorStop(0, "#f6f9f6"); sea.addColorStop(0.65, "#e3eeeb"); sea.addColorStop(1, "#cfe1e0");
    ctx.beginPath(); path(sphere); ctx.fillStyle = sea; ctx.fill();

    ctx.save();
    ctx.beginPath(); path(sphere); ctx.clip();

    // Pools of pigment that stay where the brush left them, not where the land is.
    for (const [dx, dy, size, colour] of [[-0.3, 0.35, 0.7, "rgba(150, 190, 200, .16)"], [0.4, -0.2, 0.6, "rgba(190, 210, 190, .14)"],
                                           [0.1, 0.55, 0.5, "rgba(170, 180, 210, .10)"]]) {
      const pool = ctx.createRadialGradient(cx + dx * r, cy + dy * r, 0, cx + dx * r, cy + dy * r, size * r);
      pool.addColorStop(0, colour); pool.addColorStop(1, "rgba(255, 255, 255, 0)");
      ctx.fillStyle = pool; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    }

    if (land) {
      const earth = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);   // sage, running to ochre and back
      earth.addColorStop(0, "#bfd2a6"); earth.addColorStop(0.4, "#e2d6ad"); earth.addColorStop(0.7, "#c9d6ab"); earth.addColorStop(1, "#aec5a2");
      ctx.beginPath(); path(land);
      ctx.shadowColor = "rgba(190, 205, 165, .9)"; ctx.shadowBlur = Math.max(4, r / 18);   // the wash bleeding past its edge
      ctx.globalAlpha = 0.5; ctx.fillStyle = earth; ctx.fill();
      ctx.shadowColor = "transparent"; ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.7; ctx.fill();
      ctx.globalAlpha = 0.3; ctx.strokeStyle = "#7d9370"; ctx.lineWidth = 1.8; ctx.stroke();   // pigment gathering at the edge
      ctx.globalAlpha = 0.2; ctx.strokeStyle = "#161616"; ctx.lineWidth = 0.5; ctx.stroke();   // a pencil line under the paint
      ctx.globalAlpha = 1;
    }

    if (brain) {
      ctx.fillStyle = "rgba(214, 170, 176, .10)"; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);       // a touch of rose
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.beginPath(); path(folds);
      ctx.strokeStyle = "rgba(255, 255, 255, .34)"; ctx.lineWidth = Math.max(2, r / 60); ctx.stroke();   // the lit crest of each fold
      ctx.save(); ctx.translate(r / 150, r / 110);
      ctx.beginPath(); path(folds);
      ctx.strokeStyle = "rgba(96, 84, 100, .17)"; ctx.lineWidth = Math.max(1, r / 170); ctx.stroke();    // and the shadow in its furrow
      ctx.restore();
      // The groove between the two halves: fixed to the page, bowed slightly, fading at both ends.
      const groove = ctx.createLinearGradient(0, cy - r, 0, cy + r);
      groove.addColorStop(0, "rgba(90, 80, 95, .26)"); groove.addColorStop(0.5, "rgba(90, 80, 95, .12)"); groove.addColorStop(1, "rgba(90, 80, 95, .22)");
      ctx.beginPath(); ctx.moveTo(cx, cy - r); ctx.bezierCurveTo(cx - r * 0.05, cy - r * 0.4, cx + r * 0.04, cy + r * 0.4, cx - r * 0.01, cy + r);
      ctx.strokeStyle = groove; ctx.lineWidth = Math.max(1.2, r / 110); ctx.stroke();
    }
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.9; ctx.drawImage(grain, cx - r, cy - r, 2 * r, 2 * r);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;

    // One mark for each life, where it was lived.
    ctx.fillStyle = "rgba(60, 50, 45, .3)";
    const front = d3.geoRotation([turn, tilt]), dot = Math.max(0.6, r / 330);
    for (const person of society) {
      const [lon, lat] = front([person.lon, person.lat]);
      const facing = Math.cos(lon * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
      if (facing <= 0.08) continue;   // on the far side
      const [x, y] = projection([person.lon, person.lat]);
      ctx.beginPath(); ctx.arc(x + person.dx * r * facing, y + person.dy * r * facing, dot, 0, 7); ctx.fill();
    }

    // Light on the upper left.
    const light = ctx.createRadialGradient(cx - r * 0.45, cy - r * 0.5, 0, cx - r * 0.45, cy - r * 0.5, r * 0.9);
    light.addColorStop(0, "rgba(255, 255, 255, .38)"); light.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = light; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.restore();

    // The edge: a darker rim where the wash dried, and two loose pencil circles that do not quite agree.
    ctx.beginPath(); ctx.arc(cx, cy, r - 1.5, 0, 7); ctx.strokeStyle = "rgba(120, 150, 155, .28)"; ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = "rgba(22, 22, 22, .38)"; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(cx, cy, r, r * 0.996, 0.3, 0, 7); ctx.stroke();
    ctx.strokeStyle = "rgba(22, 22, 22, .2)";
    ctx.beginPath(); ctx.ellipse(cx + r * 0.006, cy - r * 0.004, r * 1.004, r, -0.5, 0.4, 6.1); ctx.stroke();
    ctx.restore();
  }

  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function frame(time) {
    requestAnimationFrame(frame);
    let moving = false;
    for (const key of ["size", "x", "y"]) {
      const gap = goal[key] - now[key];
      if (Math.abs(gap) > 0.001) { now[key] += gap * 0.06; moving = true; }
    }
    if (spinning) {
      const t = Math.min(1, (time - spinning.start) / spinning.ms);
      turn = spinning.from + 360 * ease(t);
      moving = true;
      if (t === 1) { const done = spinning.done; spinning = null; turn %= 360; done(); }
    } else if (time - lastPaint > 60 && !held && time > stillUntil) {
      turn = (turn + 0.12) % 360;      // the slow drift of an idle world
    }
    if (moving || time - lastPaint > 60) { paint(); lastPaint = time; }
  }
  requestAnimationFrame(frame);

  function jitter(id) {               // people recorded at one spot are scattered loosely around it
    let h = 2166136261;
    for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    const angle = (h & 4095) / 4095 * 2 * Math.PI, far = Math.pow(((h >>> 12) & 4095) / 4095, 0.7) * 0.075;
    return [far * Math.cos(angle), far * Math.sin(angle)];
  }

  const api = {
    people(list) {
      society = list.filter(p => p.lat != null && p.lon != null)
                    .map(p => { const [dx, dy] = jitter(p.id); return { id: p.id, lat: p.lat, lon: p.lon, dx, dy }; });
      byId.clear(); for (const person of society) byId.set(person.id, person);
    },
    spin(ms = 2600) {
      return new Promise(done => { spinning = { from: turn, start: performance.now(), ms, done }; });
    },
    where(lon, lat) {
      const r = radius(), [cx, cy] = centre();
      projection.scale(r).translate([cx, cy]).rotate([turn, tilt]);
      let x = cx, y = cy - r;          // a life with no place on the map is plucked from above the pole
      if (lon != null && lat != null) {
        const [rl, rp] = d3.geoRotation([turn, tilt])([lon, lat]);
        const facing = Math.cos(rl * Math.PI / 180) * Math.cos(rp * Math.PI / 180) > 0;
        [x, y] = projection([lon, lat]);
        if (!facing) {                 // on the far side: it comes round the nearest edge
          const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1;
          x = cx + dx / d * r; y = cy + dy / d * r;
        }
      }
      return { x: 100 * x / width, y: 100 * y / height };
    },
    rest(size, x = 50, y = 50) { Object.assign(goal, { size, x, y }); },
    spot(id) {
      // Where one life's mark is drawn right now, in pixels of the stage, and how squarely it
      // faces the viewer (1 = dead centre, 0 = on the edge, below 0 = on the far side).
      const person = byId.get(id);
      if (!person) return null;
      const r = radius(), [cx, cy] = centre();
      projection.scale(r).translate([cx, cy]).rotate([turn, tilt]);
      const [lon, lat] = d3.geoRotation([turn, tilt])([person.lon, person.lat]);
      const facing = Math.cos(lon * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
      let [x, y] = projection([person.lon, person.lat]);
      x += person.dx * r * facing; y += person.dy * r * facing;
      if (brain) { x = cx + (x - cx) * 1.05; y = cy + (y - cy) * 0.96; }
      return { x, y, facing };
    },
    disc() { const [cx, cy] = centre(); return { cx, cy, r: radius(), size: now.size, resting: Math.abs(goal.size - now.size) < 0.01 }; },
    stage() { return { width, height }; },
    hold(on) { held = on; },
    near(x, y, within = 26) {
      // The lives marked nearest a point on the canvas, nearest first.
      const r = radius(), [cx, cy] = centre(), front = d3.geoRotation([turn, tilt]), found = [];
      projection.scale(r).translate([cx, cy]).rotate([turn, tilt]);
      for (const person of society) {
        const [lon, lat] = front([person.lon, person.lat]);
        const facing = Math.cos(lon * Math.PI / 180) * Math.cos(lat * Math.PI / 180);
        if (facing <= 0.08) continue;
        const [px, py] = projection([person.lon, person.lat]);
        const d = Math.hypot(px + person.dx * r * facing - x, py + person.dy * r * facing - y);
        if (d <= within) found.push([d, person.id]);
      }
      return found.sort((a, b) => a[0] - b[0]).map(pair => pair[1]);
    },
  };
  return api;
})();
