import { ApiError } from "./api.js";

/**
 * Agent actions run online only (SAARVYN agents use the website; there is no offline app). A lost connection gives
 * a clear message so the agent can try again; server errors (validation, conflicts) are passed through as usual.
 */
export const isNetworkError = (e) => e instanceof TypeError || (e instanceof ApiError && e.status === 0);

export async function runOnline(fn) {
  try {
    return await fn();
  } catch (e) {
    if (isNetworkError(e)) throw new Error("No internet connection. Check your signal and try again.");
    throw e;
  }
}

/** Reference to the attempt at a stop, sent with scans, proofs and failures. */
export function attemptRef(_stopKey, attemptId) {
  return attemptId ? { attemptId } : null;
}
