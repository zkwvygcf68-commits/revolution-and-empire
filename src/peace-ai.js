import { HOUR_MS } from './world.js';
import { aimFulfilled, warProvinceValue } from './war-aims.js';
import { evaluateConference, previewCongress } from './congress.js';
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
  function proposal(clause, value) {
    candidates.push({ clause, value: value + (aimFulfilled(aim, winner, loser, [clause]) ? 38 : 0) });
  }

  for (const area of occupied) {
    const origin = world.nations.provinces[area.id].origin;
    const border = world.military.neighbors.get(area.id).some(edge => edge.kind !== 'sea' &&
      world.military.territory.get(edge.to).ownerId === winner);
    if (area.id !== seat && (border || origin === winner || aim?.provinceId === area.id && aim.kind === 'colony')) {
      const pressure = Math.min(15, (bilateral(world, winner, loser).balanceAlarm ?? 0) * .5);
      proposal({ kind: 'cession', from, to, provinceId: area.id },
        warProvinceValue(world, area) + (border ? 9 : 0) + (origin === winner ? 14 : 0) - 14 - pressure);
    }
    if (origin !== loser && origin !== winner && world.nations.states[origin]?.government.status === 'annexed') {
      proposal({ kind: 'release', from, to: origin, provinceId: area.id }, 16);
    }
  }
  const decisive = capital || outlook[loser].occupation >= 12 ||
    (outlook[winner].battles >= 2 && outlook[loser].soldiers < outlook[winner].soldiers * .62);
  if (decisive && compensation >= 3000) {
    proposal({ kind: 'indemnity', from, to, amount: Math.min(compensation, 12000 + 3000 * occupied.length) }, 10);
  }
  if (decisive && ['defense', 'security', 'independence'].includes(aim?.kind)) {
    proposal({ kind: 'guarantee', from, to }, 13);
    if (capital && aim.kind !== 'independence') proposal({ kind: 'arms-limit', from, to,
      ceiling: Math.max(400, Math.round(Math.max(outlook[loser].soldiers, 1600) * .9)) }, 15);
  }
  if (aim?.kind === 'independence' && decisive) proposal({ kind: 'renounce', from, to }, 24);
  if (aim?.kind === 'commerce' && (decisive || outlook[loser].blockaded >= 1)) proposal({ kind: 'commerce', from, to }, 16);
  if (capital && ['sphere', 'regime', 'revolution', 'succession'].includes(aim?.kind)) {
    const clause = { kind: aim.kind === 'revolution' ? 'regime' : aim.kind, from, to };
    if (aim.regime) clause.regime = aim.regime;
    proposal(clause, 13);
  }
  if (capital && world.nations.states[loser].regime === 'empire' && loser === 'fr' &&
      ['security', 'defense'].includes(aim?.kind)) proposal({ kind: 'restore', from, to }, 37);

  return candidates.filter(row => row.value >= 9).sort((a, b) => b.value - a.value);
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

export function planWarSettlement(world, group, requiredHost, opponent) {
  const outlook = evaluateConference(world, group);
  if (!group.pairs.every(pair => peaceReadiness(world, pair, outlook))) return null;
  const ids = Object.keys(outlook);
  const host = requiredHost ?? [...ids].sort((a, b) =>
    (outlook[b].contribution - outlook[b].pressure) - (outlook[a].contribution - outlook[a].pressure))[0];
  const sides = group.camps.map(camp => [...camp].reduce((sum, id) => sum + outlook[id].contribution - outlook[id].pressure, 0) / camp.size);
  const advantage = sides[0] - sides[1];
  const leading = advantage >= 0 ? group.camps[0] : group.camps[1];
  const terms = [];
  for (const pair of group.pairs) {
    const [winner, loser] = [...pair.countries].sort((a, b) => Number(leading.has(b)) - Number(leading.has(a)));
    if (Math.abs(advantage) < 7 && !outlook[loser].capitalLost || outlook[winner].contribution < 3 && !outlook[loser].blockaded) continue;
    terms.push(...peaceTerms(world, pair, winner, loser, outlook));
  }
  terms.sort((a, b) => b.value - a.value);
  const order = { type: 'congress', warId: group.id, clauses: [] };
  if (group.summit) order.summit = true;
  if (opponent) order.opponent = ids.find(id => id !== host);
  const accepted = approvals => approvals?.every(row => row.accepts &&
    (row.id !== host || row.pressure >= row.required || order.clauses.length && outlook[host].contribution > 5 &&
      outlook[host].pressure + 14 >= row.required));
  let signable = [];
  for (const { clause } of terms) {
    if (order.clauses.length >= 5) break;
    if (['cession', 'release'].includes(clause.kind) && order.clauses.some(previous =>
        ['cession', 'release'].includes(previous.kind) && previous.from === clause.from)) continue;
    order.clauses.push(clause);
    const quote = previewCongress(world, host, order, outlook);
    if (!quote.approvals || quote.approvals.some(row =>
      !leading.has(row.id) && (!row.accepts || row.pressure < row.required))) order.clauses.pop();
    else if (accepted(quote.approvals)) signable = [...order.clauses];
  }
  order.clauses = signable;
  const quote = previewCongress(world, host, order, outlook);
  if (!accepted(quote.approvals)) return null;
  // A signatory which can still secure its occupied objective has a reason to continue fighting.
  if (!order.clauses.length && terms.some(({ clause, value }) => value >= 38 &&
    outlook[clause.to]?.pressure < 30)) return null;
  const reason = order.clauses.length ? '戦果と貢献に基づき履行可能な条項を要求。' :
    '占領・戦果・継戦費を比較し、相互返還での停戦に合意可能。';
  return { host, order, outlook, reason, choices: [
    ...terms.slice(0, 6).map(row => ({ action: row.clause.kind, score: row.value })),
    { action: '相互返還', score: Math.min(...quote.approvals.map(row => row.pressure - row.required)) },
    { action: '継戦', score: 0 },
  ] };
}
