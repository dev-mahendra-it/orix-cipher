import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const ALLOWED_HOSTS = new Set(["www.youtube.com", "youtube.com", "m.youtube.com"]);
const MAX_CACHE_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const CACHE_DIR = path.resolve(process.env.CACHE_DIR || ".cache/players");

const stsMemoryCache = new Map();

/**
 * Validate and normalize a YouTube player script URL or path to prevent SSRF.
 */
export function normalizePlayerUrl(rawUrl) {
    if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
        throw new Error("Invalid request body: 'player_url' is missing or invalid");
    }

    const trimmed = rawUrl.trim();
    let parsed;

    if (trimmed.startsWith("/s/player/")) {
        parsed = new URL(`https://www.youtube.com${trimmed}`);
    } else {
        try {
            parsed = new URL(trimmed);
        } catch {
            throw new Error("Invalid 'player_url' format");
        }
    }

    if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
        throw new Error("Only https://www.youtube.com/s/player/... URLs are allowed");
    }

    if (!parsed.pathname.startsWith("/s/player/") || !parsed.pathname.endsWith(".js")) {
        throw new Error("'player_url' must point to a YouTube /s/player/.../*.js script");
    }

    return {
        url: `https://www.youtube.com${parsed.pathname}`,
        cacheKey: crypto.createHash("sha256").update(parsed.pathname).digest("hex"),
    };
}

export async function initPlayerCache() {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    const now = Date.now();
    const entries = await fs.readdir(CACHE_DIR, { withFileTypes: true });
    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(CACHE_DIR, entry.name);
        try {
            const st = await fs.stat(fullPath);
            if (now - st.mtimeMs > MAX_CACHE_AGE_MS) {
                await fs.unlink(fullPath);
            }
        } catch {
            // ignore concurrent removal
        }
    }
}

export async function getPlayerScript(rawUrl) {
    const { url, cacheKey } = normalizePlayerUrl(rawUrl);
    const filePath = path.join(CACHE_DIR, `${cacheKey}.js`);

    try {
        const content = await fs.readFile(filePath, "utf8");
        if (content.length > 0) {
            return { url, cacheKey, content, fromCache: true };
        }
    } catch {
        // cache miss
    }

    const res = await fetch(url, {
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        },
        signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
        throw new Error(`Failed to fetch player script (${res.status} ${res.statusText})`);
    }

    const content = await res.text();
    if (!content) {
        throw new Error("Fetched empty player script");
    }

    await fs.mkdir(CACHE_DIR, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    await fs.writeFile(tmpPath, content, "utf8");
    await fs.rename(tmpPath, filePath);

    return { url, cacheKey, content, fromCache: false };
}

export function extractSts(cacheKey, playerContent) {
    if (stsMemoryCache.has(cacheKey)) {
        return { sts: stsMemoryCache.get(cacheKey), cacheHit: true };
    }

    const match = playerContent.match(/(?:signatureTimestamp|sts):(\d+)/);
    if (!match || !match[1]) {
        return { sts: null, cacheHit: false };
    }

    stsMemoryCache.set(cacheKey, match[1]);
    return { sts: match[1], cacheHit: false };
}
