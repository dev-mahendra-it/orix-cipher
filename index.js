import http from "node:http";
import { extractSts, getPlayerScript, initPlayerCache } from "./src/player.js";
import { getSolverStats, solveChallenges } from "./src/solver.js";
import { getSpotifyAnonymousToken } from "./src/spotifyToken.js";

const PORT = Number(process.env.PORT || process.env.SERVER_PORT || 8001);
const HOST = process.env.HOST || "0.0.0.0";
const API_TOKEN = process.env.API_TOKEN || "";
const STARTED_AT = Date.now();

function sendJson(res, status, payload, extraHeaders = {}) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        ...extraHeaders,
    });
    res.end(body);
}

async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        total += chunk.length;
        if (total > 1024 * 1024) {
            throw Object.assign(new Error("Request body too large"), { statusCode: 413 });
        }
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        throw Object.assign(new Error("Invalid JSON body"), { statusCode: 400 });
    }
}

function isAuthorized(req) {
    if (!API_TOKEN) return true;
    const auth = req.headers.authorization || "";
    return auth === API_TOKEN || auth === `Bearer ${API_TOKEN}`;
}

export function createCipherServer() {
    return http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
        const pathname = reqUrl.pathname;

        if (req.method === "GET" && (pathname === "/" || pathname === "/health")) {
            return sendJson(res, 200, {
                ok: true,
                service: "orix-cipher",
                uptimeSec: Math.floor((Date.now() - STARTED_AT) / 1000),
                authEnabled: Boolean(API_TOKEN),
                ...getSolverStats(),
                endpoints: ["/health", "/spotify/token", "/get_sts", "/decrypt_signature", "/resolve_url"],
            });
        }

        if (req.method === "GET" && pathname === "/spotify/token") {
            try {
                const token = await getSpotifyAnonymousToken();
                return sendJson(res, 200, token);
            } catch (err) {
                return sendJson(res, 502, { error: err instanceof Error ? err.message : String(err) });
            }
        }

        if (req.method !== "POST") {
            return sendJson(res, 405, { error: "Method Not Allowed" });
        }

        if (!isAuthorized(req)) {
            const error = req.headers.authorization ? "Invalid API token" : "Missing API token";
            return sendJson(res, 401, { error });
        }

        let body;
        try {
            body = await readJsonBody(req);
        } catch (err) {
            return sendJson(res, err.statusCode || 400, { error: err.message });
        }

        if (!body || typeof body !== "object") {
            return sendJson(res, 400, { error: "Invalid JSON body" });
        }

        let player;
        try {
            player = await getPlayerScript(body.player_url);
        } catch (err) {
            return sendJson(res, 400, { error: err.message });
        }

        try {
            if (pathname === "/get_sts") {
                const { sts, cacheHit } = extractSts(player.cacheKey, player.content);
                if (!sts) {
                    return sendJson(res, 404, { error: "Timestamp not found in player script" });
                }
                return sendJson(res, 200, { sts }, { "X-Cache-Hit": String(cacheHit) });
            }

            if (pathname === "/decrypt_signature") {
                const { decryptedSignature, decryptedNSig } = solveChallenges({
                    cacheKey: player.cacheKey,
                    playerContent: player.content,
                    encryptedSignature: body.encrypted_signature || "",
                    nParam: body.n_param || "",
                });
                return sendJson(res, 200, {
                    decrypted_signature: decryptedSignature,
                    decrypted_n_sig: decryptedNSig,
                });
            }

            if (pathname === "/resolve_url") {
                if (typeof body.stream_url !== "string" || !body.stream_url) {
                    return sendJson(res, 400, { error: "Invalid request body: 'stream_url' is missing or invalid" });
                }

                let streamUrl;
                try {
                    streamUrl = new URL(body.stream_url);
                } catch {
                    return sendJson(res, 400, { error: "Invalid 'stream_url'" });
                }

                const nParam = body.n_param || streamUrl.searchParams.get("n") || "";
                const encryptedSignature = body.encrypted_signature || "";

                const { decryptedSignature, decryptedNSig } = solveChallenges({
                    cacheKey: player.cacheKey,
                    playerContent: player.content,
                    encryptedSignature,
                    nParam,
                });

                if (encryptedSignature) {
                    if (!decryptedSignature) {
                        return sendJson(res, 500, { error: "No signature solver found for this player" });
                    }
                    const sigKey = body.signature_key || streamUrl.searchParams.get("sp") || "sig";
                    streamUrl.searchParams.set(sigKey, decryptedSignature);
                    streamUrl.searchParams.delete("s");
                }

                if (nParam && decryptedNSig) {
                    streamUrl.searchParams.set("n", decryptedNSig);
                }

                return sendJson(res, 200, { resolved_url: streamUrl.toString() });
            }

            return sendJson(res, 404, { error: "Not Found" });
        } catch (err) {
            return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
        }
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
    await initPlayerCache();
    const server = createCipherServer();
    server.listen(PORT, HOST, () => {
        console.log(`OrixCipher listening on http://${HOST}:${PORT}`);
    });
    const shutdown = () => server.close(() => process.exit(0));
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}
