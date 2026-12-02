#!/usr/bin/env python3
"""Add short plot synopses to a built-in show or film file, in place.

Usage:
  python3 tools/synopses.py buffy --wiki "Buffy the Vampire Slayer season {n}"
  python3 tools/synopses.py simpsons --wiki "The Simpsons season {n}"
  python3 tools/synopses.py ghibli

TV episodes: TVmaze's episode summary (HTML stripped). Where TVmaze has none (or the
episode isn't on TVmaze, like The Simpsons' Disney+ exclusives), Wikipedia's season page
ShortSummary is used instead. Films: the first paragraph of the Wikipedia article's Plot
section, cut to a few sentences so it stays spoiler-light.

Each item gets `synopsis`, `synopsisSource` ("tvmaze" or "wikipedia") and, for Wikipedia,
`synopsisUrl` (the article it came from) so the app can credit it. Both sources are
CC BY-SA 4.0. Nothing else in the file changes: episode counts, keys and order stay put.
build_show.py calls add_to_episodes() too, so new and rebuilt shows get synopses.
"""
import argparse, html, json, re, sys, time, urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_show import ROOT, get_json, clean, key, wiki_season  # noqa: E402

WIKI = 'https://en.wikipedia.org/wiki/'
FILM_MAX = 480  # characters; films are cut at a sentence end below this


def strip_html(s):
    s = re.sub(r'<br\s*/?>|</p>\s*<p>', ' ', s or '')
    s = html.unescape(re.sub(r'<[^>]+>', '', s))
    return re.sub(r'\s+', ' ', s).strip()


def wiki_url(title):
    return WIKI + urllib.parse.quote(title.replace(' ', '_'), safe="_()'!,:-")


def tvmaze_summaries(show_id):
    """{tvmaze episode id: plain-text summary}"""
    eps = get_json(f'https://api.tvmaze.com/shows/{show_id}/episodes')
    return {e['id']: t for e in eps if (t := strip_html(e.get('summary')))}


def short_summaries(text):
    """Season page wikitext -> ({episode number in season: summary}, {title key: summary})."""
    by_ep, by_title = {}, {}
    starts = [m.start() for m in re.finditer(r'\{\{(?:#invoke:)?Episode list', text)] + [len(text)]
    for a, b in zip(starts, starts[1:]):
        block = text[a:b]
        m = re.search(r'\n\s*\|\s*ShortSummary\s*=(.*?)(?=\n\s*\|\s*\w+\s*=|\n\}\}|\Z)', block, re.S)
        if not m:
            continue
        # list items become plain sentences; the "x " prefix keeps clean() from eating a leading quote
        raw = re.split(r'\{\{\s*Episode cast', m.group(1))[0]  # cast lists aren't plot
        summ = clean('x ' + re.sub(r'\n\s*\*+\s*', ' ', raw))[2:]
        summ = re.sub(r'\s+([.,;:])', r'\1', summ)
        summ = re.split(r'\s+(?:Guest stars?|Note):', summ)[0].strip()
        if len(summ) < 20:
            continue
        f = {}
        for fm in re.finditer(r'\n\s*\|\s*(\w+)\s*=\s*([^\n]*)', block):
            f.setdefault(fm.group(1), fm.group(2))
        title = clean(f.get('Title', ''))
        if title:
            by_title[key(title)] = summ
        parts = int(clean(f.get('NumParts', '1')) or 1)
        for p in [''] + [f'_{i}' for i in range(1, parts + 1)]:
            ep = clean(f.get('EpisodeNumber2' + p, ''))
            if ep.isdigit():
                by_ep[int(ep)] = summ
    return by_ep, by_title


def add_to_episodes(eps, tvmaze_id, wiki_pattern=None):
    """Fill synopsis fields on a list of TV episodes (mutates). Returns the episodes still without one."""
    tm = tvmaze_summaries(tvmaze_id) if tvmaze_id else {}
    for e in eps:
        for k in ('synopsis', 'synopsisSource', 'synopsisUrl'):
            e.pop(k, None)
        if e.get('tv') and tm.get(e['tv']):
            e['synopsis'], e['synopsisSource'] = tm[e['tv']], 'tvmaze'
    missing = [e for e in eps if not e.get('synopsis')]
    if missing and wiki_pattern:
        for s in sorted({e['s'] for e in missing}):
            time.sleep(2)
            page = wiki_pattern.format(n=s)
            text = wiki_season(page)
            if text is None:
                continue
            by_ep, by_title = short_summaries(text)
            for e in (x for x in missing if x['s'] == s):
                base = re.sub(r',? Part \d+$', '', e['title'])
                t = (by_title.get(key(e['title'])) or by_title.get(key(base)) or by_title.get(key(e.get('alt') or '-'))
                     or (None if e.get('via') else by_ep.get(e['e'])))
                if t:
                    e['synopsis'], e['synopsisSource'], e['synopsisUrl'] = t, 'wikipedia', wiki_url(page)
    return [e for e in eps if not e.get('synopsis')]


def film_synopsis(link):
    """First paragraph of the Plot section of a Wikipedia article, trimmed to a few sentences."""
    title = urllib.parse.unquote(link.split('/wiki/', 1)[1]).replace('_', ' ')
    data = get_json('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1'
                    '&format=json&formatversion=2&redirects=1&titles=' + urllib.parse.quote(title))
    text = data['query']['pages'][0].get('extract', '')
    m = re.search(r'\n==+ *(Plot|Synopsis|Story|Plot summary) *==+\n+(.*?)(?=\n|$)', text)
    para = m.group(2).strip() if m else ''
    if not para:
        return ''
    out = ''
    for s in re.split(r'(?<=[.!?])\s+(?=[A-Z"“])', para):
        if out and len(out) + len(s) + 1 > FILM_MAX:
            break
        out = (out + ' ' + s).strip()
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('slug')
    ap.add_argument('--wiki', help='Wikipedia season page pattern with {n}, for gaps in TVmaze')
    a = ap.parse_args()
    path = ROOT / 'shows' / f'{a.slug}.json'
    raw = path.read_text()
    data = json.loads(raw)
    eps = data['episodes']
    before = [(e.get('id'), e.get('s'), e.get('e'), e.get('n'), e['title']) for e in eps]

    if data.get('kind') == 'films':
        for e in eps:
            time.sleep(1)
            t = film_synopsis(e['link']) if e.get('link') else ''
            for k in ('synopsis', 'synopsisSource', 'synopsisUrl'):
                e.pop(k, None)
            if t:
                e['synopsis'], e['synopsisSource'], e['synopsisUrl'] = t, 'wikipedia', e['link']
        missing = [e for e in eps if not e.get('synopsis')]
    else:
        missing = add_to_episodes(eps, data.get('tvmaze'), a.wiki)

    assert before == [(e.get('id'), e.get('s'), e.get('e'), e.get('n'), e['title']) for e in eps], 'episode keys changed'
    src = data.get('source', '')
    note = 'Synopses: TVmaze and Wikipedia (CC BY-SA 4.0)' if data.get('kind') != 'films' else 'Synopses: Wikipedia (CC BY-SA 4.0)'
    data['source'] = re.sub(r'\. Synopses: .*$', '', src) + '. ' + note
    out = json.dumps(data, ensure_ascii=False, indent=1) + '\n'
    path.write_text(out)

    counts = {}
    for e in eps:
        counts[e.get('synopsisSource', 'none')] = counts.get(e.get('synopsisSource', 'none'), 0) + 1
    print(f'{a.slug}: {len(eps)} items, ' + ', '.join(f'{k} {v}' for k, v in sorted(counts.items()))
          + f'; {len(raw.encode()):,} -> {len(out.encode()):,} bytes')
    for e in missing:
        print('  no synopsis: ' + (e.get('id') or f'S{e["s"]}E{e["e"]}') + ' ' + e['title']
              + ('' if e.get('airdate') and e['airdate'] <= time.strftime('%Y-%m-%d') else ' (not aired yet)'))


if __name__ == '__main__':
    sys.exit(main())
