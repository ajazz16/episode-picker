#!/usr/bin/env python3
"""Build a built-in show for the Episode Picker.

Usage:
  python3 tools/build_show.py "Buffy the Vampire Slayer" [--wiki "Buffy the Vampire Slayer season {n}"] [--slug buffy]
  python3 tools/build_show.py "The Simpsons" --wiki "The Simpsons season {n}" --slug simpsons --extras "Disney+"

Episode list, numbering and air dates come from TVmaze. When --wiki is given, each
season page on Wikipedia is read for writer/director credits and its titles and air
dates are cross-checked against TVmaze. Wikipedia's title wins when the two differ,
and TVmaze's spelling is kept as "alt" so search finds both.

--extras LABEL also takes the episodes Wikipedia lists in a season without an episode
number (The Simpsons' Disney+ exclusives, which TVmaze doesn't have). They go after that
season's broadcast episodes in release order, carry "via": LABEL, and every episode's
overall number ("n") follows Wikipedia's, which counts them.

Writes shows/<slug>.json and adds or updates the entry in shows/index.json.
Each episode also gets a short synopsis (TVmaze's summary, else Wikipedia's ShortSummary),
with its source, through tools/synopses.py. Both are CC BY-SA 4.0 and credited in the app.
"""
import argparse, html, json, re, subprocess, sys, time, unicodedata, urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UA = 'EpisodePicker/1.0 (personal episode list builder)'


def get_json(url, tries=5):
    # curl uses the system certificates, which python.org's Python on macOS doesn't.
    for i in range(tries):
        r = subprocess.run(['curl', '-sfL', '-A', UA, '--max-time', '30', url], capture_output=True)
        try:
            return json.loads(r.stdout.decode('utf-8'))
        except ValueError:  # rate limits come back as non-JSON or an HTTP error
            if i == tries - 1:
                raise RuntimeError(f'could not fetch {url}')
            time.sleep(5 * (i + 1))


def slugify(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]+', '-', s.lower().replace("'", '')).strip('-')


def key(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z0-9]', '', s.lower().replace('&', 'and'))


def writing_credits(m):
    """{{WritingCredits|t=Teleplay|s=Story|...}} -> "Story: X; teleplay: Y"."""
    f = dict(x.split('=', 1) for x in m.group(1).split('|') if '=' in x)
    labels = {'s': 'story', 't': 'teleplay', 'st': 'story & teleplay', 'w': ''}
    parts = [(labels[k] + ': ' if labels[k] else '') + f[k].strip() for k in ('st', 'w', 's', 't') if f.get(k)]
    return '; '.join(parts)


def clean(v):
    v = re.sub(r'<ref[^>]*/>', '', v)
    v = re.sub(r'<ref.*?(</ref>|$)', '', v, flags=re.S)
    v = re.sub(r'<!--.*?-->', '', v, flags=re.S)
    v = re.sub(r'\{\{(?:[Aa]bbr|[Ss]ortname)\|([^|}]*)\|([^|}]*)[^}]*\}\}', r'\1 \2', v)
    v = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', v)
    v = re.sub(r'\{\{(?:WritingCredits|StoryTeleplay)\|([^{}]*)\}\}', writing_credits, v)
    v = re.sub(r'\{\{[^{}]*\}\}', '', v)
    v = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', v)
    v = re.sub(r'<br\s*/?>|<hr\s*/?>', ' / ', v)
    v = re.sub(r'<[^>]+>', '', v)
    v = html.unescape(v.replace("'''", '').replace("''", ''))
    return re.sub(r'\s+', ' ', v).strip().strip('"').strip()


def wiki_season(title):
    url = ('https://en.wikipedia.org/w/api.php?action=parse&prop=wikitext&format=json'
           '&formatversion=2&redirects=1&page=' + urllib.parse.quote(title))
    data = get_json(url)
    if 'parse' not in data:
        return None
    return data['parse']['wikitext']


def parse_wiki(text, season, extras=None):
    """Return {(season, episode): {title, writer, director, airdate, overall}} from Episode list
    templates. Rows without an episode number in the season are appended to `extras` if given."""
    out = {}
    starts = [m.start() for m in re.finditer(r'\{\{(?:#invoke:)?Episode list', text)]
    starts.append(len(text))
    for a, b in zip(starts, starts[1:]):
        block = text[a:b]
        f = {}
        for m in re.finditer(r'\n[ \t]*\|[ \t]*([\w]+)[ \t]*=[ \t]*([^\n]*)', block):  # [ \t], not \s: an empty field mustn't swallow the next line
            f.setdefault(m.group(1), m.group(2))
        dates = re.findall(r'\{\{Start date\|(\d{4})\|(\d{1,2})\|(\d{1,2})', f.get('OriginalAirDate', ''))
        date = '%s-%02d-%02d' % (dates[0][0], int(dates[0][1]), int(dates[0][2])) if dates else ''
        parts = int(clean(f.get('NumParts', '1')) or 1)
        title = clean(f.get('Title', ''))
        num = lambda k: int(v) if (v := clean(f.get(k, ''))).isdigit() else None
        if not clean(f.get('EpisodeNumber2', '')).isdigit() and not clean(f.get('EpisodeNumber2_1', '')).isdigit():
            if extras is not None and title:
                for p in range(1, parts + 1):
                    sfx = '' if parts == 1 else f'_{p}'
                    extras.append({
                        'season': season, 'title': title if parts == 1 else f'{title}, Part {p}',
                        'writer': clean(f.get('WrittenBy' + sfx, f.get('WrittenBy', ''))),
                        'director': clean(f.get('DirectedBy' + sfx, f.get('DirectedBy', ''))),
                        'airdate': date, 'overall': num('EpisodeNumber' + sfx),
                    })
            continue
        if parts > 1 and 'EpisodeNumber2_1' not in f:
            # Anthology episode (Treehouse of Horror): one episode whose parts are segments,
            # each with its own writer and director. Join the segment credits.
            ep = clean(f.get('EpisodeNumber2', ''))
            if ep.isdigit():
                joined = lambda k: ', '.join(dict.fromkeys(
                    x for x in (clean(f.get(f'{k}_{p}', '')) for p in range(1, parts + 1)) if x)) or clean(f.get(k, ''))
                out[(season, int(ep))] = {'title': title, 'writer': joined('WrittenBy'),
                                          'director': joined('DirectedBy'), 'airdate': date,
                                          'overall': num('EpisodeNumber')}
            continue
        for p in range(1, parts + 1):
            sfx = '' if parts == 1 else f'_{p}'
            ep = clean(f.get('EpisodeNumber2' + sfx, ''))
            if not ep.isdigit():
                continue
            t = title if parts == 1 else f'{title}, Part {p}'
            out[(season, int(ep))] = {
                'title': t,
                'writer': clean(f.get('WrittenBy' + sfx, f.get('WrittenBy', ''))),
                'director': clean(f.get('DirectedBy' + sfx, f.get('DirectedBy', ''))),
                'airdate': date, 'overall': num('EpisodeNumber' + sfx),
            }
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('query')
    ap.add_argument('--wiki', help='Wikipedia season page pattern with {n}')
    ap.add_argument('--slug')
    ap.add_argument('--color', help='accent color for the show card, e.g. #7a1f3d')
    ap.add_argument('--extras', metavar='LABEL', help='also add Wikipedia-only episodes without a season number, e.g. "Disney+"')
    a = ap.parse_args()

    show = get_json('https://api.tvmaze.com/singlesearch/shows?embed=episodes&q=' + urllib.parse.quote(a.query))
    tv = [e for e in show['_embedded']['episodes'] if e.get('number') and e.get('type') == 'regular']
    seasons = sorted({e['season'] for e in tv})
    print(f"TVmaze: {show['name']} ({show.get('premiered')} to {show.get('ended')}), {len(tv)} episodes, seasons {seasons}")

    wiki, extras = {}, []
    if a.wiki:
        for n in seasons:
            time.sleep(3)
            text = wiki_season(a.wiki.format(n=n))
            if text is None:
                print(f'  Wikipedia: no page for season {n}')
                continue
            before = len(extras)
            got = parse_wiki(text, n, extras if a.extras else None)
            print(f'  Wikipedia season {n}: {len(got)} episodes'
                  + (f' + {len(extras) - before} {a.extras}' if len(extras) > before else ''))
            wiki.update(got)

    eps, issues = [], []
    for i, e in enumerate(sorted(tv, key=lambda e: (e['season'], e['number'])), 1):
        k = (e['season'], e['number'])
        w = wiki.get(k)
        title, alt = e['name'], ''
        if w:
            if w['title']:
                title = w['title']
            if key(w['title']) != key(e['name']):
                issues.append(f'title S{k[0]}E{k[1]}: wiki "{w["title"]}" / tvmaze "{e["name"]}"')
                alt = e['name']
            if w['airdate'] and e.get('airdate') and w['airdate'] != e['airdate']:
                issues.append(f'date S{k[0]}E{k[1]}: wiki {w["airdate"]} / tvmaze {e["airdate"]}')
        elif a.wiki:
            issues.append(f'missing on Wikipedia: S{k[0]}E{k[1]} {e["name"]}')
        eps.append({
            'n': i, 's': e['season'], 'e': e['number'], 'title': title, 'alt': alt,
            'airdate': (w or {}).get('airdate') or e.get('airdate') or '',
            'writer': (w or {}).get('writer', ''), 'director': (w or {}).get('director', ''),
            'runtime': e.get('runtime'), 'tv': e['id'],
        })
    for s in sorted({x['season'] for x in extras}):
        last = max(e['e'] for e in eps if e['s'] == s)
        for j, x in enumerate(sorted((x for x in extras if x['season'] == s), key=lambda x: (x['airdate'], x['overall'] or 0)), 1):
            eps.append({
                'n': 0, 's': s, 'e': last + j, 'title': x['title'], 'alt': '', 'airdate': x['airdate'],
                'writer': x['writer'], 'director': x['director'], 'runtime': None, 'tv': None,
                'via': a.extras, '_overall': x['overall'],
            })
            print(f'  added {a.extras}: S{s}E{last + j} {x["title"]} ({x["airdate"]}, #{x["overall"]})')
    if extras:
        eps.sort(key=lambda e: (e['s'], e['e']))
        prev = 0
        for e in eps:  # Wikipedia's overall number when it has one, else the next number up
            if e.get('via'):
                o = e.pop('_overall', None)
            else:
                o = (wiki.get((e['s'], e['e'])) or {}).get('overall')
                if o and o != e['n']:
                    issues.append(f'overall number S{e["s"]}E{e["e"]}: wiki #{o} / running count #{e["n"]}')
            e['n'] = o or prev + 1
            prev = max(prev, e['n'])
        dupes = sorted({e['n'] for e in eps if sum(1 for x in eps if x['n'] == e['n']) > 1})
        if dupes:
            issues.append(f'overall numbers used twice: {dupes}')
    from synopses import add_to_episodes
    for e in add_to_episodes(eps, show['id'], a.wiki):
        issues.append(f'no synopsis: S{e["s"]}E{e["e"]} {e["title"]}')
    extra = sorted(set(wiki) - {(e['season'], e['number']) for e in tv})
    for k in extra:
        issues.append(f'only on Wikipedia: S{k[0]}E{k[1]} {wiki[k]["title"]}')

    slug = a.slug or slugify(show['name'])
    years = (show.get('premiered') or '')[:4]
    if show.get('ended') and show['ended'][:4] != years:
        years += '–' + show['ended'][:4]
    elif not show.get('ended'):
        years += '–'
    net = (show.get('network') or show.get('webChannel') or {}).get('name', '')
    meta = {
        'slug': slug, 'name': show['name'], 'years': years, 'network': net,
        'tvmaze': show['id'], 'color': a.color or '', 'count': len(eps),
        'seasons': len(seasons),
        'source': 'TVmaze, cross-checked with Wikipedia' if a.wiki else 'TVmaze',
        'updated': time.strftime('%Y-%m-%d'),
    }
    (ROOT / 'shows').mkdir(exist_ok=True)
    (ROOT / 'shows' / f'{slug}.json').write_text(
        json.dumps({**meta, 'source': meta['source'] + '. Synopses: TVmaze and Wikipedia (CC BY-SA 4.0)', 'episodes': eps}, ensure_ascii=False, indent=1) + '\n')
    idx_path = ROOT / 'shows' / 'index.json'
    idx = json.loads(idx_path.read_text()) if idx_path.exists() else []
    idx = [s for s in idx if s['slug'] != slug] + [meta]
    idx_path.write_text(json.dumps(idx, ensure_ascii=False, indent=1) + '\n')

    print(f'Wrote shows/{slug}.json ({len(eps)} episodes)')
    if issues:
        print(f'{len(issues)} differences between sources:')
        for x in issues:
            print('  ' + x)
    else:
        print('Sources agree on every title and air date.')


if __name__ == '__main__':
    sys.exit(main())
