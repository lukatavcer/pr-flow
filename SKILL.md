---
name: pr-flow
description: Build a review walkthrough page for a pull request - an overview with a flowchart of what changed, then the user's flow step by step with the real code beside each step (highlighted lines, notes, a before | after split view). Use when the user types /pr-flow, or asks for a "flow review", "walkthrough", "PR skozi kodo" or a review page that walks a PR through the code. Args - PR number, optional language (en default, sl).
---

# PR flow walkthrough

The page has one fixed shell (`template.html`). You write only `flow.json`. `build.mjs` copies the code from git, so code on the page is always real. Never retype code into the JSON.

Args: `<pr number> [en|sl]`. Default language `en`. With `sl`, every text you write is Slovenian (the page's own labels switch by `lang`).

## 1. Read the PR

```bash
gh pr view <N> --json title,body,headRefName,baseRefName,files,url
git fetch -q origin <base> pull/<N>/head
git diff --stat origin/<base>...FETCH_HEAD
git diff origin/<base>...FETCH_HEAD -- <path>
```

Read the changed code and the code around it until you can trace the whole path the PR sits on: from what the user does on screen, through the app, into the API, to the database or provider, and back. Include unchanged hops when the reader needs them to follow the path; the page marks which steps the PR changed.

Use `git show FETCH_HEAD:<path>` with line numbers (`| nl -ba | sed -n 'A,Bp'`) to pick ranges. Line numbers in `flow.json` are line numbers of the file at that ref.

## 2. Write flow.json

Put it in the scratchpad as `pr-<N>-flow.json`.

```json
{
  "lang": "en",
  "pr": 42,
  "title": "Identity check",
  "lede": "One or two sentences: what the user can now do, and how to read the page.",
  "actors": [["app", "Mobile app"], ["api", "API"], ["bank", "Bank API"]],
  "sides": { "apps/mobile/": "app", "apps/api/": "api", "libs/": "api" },
  "overview": {
    "text": "<h4>What this PR does</h4><ul><li>...</li></ul><h4>Risk</h4><p>...</p><h4>Open review issues</h4><ul><li>... (step 4)</li></ul>",
    "mermaid": "flowchart LR\n  s1[\"App: tap Verify\"] -->|POST /v1/verify/token| s3[\"API: VerifyController\"]\n  classDef changed stroke:#e0b93b,stroke-width:3px\n  class s3 changed",
    "caption": "One sentence: what the chart shows. Thick outline = changed by this PR. Click a box to open its step.",
    "skip": { "pnpm-lock.yaml": "lockfile", "apps/mobile/lib/l10n/app_localizations.dart": "generated" }
  },
  "steps": [
    {
      "title": "User taps Verify identity",
      "text": "<h4>On the phone</h4><p>...</p><h4>What happens</h4><ol><li>...</li></ol><h4>What PR #42 changed</h4><p>...</p><h4>In the database</h4><p>...</p><h4>Next</h4><p>The call reaches the API (step 3).</p>",
      "badge": "REVIEW",
      "lane": { "on": ["app", "api"], "cap": "Mobile app → API · POST /v1/verify/token" },
      "panes": [
        { "label": "verify.service.ts", "path": "libs/verify/src/verify.service.ts", "from": 30, "to": 75,
          "hl": [[41, 50], [52, 52]], "notes": ["1. Already has a bank: 409.", "2. Ask the provider for a token."] },
        { "label": "Before", "ref": "base", "path": "libs/verify/src/verify.service.ts", "from": 38, "to": 77,
          "hl": [[46, 52]], "notes": ["Before: the service called the provider directly."] }
      ]
    }
  ]
}
```

Fields:
- `ref`: `head` (default, the PR) or `base` (before the PR) or any commit. A `head` pane of a changed file gets a "Before | after" view by itself (old code left, new right, removed lines red, added green), so a `base` pane is needed only for a deleted file.
- `sides`: path prefix → actor id; the first matching prefix sets a pane's pill. A path that matches none gets the first actor.
- `side`: optional, overrides the pill for one pane. Any id from `actors` works.
- `lane`: optional; default lights the sides of the panes. Give `cap` when the hop has a name (an endpoint, an event).
- `changed`: computed (the pane shows lines the PR added, or there is a `base` pane). Set it only to override.
- `badge`: only for a step with an open review issue (`REVIEW`) or code outside the PR (a commit sha).
- `hl` and `notes`: one note per highlight, same order. A note is one short sentence that says what the yellow lines do here.
- Write "step N" (`korak N` in Slovenian) in any text and it becomes a link.

## 3. How to write it

- Order steps the way the user moves through the flow, not file by file. Aim for 5 to 12 steps. A PR with several flows gets one walk per flow, one after another, and the overview says where each starts.
- Step text uses only the headings that apply, in this order. English: On the phone / What happens / What PR #N changed / In the database / Next. Slovenian: Na telefonu / Kaj se zgodi / Kaj je spremenil PR #N / V bazi / Naprej.
- Short sentences, common words. Explain each term or id the first time it appears.
- A pane shows the smallest range that still makes sense on its own, about 15 to 60 lines. Highlight only the lines the step talks about.
- Overview `text`: what the PR does in 3 to 5 bullets, the risk, and open review issues with their step. Only issues you verified, each with a concrete failure case. Guesses go in a separate "Unverified" list.
- Overview `mermaid`: draw the mechanism, not a list of files. One box per step with id `sN` (N = step number, so a click opens it). Label every arrow with the call, event or write. Mark changed boxes with the `changed` class. When the PR moves or replaces a hop, draw `subgraph Before` and `subgraph After` side by side. Side by side means `flowchart LR` on top and `direction TB` as the first line of each subgraph, plus an invisible link between the subgraphs (`Before ~~~ After`); without it two subgraphs stack into one tall, unreadable column. Keep labels to a few words; wrap them in quotes. Leave `mermaid` out for a PR of one or two steps.
- Overview `sizeNotes`: the page counts changed lines per kind (generated, lockfiles, tests, code per actor, docs, SQL migrations, config) and shows the total next to what was written by hand. The file list has a tab for hand-written files and one for generated files and lockfiles, largest first, each with a total row. Give each kind a few words on what it is, keyed `gen`, `lock`, `test`, `code:<actor id>`, `docs`, `sql`, `config`. For a big PR also say in the overview text whether the size fits what the PR brings. Above 1,000 changed lines of code (the `code:` kinds), the page shows a warning that the PR is hard to understand in full and may need splitting.
- If the PR adds or changes tests, the last step is "How it is tested": the one or two tests that pin the main behaviour.
- Read the whole diff, not only the files that look central. Every changed hunk that the reader needs to understand the flow is shown in some `head` pane, with a highlight and a note when it changes behaviour (a new field, a guard, a rebuild rule, a value passed on). The build lists every hunk no pane shows.
- Every changed file is in a step or in `overview.skip` with a short reason (lockfile, generated, rename only, ...). For a file that is in a step but has hunks left out on purpose (an import, a formatting change), put it in `skip` too, with what was left out ("line 9: import only"). The page shows uncovered files and hunks in orange.

## 4. Build

```bash
node ~/.claude/skills/pr-flow/build.mjs <scratchpad>/pr-<N>-flow.json
```

Fix every `ERROR` (missing file, range, highlight, notes count). Publish only with zero `WARN`: add each uncovered file or hunk to a pane, or to `skip` with a reason.

## 5. Publish

Publish the built `.html` with the Artifact tool: `title` = the JSON title, `icon` = `code`. If the PR body already links a walkthrough artifact, read that artifact and republish to its `url` instead of making a new one.

Give the user the link. Adding the link to the PR body is outward-facing: offer it, and do it only on a yes.
