import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VENDOR_DIR = path.resolve(__dirname, "../vendor");

let solverFn = null;
const preprocessedCache = new Map();

function loadSolver() {
    if (solverFn) return solverFn;

    const libCode = fs.readFileSync(path.join(VENDOR_DIR, "yt.solver.lib.min.js"), "utf8");
    const coreCode = fs.readFileSync(path.join(VENDOR_DIR, "yt.solver.core.min.js"), "utf8");

    const sandbox = {
        console,
        structuredClone,
        URL,
        URLSearchParams,
        TextEncoder,
        TextDecoder,
        atob,
        btoa,
    };

    vm.createContext(sandbox);
    vm.runInContext(libCode, sandbox);
    const libs = sandbox.lib?.lib || sandbox.lib?.default || sandbox.lib;
    sandbox.require = (name) => {
        if (!libs || !(name in libs)) {
            throw new Error(`Unsupported solver module: ${name}`);
        }
        return libs[name];
    };
    vm.runInContext(coreCode, sandbox);

    solverFn = sandbox.jsc?.default || sandbox.jsc;
    if (typeof solverFn !== "function") {
        throw new Error("Failed to initialize OrixCipher solver runtime");
    }
    return solverFn;
}

/**
 * Solve signature and/or n-parameter challenges for a given YouTube player script.
 */
export function solveChallenges({ cacheKey, playerContent, encryptedSignature, nParam }) {
    const jsc = loadSolver();

    const requests = [];
    if (encryptedSignature) {
        requests.push({ type: "sig", challenges: [encryptedSignature] });
    }
    if (nParam) {
        requests.push({ type: "n", challenges: [nParam] });
    }

    if (requests.length === 0) {
        return { decryptedSignature: "", decryptedNSig: "" };
    }

    let out;
    const cachedPreprocessed = preprocessedCache.get(cacheKey);
    if (cachedPreprocessed) {
        out = jsc({
            type: "preprocessed",
            preprocessed_player: cachedPreprocessed,
            requests,
        });
    } else {
        out = jsc({
            type: "player",
            player: playerContent,
            output_preprocessed: true,
            requests,
        });
        if (out?.type === "result" && out.preprocessed_player) {
            if (preprocessedCache.size > 32) {
                const oldestKey = preprocessedCache.keys().next().value;
                preprocessedCache.delete(oldestKey);
            }
            preprocessedCache.set(cacheKey, out.preprocessed_player);
        }
    }

    if (!out || out.type !== "result" || !Array.isArray(out.responses)) {
        throw new Error(out?.error || "Solver execution failed");
    }

    let decryptedSignature = "";
    let decryptedNSig = "";
    let idx = 0;

    if (encryptedSignature) {
        const res = out.responses[idx++];
        if (!res || res.type !== "result") {
            throw new Error(res?.error || "Failed to decrypt signature");
        }
        decryptedSignature = res.data?.[encryptedSignature] ?? "";
    }

    if (nParam) {
        const res = out.responses[idx++];
        if (!res || res.type !== "result") {
            throw new Error(res?.error || "Failed to decrypt n parameter");
        }
        decryptedNSig = res.data?.[nParam] ?? "";
    }

    return { decryptedSignature, decryptedNSig };
}

export function getSolverStats() {
    return {
        initialized: Boolean(solverFn),
        preprocessedPlayersCached: preprocessedCache.size,
    };
}
