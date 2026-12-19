import { activeFormation } from './state-formation.js';

const frenchPresentation = {
  royal: ['フランス王国', 'フランス王国', 'フランス国王', '王国政府', '王国軍'],
  constitutional: ['フランス王国', 'フランス王国', 'フランス人の王', '立憲王政', 'フランス軍'],
  republic: ['フランス共和国', 'フランス共和国', '議会の議長', '共和政政府', '共和国軍'],
  terror: ['フランス共和国', 'フランス共和国', '国民公会議長', '公安委員会', '共和国軍'],
  directory: ['フランス共和国', 'フランス共和国', '総裁', '総裁政府', '共和国軍'],
  consulate: ['フランス共和国（統領政府）', 'フランス統領政府', '第一統領', '統領政府', 'フランス軍'],
  empire: ['フランス帝国', 'フランス帝国', 'フランス人の皇帝', '帝国政府', '帝国軍'],
  socialist: ['フランス社会共和国', 'フランス社会共和国', '評議会議長', '社会共和政政府', '共和国軍'],
};

const frenchMapColors = { royal: '#9cb7c8', constitutional: '#9cb7c8', empire: '#a6a9cc', socialist: '#bc9799' };

const nationalPresentation = {
  gb: ['国王', 'ウェストミンスター政府', 'イギリス軍'],
  es: ['スペイン国王', '王室政府', 'スペイン軍'],
  pt: ['ポルトガル国王', '王室政府', 'ポルトガル軍'],
  nl: ['総督', '連邦議会', 'ネーデルラント軍'],
  at: ['ハプスブルク家の君主', '宮廷政府', 'ハプスブルク軍'],
  pr: ['プロイセン国王', '王室政府', 'プロイセン軍'],
  ru: ['ロシア皇帝', '帝国政府', 'ロシア軍'],
  pl: ['ポーランド国王', 'セイム', '共和国軍'],
};

const alternateRegimes = {
  republic: ['共和国', '議会の議長', '共和政政府', '共和国軍'],
  terror: ['共和国', '国民公会議長', '非常政府', '共和国軍'],
  directory: ['共和国', '総裁', '総裁政府', '共和国軍'],
  consulate: ['統領政府', '第一統領', '統領政府', '国軍'],
  empire: ['帝国', '皇帝', '帝国政府', '帝国軍'],
  socialist: ['社会共和国', '評議会議長', '社会共和政政府', '共和国軍'],
};

export function countryIdentity(world, id, frame = {}) {
  const definition = world.definitions.countries.find(row => row.id === id);
  const nation = world.nations?.states[id];
  const actor = world.definitions.scenario.playerCountryId ?? 'fr';
  const regime = frame.regime ?? nation?.regime ?? (id === actor ? world.politics?.regimeId : null);
  const at = frame.at ?? world.time.timestamp;
  const restored = world.history?.events.restoration;
  const restoration = regime === 'constitutional' && restored?.choice === 'restored' && restored.resolvedAt <= at;
  const baseName = definition?.name ?? id;
  const baseShort = definition?.short ?? id;
  const transformed = Object.values(world.statehood?.transformations ?? {}).includes(id);
  const founding = world.statehood?.foundations[id];
  const initialRegime = world.nations?.profiles?.[id]?.regime;
  const change = !founding && initialRegime && regime !== initialRegime ? alternateRegimes[regime] : null;
  const alternate = id === 'nl' && regime === 'republic' && baseName !== 'ネーデルラント連邦共和国'
    ? ['国家元首', '共和政政府', '共和国軍'] : nationalPresentation[id];
  const french = id === 'fr' && frenchPresentation[regime];
  let name = baseName;
  let mapName = baseShort;
  let [title, government, forces] = alternate ?? ['国家元首', '政府', '国軍'];
  if (french) {
    [name, mapName, title, government, forces] = restoration
      ? ['フランス王国（復古王政）', 'フランス復古王国', 'フランス国王', '復古王政政府', '王国軍'] : french;
  } else if (change) {
    const [suffix, office, executive, military] = change;
    if (!transformed) name = mapName = baseShort + suffix;
    [title, government, forces] = [office, executive, military];
  }
  let flag = null;
  if (french && (regime === 'royal' || restoration)) flag = 'fr-white';
  else if (french && at >= Date.UTC(1794, 1, 15)) flag = 'fr-tricolour';
  else if (id === 'gb' && !change) flag = world.statehood?.transformations['britain-ireland-union'] === id ? 'gb-union-1801' : 'gb-union-1707';
  else if (id === 'nl' && baseName === 'ネーデルラント連邦共和国' && !change) flag = 'nl-tricolour';
  const color = (french ? frenchMapColors[regime] : null) ?? definition?.land ?? '#b6b1a2';
  if (id === 'hre' && world.realmCouncils?.empire?.dissolved <= at && world.realmCouncils.empire.dissolved !== null) {
    name = mapName = '旧帝国諸邦';
    [title,government,forces] = ['諸邦の代表','領邦政府','諸邦軍'];
  }
  if (id === 'at' && world.realmCouncils?.diets?.crown <= at && regime === 'empire') {
    name = mapName = 'オーストリア帝国';
    [title,government,forces] = ['オーストリア皇帝','世襲領帝国政府','オーストリア帝国軍'];
  }
  const formation = activeFormation(world, id, at);
  if (formation) {
    const federal = world.statehood.formations[formation.id].route === 'federation';
    return { id, name: formation.name, short: formation.mapName, mapName: formation.mapName,
      title: federal ? '連邦協議会議長' : title, government: federal ? '連邦協議会' : government,
      forces: federal ? formation.mapName + 'の共同防衛軍' : formation.mapName + '軍',
      flag: formation.flag, emblem: null, regime, color: formation.color };
  }
  const short = name !== baseName || change ? mapName : baseShort;
  return { id, name, short, mapName, title, government, forces, flag, emblem: null, regime, color };
}

export function countryIdentityRows(world) {
  return world.definitions.countries.map(row => countryIdentity(world, row.id));
}
