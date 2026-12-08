// The page. It talks to the LangGraph server it is served from:
//   POST /runs/stream  {assistant_id: "society"}   a request; streams what the team does
//   POST /runs/stream  {assistant_id: "chat"}      one message to one member of that team
//   GET  /library/society, /library/character/<id> who the characters are (ui/server.py)
// Nothing is kept in the browser between requests.

const $ = id => document.getElementById(id);
const esc = text => String(text ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const short = (text, n = 120) => { text = String(text ?? "").trim(); return text.length > n ? text.slice(0, n).replace(/\s+\S*$/, "") + "…" : text; };
const wait = ms => new Promise(done => setTimeout(done, ms));

// The static copy (deploy/static.py, for GitHub Pages) has no server behind it: what the
// server would answer is read from files written when the copy was built, and a request
// replays a recorded run of the real system.
const STATIC = window.STATIC === true;
const SPEED = Math.max(0.25, Number(new URLSearchParams(location.search).get("speed")) || 1);
function api(path) {
  if (!STATIC) return path;
  if (path === "/library/society") return "data/society.json";
  if (path === "/setup") return "data/setup.json";
  if (path === "/space/points") return "data/points.json";
  if (path.startsWith("/library/character/")) return `data/character/${path.slice(19)}.json`;
  if (path.startsWith("/recorded/")) return `recorded/${path.slice(10)}.json`;
  return path;
}

// Old typescripts were read by machine, and the scans left marks in the text. This tidies a
// memory FOR DISPLAY ONLY; the library, and what the agents read, are untouched. It removes
// words the typist x-ed out and specks read as punctuation. It never guesses at a word.
function tidy(text) {
  return String(text ?? "").split(/\s+/).filter(token =>
    !/x{3,}/i.test(token) &&                       // struck out: "txxxx", "kxtxxxx"
    (/[\p{L}\p{N}]/u.test(token) || /^[.,;:!?…—–-]$|^["'“”‘’()]$/.test(token))   // specks: "•", ",.", "-,"
  ).join(" ").replace(/\s+([.,;:!?])/g, "$1").replace(/([,;:])\1+/g, "$1").trim();
}

const society = {};            // id -> {name, track, places, start, end, lat, lon, art}
const run = {                  // the request on the stage now
  busy: false, members: [], byId: {}, ideas: [], session: null, final: null, talkingTo: null,
};

// ---------- the society ----------

fetch(api("/library/society")).then(r => r.json()).then(list => {
  for (const person of list) society[person.id] = person;
  Globe.people(list);
  caption(`${list.length.toLocaleString()} lives`);
});

function year(y) { return y == null ? "" : y < 0 ? `${-y} bce` : String(Math.round(y)); }

function label(id, fallback = "") {
  // What to call a character on the stage. People released without a name are not given one.
  const person = society[id] || { name: fallback, track: "named" };
  const years = person.start != null ? (year(person.start) === year(person.end) ? year(person.start) : `${year(person.start)}–${year(person.end)}`) : "";
  const place = (person.places || "").split(";")[0].trim();
  if (person.track === "anonymized") return { name: "someone", sub: [place, years].filter(Boolean).join(", ") };
  if (person.track === "fictional") {
    const [who, play] = person.name.replace(/\)$/, "").split(" (");
    return { name: who.toLowerCase(), sub: `in ${(play || "a play").toLowerCase()}` };
  }
  return { name: person.name.toLowerCase(), sub: [place.toLowerCase(), years].filter(Boolean).join(", ") };
}

// Stand-in artwork until the animator's arrives: a pencil figure on a spot of wash.
// Real portraits live in ui/characters/<character id>.jpg (or .png); ui/import_art.py brings them in.
const WASHES = ["#d9e4c7", "#f0dcc0", "#d5e3ea", "#ecd3d0", "#e3dcee", "#f3e6b8"];
function figure(id) {
  const person = society[id] || {};
  if (person.art) return `<img class="portrait" src="characters/${encodeURIComponent(person.art)}" alt="" loading="lazy">`;
  let h = 7; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const wash = WASHES[h % WASHES.length], lean = (h % 7) - 3;
  const body = person.track === "object"
    ? `<path d="M23 20h12M25 20c0 6-7 9-7 18 0 8 5 11 11 11s11-3 11-11c0-9-7-12-7-18"/>`
    : `<circle cx="29" cy="20" r="6"/><path d="M15 50c0-14 5-21 14-21s14 7 14 21"/>`;
  return `<svg viewBox="0 0 58 58" aria-hidden="true">
    <defs><filter id="w${h}"><feGaussianBlur stdDeviation="2.2"/></filter></defs>
    <ellipse cx="${29 + lean}" cy="${31 - lean}" rx="21" ry="19" fill="${wash}" opacity=".8" filter="url(#w${h})"/>
    <g fill="#fafafa" stroke="#161616" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">${body}</g>
  </svg>`;
}

// ---------- the stage ----------

const MIDDLE = 54;   // the globe and the team sit a little below centre, under the tagline (% of the stage's height)

// The words on the page are kept in ui/words.txt, so they can be edited without touching
// the page: blocks separated by blank lines. The first block is the tagline, the second the
// line above the bullets, and each block after that is a bullet (its first line is the name).
// The tagline writes itself across the top of the stage, a letter at a time.
(async () => {
  const el = $("tagline");
  let text = "humanity has never failed to imagine.\nbrainstorm with fellow humans across time and place.";
  try {
    const blocks = (await fetch("words.txt", { cache: "no-store" }).then(r => r.ok ? r.text() : Promise.reject()))
      .split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
    if (blocks.length >= 2) {
      text = blocks[0];
      $("lead").textContent = blocks[1];
      $("how").innerHTML = blocks.slice(2).map(block => {
        const [name, ...rest] = block.split("\n");
        return `<li><span>${esc(name)}</span> ${esc(rest.join(" "))}</li>`;
      }).join("");
    }
  } catch (error) { /* the words written into the page stay */ }
  el.setAttribute("aria-label", text.replace(/\n/g, " "));
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { el.textContent = text; el.classList.add("written"); return; }
  await wait(700);
  for (const letter of text) {
    el.textContent += letter;
    await wait(letter === "\n" ? 500 : letter === "." ? 260 : 42);
  }
  await wait(1600); el.classList.add("written");
})();
Globe.rest(1, 50, MIDDLE);

function caption(text) { $("caption").textContent = text; }

function place(member, x, y) {
  member.x = x; member.y = y;
  member.el.style.left = x + "%"; member.el.style.top = y + "%";
  member.el.classList.toggle("low", y > MIDDLE + 8);     // a member low on the stage thinks upwards, so its thought stays in view
  member.el.classList.toggle("left", x < 44); member.el.classList.toggle("right", x > 56);
}

function spots(n, how) {
  // Where n members stand, in % of the stage. "apart": spread wide, each on its own.
  // "ring": an even circle, close together.
  const { width, height } = Globe.stage(), out = [];
  const r = Math.min(width, height) * (how === "ring" ? 0.29 : 0.34);
  const wide = Math.min(r * (how === "ring" ? 1 : 1.3), (width / 2 - 240) / 0.87);   // leave room at the sides for thoughts
  for (let i = 0; i < n; i++) {
    const angle = (-90 + i * 360 / n + (how === "ring" ? 0 : (i % 2 ? 9 : -7))) * Math.PI / 180;
    out.push({ x: 50 + 100 * wide * Math.cos(angle) / width, y: MIDDLE + 100 * r * Math.sin(angle) / height });
  }
  return out;
}

function think(member, html, hold = false) {
  const thought = member.el.querySelector(".thought");
  thought.innerHTML = html; thought.classList.add("on");
  clearTimeout(member.fade);
  if (!hold) member.fade = setTimeout(() => thought.classList.remove("on"), 9000);
}

async function assemble(members) {
  // The globe turns once, and the team is lifted off it, each from where its life was lived.
  $("team").innerHTML = ""; $("team").classList.remove("ring"); $("threads").innerHTML = ""; closeCard();
  run.members = members.map(m => ({ id: m.id, name: m.name, daydreams: 0 }));
  run.byId = Object.fromEntries(run.members.map(m => [m.id, m]));
  caption(`drawing ${members.length}…`);
  await Globe.spin(2600);
  for (const member of run.members) {
    const person = society[member.id] || {}, text = label(member.id, member.name);
    member.el = document.createElement("div");
    member.el.className = "member";
    member.el.innerHTML = `<div class="thought"></div>
      <button class="figure" type="button" style="animation-delay:-${(Math.random() * 7).toFixed(1)}s">
        ${figure(member.id)}<span>${esc(text.name)}<small>${esc(text.sub)}</small></span></button>`;
    member.el.querySelector(".figure").addEventListener("click", () => openCard(member.id));
    $("team").append(member.el);
    const from = Globe.where(person.lon, person.lat);
    place(member, from.x, from.y);
  }
  await wait(60);
  const apart = spots(run.members.length, "apart");
  for (const [i, member] of run.members.entries()) {
    member.el.classList.add("here");
    place(member, apart[i].x, apart[i].y);
    await wait(260);
  }
  Globe.rest(0.5, 50, MIDDLE);
  await wait(1200);
}

function gather() {
  // The team comes together in a ring, with the world small at its centre.
  const ring = spots(run.members.length, "ring");
  run.members.forEach((member, i) => place(member, ring[i].x, ring[i].y));
  $("team").classList.add("ring");
  Globe.rest(0.26, 50, MIDDLE);
  $("globe").style.opacity = 0.45;
}

function thread(from, to) {
  // One analogy passing from a member to its neighbour: a line that draws itself.
  const { width, height } = Globe.stage(), svg = $("threads");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const a = [from.x * width / 100, from.y * height / 100], b = [to.x * width / 100, to.y * height / 100];
  const gap = 0.24;                                  // stop short of both figures
  const start = [a[0] + (b[0] - a[0]) * gap, a[1] + (b[1] - a[1]) * gap], end = [b[0] + (a[0] - b[0]) * gap, b[1] + (a[1] - b[1]) * gap];
  const bend = 0.9, mid = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const pull = [width / 2 + (mid[0] - width / 2) * bend, height * MIDDLE / 100 + (mid[1] - height * MIDDLE / 100) * bend];
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", `M${start[0]} ${start[1]} Q${pull[0]} ${pull[1]} ${end[0]} ${end[1]}`);
  svg.append(path);
  const length = path.getTotalLength();
  path.style.strokeDasharray = length; path.style.strokeDashoffset = length;
  requestAnimationFrame(() => requestAnimationFrame(() => { path.style.strokeDashoffset = 0; }));
}

const STEPS = { wander: "daydreaming", exchange_cues: "passing analogies round the ring", propose: "proposing" };

async function show(event) {
  // One thing the team did, as the server reported it (the events table in the README).
  const member = run.byId[event.member_id];
  if (event.event === "step") {
    caption(STEPS[event.step] || event.step);
    if (event.step === "exchange_cues") { gather(); await wait(2000); }
  } else if (event.event === "daydream" && member) {
    member.daydreams += 1;
    const cue = event.cue ? `<b>${esc(short(event.cue, 60))}</b><br>` : "<b>drifting</b><br>";
    think(member, `<span class="dots">${"·".repeat(member.daydreams)}</span><br>${cue}${esc(short(tidy(event.excerpt), 110))}`);
  } else if (event.event === "analogy" && member) {
    think(member, `<b>${esc(short(event.analogy, 150))}</b>`, true);
  } else if (event.event === "cue") {
    const to = run.byId[event.to_id], from = run.members[(run.members.indexOf(to) - 1 + run.members.length) % run.members.length];
    if (to && from) { thread(from, to); think(to, `from ${esc(label(from.id, from.name).name)}:<br>${esc(short(event.analogy, 120))}`); }
  } else if (event.event === "ideas" && member) {
    think(member, `<b>${event.titles.length} ideas</b>`, true);
  } else if (event.event === "dropped" && member) {
    member.el.classList.add("dropped");
  }
}

// What the server sends is played one at a time, so that a fast run can still be watched.
const playing = { queue: [], busy: false };
function play(step, pause = 420) {
  playing.queue.push([step, pause]);
  if (playing.busy) return;
  playing.busy = true;
  (async () => {
    while (playing.queue.length) {
      const [next, gap] = playing.queue.shift();
      try { await next(); } catch (error) { console.error(error); }
      await wait((playing.queue.length > 12 ? 140 : gap) / SPEED);
    }
    playing.busy = false;
  })();
}

// ---------- choosing a team by hand ----------

const picked = [];

function line(id) { const text = label(id); return `${esc(text.name)} <small>${esc(text.sub)}</small>`; }

function showPicked() {
  $("picked").innerHTML = picked.map(id => `<li><button type="button" data-id="${esc(id)}" title="take off the team">${line(id)}</button></li>`).join("");
  $("hint").textContent = picking() && picked.length < 2 ? "· pick at least two" : "";
}

function offer(ids) {
  const real = $("tracks").value === "both";     // "who" applies to a hand-picked team too
  $("found").innerHTML = ids.filter(id => !picked.includes(id) && (!real || ["named", "anonymized"].includes(society[id].track))).slice(0, 40)
    .map(id => `<li><button type="button" data-id="${esc(id)}">${line(id)}</button></li>`).join("");
}

function search(text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return offer([]);
  offer(Object.values(society).filter(person => {
    const about = `${person.track === "anonymized" ? "someone" : person.name} ${person.places} ${year(person.start)} ${year(person.end)} ${person.collection}`.toLowerCase();
    return words.every(word => about.includes(word));
  }).map(person => person.id));
}

const picking = () => $("sampling").value === "pick";

function setPicking() {
  const on = picking() && !run.talkingTo;
  $("picker").hidden = !on;
  Globe.hold(on);
  if (on) { $("team").innerHTML = ""; $("threads").innerHTML = ""; closeCard(); $("globe").style.opacity = 1; Globe.rest(0.82, 64, MIDDLE); caption("drag the globe, click a place"); }
  else if (!run.members.length || !$("team").children.length) Globe.rest(1, 50, MIDDLE);
  showPicked();
}

$("sampling").addEventListener("change", setPicking);
$("request").addEventListener("focus", () => { if (picking() && !run.busy && !run.talkingTo && $("picker").hidden) setPicking(); });
$("find").addEventListener("input", event => search(event.target.value));
$("found").addEventListener("click", event => {
  const id = event.target.closest("button")?.dataset.id;
  if (id && picked.length < 6) { picked.push(id); showPicked(); event.target.closest("li").remove(); }
});
$("picked").addEventListener("click", event => {
  const id = event.target.closest("button")?.dataset.id;
  if (id) { picked.splice(picked.indexOf(id), 1); showPicked(); }
});
$("globe").addEventListener("place", event => { if (picking() && !run.busy) { $("find").value = ""; offer(event.detail); } });

// ---------- a character's card ----------

function closeCard() { $("card").hidden = true; document.querySelectorAll(".member.chosen").forEach(el => el.classList.remove("chosen")); }

async function openCard(id) {
  const card = $("card"), member = run.byId[id], text = label(id, member?.name);
  document.querySelectorAll(".member.chosen").forEach(el => el.classList.remove("chosen"));
  member?.el.classList.add("chosen");
  card.hidden = false;
  card.innerHTML = `<button class="link close" type="button">close</button><h2>${esc(text.name)}</h2><p class="sub">${esc(text.sub)}</p>`;
  const person = await fetch(api(`/library/character/${encodeURIComponent(id)}`)).then(r => r.json());
  const mine = run.final?.members.find(m => m.id === id);
  let html = `<button class="link close" type="button">close</button>${person.art ? `<img class="cardart" src="characters/${encodeURIComponent(person.art)}" alt="">` : ""}<h2>${esc(text.name)}</h2><p class="sub">${esc(text.sub)}</p>`;
  if (run.session && mine) html += `<p><button class="link talk" type="button">talk with ${esc(text.name)}</button></p>`;
  if (mine?.analogy) html += `<h3>the analogy they drew</h3><p>${esc(mine.analogy.analogy)}</p><p class="sub">${esc(mine.analogy.mapping)}</p>`;
  if (mine?.incoming_cue) html += `<h3>the analogy they were passed</h3><p>${esc(mine.incoming_cue.analogy)}</p>`;
  if (mine?.daydream_trace?.length) {
    const texts = Object.fromEntries((mine.recalled || []).map(p => [p.n, p.text]));
    html += `<h3>what came to mind</h3><ol>` + mine.daydream_trace.map(d =>
      `<li>${d.cue ? esc(d.cue) : "<i>drifting</i>"} <span class="sub">(${esc(d.came)})</span><br><span class="sub">${esc(short(tidy(texts[d.passage]), 260))}</span></li>`).join("") + `</ol>`;
  }
  if (person.portrait) html += `<h3>${person.track === "named" || person.track === "anonymized" ? "in their own words, as a model wrote them from the account" : "an imagined self-portrait"}</h3><p>${esc(person.portrait).replace(/\n+/g, "</p><p>")}</p>`;
  if (person.look) html += `<h3>look</h3><p>${esc(person.look)}${person.prop ? ` <span class="sub">prop: ${esc(person.prop)}</span>` : ""}</p>`;
  html += `<h3>source</h3><p class="sub">${esc(person.source || person.collection)} · ${person.memories} memories${person.licence ? " · " + esc(person.licence) : ""}</p>`;
  card.innerHTML = html;
  card.querySelector(".talk")?.addEventListener("click", () => talkTo(id));
}
$("card").addEventListener("click", event => { if (event.target.classList.contains("close")) closeCard(); });

// ---------- the pane ----------

function say(kind, html) {
  const el = document.createElement("div");
  el.className = kind; el.innerHTML = html;
  $("log").append(el); $("log").scrollTop = $("log").scrollHeight;
  return el;
}

function showIdeas(final) {
  run.final = final; run.ideas = final.ideas || []; run.session = final.session;
  caption("the ideas are yours to choose");
  Space.redraw();     // the memory space shows this team's daydreams
  const list = say("", `<ol class="ideas">` + run.ideas.map((idea, i) => `<li data-i="${i}">
      <p class="title">${esc(idea.title)}</p><p>${esc(idea.description)}</p>
      <p class="by"><button class="link who" type="button" data-id="${esc(idea.agent_id)}">${esc(label(idea.agent_id, idea.agent).name)}</button>
         · <button class="link keep" type="button">keep</button></p></li>`).join("") + `</ol>`);
  list.addEventListener("click", event => {
    if (event.target.classList.contains("who")) openCard(event.target.dataset.id);
    if (event.target.classList.contains("keep")) {
      const kept = event.target.closest("li").classList.toggle("kept");
      event.target.textContent = kept ? "kept" : "keep";
    }
  });
  const dropped = (final.dropped || []).length;
  say("note", `${run.ideas.length} ideas from ${run.members.length - dropped} lives.` +
      (final.spent_usd ? ` this cost about $${final.spent_usd.toFixed(2)}.` : final.recorded ? "" : " (scripted stand-in: turn on live for real ideas.)") +
      (final.recorded ? ` click a character to read what they recalled.` : ` click a character to read them or talk with them.`));
}

function talkTo(id) {
  run.talkingTo = id;
  const name = id ? label(id, run.byId[id]?.name).name : null;
  $("talking").hidden = !id;
  $("talking").innerHTML = id ? `talking with ${esc(name)} · <button class="link" type="button" id="back">ask something new</button>` : "";
  $("request").placeholder = id ? `say something to ${name}` : "what would you like ideas for?";
  $("options").hidden = STATIC || Boolean(id);
  $("go").textContent = id ? "say" : STATIC ? "watch" : "ask";
  if (id) { $("back").addEventListener("click", () => talkTo(null)); closeCard(); }
  $("request").focus();
}

// ---------- talking to the server ----------

async function stream(body, on) {
  // The page's own endpoints (ui/server.py): /ask for a request, /tell to talk with a member.
  // A visitor's key travels in a header with the request and nowhere else.
  const headers = { "Content-Type": "application/json" }, key = $("key").value.trim();
  if (key) headers["X-Anthropic-Key"] = key;
  const response = await fetch(body.assistant_id === "chat" ? "/tell" : "/ask", { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end); buffer = buffer.slice(end + 2);
      let name = "message", data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) name = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) on(name, JSON.parse(data));
    }
  }
}

async function ask(request) {
  say("said", esc(request));
  const team = picking() ? [...picked] : null;
  narrate(null);
  $("picker").hidden = true; Globe.hold(false);
  $("globe").style.opacity = 1; Globe.rest(1, 50, MIDDLE);
  let assembled = false, failed = null;
  await stream({
    assistant_id: "society",
    input: { case: { id: `ui-${Date.now()}`, request }, ...(team ? { team } : {}) },
    config: { configurable: { live: $("live").checked, wander: $("wander").dataset.value, tracks: $("tracks").value,
                              sample_by: team ? "character" : $("sampling").value, team_size: 6 } },
    stream_mode: ["custom", "values"],
  }, (name, data) => {
    if (name === "error") failed = data.message || JSON.stringify(data);
    else if (name === "custom") play(() => show(data));
    else if (name === "values") {
      if (!assembled && data.members?.length) { assembled = true; play(() => assemble(data.members), 200); }
      if (data.session && data.decision) play(() => showIdeas(data), 200);
    }
  });
  if (failed) say("note", `that did not work: ${esc(short(failed, 300))}`);
}

async function tell(text) {
  const id = run.talkingTo, member = run.byId[id], name = label(id, member?.name).name;
  say("said", esc(text));
  if (!run.session) { say("note", STATIC ? "this is a recorded run, so its members cannot answer. talking with a team needs the full platform." : "this is a recorded run, so its members cannot answer. ask something live to talk with a team."); return; }
  let reply = null, failed = null;
  await stream({
    assistant_id: "chat", input: { session: run.session, member: id, said: text }, stream_mode: ["custom", "values"],
  }, (kind, data) => {
    if (kind === "error") failed = data.message || JSON.stringify(data);
    else if (kind === "custom" && data.event === "daydream" && member) {
      think(member, `<b>${esc(short(data.cue || "drifting", 60))}</b><br>${esc(short(tidy(data.excerpt), 110))}`);
    } else if (kind === "values" && data.reply) reply = data.reply;
  });
  if (reply) { say("from", esc(name)); say("reply", esc(reply)); }
  else say("note", `no reply${failed ? ": " + esc(short(failed, 300)) : ""}`);
}

$("ask").addEventListener("submit", async event => {
  event.preventDefault();
  const text = $("request").value.trim();
  if (run.busy) return;
  if (STATIC && !run.talkingTo) { replay(setupInfo.recorded.find(r => r.request === text)?.id || setupInfo.recorded[0]?.id); return; }
  if (!text) return;
  if (!run.talkingTo && picking() && picked.length < 2) { showPicked(); return; }
  run.busy = true; $("go").disabled = true; $("request").value = "";
  $("hint").textContent = run.talkingTo ? "· thinking…" : "";
  try {
    if (run.talkingTo) await tell(text);
    else { run.session = null; run.final = null; await ask(text); }
  } catch (error) {
    say("note", `that did not work: ${esc(short(error.message, 300))}`);
  }
  run.busy = false; $("go").disabled = false; $("hint").textContent = $("live").checked ? "· about $1 a request" : "";
});

$("request").addEventListener("keydown", event => {   // enter sends; shift+enter makes a new line
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("ask").requestSubmit(); }
});
// The wander dial: click to turn to the next stop, or use the arrow keys.
const STOPS = ["focused", "balanced", "free"];
// What the person reads at each stop: the language of the creativity literature, where
// associations to a cue run from close to remote (Mednick, 1962).
const NAMES = ["close", "loose", "remote"];
const SAYS = ["close associations. recall is tightly bound to the cue: the closest memory comes back.",
              "loose associations. recall is loosely bound to the cue: near memories, with the odd surprise.",
              "remote associations. recall is barely bound to the cue: remote and unrelated memories surface often."];
function turnDial(to) {
  const dial = $("wander"), i = Math.max(0, Math.min(2, to));
  dial.dataset.value = STOPS[i];
  dial.setAttribute("aria-valuenow", i); dial.setAttribute("aria-valuetext", NAMES[i] + " associations");
  $("wandertext").textContent = NAMES[i];
  document.querySelectorAll(".stops span").forEach(el => el.classList.toggle("on", el.dataset.stop === STOPS[i]));
  $("dialsays").textContent = SAYS[i];
}
$("wander").addEventListener("click", () => turnDial((STOPS.indexOf($("wander").dataset.value) + 1) % 3));
document.querySelector(".stops").addEventListener("click", event => {
  if (event.target.dataset.stop) turnDial(STOPS.indexOf(event.target.dataset.stop));
});
turnDial(1);
$("wander").addEventListener("keydown", event => {
  const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
  if (step) { event.preventDefault(); turnDial(STOPS.indexOf($("wander").dataset.value) + step); }
});
$("live").addEventListener("change", () => {
  $("hint").textContent = $("live").checked ? "· about $1 a request" : "";
  if ($("live").checked && setupInfo.key_required && !$("key").value.trim()) showKey(true);
});

// ---------- whose key pays, and recorded runs ----------

// What this server offers (GET /setup): whether a live request needs the visitor's own key,
// and which saved runs can be replayed without one.
let setupInfo = { key_required: false, recorded: [] };
function showKey(open) {
  $("keyrow").hidden = !open; $("keytoggle").setAttribute("aria-expanded", String(open));
  if (open) $("key").focus();
}
$("keytoggle").addEventListener("click", () => showKey($("keyrow").hidden));
$("key").value = sessionStorage.getItem("key") || "";          // this tab only; gone when it closes
$("key").addEventListener("input", () => {
  const key = $("key").value.trim();
  if (key) sessionStorage.setItem("key", key); else sessionStorage.removeItem("key");
});
fetch(api("/setup")).then(r => r.json()).then(info => {
  setupInfo = info;
  if (!info.key_required) $("keysays").textContent = "optional here: without one, this machine's own key is used. yours is kept in this tab only and not stored on the server.";
  if (STATIC) {
    // No server here: the box holds a request the real system was asked, and the button plays it back.
    for (const id of ["options", "keytoggle"]) $(id).hidden = true;
    document.querySelector(".live").hidden = true;
    $("lead").textContent = "this public copy plays back real runs of the system. press watch below. this is what happens:";
    $("go").textContent = "watch"; $("request").readOnly = true;
    if (info.recorded.length) $("request").value = info.recorded[0].request;
    const wanted = new URLSearchParams(location.search).get("play");
    if (wanted) setTimeout(() => replay(info.recorded.find(r => r.id === wanted)?.id || info.recorded[0]?.id), 1500);
  }
  if (info.recorded.length) {
    $("recorded").hidden = false;
    $("recorded").innerHTML = (STATIC ? "recorded runs: " : "no key? watch a recorded run: ") + info.recorded.map(r =>
      `<button class="link" type="button" data-id="${esc(r.id)}">${esc(short(r.request, 60))}</button>`).join(" · ");
    $("recorded").addEventListener("click", event => { if (event.target.dataset.id) replay(event.target.dataset.id); });
  }
}).catch(() => {});

// A recorded run is told, not dumped: one step at a time, each named at the top of the stage,
// with one memory from each member (a live run sends every daydream as it happens). About
// twenty seconds; /?speed=2 halves it.
function narrate(step, title, says) {
  const el = $("narration");
  el.hidden = !title; $("tagline").hidden = Boolean(title) || !$("viewglobe").matches('[aria-pressed="true"]');
  if (title) el.innerHTML = `<b>${step ? `${step} of 5 · ` : ""}${esc(title)}</b><br>${esc(says)}`;
}
const beat = ms => wait(ms / SPEED);

async function replay(id) {
  if (run.busy || !id) return;
  run.busy = true; $("go").disabled = true; talkTo(null); run.session = null; run.final = null;
  if (STATIC) $("request").value = setupInfo.recorded.find(r => r.id === id)?.request || "";
  try {
    const saved = await (await fetch(api(`/recorded/${encodeURIComponent(id)}`))).json();
    const of = kind => saved.events.filter(e => e.event === kind);
    say("said", esc(saved.request));
    $("picker").hidden = true; Globe.hold(false); $("globe").style.opacity = 1; Globe.rest(1, 50, MIDDLE);

    narrate(1, "the team", `${saved.members.length} lives are drawn from different sources, far apart in place and time.`);
    await assemble(saved.members);

    narrate(2, "daydreaming", "each one searches its own memories. in bold: the cue it gave its memory. under it: what came back" +
      (saved.translated ? " (recalled in its own language, shown here in translation)." : "."));
    caption(STEPS.wander);
    for (const member of saved.members) {
      const dream = of("daydream").find(e => e.member_id === member.id && e.cue) || of("daydream").find(e => e.member_id === member.id);
      if (dream) { think(run.byId[member.id], `<b>${esc(short(dream.cue || "drifting", 60))}</b><br>${esc(short(tidy(dream.excerpt), 80))}`, true); await beat(380); }
    }
    await beat(2800);

    narrate(3, "the analogy", "each draws an analogy between a memory and the request.");
    for (const event of of("analogy")) { think(run.byId[event.member_id], `<b>${esc(short(event.analogy, 90))}</b>`, true); await beat(380); }
    await beat(2800);

    narrate(4, "passing it on", "the team gathers in a ring, and each analogy is passed to a neighbour.");
    caption(STEPS.exchange_cues);
    for (const member of run.members) member.el.querySelector(".thought").classList.remove("on");
    gather(); await beat(1900);
    for (const event of of("cue")) {
      const to = run.byId[event.to_id], from = run.members[(run.members.indexOf(to) - 1 + run.members.length) % run.members.length];
      if (to && from) { thread(from, to); await beat(300); }
    }
    await beat(1400);

    narrate(5, "the proposals", "each proposes ideas from its own memories and the analogy it was passed.");
    caption(STEPS.propose);
    for (const event of of("ideas")) { await show(event); await beat(260); }
    await beat(1300);

    showIdeas({ ...saved.final, session: null, recorded: true });
    narrate(null, "the ideas are yours to choose", `${saved.final.ideas.length} ideas, unranked, each with its author. click a character to see what it recalled.`);
    say("note", "this was a recorded run of the real system.");
  } catch (error) { say("note", `that did not work: ${esc(short(String(error), 200))}`); }
  run.busy = false; $("go").disabled = false;
}

// ---------- faces round the globe ----------

// While the society view is at rest (no team on the stage), a few portraits at a time stand
// round the globe, each tied by a pencil line to where that life was lived. As the world
// turns, a face whose place goes out of sight fades and another takes its seat. Click one
// to open its card.
const Faces = (() => {
  const ANGLES = [-152, -118, -62, -28, 28, 62, 118, 152];     // seats round the globe, in degrees (0 = right, -90 = top)
  const STAY = 14000;                                           // a face keeps its seat this long, at most
  const seats = ANGLES.map(angle => ({ angle: angle * Math.PI / 180, id: null, el: null, line: null, since: 0 }));
  let view = "globe", last = 0, lastSat = 0;

  const wanted = () => view === "globe" && $("picker").hidden && !$("team").children.length && Globe.disc().size > 0.97;
  function leave(seat) {
    if (!seat.id) return;
    const { el, line } = seat;
    el.classList.remove("on"); line.classList.remove("on");
    setTimeout(() => { el.remove(); line.remove(); }, 1300);
    seat.id = seat.el = seat.line = null;
  }
  function sit(seat, id, now) {
    const text = label(id), el = document.createElement("div");
    el.className = "face";
    el.innerHTML = `<button type="button"><img src="characters/${encodeURIComponent(society[id].art)}" alt=""><span>${esc(text.name)}<small>${esc(text.sub)}</small></span></button>`;
    el.querySelector("button").addEventListener("click", () => openCard(id));
    $("faces").append(el);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    $("facelines").append(line);
    Object.assign(seat, { id, el, line, since: now });
    el.querySelector("img").addEventListener("load", () => { if (seat.el === el) { el.classList.add("on"); line.classList.add("on"); } });
  }
  function someone(seat, disc) {
    // A life with a portrait whose place faces us now, on this seat's side of the globe.
    const pool = Object.values(society).filter(p => p.art && p.lat != null), taken = new Set(seats.map(s => s.id));
    let best = null, bestGap = Infinity;
    for (let tries = 0; tries < 60 && pool.length; tries++) {
      const person = pool[Math.floor(Math.random() * pool.length)], spot = Globe.spot(person.id);
      if (taken.has(person.id) || !spot || spot.facing < 0.3) continue;
      const gap = Math.hypot(spot.x - (disc.cx + Math.cos(seat.angle) * disc.r), spot.y - (disc.cy + Math.sin(seat.angle) * disc.r));
      if (gap < bestGap) { best = person.id; bestGap = gap; }
    }
    return best;
  }
  function tick(now) {
    requestAnimationFrame(tick);
    if (now - last < 50) return;
    last = now;
    if (!wanted()) { seats.forEach(leave); return; }
    const disc = Globe.disc();
    for (const seat of seats) {
      const spot = seat.id && Globe.spot(seat.id);
      if (seat.id && (!spot || spot.facing < 0.12 || now - seat.since > STAY)) leave(seat);
      if (!seat.id && now - lastSat > 900) {                           // one new face at a time, so they arrive in turn
        lastSat = now;
        const id = someone(seat, disc);
        if (id) sit(seat, id, now + Math.random() * 4000);
        continue;
      }
      if (!seat.id) continue;
      const far = disc.r * 1.05 + 62, x = disc.cx + Math.cos(seat.angle) * far * 1.08, y = disc.cy + Math.sin(seat.angle) * far * 0.94;
      seat.el.style.left = x + "px"; seat.el.style.top = y + "px";
      const dx = spot.x - x, dy = spot.y - y, d = Math.hypot(dx, dy) || 1;   // the line starts at the picture's edge
      seat.line.setAttribute("x1", x + dx / d * 40); seat.line.setAttribute("y1", y + dy / d * 40);
      seat.line.setAttribute("x2", spot.x); seat.line.setAttribute("y2", spot.y);
    }
  }
  requestAnimationFrame(tick);
  return { view(name) { view = name; } };
})();

// The two views of the left side: the society on its globe, and the memory space.
function setView(view) {
  for (const name of ["globe", "space", "platform"]) $("view" + name).setAttribute("aria-pressed", String(name === view));
  $("tagline").hidden = view !== "globe" || !$("narration").hidden; $("caption").hidden = view !== "globe"; $("narration").classList.toggle("away", view !== "globe");
  closeCard();
  Space.show(view === "space"); Platform.show(view === "platform"); Faces.view(view);
}
for (const name of ["globe", "space", "platform"]) $("view" + name).addEventListener("click", () => setView(name));

// Open the page as /ui/?ask=some+request to have it asked at once (for demos and checks).
const asked = new URLSearchParams(location.search).get("ask");
if (asked) setTimeout(() => { $("request").value = asked; $("ask").requestSubmit(); }, 1500);
