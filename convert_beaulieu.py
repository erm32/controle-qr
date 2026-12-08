#!/usr/bin/env python3
"""Convertit le classeur « vérification semestrielle Beaulieu » en fichier d'import pour l'application.
Usage : python3 convert_beaulieu.py classeur.xlsx dossier_sortie
Produit : beaulieu-import.json (à importer depuis Gestion) et beaulieu-controle.xlsx (relecture)."""
import sys, re, json, datetime, unicodedata, collections
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment

SITE = 'Beaulieu'
DEFAULT_FLOOR = 'Tous niveaux'

def slug(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

def clean(s):
    return re.sub(r'\s+', ' ', str(s)).strip() if s is not None else ''

def fmt(d): return d.strftime('%d/%m/%Y')

def parse_date(v):
    """-> (date | None, texte_restant, alerte | None)"""
    if v is None or v == '': return None, '', None
    if isinstance(v, datetime.datetime): return v.date(), '', None
    t = clean(v)
    t2 = re.sub(r'(?<=\b)[oO](?=\d)', '0', t)                    # « o4/05/26 »
    m = re.search(r'(\d{1,2})\s*/\s*(\d{1,2})\s*/\s*(\d{4}|\d{2})', t2)
    alert = 'date saisie avec une faute de frappe' if t2 != t else None
    if not m:
        m2 = re.search(r'(\d{2})/(\d{2})(\d{2})\b', t2)             # « 09/1024 » = 09/10/24
        if m2: m, alert = m2, 'date « %s » interprétée comme %s/%s/20%s' % (t, m2.group(1), m2.group(2), m2.group(3))
    if not m: return None, t, None
    d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 100: y += 2000
    try: dt = datetime.date(y, mo, d)
    except ValueError: return None, t, 'date illisible : « %s »' % t
    rest = clean((t2[:m.start()] + ' ' + t2[m.end():]).replace('le ', ' ', 1))
    return dt, rest, alert

def norm_type(t):
    t = clean(t)
    t = re.sub(r'\s+\.', '.', t)                                   # « U2 .8 » -> « U2.8 »
    return t

def norm_number(a):
    if isinstance(a, datetime.datetime):                           # Excel a transformé « 26-09 » en date
        return '%d-%02d' % (a.day, a.month), 'repère retrouvé : Excel l\'avait converti en date (%s)' % fmt(a)
    s = clean(a)
    n = re.sub(r'-{2,}', '-', s)
    return n, ('double tiret corrigé (« %s » → « %s »)' % (s, n)) if n != s else None

LIGHT_NUM = re.compile(r'^[A-Za-z0-9]{1,5}\s*[-.\s]+\s*[A-Za-z0-9][\w.\-]*$')

CONFIG = [  # (début du nom de feuille, bâtiments)
    ('BAT 10',  [('10', 'Bât 10 – Internat étudiants')]),
    ('BAT 12',  [('12', 'Bât 12 – Accueil')]),
    ('BAT 13',  [('13', 'Bât 13 – Cuisine')]),
    ('BAT 14',  [('14', 'Bât 14 – Vie scolaire')]),
    ('BAT Pôle', [('PV', 'Pôle végétal')]),
    ('BAT 26',  [('26', 'Bât 26 – Labo')]),
    ('Bloc 27', [('46', 'Bât 46 – Internat et BTS (repères 27)')]),
    ('BAT 23',  [('23', 'Bât 23 – Atelier')]),
    ('BAT 16',  [('16', 'Bât 16 – Gymnase')]),
    ('BAT 17',  [('17', 'Bât 17 – Chapelle'), ('22', 'Bât 22 – Salle de réunion'), ('21', 'Bât 21 – Exploitation')]),
    ('BAT 15',  [('15', 'Bât 15 – CDI')]),
]
SECTION_FIX = {'Coter Foyer': 'Côté foyer', '1 Etge Internat': '1er étage internat', '2 Etg internat AD2 Tlu 500': '2e étage internat (AD2 – TLU 500)',
               'Logement côté cuisine': 'Logement côté cuisine', '17 Salle de la Chapelle': 'Salle de la Chapelle (étage)', '17 Chapelle Rdc': 'Chapelle RDC',
               '22 Salle de Réunion à coter Chapelle': None, '21 Exploitation': None}
FIRST_FLOOR_13 = 'Cuisine et réfectoire (début de feuille)'

# télécommandes repérées dans les en-têtes (aucune association n'est devinée, sauf colonne « Télécommande » renseignée ligne par ligne)
REMOTES = {
    '10': [dict(num='TC 10', place='Armoire RDC', type='TLU 500', date=datetime.date(2024, 11, 14), obs='Texte d\'origine : « Armoire Rdc Télécommande – TLU 500 2 RPL Le 14/11/24 ».')],
    '12': [dict(num='TC 12', place='', type='TL 500', date=None, obs='Texte d\'origine : « Télécommande TL 500 ».')],
    '13': [dict(num='TD 13 01', place='Repérée à hauteur de l\'éclairage 13-33', type='TLU 500', date=None, obs='Mention « TLU 500 / TD 13 01 » dans la marge de la feuille.'),
           dict(num='AD1', place='Repérée à hauteur de l\'éclairage 13-49', type='TLU 500', date=None, obs='Mention « AD1TAI / Tlu500 » dans la marge de la feuille.'),
           dict(num='AD2', place='Repérée à hauteur de l\'éclairage 13-56', type='TLU 500', date=None, obs='Mention « AD 2 / Tlu 500 » dans la marge de la feuille.')],
    '14': [dict(num='TC 14', place='TGBT RDC', type='', date=None, obs='Texte d\'origine : « Télécommande TGBT RDC ».')],
    'PV': [dict(num='TC PV', place='TGBT Pôle végétal', type='TLU2 500', date=datetime.date(2024, 11, 7), obs='Texte d\'origine : « AGBT Pôle Vegetal – TLU2 500 Le 07/11/24 ».')],
    '23': [dict(num='TC 23', place='TGBT Atelier', type='TLU2 500', date=datetime.date(2024, 10, 7), obs='Texte d\'origine : « télécommande tlu2 500 changer le 07/10/24 ».')],
    '46': [dict(num='TC 46', place='', type='', date=None, obs='La feuille mentionne « Télécommande » sans autre précision : à compléter.')],
    '17': [dict(num='TC 17-22', place='', type='', date=None, obs='La feuille a une colonne « Télécommande » renseignée pour les bâtiments 17, 21 et 22 : à compléter.')],
}
REMOTE_COLUMN_BUILDINGS = {'10', 'PV', '23', '17', '22', '21'}   # colonne « Télécommande » présente sur la feuille

def main(src, out):
    wb = openpyxl.load_workbook(src, data_only=True)
    ops, review_lights, review_remotes, flags = [], [], [], []
    types = collections.OrderedDict()
    bsum = []
    dash_all = collections.Counter()
    ops.append({'type': 'ent.set', 'd': {'kind': 'site', 'id': 'site-beaulieu', 'f': {'name': SITE}}})
    remote_ids = {}
    for key, bl in CONFIG:
        for code, name in bl:
            ops.append({'type': 'ent.set', 'd': {'kind': 'building', 'id': 'b-' + slug(code), 'f': {'siteId': 'site-beaulieu', 'name': name}}})
    for bcode, rl in REMOTES.items():
        for i, r in enumerate(rl):
            rid = 'r-' + slug(r['num']); remote_ids.setdefault(bcode, []).append(rid)
            f = dict(siteId='site-beaulieu', number=r['num'], place=r['place'], typeName=r['type'], ref='', obs=r['obs'])
            if r['date']: f['replacedAt'] = r['date'].isoformat(); f['lastControl'] = r['date'].isoformat()
            ops.append({'type': 'ent.set', 'd': {'kind': 'remote', 'id': rid, 'f': f}})
            if r['type']: types.setdefault(('remote', r['type']), None)
            review_remotes.append([SITE, r['num'], r['place'], r['type'], fmt(r['date']) if r['date'] else '', r['obs']])

    for ws in wb:
        title = ws.title.strip()
        cfg = next((bl for k, bl in CONFIG if title.startswith(k)), None)
        if not cfg: flags.append((title, '', '', 'Feuille ignorée (non reconnue)')); continue
        hr = next(r for r in range(1, 12) if any(isinstance(c.value, str) and c.value.strip().lower().startswith('repere') for c in ws[r]))
        col = {}
        for c in ws[hr]:
            h = clean(c.value).lower()
            for k, p in (('type', 'marques'), ('lieu', 'lieux'), ('obs', 'observation'), ('batt', 'batterie'), ('bloc', 'blocs'), ('tc', 'télécommande'), ('verif', 'vérificateurs'), ('rem', 'remarque')):
                if h.startswith(p): col[k] = c.column
        tableau_fin = max(col.values())
        ctrl = [clean(c.value) for r in range(1, hr) for c in ws[r] if clean(c.value).lower() in ('non',)]
        if ctrl and cfg[0][0] == '10': flags.append((title, '', '', 'La feuille porte « Contrôler : NON » (bâtiment importé quand même).'))
        dash = dash_all
        cur_b = cfg[0]; floors = collections.OrderedDict()   # (code, nom) -> id
        multi = len(cfg) > 1
        def floor_id(bcode, fname):
            k = (bcode, fname)
            if k not in floors:
                fid = 'f-%s-%d' % (slug(bcode), len([x for x in floors if x[0] == bcode]))
                floors[k] = fid
                ops.append({'type': 'ent.set', 'd': {'kind': 'floor', 'id': fid, 'f': {'buildingId': 'b-' + slug(bcode), 'name': fname, 'order': len([x for x in floors if x[0] == bcode]) - 1}}})
            return floors[k]
        cur_floor = None; section = None
        for r in range(hr + 1, ws.max_row + 1):
            A = ws.cell(r, 1).value
            if A is None and not any(ws.cell(r, c).value not in (None, '') for c in (2, 3)): continue
            B = ws.cell(r, col['type']).value; C = ws.cell(r, col['lieu']).value
            a_txt = clean(A)
            is_section = isinstance(A, str) and not B and not C
            if is_section and a_txt.lower().startswith('télécommande'):
                flags.append((title, r, a_txt, 'Note sur la télécommande (reprise dans la fiche de la télécommande)')); continue
            if is_section:
                name = SECTION_FIX.get(a_txt, a_txt)
                if multi:                                               # feuille 17/21/22 : le titre désigne le bâtiment
                    cur_b = next(b for b in cfg if a_txt.startswith(b[0]))
                    name = SECTION_FIX.get(a_txt) or DEFAULT_FLOOR
                section = name; cur_floor = None; continue
            if not (B or C): continue
            number, nflag = norm_number(A)
            if not LIGHT_NUM.match(number): flags.append((title, r, number, 'Repère inhabituel importé tel quel'));
            fname = section or (FIRST_FLOOR_13 if cur_b[0] == '13' else DEFAULT_FLOOR)
            fid = floor_id(cur_b[0], fname)
            tname = norm_type(B)
            fl = []
            if nflag:
                if 'double tiret' in nflag: dash[title] += 1
                else: fl.append(nflag)
            if not tname: fl.append('type de bloc non renseigné')
            bd, brest, balert = parse_date(ws.cell(r, col['bloc']).value)
            td, trest, talert = parse_date(ws.cell(r, col['batt']).value)
            for al in (balert, talert):
                if al: fl.append(al)
            parts = []
            lieu = clean(C)
            if lieu: parts.append('Lieu : ' + lieu)
            if td: parts.append('Batterie changée le ' + fmt(td))
            elif trest: parts.append('Batterie : ' + trest)
            if brest and not bd: parts.append('Blocs : ' + brest)
            if 'réemploi' in (brest + ' ' + clean(ws.cell(r, col['rem']).value) + ' ' + trest).lower(): parts.append('Bloc de réemploi')
            ob = clean(ws.cell(r, col['obs']).value)
            if ob and ob.lower() != 'ok':
                parts.append('Observation : ' + ob); fl.append('observation à traiter : « %s »' % ob)
            rm = clean(ws.cell(r, col['rem']).value)
            if rm.lower() not in ('', 'oui', 'ok', 'controler', 'contrôler', 'réemploi'):
                parts.append('Remarque : ' + rm)
                if re.search(r'supprim|recup|à marquer|a marquer|noter|voir si|marquer|numérot', rm.lower()): fl.append('remarque à traiter : « %s »' % rm)
            if bd and bd > datetime.date(2026, 12, 7): fl.append('date de pose dans le futur')
            if bd == datetime.date(2026, 6, 4): fl.append('date du 04/06/2026, alors que les lignes voisines indiquent le 04/05/2026 : faute de frappe probable, à vérifier')
            remote_id = None
            if 'tc' in col and clean(ws.cell(r, col['tc']).value) and remote_ids.get(cur_b[0] if cur_b[0] in remote_ids else '17' if cur_b[0] in ('21', '22') else cur_b[0]):
                remote_id = remote_ids[cur_b[0] if cur_b[0] in remote_ids else '17'][0]
            lid = 'l-%s-%s' % (slug(cur_b[0]), slug(number))
            f = dict(floorId=fid, number=number, typeName=tname, ref='', remoteId=remote_id, obs=' · '.join(parts))
            if bd: f['replacedAt'] = bd.isoformat(); f['lastControl'] = bd.isoformat()
            ops.append({'type': 'ent.set', 'd': {'kind': 'light', 'id': lid, 'f': f}})
            if tname: types.setdefault(('light', tname), None)
            review_lights.append([SITE, dict(cfg)[cur_b[0]], fname, number, tname, fmt(bd) if bd else '', fmt(bd) if bd else '(aucun : à contrôler)', f['obs'], 'oui' if remote_id else 'en attente d\'affectation', title, r, ' ; '.join(fl)])
            if fl: flags.append((title, r, number, ' ; '.join(fl)))
    for t, n in dash_all.items(): flags.insert(1, (t, '', '', '%d repères écrits avec deux tirets (ex. « 10--01 ») : normalisés avec un seul (« 10-01 »).' % n))
    # catalogue : types utilisés + légende des feuilles 10 et 12
    legend = set()
    for ws in wb:
        t = ws.title.strip()
        if t.startswith('BAT 10'): legend |= {clean(ws.cell(r, c).value) for r in range(5, 40) for c in (11, 12, 13) if ws.cell(r, c).value}
        if t.startswith('BAT 12'): legend |= {clean(ws.cell(r, 10).value) for r in range(7, 20) if ws.cell(r, 10).value}
    for t in sorted(legend):
        if t not in ('NON', 'Contrôler') and '?' not in t: types.setdefault(('light', t), None)
    for (cat, name) in types:
        ops.insert(0, {'type': 'type.add', 'd': {'id': 'type-%s-%s' % (cat, slug(name)), 'cat': cat, 'name': name}})
    # contrôles de cohérence
    seen = collections.Counter((o['d']['f']['floorId'], o['d']['f']['number']) for o in ops if o['type'] == 'ent.set' and o['d']['kind'] == 'light')
    dup = [k for k, n in seen.items() if n > 1]
    ids = [o['d']['id'] for o in ops if o['type'] == 'ent.set']
    assert len(ids) == len(set(ids)), 'identifiants en double'
    assert not dup, 'numéros en double sur un même étage : %s' % dup
    json.dump({'format': 'baes-import-v1', 'site': SITE, 'source': 'vérification semestrielle Beaulieu', 'ops': ops}, open(out + '/beaulieu-import.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    # classeur de relecture
    wo = openpyxl.Workbook(); hdrfill = PatternFill('solid', fgColor='DDE6F0')
    def sheet(ws, header, rows, widths):
        ws.append(header)
        for r in rows: ws.append(r)
        for c in ws[1]: c.font = Font(bold=True); c.fill = hdrfill
        for i, w in enumerate(widths): ws.column_dimensions[openpyxl.utils.get_column_letter(i + 1)].width = w
        ws.freeze_panes = 'A2'
        for row in ws.iter_rows(min_row=2):
            for c in row: c.alignment = Alignment(wrap_text=True, vertical='top')
    cnt = collections.Counter();
    for o in ops:
        if o['type'] == 'ent.set' and o['d']['kind'] == 'light': cnt[o['d']['f']['floorId']] += 1
    s1 = wo.active; s1.title = 'Synthèse'
    bl_rows = []
    fl_by_b = collections.defaultdict(list)
    for o in ops:
        if o['type'] == 'ent.set' and o['d']['kind'] == 'floor': fl_by_b[o['d']['f']['buildingId']].append((o['d']['f']['name'], cnt[o['d']['id']], o['d']['id']))
    for k, bl in CONFIG:
        for code, name in bl:
            fl = fl_by_b['b-' + slug(code)]
            bl_rows.append([name, sum(n for _, n, _ in fl), ' ; '.join('%s (%d)' % (a, n) for a, n, _ in fl)])
    bl_rows.append(['TOTAL', sum(r[1] for r in bl_rows), ''])
    sheet(s1, ['Bâtiment', 'Éclairages', 'Étages créés (nombre d\'éclairages)'], bl_rows, [42, 12, 90])
    sheet(wo.create_sheet('Éclairages'), ['Site', 'Bâtiment', 'Étage', 'N°', 'Type', 'Date de remplacement (colonne « Blocs »)', 'Dernier contrôle retenu', 'Observations reprises', 'Télécommande associée', 'Feuille d\'origine', 'Ligne', 'Points relevés'], review_lights, [10, 28, 28, 12, 14, 18, 18, 60, 22, 24, 7, 60])
    sheet(wo.create_sheet('Télécommandes'), ['Site', 'N°', 'Emplacement', 'Type', 'Date de remplacement', 'Origine / remarque'], review_remotes, [10, 12, 36, 12, 16, 90])
    sheet(wo.create_sheet('À vérifier'), ['Feuille', 'Ligne', 'Repère', 'Point à vérifier'], [[a, b, c, d] for a, b, c, d in flags], [30, 7, 14, 110])
    wo.save(out + '/beaulieu-controle.xlsx')
    print('éclairages :', sum(1 for o in ops if o['type'] == 'ent.set' and o['d']['kind'] == 'light'), '| bâtiments :', sum(len(b) for _, b in CONFIG),
          '| étages :', sum(1 for o in ops if o['type'] == 'ent.set' and o['d']['kind'] == 'floor'), '| télécommandes :', len(review_remotes), '| types :', len(types), '| points à vérifier :', len(flags))

if __name__ == '__main__': main(sys.argv[1], sys.argv[2])
