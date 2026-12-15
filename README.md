# Markdown Live Preview

[Markdown Live Preview](https://markdownlivepreview.com/) is a tiny web tool to preview Markdown formatted text.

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
docker build -t markdown-live-preview .
docker run -p 8080:80 markdown-live-preview
```

## Cloudflare Deploy

Published as a static site on Cloudflare Workers:

<https://markdown-live-preview.marianoinsaurralde5.workers.dev>

## License

See the [LICENSE](https://github.com/tanabe/markdown-live-preview/blob/master/LICENSE) file in this repo.
