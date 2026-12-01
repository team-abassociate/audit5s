import { describe, expect, it } from 'vitest';
import { bundleIn } from './web-release';

describe('a new release of /field', () => {
  it('reads the bundle a page loads, as `expo export` writes it', () => {
    const page = '<html><body><script src="/field/_expo/static/js/web/entry-776e5bcb449c4e99bcc14a768d51f23d.js" defer></script></body></html>';
    expect(bundleIn(page)).toBe('/_expo/static/js/web/entry-776e5bcb449c4e99bcc14a768d51f23d.js');
    expect(bundleIn('<html>Bad gateway</html>')).toBeNull(); // no page, no reload
  });
});
