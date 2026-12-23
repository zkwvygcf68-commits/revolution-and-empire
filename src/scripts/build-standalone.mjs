import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Script } from 'node:vm';

const root = new URL('../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const output = process.argv[2];
if (!output) throw new Error('Usage: node scripts/build-standalone.mjs /path/to/index.html');

// This app uses one-line module imports. Inline known modules in dependency order.
async function inlineModule(file) {
  return (await read(file)).replace(/^import [^\n]+\n|^export /gm, '');
}

function replaceOnce(text, marker, replacement) {
  if (!text.includes(marker)) throw new Error(`Standalone build marker missing: ${marker}`);
  return text.replace(marker, () => replacement);
}

const data = {};
for (const file of ['./data/europe-1789.json', './data/military-1789.json', './data/economy-1789.json', './data/society-1789.json', './data/construction-1789.json', './data/formation-1789.json', './data/diplomacy-1789.json', './data/campaign-1792.json', './data/politics-france.json', './data/strategy-france.json', './data/maritime.json', './data/nations-1789.json', './data/history-1789.json', './data/relations-1789.json', './data/industry-1789.json', './data/land-1789.json', './data/institutions-1789.json', './data/overseas-1789.json', './data/navy-1789.json', './data/colonies-1789.json', './data/development-1789.json', './data/national-stories-1789.json', './data/finance-1789.json', './data/people-1789.json', './data/national-programmes-1789.json', './data/atlas-1789-expanded.json', './data/atlas-regions.json', './data/focus-campaigns-1789.json', './data/national-councils-1789.json']) {
  data[file] = JSON.parse(await read(file));
}

const worker = await inlineModule('worker.js');
const loader = worker.indexOf('async function loadData(');
const boot = worker.indexOf('async function boot(', loader);
if (loader < 0 || boot < 0) throw new Error('Standalone build could not find the Worker data loader');
const embeddedData = `const embeddedData = ${JSON.stringify(data)};\nconst loadData = path => embeddedData[path];\n`;
const workerCode = [
  await inlineModule('world.js'),
  await inlineModule('quality.js'),
  await inlineModule('finance.js'),
  await inlineModule('nations.js'),
  await inlineModule('statehood.js'),
  await inlineModule('state-formation.js'),
  await inlineModule('population.js'),
  await inlineModule('landforces.js'),
  await inlineModule('operations.js'),
  await inlineModule('theaters.js'),
  await inlineModule('industry.js'),
  await inlineModule('war-aims.js'),
  await inlineModule('relations.js'),
  await inlineModule('diplomatic-accords.js'),
  await inlineModule('institutions.js'),
  await inlineModule('statutes.js'),
  await inlineModule('realm-ledger.js'),
  await inlineModule('westminster.js'),
  await inlineModule('imperial-diet.js'),
  await inlineModule('habsburg-diets.js'),
  await inlineModule('realm-councils.js'),
  await inlineModule('national-councils.js'),
  await inlineModule('congress.js'),
  await inlineModule('world-orders.js'),
  await inlineModule('country-identity.js'),
  await inlineModule('governance.js'),
  await inlineModule('national-contexts.js'),
  await inlineModule('observation.js'),
  await inlineModule('economic-accounts.js'),
  await inlineModule('world-review.js'),
  await inlineModule('dispatch-news.js'),
  await inlineModule('world-report.js'),
  await inlineModule('cabinet-policy.js'),
  await inlineModule('national-ai.js'),
  await inlineModule('strategic-diplomacy.js'),
  await inlineModule('national-policy-ai.js'),
  await inlineModule('fiscal-ai.js'),
  await inlineModule('peace-ai.js'),
  await inlineModule('world-ai.js'),
  await inlineModule('people.js'),
  await inlineModule('political-career.js'),
  await inlineModule('national-programmes.js'),
  await inlineModule('history-evidence.js'),
  await inlineModule('history.js'),
  await inlineModule('technology-rollout.js'),
  await inlineModule('development.js'),
  await inlineModule('battle.js'),
  await inlineModule('military.js'),
  await inlineModule('economy.js'),
  await inlineModule('civic-movements.js'),
  await inlineModule('society.js'),
  await inlineModule('construction.js'),
  await inlineModule('formation.js'),
  await inlineModule('diplomacy.js'),
  await inlineModule('politics.js'),
  await inlineModule('strategy.js'),
  await inlineModule('focus-campaigns.js'),
  await inlineModule('naval.js'),
  await inlineModule('overseas.js'),
  await inlineModule('colonies.js'),
  await inlineModule('maritime.js'),
  await inlineModule('campaign.js'),
  await inlineModule('save.js'),
  worker.slice(0, loader) + embeddedData + worker.slice(boot),
].join('\n');
const armyPanel = await inlineModule('army-ui.js');
const economyPanel = await inlineModule('economy-ui.js');
const societyPanel = await inlineModule('society-ui.js');
const constructionPanel = await inlineModule('construction-ui.js');
const formationPanel = await inlineModule('formation-ui.js');
const diplomaticPanel = await inlineModule('diplomacy-ui.js');
const app = replaceOnce(
  await inlineModule('app.js'),
  "new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })",
  "new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })))",
);
const bundle = [
  `const workerCode = ${JSON.stringify(workerCode).replaceAll('<', '\\u003c')};`,
  `const audioManifest = ${JSON.stringify(JSON.parse(await read('../assets/audio/manifest.json'))).replaceAll('<', '\\u003c')};`,
  await inlineModule('audio-manager.js'),
  replaceOnce(await inlineModule('audio-ui.js'),
    "new URL('../assets/audio/', import.meta.url)", "new URL('./assets/audio/', document.baseURI)"),
  await inlineModule('play-ui.js'),
  await inlineModule('country-presentation-ui.js'),
  await inlineModule('state-formation-ui.js'),
  await inlineModule('realm-councils-ui.js'),
  `const artManifest = ${JSON.stringify(JSON.parse(await read('../assets/art/manifest.json'))).replaceAll('<', '\\u003c')};`,
  replaceOnce(await inlineModule('historic-art.js'),
    "new URL('../assets/art/', import.meta.url)", "new URL('./assets/art/', document.baseURI)"),
  await inlineModule('news-ui.js'),
  await inlineModule('event-popup.js'),
  await inlineModule('map-country-labels.js'),
  await inlineModule('map.js'),
  `const createArmyPanel = (() => {\n${armyPanel}\nreturn createArmyPanel;\n})();`,
  `const createEconomyPanel = (() => {\n${economyPanel}\nreturn createEconomyPanel;\n})();`,
  `const createSocietyPanel = (() => {\n${societyPanel}\nreturn createSocietyPanel;\n})();`,
  `const createConstructionPanel = (() => {\n${constructionPanel}\nreturn createConstructionPanel;\n})();`,
  `const createFormationPanel = (() => {\n${formationPanel}\nreturn createFormationPanel;\n})();`,
  `const createDiplomacyPanel = (() => {\n${diplomaticPanel}\nreturn createDiplomacyPanel;\n})();`,
  await inlineModule('statutes-ui.js'),
  await inlineModule('politics-ui.js'),
  await inlineModule('focus-tree.js'),
  await inlineModule('focus-campaign-ui.js'),
  await inlineModule('strategy-ui.js'),
  await inlineModule('maritime-ui.js'),
  await inlineModule('save-store.js'),
  await inlineModule('campaign-ui.js'),
  await inlineModule('finance-ui.js'),
  await inlineModule('governance-ui.js'),
  await inlineModule('world-dashboard-ui.js'),
  app,
].join('\n');

new Script(workerCode, { filename: 'embedded-worker.js' });
new Script(bundle, { filename: 'embedded-client.js' });

const html = replaceOnce(
  replaceOnce(await read('index.html'), '<link rel="stylesheet" href="./style.css">', `<style>\n${await read('style.css')}\n</style>`),
  '<script type="module" src="./app.js"></script>',
  `<script type="module">\n${bundle}\n</script>`,
);
await writeFile(resolve(output), html);
