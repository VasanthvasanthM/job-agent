# job-agent

Finds software engineering jobs in India and remote, scores them against my
resume, and writes a paginated page I can read each morning.

## How it works

    192 company job boards
         |  ingest.js   - reads each board's public job feed
         v
    ~13,500 postings
         |  match.js    - location, role, seniority and years filters,
         |                dedupe, then score by skill overlap
         v
    ~150 matches, ranked 0-99
         |  build.js    - writes today.html (25 per page)
         v
    today.html

Sources are the public job feeds that Greenhouse, Lever, Ashby,
SmartRecruiters, Recruitee and Workday publish for each company. No scraping,
no API keys, no cost. LinkedIn and Naukri are deliberately excluded: neither
offers a public jobs API, and automating them risks the account.

## Run it

    node ingest.js && node match.js && node build.js

Or double-click `run.cmd` on Windows, which does all three and opens the page.

## Configuration

`config.json` holds the profile, skill weights and filters, and is the only
file meant to be edited. It is not committed - it contains personal contact
details. `config.ci.json` is the committed equivalent with those fields removed,
and the scripts fall back to it automatically.

| Change | Edit |
| --- | --- |
| Years of experience | `profile.yearsExperience` |
| A new skill | add the term to the relevant `skills.<group>.terms` |
| How much a skill counts | `skills.<group>.weight` |
| Reject jobs wanting more years | `seniority.maxYearsDemanded` |
| Jobs per page | `page.perPage` |

## Scoring

A job's score is the weighted overlap between its description and the skill
groups in `config.json`, minus a penalty when it asks for more years than I
have. It is plain text matching - no AI, no API, no quota, nothing that can be
rate limited or deprecated.

## Scheduled runs

`.github/workflows/jobs.yml` runs at 02:30 UTC (08:00 IST) daily and publishes
the page to GitHub Pages. It asserts the run did real work rather than trusting
a green check: a skipped step and a successful one look identical otherwise.
