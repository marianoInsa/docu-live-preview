# Docu Live Preview

[Docu Live Preview](https://docu-live-preview.marianoinsaurralde5.workers.dev/) is a tiny web tool to preview Markdown formatted text.

## Setup

```bash
make setup
```

## Build

```bash
make build
```

The shell uses a committed default-preview snapshot. After changing the default sample or renderer, regenerate it with `npm run prerender`. To enforce the shell byte and markup budgets against `dist/`, run `npm run check:budget`.

## Local Development

```bash
make dev
```

## Test

```bash
npm test
npm run verify
npm run test:e2e
```

`npm run verify` runs lint, typecheck, coverage, build, and `npm run check:budget`.

## Docker / Self-hosting

```bash
docker build -t docu-live-preview .
docker run -p 8080:80 docu-live-preview
```

## Cloudflare Deploy

Published as a static site on Cloudflare Workers:

<https://docu-live-preview.marianoinsaurralde5.workers.dev>

## Engine documentation

See [docs/engine.md](docs/engine.md) for the Markdown engine contracts, diagnostic schema, platform profiles, lint configuration, and validation limits.

See [docs/performance.md](docs/performance.md) for the measured shell performance, lazy-loading architecture, and budget checks.

## License

See the [LICENSE](LICENSE) file in this repo.
