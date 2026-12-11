# Laravel Cloud Canvas: Laravel Go

A shared, realtime drawing canvas for demoing Laravel Cloud. This repo is the **Laravel Go** backend, built with Laravel for Go. Together with its two sibling repos, it serves the same page from Laravel PHP, Laravel Rust, and Laravel Go, and all three share one Valkey cache and one Reverb WebSocket app, so a stroke drawn on any backend appears on all of them.

## Which backend am I on?

- The header pill, the colored bar across the top, and the canvas watermark name the backend serving the page (PHP is red, Rust is rust-orange, Go is cyan).
- Every response carries an `X-Served-By: go` header.
- `GET /api/meta` returns the framework, runtime, instance, and region.
- Remote cursors and stroke tips are tagged with the backend the other person is on.

## API

All three backends implement the same contract:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/` | The canvas page (`public/canvas/`) |
| GET | `/api/meta` | Backend identity, links to sibling backends, public Reverb settings |
| GET | `/api/strokes` | Strokes from the last 60 seconds |
| POST | `/api/strokes` | Save a stroke and broadcast `stroke.created` on the `canvas` channel |
| POST | `/api/cursors` | Broadcast `cursor.moved` on the `canvas` channel |

Strokes live in the Redis sorted set `canvas:strokes`, scored by time.

## Environment

| Variable | Purpose |
| --- | --- |
| `REDIS_URL` (or `REDIS_HOST`/`REDIS_PASSWORD` for PHP) | The shared Valkey cache |
| `BROADCAST_CONNECTION=reverb`, `REVERB_*` | The shared Reverb app |
| `CANVAS_PHP_URL`, `CANVAS_RUST_URL`, `CANVAS_GO_URL` | Links for the backend switcher |
| `CANVAS_REGION` | Region label shown on the page |

The frontend in `public/canvas/` is identical across the three repos; change it in all three together.
