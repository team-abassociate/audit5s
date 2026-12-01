import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { BUNDLE, bundleIn } from './web-release';

/**
 * The browser's half of "a fix reaches the phone" (owner, 2026-12-01). The installed app gets
 * OTA updates (`expo-updates`); `/field` in a browser had nothing, so a tab Android kept in
 * memory ran the release it was opened on for days, and a fixed popup was still the old one.
 *
 * Each time the app comes back to the screen, and every few minutes while it is open, it asks
 * for `/field/index.html` (never cached: Caddy sends `no-cache`) and compares the bundle that
 * page loads with the one running. A different one means a new release: the caller reloads
 * where a reload loses nothing. Work is in the device database first, so nothing is lost.
 */
const CHECK_EVERY_MS = 5 * 60_000;

type Doc = { querySelectorAll(selector: string): ArrayLike<{ getAttribute(name: string): string | null }> };

/** The bundle this tab is running and the path the app is served under, from its own script tag. */
function runningBundle(): { bundle: string; base: string } | null {
  const doc = (globalThis as { document?: Doc }).document;
  if (!doc) return null;
  for (const script of Array.from(doc.querySelectorAll('script[src]'))) {
    const src = script.getAttribute('src') ?? '';
    const found = BUNDLE.exec(src);
    // `/field/_expo/static/js/web/entry-….js`: the app lives at what comes before `/_expo`.
    if (found) return { bundle: found[0], base: src.slice(0, found.index).replace(/^https?:\/\/[^/]+/, '') };
  }
  return null;
}

async function latestBundle(base: string): Promise<string | null> {
  try {
    // A fresh address each time, so no cache between here and Caddy answers for it.
    const response = await fetch(`${base}/index.html?release-check=${Date.now()}`, { headers: { "cache-control": "no-cache" } });
    return response.ok ? bundleIn(await response.text()) : null;
  } catch {
    return null; // offline: the release on the phone keeps working
  }
}

/** True once the server has a newer release than the one this tab runs. Always false off the web. */
export function useWebUpdatePending(): boolean {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const running = runningBundle();
    if (!running) return;
    const check = async () => {
      const latest = await latestBundle(running.base);
      if (latest && latest !== running.bundle) setPending(true);
    };
    void check();
    const timer = setInterval(() => void check(), CHECK_EVERY_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void check();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return pending;
}

export function reloadWebApp(): void {
  (globalThis as { location?: { reload(): void } }).location?.reload();
}
