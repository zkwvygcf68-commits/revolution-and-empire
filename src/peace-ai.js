import { HOUR_MS } from './world.js';
import { aimFulfilled, warProvinceValue } from './war-aims.js';
import { conferenceForPair, conferenceSphereBasis, evaluateConference, previewCongress } from './congress.js';
import { bilateral } from './relations.js';
import { nationalAccount } from './nations.js';

const peaceDay = 24 * HOUR_MS;

function peaceTerms(world, pair, winner, loser, outlook) {
  const aim = pair.war.aims?.[winner];
  const from = loser, to = winner;
  const occupied = world.territory.filter(area => area.ownerId === loser && area.controllerId === winner);
  const seat = world.nations.states[loser].government.capital;
  const capital = occupied.some(area => area.id === seat);
  const reserves = (world.nations.states[loser].budget?.spending ?? 0) * 28;
  const available = Math.min(100000, Math.floor((nationalAccount(world, loser).treasury - reserves) * .16));
  const compensation = Math.floor(available / 1000) * 1000;
  const candidates = [];
  const alarms = Object.values(world.relations.pairs).filter(row => row.countries.includes(winner) && !row.countries.includes(loser));
  const opposition = Math.min(24, Math.max(0, ...alarms.map(row => row.balanceAlarm ?? 0)) * .4);
  function proposal(clause, value) {
    const fulfils = aim?.kind !== 'defense' && aimFulfilled(aim, winner, loser, [clause]);
    candidates.push({ clause, beneficiary: winner, value: value + (fulfils ? 32 : 0), fulfils });
  }

  for (const area of occupied) {
    const origin = world.nations.provinces[area.id].origin;
    const border = world.military.neighbors.get(area.id).some(edge => edge.kind !== 'sea' &&
      world.military.territory.get(edge.to).ownerId === winner);
    const claimed = aim?.provinceId === area.id;
    if (area.id !== seat && (border || origin === winner || claimed && ['colony', 'port'].includes(aim.kind))) {
      proposal({ kind: 'cession', from, to, provinceId: area.id },
        warProvinceValue(world, area) + (border ? 9 : 0) + (origin === winner ? 14 : 0) - 10 - opposition);
    }
    if (origin !== loser && origin !== winner && world.nations.states[origin] &&
        (aim?.kind === 'release' && claimed || world.nations.states[origin].government.status === 'annexed')) {
      proposal({ kind: 'release', from, to: origin, provinceId: area.id }, 16 + opposition * .4);
    }
    if (claimed && aim.kind === 'charter') proposal({ kind: 'charter', from, to, provinceId: area.id }, 18 + opposition * .4);
  }
  const won = outlook[winner], lost = outlook[loser];
  const decisive = capital || lost.occupation >= 8 || occupied.length > 0 && won.controlled >= 11 ||
    won.battles >= 2 && (lost.soldiers < won.soldiers * .82 || lost.losses >= 1000);
  const fieldAdvantage = won.battles > 0 && lost.losses >= 450 && (lost.support < 52 || lost.losses >= lost.soldiers * .15);
  const maritimeAdvantage = lost.blockaded > 0 && (lost.navalLosses > won.navalLosses || lost.fiscal >= 10) ||
    lost.navalLosses >= won.navalLosses + 2;
  const recordedCost = pair.war.expenditure?.[winner] ?? 0;
  if ((decisive || aim?.kind === 'indemnity' && (fieldAdvantage || maritimeAdvantage)) && compensation >= 3000) {
    const upper = decisive ? 12000 + 3000 * occupied.length : Math.min(6000, Math.floor(recordedCost / 4000) * 1000);
    for (const amount of new Set([Math.min(compensation, upper), 3000])) {
      if (amount > upper) continue;
      proposal({ kind: 'indemnity', from, to, amount }, 6 + Math.min(8, amount / 2200));
    }
  }
  if ((decisive || fieldAdvantage && lost.pressure >= 32) && (['defense', 'security', 'independence'].includes(aim?.kind) || capital)) {
    proposal({ kind: 'guarantee', from, to }, aim?.provinceId ? 9 : 13);
    if (capital && aim?.kind !== 'independence') proposal({ kind: 'arms-limit', from, to,
      ceiling: Math.max(400, Math.round(Math.max(lost.soldiers, 1600) * .9)) }, 15);
  }
  if (aim?.kind === 'independence' && decisive) proposal({ kind: 'renounce', from, to }, 24);
  if (aim?.kind === 'commerce' && (decisive || maritimeAdvantage || occupied.some(area => world.military.provinces.get(area.id).port))) {
    proposal({ kind: 'commerce', from, to }, 16);
  }
  const sphere = aim?.kind === 'sphere' && conferenceSphereBasis(world, loser, winner, lost);
  if (sphere || capital && ['subject', 'regime', 'revolution', 'counterrevolution', 'restore', 'succession'].includes(aim?.kind)) {
    const clause = { kind: ['revolution', 'counterrevolution'].includes(aim.kind) ? 'regime' : aim.kind, from, to };
    if (aim.regime) clause.regime = aim.regime;
    proposal(clause, 23 - opposition);
  }
  if (capital && world.nations.states[loser].regime === 'empire' && loser === 'fr' &&
      ['security', 'defense'].includes(aim?.kind)) proposal({ kind: 'restore', from, to }, 25 - opposition * .5);
  return candidates.filter(row => row.value >= 9).sort((a, b) => b.value - a.value).slice(0, 7);
}

function peaceReadiness(world, pair, outlook) {
  const [a, b] = pair.countries;
  const left = outlook[a], right = outlook[b];
  const days = (world.time.timestamp - pair.war.since) / peaceDay;
  if (days < 42) return false;
  if (left.capitalLost || right.capitalLost) return true;
  const strain = Math.max(left.pressure, right.pressure);
  const statusQuo = !left.controlled && !right.controlled &&
    Math.max(left.battles, right.battles) < 3 && Math.min(left.pressure, right.pressure) >= 10;
  return days >= 84 && strain >= 34 || days >= 360 && statusQuo || days >= 730 && strain >= 24;
}

function battlefieldPosition(side, enemy) {
  return side.controlled + (enemy.capitalLost ? 20 : 0) + side.battles * 6 + enemy.blockaded * 5 +
    Math.min(12, enemy.navalLosses * 4) + Math.min(20, enemy.losses * 25 / Math.max(500, enemy.soldiers + enemy.losses));
}

function canHoldForTerms(world, side) {
  const state = world.nations.states[side.id];
  return side.pressure < 36 && !side.capitalLost && !['insolvent', 'suspension'].includes(state.fiscal?.stage) &&
    Math.min(state.distribution?.foodRate ?? 1, state.distribution?.equipmentRate ?? 1) >= .55;
}

export function planWarSettlement(world, group, requiredHost, opponent) {
  const outlook = evaluateConference(world, group);
  const pairs = group.pairs.map(pair => ({ pair, local: group.pairs.length === 1 ? outlook : evaluateConference(world, conferenceForPair(pair)) }));
  if (!pairs.every(({ pair, local }) => peaceReadiness(world, pair, local))) return null;
  const ids = Object.keys(outlook);
  const host = requiredHost ?? [...ids].sort((a, b) => outlook[b].contribution - outlook[a].contribution ||
    outlook[a].pressure - outlook[b].pressure)[0];
  const terms = pairs.flatMap(({ pair, local }) => {
    const [a, b] = pair.countries;
    const margin = battlefieldPosition(local[a], local[b]) - battlefieldPosition(local[b], local[a]);
    if (Math.abs(margin) < 7) return [];
    return margin > 0 ? peaceTerms(world, pair, a, b, local) : peaceTerms(world, pair, b, a, local);
  }).sort((a, b) => b.value - a.value).slice(0, 18);
  const order = { type: 'congress', warId: group.id, clauses: [] };
  if (group.summit) order.summit = true;
  if (opponent) order.opponent = ids.find(id => id !== host);
  const quote = clauses => previewCongress(world, host, { ...order, clauses }, outlook, group);
  const acceptable = (candidate, approvals) => approvals?.every(side => side.id === host ?
    side.pressure >= side.required || candidate.some(row => row.clause.to === host) && !candidate.some(row => row.clause.from === host) : side.accepts);
  const white = quote([]);
  let best = acceptable([], white.approvals) ? { entries: [], score: 0, quote: white } : null;
  const validTerms = new Set();
  let nearAgreement = false;
  let shortlist = [{ entries: [], last: -1, score: 0 }];
  for (let depth = 0; depth < 4 && shortlist.length; depth++) {
    const next = [];
    for (const plan of shortlist) for (let i = plan.last + 1; i < terms.length; i++) {
      const row = terms[i];
      if (plan.entries.some(item => ['cession', 'release', 'charter'].includes(item.clause.kind) &&
          ['cession', 'release', 'charter'].includes(row.clause.kind) && item.clause.provinceId === row.clause.provinceId)) continue;
      const entries = [...plan.entries, row];
      const result = quote(entries.map(item => item.clause));
      if (!result.approvals) continue;
      if (depth === 0) validTerms.add(row);
      const accepted = acceptable(entries, result.approvals);
      const deficit = result.approvals.reduce((sum, side) => sum + Math.max(0, side.required - side.pressure), 0);
      const score = plan.score + row.value - depth * 6;
      const tested = { entries, last: i, score, quote: result };
      next.push({ ...tested, rank: score - 2 * deficit });
      if (accepted && (!best || score > best.score)) best = tested;
      if (depth === 0 && row.fulfils && deficit > 0 && deficit <= 16 && canHoldForTerms(world, outlook[row.beneficiary])) {
        nearAgreement = true;
      }
    }
    shortlist = next.sort((a, b) => b.rank - a.rank).slice(0, 4);
  }
  if (!best) return null;
  if (!best.entries.length && nearAgreement) return null;
  order.clauses = best.entries.map(row => row.clause);
  const achieved = best.entries.some(row => row.fulfils);
  const reason = achieved ? '占領・会戦・海上戦の結果から、当事国が履行できる戦争目的を講和条項に含めた。' :
    order.clauses.length ? '継戦の負担と戦果を比較し、当事国が受け入れられる条件を組み合わせた。' :
      validTerms.size ? '裏付けのある要求も審査したが、当事国の同意と継戦能力を考慮し、占領地を相互に返還する。' :
        '戦果から履行可能な要求を見いだせず、継戦の負担を避けるため占領地を相互に返還する。';
  return { host, order, outlook, reason, choices: [
    ...[...validTerms].slice(0, 5).map(row => ({ action: row.clause.kind, score: Math.round(row.value) })),
    { action: '相互返還', score: Math.min(...(white.approvals ?? best.quote.approvals).map(row => row.pressure - row.required)) },
    { action: '継戦', score: 0 },
  ] };
}
