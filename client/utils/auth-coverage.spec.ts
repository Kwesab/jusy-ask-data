import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guard against "you are not authenticated" regressions.
 *
 * The server checks ownership on these endpoints (an agent may only edit their
 * own prices, read their own wallet, …), so a request without the sign-in token
 * always fails with 401. That happened to the agent price save after the server
 * added its ownership check (Oct 2026): every save failed for two weeks.
 * Any request to one of these paths must carry the token — via
 * fetchWithSilentTokenRefresh, an Authorization header, or an auth-header helper.
 */
const SIGNED_IN_ONLY =
  /\/(wallet\/|users\/|referral\/|withdrawals|data-orders\/|customer-requests\/agent|customer-requests\/\$\{[^}]+\}\/(approve|reject)|checkers\/my|checkers\/buy|dashboard\/summary|commissions|afa\/(?!guest\/)|certificates\/applications|passports\/applications|issues|agent\/\$\{[^}]+\}\/pricing|(?<!customer-requests\/)paystack\/(initialize\/|setup-payout|resolve-account)|admin\/)/;

const CARRIES_TOKEN = /Authorization|authHdr|authHeaders|headers:\s*(hdrs|headers|h)\b|headers\s*[,}]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "ui" ? [] : sourceFiles(path);
    return /\.(tsx?|jsx?)$/.test(name) && !/\.(spec|test)\./.test(name) ? [path] : [];
  });
}

/** `fetch(getApiUrl(<path>)[, { ...options }])` calls — plain fetch only. */
function unauthenticatedCalls(source: string): string[] {
  const found: string[] = [];
  const call = /(?<![\w.])fetch\(\s*getApiUrl\(([^)]*)\)\s*(\)|,\s*\{)/g;
  for (const m of source.matchAll(call)) {
    const path = m[1];
    if (!SIGNED_IN_ONLY.test(path)) continue;
    let options = "";
    if (m[2] !== ")") {
      let i = (m.index ?? 0) + m[0].length - 1;
      let depth = 0;
      const start = i;
      for (; i < source.length; i++) {
        if (source[i] === "{") depth++;
        else if (source[i] === "}" && --depth === 0) break;
      }
      options = source.slice(start, i + 1);
    }
    if (!CARRIES_TOKEN.test(options)) found.push(path.trim());
  }
  return found;
}

describe("signed-in API calls carry the token", () => {
  it("no request to a signed-in-only endpoint is sent without it", () => {
    const offenders = sourceFiles(join(process.cwd(), "client")).flatMap((file) =>
      unauthenticatedCalls(readFileSync(file, "utf-8")).map((path) => `${file}: ${path}`),
    );
    expect(offenders).toEqual([]);
  });

  it("catches the original agent-price bug", () => {
    const buggy = 'await fetch(getApiUrl(`/agent/${user.id}/pricing/bulk`), { method: "POST", headers: { "Content-Type": "application/json" } });';
    expect(unauthenticatedCalls(buggy)).toHaveLength(1);
  });
});
