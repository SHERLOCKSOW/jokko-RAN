// Assemble le cas de Dakar : zones, population sur les surfaces habitées et relief.
import { zones } from './dakar.js';
import { fond } from './fond-dakar.js';
import { relief } from './relief-dakar.js';
import { creerTerritoire } from '../src/moteur/geo.js';
import { decoderRelief, poserRelief } from '../src/moteur/relief.js';

export function creerDakar(pas = 100, { avecRelief = true } = {}) {
  const t = creerTerritoire(zones, pas, fond.habite);
  t.nom = 'Département de Dakar';
  if (avecRelief) poserRelief(t, decoderRelief(relief));
  return t;
}
