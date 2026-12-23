# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

All of it lives under `.claude/`, not at the repo root. Where a skill refers to a root-level glossary or a root-level `docs/adr/`, read and write the `.claude/` paths below instead.

## Before exploring, read these

- **`.claude/CONTEXT.md`**, or
- **`.claude/CONTEXT-MAP.md`** if it exists — it points at one `CONTEXT.md` per context. Read each one relevant to the topic.
- **`.claude/docs/adr/`** — read ADRs that touch the area you're about to work in. In multi-context repos, also check `src/<context>/docs/adr/` for context-scoped decisions.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

This is a **single-context** repo:

```
/
├── .claude/
│   ├── CLAUDE.md
│   ├── CONTEXT.md
│   └── docs/
│       ├── adr/
│       │   ├── 0001-example-decision.md
│       │   └── 0002-another-decision.md
│       └── agents/
└── src/
```

If this repo ever grows into multiple bounded contexts, the multi-context layout is a `.claude/CONTEXT-MAP.md` plus per-context `CONTEXT.md` and `src/<context>/docs/adr/` directories.

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `.claude/CONTEXT.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal — either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders) — but worth reopening because…_
