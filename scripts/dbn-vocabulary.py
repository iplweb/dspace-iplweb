#!/usr/bin/env python3
"""Build the list of the National Library of Poland's descriptors (Deskryptory
Biblioteki Narodowej, DBN) for DSpace's DbnAuthority, from data.bn.org.pl.

    dbn-vocabulary.py harvest [--cache DIR] [--kinds unknown,geography]
    dbn-vocabulary.py build   [--cache DIR] [--kinds ...] [-o dbn.tsv]

harvest  pages through the authority records of data.bn.org.pl's API
         (/api/institutions/authorities.json, 100 records a request, one
         request at a time in each of a few id slices, --workers slices side
         by side) and keeps what the list needs, one JSON line a record,
         in <cache>/<kind>-<slice>.jsonl. Resumable: the address of the next
         page is kept in <cache>/<kind>-<slice>.next; an empty .next means the
         slice is complete. Kinds: unknown = subject (150) and form/genre
         (155) descriptors (the default), geography = geographic names (151,
         about 68 000 more; left out of the built-in list: they double the
         memory and the time of a search).
build    writes the descriptors for pl.iplweb.dspace.authority.DbnIndex: a
         UTF-8 text file, one descriptor a line, tab-separated: BN record
         number (e.g. a0000001000001), heading, DBN domain (072, as the API
         names it), then the other forms of the heading ("see" references,
         448/450/451/455), which search finds too. Deleted records and
         records marked for deletion (682 "do usunięcia") are left out; other
         682 notes ("zmienione z: …", the earlier form of the heading; "do
         zmiany") keep the record.

The API was chosen over the dump authorities-all.marc (2.2 GB, all kinds of
authority records) because the descriptors are a small part of it.
BN publishes the data under CC0 1.0 (https://data.bn.org.pl/databases).
"""
import argparse
import glob
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from collections import Counter

API = 'https://data.bn.org.pl/api/institutions/authorities.json'
HEADINGS = ('148', '150', '151', '155')
VARIANTS = ('448', '450', '451', '455')
# 072 $a of DBN: the domain number (dziedzina); the API gives the name as
# "subjectCategory", which is kept as it is.
USER_AGENT = 'dspace-iplweb dbn-vocabulary (https://github.com/iplweb/dspace-iplweb)'


def subfields(field):
    return [(code, value) for sf in field['subfields'] for code, value in sf.items()]


def heading_text(field):
    """$a with the subdivisions ($v $x $y $z) joined by " -- "."""
    parts = [v.strip() for c, v in subfields(field) if c in 'avxyz' and v.strip()]
    return ' -- '.join(parts)


def keep(record):
    """The part of an API record the vocabulary needs, or None (no heading)."""
    fields = [(tag, value) for f in record['marc']['fields'] for tag, value in f.items()]
    control = {tag: value for tag, value in fields if isinstance(value, str)}
    heading = next(((tag, value) for tag, value in fields if tag in HEADINGS), None)
    if heading is None:
        return None
    status = [v for tag, value in fields if tag == '682' for c, v in subfields(value) if c == 'i']
    kind667 = [v for tag, value in fields if tag == '667' for c, v in subfields(value) if c == 'a']
    return {
        'id': control.get('001') or f"a{record['id']}",
        'deleted': bool(record.get('deleted')),
        'tag': heading[0],
        'heading': heading_text(heading[1]),
        'variants': [heading_text(value) for tag, value in fields if tag in VARIANTS],
        'category': record.get('subjectCategory') or '',
        'type': kind667[0] if kind667 else '',
        'status': status[0] if status else '',
        'updated': record.get('updatedDate') or '',
    }


def get(url, tries=5):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept': 'application/json'})
            with urllib.request.urlopen(req, timeout=120) as resp:
                return json.load(resp)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as e:
            if attempt == tries - 1:
                raise
            wait = 10 * (attempt + 1)
            print(f'  {e}; retry in {wait} s', file=sys.stderr)
            time.sleep(wait)


# The API pages by record id (sinceId), and the ids of the descriptors lie in a
# few far-apart runs; the harvest walks these slices side by side, each into
# its own file. The bounds only split the work: every id falls in one slice.
SLICES = [0, 1_040_000, 1_070_000, 1_100_000, 1_130_000, 1_160_000, 1_200_000, 1_400_000, 2_000_000, 27_000_000, 1_000_000_000_000,
          1_000_000_700_000, 1_000_001_200_000]


def harvest_slice(cache, kind, start, end, pause):
    name = f'{kind}-{start}'
    data = os.path.join(cache, f'{name}.jsonl')
    nxt = os.path.join(cache, f'{name}.next')
    if os.path.exists(nxt):
        url = open(nxt, encoding='utf-8').read().strip()
        if not url:
            return f'{name}: complete'
    else:
        url = f'{API}?' + urllib.parse.urlencode({'kind': kind, 'limit': 100, 'sinceId': start})
    pages = records = 0
    with open(data, 'a', encoding='utf-8') as out:
        while url:
            page = get(url)
            batch = page.get('authorities', [])
            for record in batch:
                if end is not None and record['id'] >= end:
                    break
                kept = keep(record)
                if kept:
                    out.write(json.dumps(kept, ensure_ascii=False) + '\n')
                    records += 1
            out.flush()
            url = page.get('nextPage') or ''
            if not batch or (end is not None and batch[-1]['id'] >= end):
                url = ''
            with open(nxt + '.tmp', 'w', encoding='utf-8') as f:
                f.write(url)
            os.replace(nxt + '.tmp', nxt)
            pages += 1
            if pages % 50 == 0:
                print(f'{name}: {pages} pages, {records} records, at id {batch[-1]["id"]}', file=sys.stderr)
            if url:
                time.sleep(pause)
    return f'{name}: done, {records} records in this run'


def harvest(cache, kind, pause, workers):
    from concurrent.futures import ThreadPoolExecutor
    bounds = SLICES + [None]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = [pool.submit(harvest_slice, cache, kind, bounds[i], bounds[i + 1], pause)
                for i in range(len(SLICES))]
        for job in jobs:
            print(job.result())


def load(cache, kinds):
    latest = {}
    for kind in kinds:
        for path in sorted(glob.glob(os.path.join(cache, f'{kind}-*.jsonl'))):
            with open(path, encoding='utf-8') as f:
                for line in f:
                    r = json.loads(line)
                    if r['id'] not in latest or r['updated'] >= latest[r['id']]['updated']:
                        latest[r['id']] = r
    return latest


def clean(value):
    """One line, no tabs: whitespace runs become one space."""
    return ' '.join(value.split())


def build(cache, kinds, output):
    records = load(cache, kinds)
    skipped = Counter()
    entries = []
    for r in records.values():
        if r['deleted']:
            skipped['deleted'] += 1
        elif r['status'].strip().startswith('do usunięcia'):
            skipped['682 do usunięcia'] += 1
        elif not r['heading']:
            skipped['empty heading'] += 1
        else:
            entries.append(r)
    entries.sort(key=lambda r: (r['heading'].casefold(), r['id']))
    with open(output, 'w', encoding='utf-8') as out:
        out.write(f'# Deskryptory Biblioteki Narodowej (DBN), from data.bn.org.pl, made by\n'
                  f'# scripts/dbn-vocabulary.py on {time.strftime("%Y-%m-%d")}: {len(entries)} descriptors '
                  f'({", ".join(kinds)}).\n'
                  '# Data of the National Library of Poland, licence CC0 1.0 (https://data.bn.org.pl/databases).\n'
                  '# Tab-separated: BN record number, heading, DBN domain, other forms of the heading.\n'
                  '# Read by pl.iplweb.dspace.authority.DbnIndex. Do not edit: rebuild.\n')
        for r in entries:
            variants = [clean(v) for v in dict.fromkeys(r['variants']) if clean(v) and clean(v) != clean(r['heading'])]
            out.write('\t'.join([r['id'], clean(r['heading']), clean(r['category'])] + variants) + '\n')
    by_tag = Counter(r['tag'] for r in entries)
    print(f'{output}: {len(entries)} descriptors {dict(by_tag)}; left out {dict(skipped)}')
    dup = Counter(r['heading'] for r in entries)
    dups = [h for h, n in dup.items() if n > 1]
    if dups:
        print(f'  {len(dups)} heading(s) on more than one record, e.g. {dups[:5]}')


def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('command', choices=['harvest', 'build'])
    p.add_argument('--cache', default=os.path.expanduser('~/.cache/dbn'))
    p.add_argument('--kinds', default='unknown')
    p.add_argument('--pause', type=float, default=0.5, help='seconds between requests (harvest)')
    p.add_argument('--workers', type=int, default=4, help='requests at a time (harvest)')
    p.add_argument('-o', '--output', default='dbn.tsv')
    a = p.parse_args()
    kinds = [k for k in a.kinds.split(',') if k]
    os.makedirs(a.cache, exist_ok=True)
    if a.command == 'harvest':
        for kind in kinds:
            harvest(a.cache, kind, a.pause, a.workers)
    else:
        build(a.cache, kinds, a.output)


if __name__ == '__main__':
    main()
