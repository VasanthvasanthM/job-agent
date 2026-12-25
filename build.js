// Step 7: write today.html - the page you actually look at.

import { readFile, writeFile } from "node:fs/promises";

const ROOT = new URL(".", import.meta.url);

// Personal details live in config.json, which is NOT committed. CI falls back
// to config.ci.json, which carries the same filters with no personal fields.
async function loadConfig(root) {
  for (const name of ["config.json", "config.ci.json"]) {
    try {
      return JSON.parse(await readFile(new URL(name, root), "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  throw new Error("no config.json or config.ci.json found");
}

const cfg = await loadConfig(ROOT);
const jobs = JSON.parse(await readFile(new URL("data/matches.json", ROOT), "utf8"));

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

const PER_PAGE = cfg.page?.perPage ?? 25;
const today = new Date().toLocaleDateString("en-IN", {
  weekday: "long", day: "numeric", month: "long", year: "numeric",
});

const cityLabel = (j) => {
  const all = [j.city, ...j.alsoIn];
  return all.length > 1 ? `${all[0]} +${all.length - 1} more` : all[0];
};

const band = (s) => (s >= 70 ? "hot" : s >= 50 ? "good" : s >= 30 ? "ok" : "low");

const answers = Object.entries(cfg.answers)
  .filter(([k, v]) => !k.startsWith("_") && v)
  .map(([k, v]) => `<div class="ans"><b>${esc(k)}</b><span>${esc(v)}</span></div>`)
  .join("");

const cards = jobs
  .map((j, i) => `
<article class="job" data-score="${j.score}" data-city="${esc(j.city)}" data-i="${i}">
  <div class="row">
    <div class="sc ${band(j.score)}">${j.score}</div>
    <div class="meta">
      <h2>${esc(j.title)}</h2>
      <p class="co">${esc(j.company)} <span class="dot">·</span> ${esc(cityLabel(j))}${
        j.yearsWanted !== null ? ` <span class="dot">·</span> wants ${j.yearsWanted}y` : ""
      }${j.stretch ? ' <span class="tag">stretch</span>' : ""}</p>
      <p class="hits">${j.hits.slice(0, 9).map((h) => `<span>${esc(h)}</span>`).join("")}</p>
    </div>
  </div>
  <div class="acts">
    <a class="btn go" href="${esc(j.url)}" target="_blank" rel="noopener">Apply &rarr;</a>
    ${j.board ? `<a class="btn board" href="${esc(j.board)}" target="_blank" rel="noopener">All jobs at ${esc(j.company)}</a>` : ""}
    <button class="btn skip" data-i="${i}">Skip</button>
    <button class="btn more" data-i="${i}">Details</button>
  </div>
  <div class="detail" hidden><p>${esc(j.snippet)}&hellip;</p></div>
</article>`)
  .join("");

const html = `<title>Job Agent &mdash; ${esc(cfg.profile.name)}</title>
<style>
  :root{
    --bg:#f6f7f9; --card:#fff; --ink:#15181d; --mute:#646b78; --line:#e3e6ea;
    --hot:#0a7d3c; --hotbg:#e6f5ec; --good:#1a5fb4; --goodbg:#e8f0fb;
    --ok:#8a6400; --okbg:#fdf3dc; --low:#6b7280; --lowbg:#eef0f2; --acc:#1a5fb4;
  }
  @media (prefers-color-scheme:dark){ :root:not([data-theme=light]){
    --bg:#101317; --card:#181c22; --ink:#e8eaed; --mute:#9aa3b0; --line:#272d36;
    --hotbg:#0e2a1a; --hot:#4ade80; --goodbg:#11243d; --good:#7cb0f5;
    --okbg:#2b2411; --ok:#e3b341; --lowbg:#20242b; --low:#9aa3b0; --acc:#7cb0f5;
  }}
  :root[data-theme=dark]{
    --bg:#101317; --card:#181c22; --ink:#e8eaed; --mute:#9aa3b0; --line:#272d36;
    --hotbg:#0e2a1a; --hot:#4ade80; --goodbg:#11243d; --good:#7cb0f5;
    --okbg:#2b2411; --ok:#e3b341; --lowbg:#20242b; --low:#9aa3b0; --acc:#7cb0f5;
  }
  *{box-sizing:border-box}
  body{background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
       padding-inline:16px;padding-block:24px 64px;max-width:860px;margin:0 auto}
  header{margin-bottom:20px}
  h1{font-size:22px;margin:0 0 2px;letter-spacing:-.01em}
  .sub{color:var(--mute);font-size:13px;margin:0}
  .bar{display:flex;gap:8px;flex-wrap:wrap;margin:18px 0;position:sticky;top:0;
       background:var(--bg);padding-block:10px;z-index:5;border-bottom:1px solid var(--line)}
  .chip{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;
        padding:6px 13px;font-size:13px;cursor:pointer}
  .chip[aria-pressed=true]{background:var(--acc);border-color:var(--acc);color:#fff}
  .answers{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
  .ans{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:6px 10px;font-size:12px;
       display:flex;gap:6px}
  .ans b{color:var(--mute);font-weight:500}
  .job{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px;margin-bottom:10px}
  .job.done{opacity:.35}
  .row{display:flex;gap:13px;align-items:flex-start}
  .sc{flex:0 0 46px;height:46px;border-radius:10px;display:grid;place-items:center;font-weight:700;font-size:17px}
  .sc.hot{background:var(--hotbg);color:var(--hot)} .sc.good{background:var(--goodbg);color:var(--good)}
  .sc.ok{background:var(--okbg);color:var(--ok)}   .sc.low{background:var(--lowbg);color:var(--low)}
  .meta{min-width:0;flex:1}
  h2{font-size:15.5px;margin:1px 0 3px;line-height:1.35;font-weight:600}
  .co{color:var(--mute);font-size:13px;margin:0 0 7px}
  .dot{opacity:.45}
  .tag{background:var(--okbg);color:var(--ok);border-radius:4px;padding:1px 6px;font-size:11px}
  .hits{display:flex;gap:5px;flex-wrap:wrap;margin:0}
  .hits span{background:var(--bg);border:1px solid var(--line);border-radius:5px;padding:2px 7px;font-size:11.5px;color:var(--mute)}
  .acts{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
  .btn{border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:8px;
       padding:8px 15px;font-size:13.5px;cursor:pointer;text-decoration:none;display:inline-block;font-family:inherit}
  .btn.go{background:var(--acc);border-color:var(--acc);color:#fff;font-weight:500}
  .detail{border-top:1px solid var(--line);margin-top:12px;padding-top:10px;color:var(--mute);font-size:13px}
  .empty{text-align:center;color:var(--mute);padding:40px 0}
  .btn.board{font-size:12.5px;color:var(--mute)}
  .btn:disabled{opacity:.4;cursor:default}
  .pager{display:flex;align-items:center;justify-content:center;gap:14px;margin:22px 0 4px;flex-wrap:wrap}
  #pageinfo{color:var(--mute);font-size:13px}
  footer{color:var(--mute);font-size:12px;margin-top:28px;text-align:center}
</style>

<header>
  <h1>Your jobs</h1>
  <p class="sub">${today} &middot; ${jobs.length} matches &middot; ${cfg.profile.name}, ${cfg.profile.yearsExperience}y experience</p>
</header>

${answers ? `<div class="answers">${answers}</div>` : ""}

<div class="bar">
  <button class="chip" data-min="70" aria-pressed="false">Best (70+)</button>
  <button class="chip" data-min="50" aria-pressed="false">Good (50+)</button>
  <button class="chip" data-min="0" aria-pressed="true">All</button>
  <button class="chip" data-place="india" aria-pressed="false">India only</button>
  <button class="chip" data-place="remote" aria-pressed="false">Remote only</button>
  <button class="chip" id="hideDone" aria-pressed="false">Hide skipped</button>
</div>

<main id="list">${cards || '<p class="empty">No matches. Run <code>node ingest.js</code> then <code>node match.js</code>.</p>'}</main>

<nav class="pager" id="pager" hidden>
  <button class="btn" id="prev">&larr; Previous</button>
  <span id="pageinfo"></span>
  <button class="btn" id="next">Next &rarr;</button>
</nav>

<footer>Scored by skill overlap with your resume &middot; no AI, no API, no cost</footer>

<script>
  var PAGE_SIZE = ${PER_PAGE};
  var KEY = "jobagent.skipped";
  var skipped = {};
  try { skipped = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { skipped = {}; }

  function save() { try { localStorage.setItem(KEY, JSON.stringify(skipped)); } catch (e) {} }

  var jobsEls = Array.prototype.slice.call(document.querySelectorAll(".job"));
  jobsEls.forEach(function (el) { if (skipped[el.dataset.i]) el.classList.add("done"); });

  var minScore = 0, place = null, hideDone = false;
  var PER_PAGE = PAGE_SIZE, page = 0;

  // Two stages: decide which cards match the filters, then show only the
  // current page's slice of those. Page resets to 1 whenever a filter changes.
  function apply(keepPage) {
    var matching = jobsEls.filter(function (el) {
      var okScore = Number(el.dataset.score) >= minScore;
      var isRemote = el.dataset.city.indexOf("remote") === 0;
      var okPlace = !place || (place === "remote" ? isRemote : !isRemote);
      var okDone = !hideDone || !el.classList.contains("done");
      return okScore && okPlace && okDone;
    });

    var pages = Math.max(1, Math.ceil(matching.length / PER_PAGE));
    if (!keepPage) page = 0;
    if (page > pages - 1) page = pages - 1;
    if (page < 0) page = 0;

    var start = page * PER_PAGE, end = start + PER_PAGE;
    jobsEls.forEach(function (el) { el.hidden = true; });
    matching.slice(start, end).forEach(function (el) { el.hidden = false; });

    var pager = document.getElementById("pager");
    pager.hidden = matching.length <= PER_PAGE;
    document.getElementById("pageinfo").textContent =
      matching.length === 0
        ? "no matches"
        : "Page " + (page + 1) + " of " + pages +
          "  ·  showing " + (start + 1) + "-" + Math.min(end, matching.length) +
          " of " + matching.length;
    document.getElementById("prev").disabled = page === 0;
    document.getElementById("next").disabled = page >= pages - 1;
  }

  document.getElementById("prev").addEventListener("click", function () {
    page--; apply(true); window.scrollTo(0, 0);
  });
  document.getElementById("next").addEventListener("click", function () {
    page++; apply(true); window.scrollTo(0, 0);
  });

  document.querySelector(".bar").addEventListener("click", function (e) {
    var b = e.target.closest(".chip");
    if (!b) return;
    if (b.id === "hideDone") {
      hideDone = !hideDone;
      b.setAttribute("aria-pressed", String(hideDone));
    } else if (b.dataset.min !== undefined) {
      minScore = Number(b.dataset.min);
      document.querySelectorAll("[data-min]").forEach(function (x) {
        x.setAttribute("aria-pressed", String(x === b));
      });
    } else if (b.dataset.place) {
      var already = b.getAttribute("aria-pressed") === "true";
      place = already ? null : b.dataset.place;
      document.querySelectorAll("[data-place]").forEach(function (x) {
        x.setAttribute("aria-pressed", String(!already && x === b));
      });
    }
    apply();
  });

  document.getElementById("list").addEventListener("click", function (e) {
    var sk = e.target.closest(".skip");
    if (sk) {
      var card = sk.closest(".job");
      var i = card.dataset.i;
      if (skipped[i]) { delete skipped[i]; card.classList.remove("done"); sk.textContent = "Skip"; }
      else { skipped[i] = 1; card.classList.add("done"); sk.textContent = "Undo"; }
      save(); apply(true); return;
    }
    var mo = e.target.closest(".more");
    if (mo) {
      var d = mo.closest(".job").querySelector(".detail");
      d.hidden = !d.hidden;
      mo.textContent = d.hidden ? "Details" : "Hide";
    }
  });

  // mark already-skipped buttons on load
  jobsEls.forEach(function (el) {
    if (skipped[el.dataset.i]) el.querySelector(".skip").textContent = "Undo";
  });
  apply();
</script>
`;

await writeFile(new URL("today.html", ROOT), html);
console.log(`today.html written - ${jobs.length} jobs`);
console.log(`  70+ : ${jobs.filter((j) => j.score >= 70).length}`);
console.log(`  50+ : ${jobs.filter((j) => j.score >= 50).length}`);
console.log(`\nOpen it:  C:\\Users\\vasan\\OneDrive\\Desktop\\claudeProjects\\job-agent\\today.html`);
