import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { getApiUrl } from "@/utils/api-config";
import { fetchWithSilentTokenRefresh } from "@/utils/fetchWithSilentTokenRefresh";

/**
 * Single source of truth for the signed-in user's wallet balance.
 *
 * History: pages used to read `walletBalance` from the login snapshot in
 * localStorage, which only refreshed when that page felt like it — the AFA
 * page showed pre-debit balances after submitting. This context fetches the
 * live balance once, caches it for 30 seconds (navigation stays instant),
 * and every money mutation calls `refresh()` so all readers converge.
 *
 * Every successful fetch also writes the value back into the stored login
 * snapshot, so legacy readers (`user.walletBalance`) improve passively.
 * `balance` is null until the first successful fetch — render a quiet "…",
 * never a 0 that reads as broke.
 */

const CACHE_MS = 30_000;

interface WalletBalanceValue {
  /** Null until the first successful fetch. */
  balance: number | null;
  isLoading: boolean;
  /** Force a refetch (call after any money mutation). Resolves to the fresh value. */
  refresh: () => Promise<number | null>;
}

const WalletBalanceContext = createContext<WalletBalanceValue>({
  balance: null,
  isLoading: false,
  refresh: async () => null,
});

function readStoredUser(): { id?: string; walletBalance?: number } | null {
  try {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function persistBalanceToSnapshot(balance: number) {
  try {
    const stored = readStoredUser();
    if (!stored) return;
    if (Number(stored.walletBalance) === balance) return;
    localStorage.setItem("user", JSON.stringify({ ...stored, walletBalance: balance }));
  } catch {
    // Snapshot sync is best-effort; the context value is authoritative.
  }
}

export function WalletBalanceProvider({ children }: { children: React.ReactNode }) {
  const [balance, setBalance] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const fetchedAt = useRef(0);
  const inFlight = useRef<Promise<number | null> | null>(null);

  const fetchBalance = useCallback(async (): Promise<number | null> => {
    const stored = readStoredUser();
    if (!stored?.id) {
      setBalance(null);
      return null;
    }
    if (inFlight.current) return inFlight.current;
    const job = (async () => {
      setIsLoading(true);
      try {
        const response = await fetchWithSilentTokenRefresh(getApiUrl(`/wallet/${stored.id}`), {
          headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
        });
        const data = await response.json().catch(() => ({}));
        const fresh = Number(data?.data?.walletBalance);
        if (Number.isFinite(fresh)) {
          setBalance(fresh);
          fetchedAt.current = Date.now();
          persistBalanceToSnapshot(fresh);
          return fresh;
        }
        return null;
      } catch {
        return null;
      } finally {
        setIsLoading(false);
        inFlight.current = null;
      }
    })();
    inFlight.current = job;
    return job;
  }, []);

  const refresh = useCallback(async () => {
    fetchedAt.current = 0;
    return fetchBalance();
  }, [fetchBalance]);

  // Initial load + refetch when returning to the tab (cache keeps it cheap).
  useEffect(() => {
    if (Date.now() - fetchedAt.current < CACHE_MS) return;
    void fetchBalance();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - fetchedAt.current < CACHE_MS) return;
      void fetchBalance();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [fetchBalance]);

  return (
    <WalletBalanceContext.Provider value={{ balance, isLoading, refresh }}>
      {children}
    </WalletBalanceContext.Provider>
  );
}

export function useWalletBalance(): WalletBalanceValue {
  return useContext(WalletBalanceContext);
}
