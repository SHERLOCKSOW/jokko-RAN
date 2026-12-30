"""Fabrique donnees/senegal.js : arrondissements, départements, régions et recensement 2023.

Usage : python3 scripts/preparer_senegal.py DOSSIER
DOSSIER contient adm1.json, adm2.json et adm3.json : fichiers « simplified » de geoBoundaries
(gbOpen, SEN, source OCHA ROWCA, CC BY 3.0 IGO).
"""
import json
import sys

# ANSD, RGPH-5 (2023), par département. Keur Massar, créé en 2021, est compté avec Pikine,
# car les limites publiées par geoBoundaries datent de 2019.
RECENSEMENT = {
    'Dakar': 1278469, 'Guediawaye': 372708, 'Pikine': 764597 + 770314, 'Rufisque': 818337,
    'Bambey': 376467, 'Diourbel': 344109, 'Mbacke': 1359756, 'Fatick': 408566, 'Foundiougne': 375388, 'Gossas': 122968,
    'Birkelane': 151064, 'Kaffrine': 280787, 'Koungheul': 253304, 'Malem Hodar': 135249,
    'Guinguineo': 160057, 'Kaolack': 664053, 'Nioro Du Rip': 512608, 'Kedougou': 124266, 'Salemata': 28026, 'Saraya': 92855,
    'Kolda': 324192, 'Medina Yoroufoula': 185456, 'Velingara': 405149, 'Kebemer': 335921, 'Linguere': 312224, 'Louga': 477765,
    'Kanel': 341520, 'Matam': 386887, 'Ranerou': 103225, 'Dagana': 329063, 'Podor': 486007, 'Saint Louis': 387368,
    'Bounkiling': 207872, 'Goudomp': 188097, 'Sedhiou': 193295, 'Bakel': 189937, 'Goudiry': 170601, 'Koumpentoum': 199197,
    'Tambacounda': 427419, 'Mbour': 935304, 'Thies': 879186, 'Tivaoune': 649189, 'Bignona': 287500, 'Oussouye': 54567, 'Ziguinchor': 275501,
}
assert sum(RECENSEMENT.values()) == 18126390, sum(RECENSEMENT.values())
ACCENTS = {
    'Guediawaye': 'Guédiawaye', 'Mbacke': 'Mbacké', 'Guinguineo': 'Guinguinéo', 'Nioro Du Rip': 'Nioro du Rip', 'Kedougou': 'Kédougou',
    'Salemata': 'Salémata', 'Medina Yoroufoula': 'Médina Yoro Foulah', 'Velingara': 'Vélingara', 'Kebemer': 'Kébémer', 'Linguere': 'Linguère',
    'Ranerou': 'Ranérou-Ferlo', 'Saint Louis': 'Saint-Louis', 'Sedhiou': 'Sédhiou', 'Thies': 'Thiès', 'Tivaoune': 'Tivaouane',
    'Pikine': 'Pikine et Keur Massar',
}


def lire(n):
    for f in json.load(open(f'{sys.argv[1]}/adm{n}.json'))['features']:
        g = f['geometry']
        polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
        yield f['properties']['shapeName'], [p[0] for p in polys]


def aire(a):
    return abs(sum(a[i - 1][0] * a[i][1] - a[i][0] * a[i - 1][1] for i in range(len(a)))) / 2


def dedans(x, y, a):
    r, j = False, len(a) - 1
    for i in range(len(a)):
        (xi, yi), (xj, yj) = a[i], a[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            r = not r
        j = i
    return r


def interieur(polys):
    a = max(polys, key=aire)
    ys = [p[1] for p in a]
    y = (min(ys) + max(ys)) / 2 + 1e-9
    xs = sorted((a[i - 1][0] - a[i][0]) * (y - a[i][1]) / (a[i - 1][1] - a[i][1]) + a[i][0]
                for i in range(len(a)) if (a[i][1] > y) != (a[i - 1][1] > y))
    g, d = max(zip(xs[::2], xs[1::2]), key=lambda c: c[1] - c[0])
    return (g + d) / 2, y


def trouver(point, unites):
    for nom, polys in unites:
        if any(dedans(*point, a) for a in polys):
            return nom
    raise SystemExit(f'aucune unité ne contient {point}')


regions, departements = list(lire(1)), list(lire(2))
region_de = {nom: trouver(interieur(polys), regions) for nom, polys in departements}
# Habitants par arrondissement : le recensement du département, réparti comme WorldPop 2020
# (scripts/preparer_population.html).
worldpop = json.load(open('scripts/worldpop-arrondissements.json'))
total = {}
for cle, n in worldpop.items():
    total[cle.split('/')[0]] = total.get(cle.split('/')[0], 0) + n
lignes, vus = [], set()
for nom, polys in sorted(lire(3)):
    d = trouver(interieur(polys), departements)
    vus.add(d)
    arr = [[[round(x, 4), round(y, 4)] for x, y in a] for a in polys if aire(a) > 1e-6 or len(polys) == 1]
    arr = [[p for i, p in enumerate(a) if i == 0 or p != a[i - 1]] for a in arr]
    a, b = ACCENTS.get(nom, nom), ACCENTS.get(d, d)
    habitants = round(RECENSEMENT[d] * worldpop[f'{b}/{a}'] / total[b])
    lignes.append(json.dumps([a, b, habitants, arr], ensure_ascii=False, separators=(',', ':')))
assert vus == set(RECENSEMENT), set(RECENSEMENT) ^ vus
with open('donnees/senegal.js', 'w') as f:
    f.write('// Limites : geoBoundaries gbOpen SEN ADM3 (OCHA ROWCA, 2019, CC BY 3.0 IGO).\n// Population : ANSD, RGPH-5 (2023), par département, répartie entre arrondissements\n// comme WorldPop 2020 (estimation). Fabriqué par scripts/preparer_senegal.py.\n')
    f.write('// Département : [région, habitants]\nexport const departements = ' + json.dumps({ACCENTS.get(d, d): [ACCENTS.get(region_de[d], region_de[d]), n] for d, n in sorted(RECENSEMENT.items())}, ensure_ascii=False) + ';\n')
    f.write('// Arrondissement : [nom, département, habitants estimés, contours]\nexport const arrondissements = [\n' + ',\n'.join(lignes) + ',\n];\n')
for d, n in sorted(RECENSEMENT.items()):
    print(f'{d:20} RGPH-5 {n:8}  WorldPop 2020 {total[ACCENTS.get(d, d)]:8}  rapport {total[ACCENTS.get(d, d)] / n:.2f}')
print('Total WorldPop', sum(total.values()), 'RGPH-5', sum(RECENSEMENT.values()))
print(len(lignes), 'arrondissements')
