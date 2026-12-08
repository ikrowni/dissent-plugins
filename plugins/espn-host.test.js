// ESPN refuses `site.api.espn.com` — every plugin must use `site.web.api.espn.com`.
//
// Measured on happyhour's fetch log: every call to site.api.espn.com answered 200 up to
// 2026-12-02 11:12Z and every call 403 (Akamai "Access Denied") from 2026-12-04 10:09Z on —
// 35 of 35, any User-Agent, from the node and from two other networks. The SAME paths on
// site.web.api.espn.com answer 200 with the same payload (scoreboard, news, summary,
// teams/:id, teams/:id/schedule). That one host going dark blanked the scores, schedule and
// news of nfl-hub and ufc-hub at once, so this guard covers every plugin that ships.
//
// A unit test on one url builder is not enough: ufc-news-sidebar spells the URL inline in
// plugin.html and nfl-hub's server part builds its own. So scan what ships.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('.', import.meta.url).pathname;
const PLUGINS = ['nfl-hub', 'ufc-hub', 'ufc-news-sidebar'];
// Not shipped to a node: tests and their recordings.
const SKIP_DIR = new Set(['node_modules', 'tests', 'fixtures']);
const SHIPPED = /\.(js|mjs|html|json)$/;
const DEAD_HOST = /(?<![\w.])site\.api\.espn\.com/;

function shippedFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (!SKIP_DIR.has(name)) shippedFiles(p, out); continue; }
    if (SHIPPED.test(name) && !/\.test\.m?js$/.test(name)) out.push(p);
  }
  return out;
}

/** Strip comments so prose may still name the dead host; a URL keeps its `//`. */
const code = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

describe.each(PLUGINS)('%s never calls the host ESPN refuses', (id) => {
  it('builds no URL on site.api.espn.com', () => {
    const hits = shippedFiles(join(ROOT, id))
      .filter((f) => !f.endsWith('manifest.json') && DEAD_HOST.test(code(readFileSync(f, 'utf8'))))
      .map((f) => f.slice(ROOT.length));
    expect(hits).toEqual([]);
  });

  it('is allowed to fetch site.web.api.espn.com, and no longer asks for the dead host', () => {
    const m = JSON.parse(readFileSync(join(ROOT, id, 'manifest.json'), 'utf8'));
    expect(m.allowed_fetch_domains).toContain('site.web.api.espn.com');
    expect(m.allowed_fetch_domains).not.toContain('site.api.espn.com');
  });
});
