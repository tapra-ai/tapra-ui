# Tapra UI

Voice and agent components, RTL-first. A copy-paste component registry for
voice agents, transcription and audio — built on shadcn/ui and Base UI.

Unicode-bidi-correct for code-switched speech out of the box, because the
world's conversations don't happen in one script.

## What this repo is

- `src/components/ui/` — the registry components, authored exactly where they
  install in consumer projects. The docs app renders the same files users
  copy: **the demo is the artifact**.
- `src/lib/voice-core.ts` — pure shared logic: Unicode-bidi resolution for
  code-switched text, time formatting, scrub physics, audio numerics,
  heuristic Arabizi conversion. Unit-tested, no DOM.
- `src/hooks/` — `use-audio-analyser` (the single audio-input contract) and
  `use-stable-callback`.
- `src/registry/examples/` — docs-only demos. Never shipped.
- `src/blocks/` — composed blocks (voice-call).
- `src/app/studio/` + `src/components/studio/` — the theme studio: live-edit
  the token layer over a wall of real components, presets (including the
  Libraries.dev-look proof that the token surface reproduces other products'
  identities), save/export, and a copy-prompt that hands the theme to a
  coding agent in one paste.
- `src/app/personas/` — the public correctness matrix: 8 personas × real
  jobs, machine-audited. Proof, not marketing.
- `src/lib/copy-prompt.ts` — per-component agent prompts generated from the
  catalog and the manifest (never hand-written): install chain, usage
  skeleton from the real examples, props from the TypeScript, theming and
  RTL notes. One click on every component page.
- `scripts/build-registry.mjs` — bakes `public/r/<name>.json` per the shadcn
  registry-item schema, with a packaging-honesty gate (forbidden imports,
  undeclared dependencies, missing files fail the build).
- `tests/` — node:test unit tests for voice-core.

## Commands

```bash
bun install
bun run dev          # docs app, http://localhost:3000
bun run registry     # bake public/r/*.json
bun run test         # voice-core unit tests (node --test)
bun run lint         # oxlint
bun run typecheck    # next typegen + tsc
bun run build        # registry bake + production build
```

## Validation gates (all green at ship time)

- `tsc --noEmit` — zero errors across app, registry sources and examples.
- `oxlint` — zero errors, zero warnings (config in `.oxlintrc.json`).
- `node --test tests/` — 83 unit tests over voice-core and the audio analyser.
- Consumer install E2E — real `shadcn add` of every item into a stock
  scaffold: files land at exact target paths, chained internal dependencies
  resolve, installed tree is byte-identical to the registry sources, and the
  consumer project typechecks clean.

## Design contract

`DESIGN.md` is binding for every component: customization through tokens with
use-site fallbacks, state as data attributes, zero React renders per frame,
injected audio input, media time physical left-to-right in every locale,
logical CSS everywhere else. Read it before writing or reviewing components.

## Testing against the consumer path

```bash
# serve the docs app (dev or start), then in any empty project scaffold:
npx shadcn@latest add http://localhost:3000/r/orb.json
```

The CLI chains internal dependencies through the same registry automatically.
