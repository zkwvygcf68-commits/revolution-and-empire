export const strategies = {
  growth: ['construction', 'research', 'trade', 'policy'],
  solvency: ['finance', 'trade', 'policy', 'treaty'],
  conquest: ['operation', 'war', 'recruitment', 'research', 'policy'],
  maritime: ['fleet', 'shipyard', 'trade', 'research', 'policy'],
  balance: ['peace', 'treaty', 'fleet', 'research', 'policy'],
  colonies: ['colony', 'fleet', 'trade', 'shipyard', 'policy'],
  reform: ['reform', 'research', 'policy', 'construction'],
  stability: ['reform', 'trade', 'peace', 'construction', 'policy'],
  historical: ['history', 'treaty', 'operation', 'research', 'policy'],
  crisis: ['finance', 'trade', 'reform', 'peace', 'construction', 'policy'],
};

const crisisStages = new Set(['liquidity', 'suspension', 'negotiation', 'insolvent']);
const preferredBuildings = {
  growth: ['weaving', 'ironworks', 'materials', 'farm'],
  conquest: ['barracks', 'warehouse'], maritime: ['warehouse'],
  reform: ['academy', 'farm', 'road'], stability: ['farm', 'road', 'warehouse'],
};
const policyChoices = {
  growth: ['investment', 'works'], solvency: ['readiness', 'reserve'], conquest: ['diplomacy', 'expand'],
  maritime: ['services', 'sea'], balance: ['diplomacy', 'balance'], colonies: ['commerce', 'open'],
  reform: ['administration', 'local'], stability: ['investment', 'relief'], historical: ['administration', 'central'],
  crisis: ['investment', 'relief'],
};

export function createStrategyAgent(name, actor, ready) {
  const domains = strategies[name];
  if (!domains) throw Error('Unknown strategy: ' + name);
  const state = {};
  const map = new Map(ready.territory.map(row => [row.id, row]));
  const adjacencies = ready.definitions.adjacencies;
  const centers = new Map(ready.definitions.provinces.map(row => [row.id, row.center]));
  const cooldowns = new Map();
  const log = [];

  function update(message) {
    for (const row of message.territory ?? []) map.set(row.id, row);
    for (const key of ['economy', 'construction', 'formation', 'armies', 'strategy', 'maritime', 'diplomacy', 'society', 'worldRelations']) {
      if (message[key]) state[key] = message[key];
    }
  }
  update(ready);

  function review(worker) {
    const at = worker.time.timestamp;
    const { economy, strategy, construction, maritime, armies, diplomacy, society, formation, worldRelations } = state;
    const treasury = economy.account.treasury;
    const fiscal = economy.fiscal;
    const distressed = crisisStages.has(fiscal?.stage) || treasury < 18000;
    const shortFood = economy.distribution?.civilianFoodShortage > 0 || economy.price > 130;
    const available = armies.filter(army => army.countryId === actor && army.soldiers && !army.order && !army.battleId && !army.embarked);
    const nations = diplomacy?.countries ?? [];
    const knownWars = worldRelations?.wars?.filter(row => row.countries.includes(actor)) ?? [];
    const hostile = new Set(knownWars.flatMap(row => row.countries.filter(id => id !== actor)));
    const borders = adjacencies.flatMap(({ fromId, toId, kind }) => {
      if (kind !== 'land') return [];
      const a = map.get(fromId);
      const b = map.get(toId);
      if (a?.controllerId === actor && b && b.controllerId !== actor) return [[fromId, toId, b.controllerId]];
      if (b?.controllerId === actor && a && a.controllerId !== actor) return [[toId, fromId, a.controllerId]];
      return [];
    });
    const front = borders.filter(([, , country]) => hostile.has(country));
    const neighboring = new Set(borders.map(([, , country]) => country));
    const country = nations.filter(row => !row.atWar && row.id !== actor && !row.relation?.alliance)
      .sort((a, b) => (b.relation?.opinion ?? 0) - (a.relation?.opinion ?? 0))[0];
    const target = nations.filter(row => neighboring.has(row.id) && !row.atWar && !row.truceDays &&
      !row.relation?.alliance && row.warAims?.some(aim => aim.provinceId))
      .sort((a, b) => (a.relation?.opinion ?? 0) - (b.relation?.opinion ?? 0))[0];
    const tip = available.find(army => army.supply?.level >= 35 &&
      front.some(([staging]) => staging === army.provinceId));
    const objective = tip && front.find(([id]) => id === tip.provinceId)?.[1];
    const stagingArmy = !tip && available.find(army => army.supply?.level >= 35 && army.soldiers >= 800);
    const staging = stagingArmy && front.map(([id]) => id).sort((a, b) => {
      const [x, y] = centers.get(stagingArmy.provinceId);
      const dist = id => Math.hypot(centers.get(id)[0] - x, centers.get(id)[1] - y);
      return dist(a) - dist(b);
    })[0];
    const portFleet = maritime?.fleets.find(row => row.ships > 0 && !row.order);
    const port = portFleet && maritime.zones.find(row => row.id === portFleet.zone)?.ports.find(row =>
      row.controller === actor && !row.blocked);
    const development = strategy?.development;
    const programme = strategy?.events?.find(row => !row.selected && row.choices?.some(choice => !choice.disabled));
    const harbour = maritime?.colonies?.rows?.find(row => row.owned && !row.independent && (!row.auto || row.autonomy < 65));
    const region = [...(society?.regions ?? [])].sort((a, b) => b.unrest - a.unrest)[0];
    const law = society?.laws.find(row => (row.id === region?.movement?.demand || row.id === 'rights') && !row.enacted);
    const constructionKinds = preferredBuildings[name] ?? ['farm', 'warehouse', 'road'];
    const project = constructionKinds.flatMap(type => (construction?.sites ?? []).flatMap(site => type === 'road'
      ? site.roads : site.facilities.filter(row => row.type === type))).find(row => !row.error && row.cost < treasury * .25);
    const importMarket = maritime?.markets?.find(row => row.prices.food && !row.embargo && !row.atWar &&
      !maritime.contracts.some(contract => contract.countryId === row.id && contract.good === 'food'));
    const trust = !distressed && treasury > 54000;
    const offer = nations.find(row => row.structuredOffer &&
      !row.structuredOffer.clauses.some(clause => clause.from === actor && ['annex', 'cession', 'subject'].includes(clause.kind)))?.structuredOffer;

    function order(domain, fields, response, preview) {
      const method = fields.type + ':' + (fields.action ?? fields.order?.action ?? fields.order?.type ?? '');
      if ((cooldowns.get(method) ?? -Infinity) > at) return false;
      const quote = preview && worker.command(preview.command, preview.response).result;
      const result = quote?.error ? quote : worker.command(fields, response).result;
      const accepted = !result?.error;
      cooldowns.set(method, at + (accepted ? 50 : 100) * 86_400_000);
      log.push({ at, domain, command: fields, accepted, previewRejected: Boolean(quote?.error), result: result?.error ?? result?.title ?? null });
      return accepted;
    }

    const fiscalOrder = order => ({ type: 'finance-order', order });
    const fleetOrder = mission => ({ type: 'fleet-mission', mission, fleetId: portFleet.id, zoneId: portFleet.zone });
    const diplomaticOrder = (action, row, extra = {}) =>
      ({ type: 'world-diplomatic-order', action, countryId: row.id, ...extra });
    const decisions = {
      construction: () => project && trust && !construction.projects.some(row => row.remaining > 0 && !row.suspended) &&
        order('construction', { type: 'start-construction', provinceId: project.provinceId, projectType: project.type,
          destinationId: project.destinationId, currentQuality: project.currentQuality }, 'construction-result'),
      research: () => development && trust && (development.active
        ? !development.funded && order('research', { type: 'strategy-development', action: 'fund', enabled: true }, 'strategy-result')
        : (() => {
            const plan = development.plans.filter(row => !row.error).sort((a, b) => b.progress - a.progress)[0];
            return plan && order('research', { type: 'strategy-development', action: 'research', id: plan.id }, 'strategy-result');
          })()),
      trade: () => importMarket && treasury > 12000 && (shortFood || ['growth', 'maritime', 'colonies'].includes(name)) &&
        order('trade', { type: 'trade-order', action: 'contract', countryId: importMarket.id, good: 'food',
          units: maritime.goods.food.step * (shortFood ? 3 : 1) }, 'maritime-result'),
      finance: () => {
        const options = distressed ? [
          ...(fiscal?.stage === 'negotiation' ? [{ type: 'fiscal-debt', action: 'restructure' }] : []),
          ...(fiscal?.stage === 'suspension' ? [{ type: 'fiscal-debt', action: 'negotiate' }] : []),
          { type: 'budget-plan', action: 'emergency' },
          { type: 'fiscal-debt', action: 'sell', amount: 7500 },
        ] : fiscal?.debt > Math.max(10000, treasury * .8) && treasury > 180000
          ? [{ type: 'fiscal-debt', action: 'redeem', amount: 12000 }] : [];
        for (const proposal of options) {
          const command = fiscalOrder(proposal);
          if (order('finance', command, 'finance-result', { command: { ...command, preview: true }, response: 'finance-result' })) return true;
        }
        return false;
      },
      policy: () => {
        const [axis, choice] = policyChoices[name];
        const group = worker.command({ type: 'cabinet-policies' }, 'cabinet-policies').policies?.find(row => row.axis === axis);
        const option = group?.options.find(row => row.choice === choice);
        return option && group.active !== choice && !option.error &&
          order('policy', { type: 'cabinet-policy', axis, choice }, 'cabinet-policies');
      },
      treaty: () => country && trust && order('treaty', diplomaticOrder(
        name === 'solvency' ? 'commercial-agreement' : name === 'balance' ? 'guarantee' : 'non-aggression', country), 'world-diplomatic-result'),
      war: () => target && !knownWars.length && trust && economy.soldiers >= 8000 && !shortFood &&
        order('war', diplomaticOrder('war', target, { aim: target.warAims.find(aim => aim.provinceId) }), 'world-diplomatic-result'),
      peace: () => offer && (distressed || shortFood || name === 'balance') &&
        order('peace', { type: 'world-diplomatic-order', action: 'congress', warId: offer.warId,
          opponent: offer.proposer, clauses: offer.clauses }, 'world-diplomatic-result'),
      operation: () => {
        const destinationId = tip ? objective : staging;
        if (!destinationId || !trust) return false;
        const fields = { kind: tip ? 'offensive' : 'march', armyIds: [(tip ?? stagingArmy).id], destinationId };
        return order('operation', { ...fields, type: 'land-operation', action: 'launch-operation' }, 'formation-result',
          { response: 'operation-preview', command: { ...fields, type: 'preview-operation' } });
      },
      recruitment: () => trust && knownWars.length && !shortFood && economy.soldiers < economy.account.civilianWorkers * .1 &&
        formation?.barracks.find(row => row.available) && (!formation.jobs.length || formation.jobs.every(row => row.completedAt)) &&
        order('recruitment', { type: 'issue-formation', action: 'raise', provinceId: formation.barracks.find(row => row.available).id,
          amount: 800, recruitment: 'volunteer', template: 'line' }, 'formation-result'),
      fleet: () => portFleet && treasury > 20000 && portFleet.mission !== 'escort' &&
        order('fleet', fleetOrder('escort'), 'maritime-result'),
      shipyard: () => port && treasury > 85000 && !(maritime.yards ?? []).some(row => !row.completedAt) &&
        order('shipyard', { type: 'yard-order', action: 'build', fleetId: portFleet.id, portId: port.id, shipClass: 'corvette' }, 'maritime-result'),
      colony: () => harbour && order('colony', { type: 'colony-order', colonyId: harbour.id,
        action: !harbour.auto ? 'auto' : 'autonomy' }, 'maritime-result'),
      reform: () => region && (law && name === 'reform' || region.unrest >= 45 && !region.policies.concession.error) &&
        order('reform', { type: 'social-policy', regionId: region.id,
          action: law && name === 'reform' ? 'reform' : 'concession', lawKey: law?.id }, 'social-result'),
      history: () => programme && order('history', { type: 'strategy-event', id: programme.id,
        choice: programme.choices.filter(choice => !choice.disabled).sort((a, b) => (b.historical ?? 0) - (a.historical ?? 0))[0].id },
      'strategy-result'),
    };
    let accepted = 0;
    const opening = log.length;
    for (const domain of domains) {
      if (accepted >= 2 || log.length - opening >= 4) break;
      if (decisions[domain]()) accepted++;
    }
  }

  return { update, review, log };
}
