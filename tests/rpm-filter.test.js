// Tests du filtre d'affichage du régime (une mesure toutes les 50 ms).
import { RpmFilter, FILTER_DEFAULTS as D } from '../js/dsp/rpm-filter.js';

const DT = 0.05;
/** meas(t) -> [régime, confiance] ; renvoie [{ t, v }]. */
function run(dur, meas) {
  const f = new RpmFilter(), out = [];
  for (let i = 0; i * DT <= dur + 1e-9; i++) out.push({ t: i * DT, v: f.update(...meas(i * DT), i * DT) });
  return out;
}
const at = (o, t) => o[Math.round(t / DT)].v;

export function runTests() {
  const results = [];
  const add = (name, ok, detail) => results.push({ name, ok, detail });

  let o = run(3, () => [3000, 0.7]);
  add('confiance 0,70 : rien affiché', o.every((p) => p.v === null), '');
  o = run(3, () => [3000, 0.8]);
  const first = o.find((p) => p.v !== null);
  add('confiance 0,80 : affiché après confirmation', first?.v === 3000 && Math.abs(first.t - D.confirmSec) < 0.06, `à ${first?.t.toFixed(2)} s`);

  o = run(8, (t) => (t < 2 ? [2500, 0.9] : [5200, 0.5]));
  const off = o.find((p) => p.t > 2 && p.v === null);
  add('confiance perdue : valeur gardée', o.filter((p) => p.t > 1 && p.t < off.t).every((p) => p.v === 2500), '');
  add('confiance perdue : éteint après 3 s', Math.abs(off.t - 2 - 3) < 0.11, `après ${(off.t - 2).toFixed(2)} s`);

  o = run(6, (t) => (t > 3 && t < 3.3 ? [6000, 0.95] : [1000, 0.95]));
  const top = Math.max(...o.map((p) => p.v ?? 0));
  add('parasite bref à 6000 : ignoré', top === 1000, `max ${top.toFixed(0)}`);

  o = run(6, (t) => (t < 2 ? [1000, 0.95] : [6000, 0.95]));
  let jump = 0;
  for (let i = 1; i < o.length; i++) if (o[i - 1].v !== null) jump = Math.max(jump, Math.abs(o[i].v - o[i - 1].v));
  add('saut confirmé : pente bornée', jump <= D.maxRate * DT + 1e-6, `max ${jump.toFixed(0)} tr/min en 50 ms`);
  add('saut confirmé : valeur rejointe', Math.abs(at(o, 5) - 6000) < 60, `${at(o, 5).toFixed(0)} après 3 s`);

  const ramp = (t) => 1000 + 2000 * Math.max(0, Math.min(2, t - 1));
  o = run(4, (t) => [ramp(t), 0.95]);
  const lag = Math.max(...o.filter((p) => p.t > 1).map((p) => ramp(p.t) - p.v));
  add('montée franche (2000 tr/min/s) : suivie', lag < 300, `retard max ${lag.toFixed(0)} tr/min`);

  // Mesures incohérentes mais « fiables » : jamais confirmées.
  o = run(10, (t) => [[900, 6000, 3300, 1500][Math.round(t / DT) % 4], 0.9]);
  add('mesures incohérentes : rien affiché', o.every((p) => p.v === null), '');

  const f = new RpmFilter();
  for (let i = 0; i <= 20; i++) f.update(2000, 0.9, i * DT);
  add('plus aucun son : éteint aussi', f.read(3.9) === 2000 && f.read(4.1) === null, '');
  return results;
}
