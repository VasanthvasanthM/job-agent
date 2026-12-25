// Steps 2-5: filter, dedupe, score. No AI, no API, no network. Pure text matching.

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
const jobs = JSON.parse(await readFile(new URL("data/raw-jobs.json", ROOT), "utf8"));

const lc = (s) => String(s || "").toLowerCase();

// --- link repair -----------------------------------------------------------
// Some boards hand back the company's own careers page with the job id glued on
// (appviewx.com/current-openings/?gh_jid=123) instead of the application form.
// We have the ats and the id, so rebuild the canonical direct link.
function directUrl(job) {
  const [ats, slug, id] = job.id.split(":");
  switch (ats) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${slug}/jobs/${id}`;
    case "lever":
      return `https://jobs.lever.co/${slug}/${id}`;
    case "smartrec":
      return `https://jobs.smartrecruiters.com/${slug}/${id}`;
    default:
      return job.url; // ashby and workday urls from the api are already direct
  }
}

// The company's whole talent-acquisition board - every opening they have, not
// just this one. Useful when a role is close but not right and you want to see
// what else they are hiring for.
function talentBoardUrl(job) {
  const [ats, slug] = job.id.split(":");
  switch (ats) {
    case "greenhouse":
      return `https://job-boards.greenhouse.io/${slug}`;
    case "lever":
      return `https://jobs.lever.co/${slug}`;
    case "ashby":
      return `https://jobs.ashbyhq.com/${slug}`;
    case "smartrec":
      return `https://jobs.smartrecruiters.com/${slug}`;
    case "recruitee":
      return `https://${slug}.recruitee.com/`;
    case "workday":
      return (job.url || "").split("/job/")[0] || job.url;
    default:
      return "";
  }
}

// --- filters ---------------------------------------------------------------
function locationVerdict(job) {
  const loc = lc(job.location);
  if (!loc) return null;
  if (cfg.locations.remoteTerms.some((t) => loc.includes(t))) {
    // remote, but is it remote-India or remote-anywhere?
    const inIndia = cfg.locations.india.some((c) => loc.includes(c));
    return { kind: "remote", city: inIndia ? "remote - india" : "remote" };
  }
  const city = cfg.locations.india.find((c) => loc.includes(c));
  return city ? { kind: "india", city } : null;
}

// Match on word boundaries, not substrings. "lead " missed "Lead, Technical..."
// because the separator was a comma; "manager" must not fire inside "management".
function hasWord(haystack, phrase) {
  const p = phrase.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(^|[^a-z0-9])${p}([^a-z0-9]|$)`, "i").test(haystack);
}

function titleRejected(job) {
  const t = lc(job.title);
  const bad = cfg.excludeTitles.find((x) => hasWord(t, x));
  if (bad) return `excluded title: "${bad}"`;
  const senior = cfg.seniority.reject.find((x) => hasWord(t, x));
  if (senior) return `too senior: "${senior.trim()}"`;
  return null;
}

function looksLikeEngineering(job) {
  const t = lc(job.title);
  return cfg.targetRoles.some((r) => t.includes(r)) ||
    /\b(engineer|developer|sde|programmer)\b/.test(t);
}

// Pull "3+ years" / "2-4 years" / "minimum 5 years" out of the description.
function yearsDemanded(job) {
  const d = lc(job.description).slice(0, 6000);
  const pats = [
    /(\d+)\s*\+?\s*(?:to|-|–)\s*(\d+)\s*(?:\+)?\s*years?/,
    /(?:minimum|min\.?|at least|atleast)\s*(?:of\s*)?(\d+)\s*\+?\s*years?/,
    /(\d+)\s*\+\s*years?/,
    /(\d+)\s*years?\s*(?:of\s*)?(?:relevant\s*|professional\s*|hands.?on\s*)?experience/,
  ];
  for (const p of pats) {
    const m = d.match(p);
    if (m) {
      const n = Number(m[1]);
      if (n >= 0 && n <= 20) return n;
    }
  }
  return null;
}

// --- scoring ---------------------------------------------------------------
function score(job, demandedYears) {
  const hay = lc(job.title + " " + job.description);
  const hits = [];
  let raw = 0;
  let maxPossible = 0;

  for (const [group, { weight, terms }] of Object.entries(cfg.skills)) {
    if (group.startsWith("_")) continue;
    maxPossible += weight * 3; // a group can contribute at most 3 matched terms
    let groupHits = 0;
    for (const term of terms) {
      if (groupHits >= 3) break;
      // word-boundary match so "java" does not fire on "javascript"
      const re = new RegExp(`(^|[^a-z0-9+.#])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9+.#]|$)`, "i");
      if (re.test(hay)) {
        raw += weight;
        groupHits++;
        hits.push(term);
      }
    }
  }

  let pct = Math.round((raw / maxPossible) * 100 * 2.2); // 2.2 = realistic ceiling scaling
  pct = Math.min(99, pct);

  // adjust for how many years they want vs the 1 you have
  const want = demandedYears !== undefined ? demandedYears : yearsDemanded(job);
  let penalty = 0;
  if (want !== null) {
    const gap = want - cfg.profile.yearsExperience;
    if (gap >= 4) penalty = 35;
    else if (gap === 3) penalty = 20;
    else if (gap === 2) penalty = 8;
  }

  return { score: Math.max(0, pct - penalty), hits, yearsWanted: want, penalty };
}

// --- run -------------------------------------------------------------------
const stats = { total: jobs.length, noLocation: 0, wrongPlace: 0, notEng: 0, titleRej: 0, tooManyYears: 0, dupes: 0 };
const seen = new Map();
const kept = [];

for (const job of jobs) {
  const place = locationVerdict(job);
  if (!place) { stats.wrongPlace++; continue; }
  if (!looksLikeEngineering(job)) { stats.notEng++; continue; }
  const rej = titleRejected(job);
  if (rej) { stats.titleRej++; continue; }

  // Hard year filter. config.seniority.maxYearsDemanded is the ceiling - a job
  // asking for more than that is dropped outright, not merely scored down.
  const demanded = yearsDemanded(job);
  if (demanded !== null && demanded > cfg.seniority.maxYearsDemanded) {
    stats.tooManyYears++;
    continue;
  }

  // Dedupe: same company + same title = one job, however many cities it lists.
  const key = job.company + "::" + lc(job.title).replace(/[^a-z0-9]+/g, " ").trim();
  if (seen.has(key)) {
    const first = seen.get(key);
    if (!first.alsoIn.includes(place.city)) first.alsoIn.push(place.city);
    stats.dupes++;
    continue;
  }

  const s = score(job, demanded);
  const rec = {
    company: job.company,
    title: job.title,
    city: place.city,
    kind: place.kind,
    alsoIn: [],
    url: directUrl(job),
    board: talentBoardUrl(job),
    posted: job.posted,
    score: s.score,
    hits: s.hits,
    yearsWanted: s.yearsWanted,
    stretch: s.penalty > 0,
    snippet: (job.description || "").slice(0, 320),
  };
  seen.set(key, rec);
  kept.push(rec);
}

kept.sort((a, b) => b.score - a.score || a.company.localeCompare(b.company));

await writeFile(new URL("data/matches.json", ROOT), JSON.stringify(kept, null, 1));

console.log(`collected        ${stats.total}`);
console.log(`  wrong location -${stats.wrongPlace}`);
console.log(`  not engineering-${stats.notEng}`);
console.log(`  bad/senior title-${stats.titleRej}`);
console.log(`  wants too many years-${stats.tooManyYears}`);
console.log(`  duplicates     -${stats.dupes}`);
console.log(`MATCHES          ${kept.length}`);
console.log();
console.log(`  score 70+  : ${kept.filter((j) => j.score >= 70).length}`);
console.log(`  score 50-69: ${kept.filter((j) => j.score >= 50 && j.score < 70).length}`);
console.log(`  score 30-49: ${kept.filter((j) => j.score >= 30 && j.score < 50).length}`);
console.log();
console.log("TOP 15:");
for (const j of kept.slice(0, 15)) {
  console.log(
    `  ${String(j.score).padStart(3)}  ${j.company.padEnd(15)} ${j.title.slice(0, 42).padEnd(42)} ${j.city.slice(0, 16).padEnd(16)} ${j.hits.slice(0, 5).join(",")}`
  );
}
