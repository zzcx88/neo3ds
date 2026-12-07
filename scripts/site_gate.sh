#!/usr/bin/env bash
# Site gates for site/ (#130): syntax, tag balance, translation coverage, generated-file drift.
# Runs in CI (Pages build + pull requests) and locally from the repo root: bash scripts/site_gate.sh
set -euo pipefail

cd "$(dirname -- "${BASH_SOURCE[0]}")/.."

for f in site/app.js site/convert.js site/feedback.js site/intro-ready.mjs site/intro-device.js site/intro-motion.mjs site/intro-launcher.mjs site/launcher-model.mjs site/launcher-previews.mjs site/vendor/conv/*.js site/vendor/conv/*.mjs \
         site/vendor/*.mjs site/vendor/bench/* scripts/gen_site_i18n.mjs scripts/test_intro_device_render.mjs; do
  node --check "$f"
done
echo "syntax OK"

node --test site/launcher-model.test.mjs site/intro-motion.test.mjs site/launcher-previews.test.mjs site/intro-ready.test.mjs

python3 - << 'EOF'
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

assets = {'intro-device.css', 'intro-home.css', 'intro-ready.mjs', 'launcher-model.mjs', 'launcher-previews.mjs'}
# These modules are loaded by the device readiness coordinator.
imported = {'intro-motion.mjs', 'intro-device.js', 'intro-launcher.mjs'}
for asset in assets | imported:
    assert (Path('site') / asset).is_file(), f'missing intro asset: {asset}'

class References(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'link' and 'href' in attrs: self.urls.append(attrs['href'])
        if tag == 'script' and 'src' in attrs: self.urls.append(attrs['src'])

for page in (Path('site/index.html'), Path('site/ko/index.html')):
    parser = References()
    parser.feed(page.read_text(encoding='utf-8'))
    referenced = {(page.parent / urlsplit(url).path).resolve() for url in parser.urls}
    missing = [asset for asset in sorted(assets) if (Path('site') / asset).resolve() not in referenced]
    assert not missing, f'{page}: missing intro references: {missing}'
print('intro assets + references OK')
EOF

# The four installed games are the only proof the screenshots exist; a renamed image would
# otherwise 404 quietly on both home pages (#361).
python3 - << 'EOF'
import re
from pathlib import Path

expected = {'kof98h', 'mslug3', 'sonicwi3', 'samsh5sp'}
for page in (Path('site/index.html'), Path('site/ko/index.html')):
    previews = re.findall(r'<img\b[^>]*data-preview-set="([^"]+)"[^>]*src="([^"]+)"', page.read_text(encoding='utf-8'))
    assert len(previews) == 4, f'{page}: expected 4 preview images, got {len(previews)}'
    assert {set_id for set_id, _ in previews} == expected, f'{page}: unexpected preview sets'
    for set_id, src in previews:
        image = (page.parent / src).resolve()
        assert image.is_file(), f'{page}: missing preview image for {set_id}: {src}'
        assert re.fullmatch(r'hero_.+\.jpg', image.name), f'{page}: unexpected preview image: {src}'
print('launcher previews + images OK')
EOF

python3 - << 'EOF'
import html.parser

class P(html.parser.HTMLParser):
    def __init__(self):
        super().__init__(); self.stack = []; self.errs = []
        self.void = {'meta', 'link', 'input', 'br', 'img', 'hr'}
    def handle_starttag(self, tag, attrs):
        if tag not in self.void: self.stack.append((tag, self.getpos()))
    def handle_endtag(self, tag):
        if tag in self.void: return
        if self.stack and self.stack[-1][0] == tag: self.stack.pop()
        else: self.errs.append(f'{tag}@{self.getpos()}')

pages = ['site/index.html', 'site/convert.html', 'site/download.html', 'site/compat.html', 'site/privacy.html', 'site/manual.html',
         'site/changelog.html',
         'site/ko/index.html', 'site/ko/convert.html', 'site/ko/download.html', 'site/ko/compat.html', 'site/ko/privacy.html',
         'site/ko/manual.html', 'site/ko/changelog.html']
for page in pages:
    p = P(); p.feed(open(page, encoding='utf-8').read())
    assert not p.errs and not p.stack, f'{page}: {p.errs} {p.stack}'
print(f'tags OK: {len(pages)} pages')
EOF

node -e "
const fs = require('node:fs');
const src = fs.readFileSync('site/app.js', 'utf8');
const en = new Function('return (' + src.match(/const EN = (\{[\s\S]*?\n\});/)[1] + ');')();

for (const page of ['site/ko/index.html', 'site/ko/convert.html', 'site/ko/download.html', 'site/ko/privacy.html', 'site/ko/manual.html']) {
  const html = fs.readFileSync(page, 'utf8');
  const keys = [...html.matchAll(/data-i18n=\"([^\"]+)\"/g)].map((m) => m[1]);
  for (const m of html.matchAll(/data-i18n-attr=\"([^\"]+)\"/g))
    for (const pair of m[1].split(',')) keys.push(pair.split(':')[1]);
  const missing = keys.filter((k) => !(k in en));
  if (missing.length) { console.error(page, 'missing EN:', missing); process.exit(1); }
}

for (const page of ['site/index.html', 'site/convert.html', 'site/download.html', 'site/compat.html', 'site/privacy.html', 'site/manual.html', 'site/changelog.html']) {
  const html = fs.readFileSync(page, 'utf8');
  if (html.includes('data-i18n')) { console.error(page, 'still has i18n bindings'); process.exit(1); }
  if (/[\uac00-\ud7a3]/.test(html)) { console.error(page, 'still has Korean text'); process.exit(1); }
}
// Series pages (#186) are generated per locale, so the EN side must be free of Korean too.
for (const f of require('node:fs').readdirSync('site/series')) {
  const html = fs.readFileSync('site/series/' + f, 'utf8');
  if (html.includes('data-i18n')) { console.error(f, 'has i18n bindings'); process.exit(1); }
  if (/[\uac00-\ud7a3]/.test(html)) { console.error(f, 'has Korean text'); process.exit(1); }
}
const UMAMI_ID = 'data-website-id=\"cf5cd373-6021-4643-a392-c3823e8f3cdd\"';
const UMAMI_DOMAINS = 'data-domains=\"zzcx88.github.io\"';
for (const page of ['site/index.html', 'site/convert.html', 'site/download.html', 'site/compat.html',
  'site/ko/index.html', 'site/ko/convert.html', 'site/ko/download.html', 'site/ko/compat.html',
  'site/manual.html', 'site/ko/manual.html',
  'site/changelog.html', 'site/ko/changelog.html']) {
  const html = fs.readFileSync(page, 'utf8');
  if (!html.includes(UMAMI_ID) || !html.includes(UMAMI_DOMAINS)) {
    console.error(page, 'missing Umami tracker (#125)');
    process.exit(1);
  }
}
console.log('i18n + analytics OK');
"

# The home page owns the three PC downloads; the install page keeps the launcher.
python3 - << 'EOF'
import re

base = 'https://github.com/zzcx88/neo3ds/releases/latest/download/'
assets = ['neo3ds-converter.zip', 'neo3ds-converter-linux-x64.zip',
          'neo3ds-converter-osx-arm64.zip']
for root in ('site', 'site/ko'):
    with open(f'{root}/index.html', encoding='utf-8') as f:
        home = f.read()
    row = re.search(r'<div class="cta-row">(.*?)<a class="hero-stats"', home, re.S)
    assert row, f'{root}: missing hero actions'
    # #424: hero keeps one primary (web converter) and one secondary (launcher); the PC
    # converter downloads moved to the steps section.
    hero_links = re.findall(r'<a\b[^>]*href="([^"]+)"', row.group(1))
    assert hero_links == ['convert.html', 'download.html'], f'{root}: hero actions: {hero_links}'
    assert '<details' not in row.group(1), f'{root}: hero PC menu should be gone'
    steps = re.search(r'<section class="sec" id="steps">(.*?)</section>', home, re.S)
    assert steps, f'{root}: missing steps section'
    links = [l for l in re.findall(r'<a\b[^>]*href="([^"]+)"', steps.group(1)) if l.startswith(base)]
    assert links == [base + asset for asset in assets], f'{root}: unexpected PC links: {links}'

    with open(f'{root}/download.html', encoding='utf-8') as f:
        download = f.read()
    assert '<section id="launcher">' in download and '<section id="game-cia">' in download
    assert '<section id="converter">' not in download, f'{root}: obsolete PC section'
    assert not any(f'href="{base}{asset}"' in download for asset in assets), f'{root}: duplicate PC download'
print('home PC downloads + install pages OK')
EOF

# Every series page is reachable from both home pages (#198): without this, adding a
# series to site_series_data.py leaves the home page quietly stale.
python3 - << 'EOF'
import re, sys
sys.path.insert(0, 'scripts')
from site_series_data import SERIES

for page in ('site/ko/index.html', 'site/index.html'):
    html = open(page, encoding='utf-8').read()
    linked = set(re.findall(r'href="series/([^"]+)\.html"', html))
    missing = [s['slug'] for s in SERIES if s['slug'] not in linked]
    if missing:
        sys.exit('%s: missing series links: %s' % (page, ', '.join(missing)))
print('home pages link all %d series' % len(SERIES))
EOF

# Generated pages must match their sources: a stale commit fails here instead of on main.
python3 scripts/gen_site_games.py > /dev/null
python3 scripts/gen_site_series.py > /dev/null
python3 scripts/gen_site_changelog.py > /dev/null
node scripts/gen_site_i18n.mjs --check
python3 scripts/gen_site_seo.py --check

# The web converter update log is a second changelog source (#389): ISO dates, newest
# first, one entry per date, a non-empty item list and both languages. The generator
# reads the same loader, so a bad date names itself here instead of on the live site.
python3 - << 'EOF'
import sys
sys.path.insert(0, 'scripts')
from gen_site_changelog import load_web_updates
updates = load_web_updates()
print('web updates OK: %d dates, newest %s' % (len(updates), updates[0]['date']))
EOF

# Both tab panels must be present and the offline release timeline must be the tab that
# opens by default (#389). A template edit that drops a panel or flips the default fails
# here rather than shipping.
python3 - << 'EOF'
import re, sys
sys.path.insert(0, 'scripts')
from gen_site_changelog import META, WEB_DATA, load_web_updates

# Headings come from the generator's META so a rename cannot leave this check behind.
web_h2 = {m['lang']: m['web_h2'] for m in META.values()}
rel_h2 = {m['lang']: m['rel_h2'] for m in META.values()}
want_days = len(load_web_updates())

for meta in META.values():
    page = meta['file']
    html = open(page, encoding='utf-8').read()
    web_at = html.find('id="web-updates-h"')
    rel_at = html.find('id="releases-h"')
    if web_at < 0 or rel_at < 0:
        sys.exit('%s: missing a changelog tab panel (web %s, releases %s)' % (page, web_at >= 0, rel_at >= 0))
    if html.find('id="releases"') > html.find('id="web-updates"'):
        sys.exit('%s: the offline release tab must come before the web tab' % page)
    if not re.search(r'<input[^>]*id="tab-releases"[^>]*\bchecked\b', html):
        sys.exit('%s: the offline release tab must open by default' % page)
    if re.search(r'<input[^>]*id="tab-web"[^>]*\bchecked\b', html):
        sys.exit('%s: only one changelog tab may open by default' % page)
    if '<h2 class="sr-only" id="web-updates-h">%s</h2>' % web_h2[meta['lang']] not in html:
        sys.exit('%s: missing the web tab label %r' % (page, web_h2[meta['lang']]))
    if '<h2 class="sr-only" id="releases-h">%s</h2>' % rel_h2[meta['lang']] not in html:
        sys.exit('%s: missing the release tab label %r' % (page, rel_h2[meta['lang']]))
    # Every web day is one row with its one-line summary in place of a version.
    days = re.findall(r'<li class="rel web-day">.*?<time class="rel-date" datetime="(\d{4}-\d{2}-\d{2})">',
                      html, re.S)
    if not days:
        sys.exit('%s: no dated web update rows' % page)
    if days != sorted(days, reverse=True):
        sys.exit('%s: web update dates are not newest first: %s' % (page, days))
    if len(days) != want_days:
        sys.exit('%s: %d dated rows on the page, %d in %s' % (page, len(days), want_days, WEB_DATA))
    for u in load_web_updates():
        want = '<span class="rel-v">%s</span>' % u['summary'][meta['lang']]
        if want not in html:
            sys.exit('%s: %s summary missing on the page: %r' % (page, u['date'], u['summary'][meta['lang']]))
print('changelog tabs OK: offline tab default, dated web rows newest first')
EOF
# The changelog must start at the version the site builds (#166).
python3 - << 'EOF'
import json, re, sys
props = open('converter/Directory.Build.props', encoding='utf-8').read()
version = re.search(r'<Version>([^<]+)</Version>', props).group(1)
top = json.load(open('site/releases.json', encoding='utf-8'))[0]['version']
if top != version:
    sys.exit('site/releases.json: top release %s != <Version> %s' % (top, version))
print('changelog top release matches <Version>')
EOF

# The launcher demo's in-game header shows the engine version; the single source stays
# converter/Directory.Build.props (#361).
python3 - << 'EOF'
import re
from pathlib import Path

version = re.search(r'<Version>([^<]+)</Version>', Path('converter/Directory.Build.props').read_text(encoding='utf-8')).group(1)
for page in (Path('site/index.html'), Path('site/ko/index.html')):
    assert f'v{version}' in page.read_text(encoding='utf-8'), f'{page}: in-game header is not v{version}'
print('demo version matches <Version>')
EOF

# CHANGELOG.md at the repo root is generated from the same data (scripts/gen_changelog.py).
python3 scripts/gen_changelog.py --check

# The control table is duplicated in README and manual.html; keep them saying the same thing (#162).
python3 - << 'EOF'
import html, re, sys

def norm(s):
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s)
    s = re.sub(r'\s+', ' ', s).strip()
    return re.sub(r'\s*([/+])\s*', r'\1', s)

def readme_rows(path, heading):
    text = open(path, encoding='utf-8').read()
    out = []
    for line in text[text.index(heading):].splitlines()[1:]:
        if line.startswith('#'):
            break
        m = re.match(r'^\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$', line)
        if not m or m.group(1) == '3DS' or set(m.group(1)) <= set('- '):
            continue
        out.append([norm(m.group(1)), norm(m.group(2))])
    return out

def page_rows(path):
    text = open(path, encoding='utf-8').read()
    out = []
    for row in re.findall(r'<tr class="map-row">(.*?)</tr>', text, re.S):
        cells = []
        for cls in ('map-keys', 'map-ng'):
            m = re.search(r'<td class="%s"[^>]*>(.*?)</td>' % cls, row, re.S)
            cells.append(norm(m.group(1)))
        out.append(cells)
    return out

failed = False
for page, readme, heading in (('site/ko/manual.html', 'README.ko.md', '### 조작'),
                              ('site/manual.html', 'README.md', '### Controls')):
    want, got = readme_rows(readme, heading), page_rows(page)
    if got != want:
        failed = True
        print('%s: control table differs from %s' % (page, readme), file=sys.stderr)
        for a, b in zip(want, got):
            if a != b:
                print('  README %r != page %r' % (a, b), file=sys.stderr)
if failed:
    sys.exit(1)
print('README control tables match manual.html')
EOF

# A copy edit must not quietly drop a number, a romset name or a chip name (#347).
# The baseline is refreshed only in the commit that carries the reviewed rewrite.
python3 scripts/check_site_facts.py

# llms.txt is hand-written, so nothing else notices when it drifts (#351).
python3 scripts/check_llms_txt.py

git diff --exit-code -- site/games.js site/compat.html site/ko/compat.html site/sitemap.xml site/privacy.html site/manual.html site/download.html site/changelog.html site/ko/changelog.html site/series site/ko/series || {
  echo 'generated site files are out of date: site/games.js, site/compat.html, site/ko/compat.html, site/sitemap.xml, site/privacy.html, site/manual.html, site/download.html, site/changelog.html, site/ko/changelog.html, site/series, site/ko/series' >&2
  exit 1
}

echo "SITE GATES OK"
