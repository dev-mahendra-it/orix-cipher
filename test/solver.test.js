import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createCipherServer } from "../index.js";
import { normalizePlayerUrl } from "../src/player.js";
import { _resetSpotifyTokenCacheForTest, parseEmbedSession } from "../src/spotifyToken.js";

let server;
let baseUrl;

before(async () => {
    server = createCipherServer();
    await new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
            resolve();
        });
    });
});

after(async () => {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
});

test("rejects SSRF player_url outside YouTube /s/player/", () => {
    assert.throws(() => normalizePlayerUrl("http://127.0.0.1:8080/secret.js"));
    assert.throws(() => normalizePlayerUrl("https://evil.example.com/s/player/abc/base.js"));
    const norm = normalizePlayerUrl("/s/player/e03ac44d/player_embed_tcl.vflset/en_GB/base.js");
    assert.equal(norm.url, "https://www.youtube.com/s/player/e03ac44d/player_embed_tcl.vflset/en_GB/base.js");
});

test("GET /health returns 200", async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.service, "orix-cipher");
});

test("POST /get_sts, /decrypt_signature, and /resolve_url solve live YouTube player", async () => {
    const playerUrl = "/s/player/e03ac44d/player_embed_tcl.vflset/en_GB/base.js";

    const stsRes = await fetch(`${baseUrl}/get_sts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player_url: playerUrl }),
    });
    assert.equal(stsRes.status, 200);
    const stsData = await stsRes.json();
    assert.match(stsData.sts, /^\d+$/);

    const decRes = await fetch(`${baseUrl}/decrypt_signature`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            player_url: playerUrl,
            encrypted_signature: "AOq0QJ8wRAIgTESTSIGNATURE1234567890",
            n_param: "U2-m1DYEgkLn4gno",
        }),
    });
    assert.equal(decRes.status, 200);
    const decData = await decRes.json();
    assert.ok(decData.decrypted_signature.length > 0);
    assert.ok(decData.decrypted_n_sig.length > 0);

    const resolveRes = await fetch(`${baseUrl}/resolve_url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            player_url: playerUrl,
            stream_url: "https://rr2---sn.googlevideo.com/videoplayback?itag=18&n=U2-m1DYEgkLn4gno",
            encrypted_signature: "AOq0QJ8wRAIgTESTSIGNATURE1234567890",
            signature_key: "sig",
        }),
    });
    assert.equal(resolveRes.status, 200);
    const resolveData = await resolveRes.json();
    const resolved = new URL(resolveData.resolved_url);
    assert.equal(resolved.searchParams.get("sig"), decData.decrypted_signature);
    assert.equal(resolved.searchParams.get("n"), decData.decrypted_n_sig);
});

test("parseEmbedSession validates Spotify embed __NEXT_DATA__ JSON", () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"settings":{"session":{"accessToken":"BQCtest123","accessTokenExpirationTimestampMs":1999999999000,"isAnonymous":true}}}}}}</script>';
    const parsed = parseEmbedSession(html);
    assert.equal(parsed.accessToken, "BQCtest123");
    assert.equal(parsed.accessTokenExpirationTimestampMs, 1999999999000);
    assert.equal(parsed.isAnonymous, true);
    assert.throws(() => parseEmbedSession("<html><body>no token</body></html>"));
});

test("GET /spotify/token returns valid anonymous Spotify session token", async () => {
    _resetSpotifyTokenCacheForTest();
    const res = await fetch(`${baseUrl}/spotify/token`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(typeof data.accessToken, "string");
    assert.ok(data.accessToken.length > 20);
    assert.equal(typeof data.accessTokenExpirationTimestampMs, "number");
    assert.ok(data.accessTokenExpirationTimestampMs > Date.now());
});
