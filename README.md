# OrixCipher

Self-hosted YouTube signature & `n`-parameter deciphering server built in pure Node.js (`>= 20`) with zero `node_modules` dependencies, designed for **OrixLink / Lavalink v4** (`remoteCipher`).

## Endpoints
- `GET /` & `GET /health` — Server status & cache metrics
- `GET /spotify/token` — Anonymous Spotify session token endpoint for LavaSrc (`customTokenEndpoint`)
- `POST /get_sts` — Extract signature timestamp (`sts`) from YouTube player script
- `POST /decrypt_signature` — Decrypt `encrypted_signature` and `n_param`
- `POST /resolve_url` — Return resolved stream URL with deciphered `sig` and `n` parameters

## Environment Variables
- `PORT` (or `SERVER_PORT`): Port to listen on (default `8001`)
- `HOST`: Bind address (default `0.0.0.0`)
- `API_TOKEN`: Optional authorization token required in `Authorization` header
- `CACHE_DIR`: Directory for cached YouTube player scripts (default `.cache/players`)

## Run Locally
```bash
npm start
```

## Run Tests
```bash
npm test
```

## Author & License
- Author: **Mahendra (OrixNode)**
- License: [MIT](./LICENSE) (bundled `vendor/yt.solver.*` from `yt-dlp/ejs` under Unlicense)
