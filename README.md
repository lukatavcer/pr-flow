# pr-flow

A Claude Code skill that turns a pull request into a review page. The page walks through the user's flow step by step, with the real code next to each step.

- **Overview first.** What the PR does, the risk, and a flowchart of the flow. Changed steps have a thick outline. Click a box to open its step.
- **Steps.** Each step shows what happens and the code it runs, with highlighted lines and a short note.
- **Before | after.** The old code on the left and the new code on the right. Removed lines are red, added lines green. Press `s` to switch to new code only.
- **Nothing missed.** Every changed file is listed with a link to its diff on GitHub. The build reports every changed hunk that no step shows. Files left out on purpose are listed with the reason.

![Overview: what the PR does, the flowchart, and the size of the change](docs/overview.png)

![A step: the text on the left, the code before and after on the right](docs/step.png)

The screenshots show a made-up PR in a made-up repo.

The code on the page is copied from git by `build.mjs`. Claude writes only the steps and the text, so the code is always real.

## Install

Needs Claude Code, Node.js 20+, `git`, and the GitHub CLI (`gh`) logged in.

```bash
git clone git@github.com:lukatavcer/pr-flow.git ~/.claude/skills/pr-flow
```

Update with `git -C ~/.claude/skills/pr-flow pull`.

## Use

In Claude Code, inside the repo of the PR:

```
/pr-flow 123        # English
/pr-flow 123 sl     # Slovenian
```

Claude reads the PR, writes `pr-123-flow.json`, builds the page with `build.mjs`, and publishes it as a private claude.ai artifact. Share it from the page's Share menu.

## Files

- `SKILL.md`: what Claude does, and the `flow.json` format
- `build.mjs`: fills in the code from git, marks added lines, builds the split view, checks coverage
- `template.html`: the page
