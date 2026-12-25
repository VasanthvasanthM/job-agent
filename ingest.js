// Step 1 - Collect. Pulls every posting from each company job board.
// No API keys, no scraping, no login. These endpoints are published by the
// companies themselves for exactly this purpose.

import { readFile, writeFile, mkdir } from "node:fs/promises";

const ROOT = new URL(".", import.meta.url);
const UA = "job-agent/1.0 (personal job search)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "application/json" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error("http " + res.status);
  return res.json();
}

// Each ATS has its own shape. Normalize them all to one common record.
const adapters = {
  async greenhouse(slug) {
    const d = await getJson(
      `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`
    );
    return (d.jobs || []).map((j) => ({
      id: `greenhouse:${slug}:${j.id}`,
      company: slug,
      title: j.title || "",
      location: j.location?.name || "",
      url: j.absolute_url || "",
      posted: j.updated_at || j.first_published || "",
      description: stripHtml(j.content || ""),
    }));
  },

  async lever(slug) {
    const d = await getJson(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    return (Array.isArray(d) ? d : []).map((j) => ({
      id: `lever:${slug}:${j.id}`,
      company: slug,
      title: j.text || "",
      location: j.categories?.location || "",
      url: j.hostedUrl || j.applyUrl || "",
      posted: j.createdAt ? new Date(j.createdAt).toISOString() : "",
      description: j.descriptionPlain || stripHtml(j.description || ""),
    }));
  },

  async ashby(slug) {
    const d = await getJson(
      `https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`
    );
    return (d.jobs || []).map((j) => ({
      id: `ashby:${slug}:${j.id}`,
      company: slug,
      title: j.title || "",
      location: j.location || j.locationName || "",
      url: j.jobUrl || j.applyUrl || "",
      posted: j.publishedAt || "",
      description: j.descriptionPlain || stripHtml(j.descriptionHtml || ""),
      salary: j.compensation?.summaryComponents?.[0]?.summary || "",
    }));
  },

  // Workday differs from the others: its list response carries no job
  // description, only a title and a location. Fetching every description would
  // mean thousands of extra requests, so we page the list, keep the India and
  // remote rows, and fetch details for those alone.
  async workday(slug, src) {
    const base = `https://${slug}.${src.host}.myworkdayjobs.com`;
    const api = `${base}/wday/cxs/${slug}/${src.site}`;
    const wanted =
      /india|bangalore|bengaluru|chennai|hyderabad|mumbai|pune|gurgaon|gurugram|noida|delhi|kolkata/i;

    // Workday answers 429 if you page it hard. Everything here is sequential,
    // paced, and retried with backoff - it is the slowest adapter by design.
    const shortlist = [];
    let throttled = 0;
    for (let offset = 0; offset < 2000; offset += 20) {
      let page = null;
      for (let attempt = 0; attempt < 4 && !page; attempt++) {
        if (attempt) await sleep(1500 * 2 ** attempt);
        const res = await fetch(`${api}/jobs`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": UA,
          },
          // Ask Workday to filter by country server-side where it can; the
          // regex below still guards, since facet ids differ per tenant.
          body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: "India" }),
          signal: AbortSignal.timeout(30000),
        }).catch(() => null);
        if (res?.status === 429) { throttled++; continue; }
        if (res?.ok) page = await res.json().catch(() => null);
        else break;
      }
      if (!page) break;
      const rows = page.jobPostings || [];
      for (const r of rows) if (wanted.test(r.locationsText || "")) shortlist.push(r);
      // Do NOT trust page.total - with a searchText set, tenants report 0 while
      // still returning rows. A short page is the only reliable end-of-list signal.
      if (rows.length < 20) break;
      await sleep(400);
    }
    if (throttled) process.stdout.write(`      (workday/${slug}: ${throttled} retries after 429)\n`);

    const out = [];
    for (const r of shortlist.slice(0, 150)) {
      let description = "";
      try {
        const d = await getJson(`${api}/job${r.externalPath}`);
        description = stripHtml(d?.jobPostingInfo?.jobDescription || "");
      } catch { /* detail fetch is best-effort; the title still scores */ }
      await sleep(250);
      out.push({
        id: `workday:${slug}:${(r.externalPath || r.title).replace(/[^\w-]+/g, "_").slice(-60)}`,
        company: slug,
        title: r.title || "",
        location: r.locationsText || "",
        url: `${base}/en-US/${src.site}${r.externalPath || ""}`,
        posted: r.postedOn || "",
        description,
      });
    }
    return out;
  },

  async recruitee(slug) {
    const d = await getJson(`https://${slug}.recruitee.com/api/offers/`);
    return (d.offers || []).map((j) => ({
      id: `recruitee:${slug}:${j.id}`,
      company: slug,
      title: j.title || "",
      location: [j.city, j.country].filter(Boolean).join(", "),
      url: j.careers_url || j.url || "",
      posted: j.published_at || "",
      description: stripHtml(j.description || ""),
    }));
  },

  async smartrec(slug) {
    // Paginated, 100 per page.
    const out = [];
    for (let offset = 0; offset < 1000; offset += 100) {
      const d = await getJson(
        `https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100&offset=${offset}`
      );
      const page = d.content || [];
      for (const j of page) {
        const loc = j.location || {};
        out.push({
          id: `smartrec:${slug}:${j.id}`,
          company: slug,
          title: j.name || "",
          location: [loc.city, loc.region, loc.country].filter(Boolean).join(", "),
          url: j.ref
            ? `https://jobs.smartrecruiters.com/${slug}/${j.id}`
            : "",
          posted: j.releasedDate || "",
          description: "", // fetched lazily only for shortlisted jobs
        });
      }
      if (page.length < 100) break;
    }
    return out;
  },
};

function stripHtml(s) {
  return String(s)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    // Decoding entities can reveal a second layer of tags that were stored
    // encoded (&lt;div&gt;). Strip again, or they show up as visible text.
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const sources = JSON.parse(
  await readFile(new URL("sources.json", ROOT), "utf8")
);

console.log(`Collecting from ${sources.length} company job boards...\n`);

const all = [];
const failed = [];
let done = 0;

// Modest concurrency - these are other peoples servers.
const QUEUE = [...sources];
async function worker() {
  while (QUEUE.length) {
    const src = QUEUE.shift();
    try {
      const fn = adapters[src.ats];
      if (!fn) throw new Error(`no adapter for ats "${src.ats}"`);
      const jobs = await fn(src.slug, src);
      all.push(...jobs);
      done++;
      process.stdout.write(
        `  [${String(done).padStart(2)}/${sources.length}] ${src.slug.padEnd(16)} ${String(jobs.length).padStart(5)} postings\n`
      );
    } catch (err) {
      failed.push({ ...src, error: err.message });
      done++;
      process.stdout.write(
        `  [${String(done).padStart(2)}/${sources.length}] ${src.slug.padEnd(16)}   FAILED  ${err.message}\n`
      );
    }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));

await mkdir(new URL("data/", ROOT), { recursive: true });
await writeFile(
  new URL("data/raw-jobs.json", ROOT),
  JSON.stringify(all, null, 1)
);

console.log(`\nCollected ${all.length} postings from ${sources.length - failed.length} boards.`);
if (failed.length) {
  console.log(`${failed.length} board(s) failed: ${failed.map((f) => f.slug).join(", ")}`);
}
console.log(`Written to data/raw-jobs.json`);
