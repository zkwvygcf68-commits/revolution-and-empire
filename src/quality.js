import { localPresentation } from './governance.js';
import { HOUR_MS } from './world.js';

const qualityDay = 24 * HOUR_MS;
const qualityDifficulties = { assisted: .84, standard: 1, veteran: 1.16 };
const qualityAlerts = ['crisis', 'history', 'election', 'battle', 'diplomacy'];
const qualityPeriods = { daily: 90, monthly: 36, yearly: 30 };
const qualityMetrics = ['treasury', 'balance', 'debt', 'population', 'workers', 'food', 'equipment', 'stability',
  'legitimacy', 'support', 'fatigue', 'losses', 'territory', 'price', 'income', 'production', 'trade', 'living', 'votes', 'soldiers'];

export function setupQuality(world) {
  world.quality = {
    preferences: { difficulty: 'standard', autoResearch: false, pause: ['crisis', 'history', 'election', ...(!world.nations ? ['diplomacy'] : [])] },
    statistics: { daily: [], monthly: [], yearly: [] },
    alerts: [], nextAlert: 0,
  };
}

export function campaignUpkeepFactor(world, actor) {
  return actor === world.military.playerCountryId ? qualityDifficulties[world.quality?.preferences.difficulty ?? 'standard'] : 1;
}

export function campaignPause(world, kind) {
  if (localPresentation(world) && world.governance?.mode !== 'delegated' && (!world.quality || world.quality.preferences.pause.includes(kind))) world.time.paused = true;
}

export function notifyCampaign(world, kind, title, detail = '', canPause = true) {
  const quality = world.quality;
  if (!quality || !localPresentation(world)) return;
  quality.alerts.unshift({ id: ++quality.nextAlert, at: world.time.timestamp, kind, title, detail });
  if (quality.alerts.length > 60) quality.alerts.pop();
  if (canPause) campaignPause(world, kind);
}

export function recordQualityStatistics(world, economy) {
  const statistics = world.quality.statistics;
  const { timestamp, ended } = world.time;
  if (statistics.daily.length && timestamp % qualityDay && !ended) return;
  const latest = statistics.daily.at(-1);
  if (latest?.at === timestamp) return;
  const actor = world.military.playerCountryId;
  const nation = world.nations?.states[actor];
  const { account } = world.economy;
  const flows = economy?.flows ?? nation?.budget;
  const regions = [...world.society.regions.values()];
  const stability = regions.length ? 100 - Math.round(regions.reduce((sum, region) => sum + region.previousUnrest, 0) / regions.length) : null;
  const legitimacy = Math.round(world.politics?.legitimacy ?? 0);
  const fatigue = Math.round(nation?.fatigue ?? world.diplomacy.frenchFatigue);
  const support = stability === null ? null : Math.round(Math.max(0, Math.min(100, .5 * legitimacy + .5 * stability - .2 * fatigue)));
  const finite = value => Number.isFinite(value) ? Math.round(value) : null;
  let soldiers = 0;
  for (const army of world.military.troops.values()) if (army.countryId === actor) soldiers += army.soldiers;
  const point = { at: timestamp, treasury: account.treasury, balance: finite(flows?.net),
    debt: finite(nation?.debt ?? 0), population: account.civilianPopulation, workers: account.civilianWorkers,
    food: account.food, equipment: account.equipment, stability, legitimacy, fatigue, support,
    losses: world.military.nationalCasualties.get(actor) ?? 0, territory: world.territory.filter(row => row.ownerId === actor).length,
    price: finite(nation?.market.food ?? economy?.price), income: finite(flows?.income),
    production: finite(nation?.industry?.valueAdded), trade: flows && nation ? flows.exports - flows.imports : null,
    living: finite(flows?.life), votes: world.politics.government.reduce((sum, id) => sum + world.politics.seats[id], 0), soldiers };
  const date = new Date(timestamp);
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  const keys = { daily: Math.floor(timestamp / qualityDay), monthly: year * 12 + month, yearly: year };
  for (const [period, limit] of Object.entries(qualityPeriods)) {
    const rows = statistics[period];
    const sample = { ...point, period: keys[period] };
    if (rows.at(-1)?.period === sample.period) rows[rows.length - 1] = sample;
    else {
      rows.push(sample);
      if (rows.length > limit) rows.shift();
    }
  }
}

function qualityPreferences(value) {
  return value && Object.hasOwn(qualityDifficulties, value.difficulty) && typeof value.autoResearch === 'boolean' &&
    Array.isArray(value.pause) && new Set(value.pause).size === value.pause.length &&
    value.pause.every(row => qualityAlerts.includes(row));
}

export function configureQuality(world, patch) {
  const current = world.quality.preferences;
  const next = { ...current, difficulty: patch.difficulty ?? current.difficulty,
    autoResearch: patch.autoResearch ?? current.autoResearch, pause: patch.pause ?? current.pause };
  if (!qualityPreferences(next) || (next.difficulty !== current.difficulty &&
      world.time.timestamp !== Date.parse(world.definitions.scenario.start))) {
    return { error: '難易度は開始時のみ変更できます。' };
  }
  world.quality.preferences = next;
  if (next.difficulty !== current.difficulty) world.economy.revision++;
  return {};
}

export function qualityView(world) {
  const { preferences, alerts, nextAlert, statistics } = world.quality;
  return { preferences, alerts, nextAlert, latest: statistics.daily.at(-1) ?? null,
    canSetDifficulty: world.time.timestamp === Date.parse(world.definitions.scenario.start) };
}

export function restoreQuality(world, saved) {
  if (!qualityPreferences(saved?.preferences) || !Number.isSafeInteger(saved.nextAlert) || saved.nextAlert < 0 ||
      !Array.isArray(saved.alerts) || saved.alerts.length > 60 ||
      saved.alerts.some((alert, index) => !Number.isSafeInteger(alert.id) || alert.id > saved.nextAlert ||
        alert.id < 1 || (index && saved.alerts[index - 1].id <= alert.id) ||
        !Number.isSafeInteger(alert.at) || alert.at > world.time.timestamp || !qualityAlerts.includes(alert.kind) ||
        typeof alert.title !== 'string' || typeof alert.detail !== 'string')) throw Error('進行設定のセーブが無効です。');
  for (const [period, limit] of Object.entries(qualityPeriods)) {
    const rows = saved.statistics?.[period];
    if (!Array.isArray(rows) || rows.length > limit || rows.some((row, index) =>
      !Number.isSafeInteger(row.at) || row.at > world.time.timestamp || !Number.isSafeInteger(row.period) ||
      (index && (rows[index - 1].period >= row.period || rows[index - 1].at >= row.at)) ||
      qualityMetrics.some(key => row[key] !== null && !Number.isFinite(row[key])))) throw Error('統計のセーブが無効です。');
  }
  world.quality = saved;
}
