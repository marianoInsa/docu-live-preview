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

## Local Development

```bash
make dev
```

## Test

```bash
npm test
```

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

## License

See the [LICENSE](LICENSE) file in this repo.
