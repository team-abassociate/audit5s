/** The app bundle a `/field` page loads, as `expo export` names it: `/_expo/static/js/web/entry-<hash>.js`. */
export const BUNDLE = /\/_expo\/static\/js\/web\/[^"'\s>]+\.js/;

/** The bundle a page names; null when it names none (an error page, say), so nothing reloads. */
export function bundleIn(html: string): string | null {
  return BUNDLE.exec(html)?.[0] ?? null;
}
