// The third view: how the platform is built. The pipeline, stage by stage, as a graph of
// steps, drawn from the Dagster definitions (ui/platform.json, written by ui/pipeline_view.py).
// Click a step for what it does, the exact rules or prompts it uses, and its latest numbers.
const Platform = (() => {
  let data = null, on = false;

  // Just enough markdown for the step descriptions: headings, quotes, lists, tables, bold, code.
  function inline(text) { return esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>"); }
  function markdown(text) {
    const out = [], lines = text.split("\n");
    let para = [], block = null;                 // block: {kind: "quote" | "list" | "table", lines}
    const flush = () => {
      if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; }
      if (!block) return;
      if (block.kind === "quote") out.push(`<blockquote>${block.lines.map(inline).join("<br>")}</blockquote>`);
      if (block.kind === "list") out.push(`<ul>${block.lines.map(l => `<li>${inline(l)}</li>`).join("")}</ul>`);
      if (block.kind === "table") {
        const rows = block.lines.filter(l => !/^\|[\s:|-]+\|$/.test(l)).map(l => l.replace(/^\||\|$/g, "").split("|").map(c => c.trim()));
        out.push(`<table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join("")}</tr>`).join("")}</table>`);
      }
      block = null;
    };
    const into = (kind, line) => { if (block?.kind !== kind) { flush(); block = { kind, lines: [] }; } block.lines.push(line); };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) flush();
      else if (/^#+\s/.test(line)) { flush(); out.push(`<h3>${inline(line.replace(/^#+\s*/, ""))}</h3>`); }
      else if (line.startsWith(">")) into("quote", line.replace(/^>\s?/, ""));
      else if (/^[-*]\s/.test(line)) into("list", line.replace(/^[-*]\s*/, ""));
      else if (line.startsWith("|")) into("table", line);
      else { if (block) flush(); para.push(line); }
    }
    flush();
    return out.join("");
  }

  const firstLine = about => short(about.split(/\n\s*\n/)[0].replace(/\s+/g, " ").replace(/^(PLANNED|SET ASIDE FOR NOW)\.\s*/, ""), 78);
  const idle = node => node.kinds.includes("planned") || /^(PLANNED|SET ASIDE)/.test(node.about);

  function build() {
    const flow = $("flow");
    $("facts").innerHTML = Object.entries(data.facts).map(([name, value]) => `<span><b>${value.toLocaleString()}</b> ${esc(name)}</span>`).join("");
    flow.innerHTML = Object.entries(data.stages).map(([stage, name]) => `<div class="stage-row"><p class="stagename">${esc(name)}</p><div class="steps">` +
      data.nodes.filter(node => node.stage === stage).map(node =>
        `<button type="button" class="step${idle(node) ? " idle" : ""}" data-id="${esc(node.id)}">
           <span class="stepname">${esc(node.id.replace(/_/g, " "))}</span>
           <span class="stepkind">${esc(node.kinds.join(", "))}</span></button>`).join("") + `</div></div>`).join("");
    flow.addEventListener("click", event => { const step = event.target.closest(".step"); if (step) open(step.dataset.id); });
    flow.addEventListener("pointerover", event => { const step = event.target.closest(".step"); wires(step?.dataset.id); });
    flow.addEventListener("pointerleave", () => wires(null));
  }

  function wires(lit) {
    // One line for each "this step needs that one", drawn between the boxes where they now sit.
    const svg = $("wires"), box = $("platformview").getBoundingClientRect(), at = {};
    svg.setAttribute("viewBox", `0 0 ${box.width} ${$("platformview").scrollHeight}`);
    svg.style.height = $("platformview").scrollHeight + "px";
    for (const el of document.querySelectorAll(".step")) {
      const r = el.getBoundingClientRect(), top = r.top - box.top + $("platformview").scrollTop;
      at[el.dataset.id] = { left: r.left - box.left, right: r.right - box.left, top, bottom: top + r.height, x: r.left - box.left + r.width / 2, y: top + r.height / 2 };
      el.classList.toggle("lit", Boolean(lit) && (el.dataset.id === lit || data.nodes.some(n => (n.id === lit && n.needs.includes(el.dataset.id)) || (n.id === el.dataset.id && n.needs.includes(lit)))));
    }
    svg.innerHTML = data.nodes.flatMap(node => node.needs.map(need => {
      const a = at[need], b = at[node.id];
      if (!a || !b) return "";
      const path = Math.abs(a.y - b.y) < 8
        ? `M${a.right} ${a.y} C${a.right + 14} ${a.y - 16} ${b.left - 14} ${b.y - 16} ${b.left} ${b.y}`      // neighbours in one stage
        : a.bottom < b.top ? `M${a.x} ${a.bottom} C${a.x} ${(a.bottom + b.top) / 2} ${b.x} ${(a.bottom + b.top) / 2} ${b.x} ${b.top}`
        : `M${a.x} ${a.top} C${a.x} ${(a.top + b.bottom) / 2} ${b.x} ${(a.top + b.bottom) / 2} ${b.x} ${b.bottom}`;
      const strong = lit && (need === lit || node.id === lit);
      return `<path d="${path}" class="${strong ? "lit" : lit ? "dim" : ""}"/>`;
    })).join("");
  }

  function open(id) {
    const node = data.nodes.find(n => n.id === id), card = $("card");
    document.querySelectorAll(".step.open").forEach(el => el.classList.remove("open"));
    document.querySelector(`.step[data-id="${id}"]`)?.classList.add("open");
    const numbers = Object.entries(node.numbers);
    card.hidden = false;
    card.innerHTML = `<button class="link close" type="button">close</button>
      <h2>${esc(node.id.replace(/_/g, " "))}</h2><p class="sub">${esc(data.stages[node.stage])} · ${esc(node.kinds.join(", "))}</p>
      ${numbers.length ? `<h3>latest run</h3><table>${numbers.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(typeof v === "number" ? v.toLocaleString() : v)}</td></tr>`).join("")}</table>` : ""}
      ${node.needs.length ? `<h3>needs</h3><p>${node.needs.map(n => esc(n.replace(/_/g, " "))).join(" · ")}</p>` : ""}
      <h3>what it does</h3>${markdown(node.about)}`;
    card.scrollTop = 0;
  }

  new ResizeObserver(() => { if (on && data) wires(null); }).observe($("platformview"));

  return {
    async show(yes) {
      on = yes;
      $("platformview").hidden = !yes;
      if (!yes) { document.querySelectorAll(".step.open").forEach(el => el.classList.remove("open")); return; }
      if (!data) { data = await fetch("platform.json", { cache: "no-store" }).then(r => r.json()); build(); }
      requestAnimationFrame(() => wires(null));
    },
  };
})();
