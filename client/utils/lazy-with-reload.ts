import { lazy, type ComponentType } from "react";

const RELOAD_KEY = "chunk-reload-at";
// Long enough that a page broken for another reason cannot reload in a loop.
const RELOAD_GUARD_MS = 10_000;

/**
 * After a deploy, an open tab still asks for the old file names. Those files
 * are gone, so the import fails. Reload once to pick up the new deploy.
 * Returns false when we already reloaded recently (the error is real).
 */
export function reloadForNewDeploy(): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
  } catch {
    // Storage blocked: reload anyway, the guard is best effort.
  }
  if (Date.now() - last < RELOAD_GUARD_MS) return false;
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // Ignore.
  }
  window.location.reload();
  return true;
}

/** React.lazy that reloads the page once when a page file is missing after a deploy. */
export function lazyWithReload<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch((error) => {
      // Keep the loading screen up while the page reloads.
      if (reloadForNewDeploy()) return new Promise<{ default: T }>(() => {});
      throw error;
    }),
  );
}
