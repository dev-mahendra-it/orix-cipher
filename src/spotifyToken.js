const SPOTIFY_EMBED_URL = "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT";
const NEXT_DATA_RE = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
const REFRESH_MARGIN_MS = 60_000;

let cachedSession = null;
let inFlightPromise = null;

/**
 * Extracts anonymous Spotify session details from a Spotify embed HTML page.
 */
export function parseEmbedSession(html) {
    if (typeof html !== "string" || !html) {
        throw new Error("Spotify embed response was empty");
    }
    const match = html.match(NEXT_DATA_RE);
    if (!match) {
        throw new Error("Spotify embed __NEXT_DATA__ script not found");
    }

    let nextData;
    try {
        nextData = JSON.parse(match[1]);
    } catch {
        throw new Error("Invalid JSON in Spotify embed __NEXT_DATA__");
    }

    const session = nextData?.props?.pageProps?.state?.settings?.session;
    const accessToken = session?.accessToken;
    const exp = Number(session?.accessTokenExpirationTimestampMs);

    if (typeof accessToken !== "string" || !accessToken || !Number.isFinite(exp)) {
        throw new Error("Spotify anonymous session token missing from embed page");
    }

    return {
        accessToken,
        accessTokenExpirationTimestampMs: exp,
        isAnonymous: session?.isAnonymous ?? true,
    };
}

/**
 * Returns a cached Spotify anonymous web access token, refreshing it cleanly on expiry.
 */
export async function getSpotifyAnonymousToken(fetchImpl = fetch) {
    if (cachedSession && Date.now() < cachedSession.accessTokenExpirationTimestampMs - REFRESH_MARGIN_MS) {
        return cachedSession;
    }

    if (inFlightPromise) {
        return inFlightPromise;
    }

    inFlightPromise = (async () => {
        const res = await fetchImpl(SPOTIFY_EMBED_URL, {
            headers: {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
                Accept: "text/html,application/xhtml+xml",
            },
            signal: AbortSignal.timeout(10_000),
        });

        if (!res.ok) {
            throw new Error(`Spotify embed request failed with HTTP ${res.status}`);
        }

        const html = await res.text();
        const session = parseEmbedSession(html);
        cachedSession = session;
        return session;
    })();

    try {
        return await inFlightPromise;
    } finally {
        inFlightPromise = null;
    }
}

export function _resetSpotifyTokenCacheForTest() {
    cachedSession = null;
    inFlightPromise = null;
}
