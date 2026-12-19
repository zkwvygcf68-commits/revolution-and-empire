import { formationCrown } from './state-formation.js';
import { countryIdentity } from './country-identity.js';
import { canReadChronicleEvent, disclosedChronicleEvent } from './world-review.js';

const dispatchKinds = {
  war: ['宣戦', 'world', true], peace: ['講和', 'world', true], congress: ['講和会議', 'world', true],
  battle: ['会戦', 'world'], 'naval-battle': ['海戦', 'world'],
  revolution: ['革命と政権', 'crisis', true], 'civil-war-start': ['内戦勃発', 'crisis', true],
  bankruptcy: ['財政危機', 'crisis', true], 'fiscal-recovery': ['財政再建', 'crisis'],
  'colonial-independence': ['植民地の独立', 'world', true],
  'state-founded': ['国家の成立', 'world', true], 'state-dissolved': ['国家の消滅', 'world', true],
  'state-reorganized': ['国家の再編', 'world', true], 'state-restored': ['国家の復活', 'world', true],
  'country-identity': ['国名・旗章の変更', 'world', true],
  'ruler-changed': ['元首の交代', 'person', true], regency: ['摂政', 'person', true],
  'person-appointed': ['人事', 'person'], 'person-departure': ['人物の消息', 'person', true],
  'military-promotion': ['昇進', 'person'], 'dynastic-marriage': ['王家の婚姻', 'person'],
  'constitutional-reform': ['憲政改革', 'policy', true], law: ['法の成立', 'policy'],
  'realm-resolution': ['議会と王侯の決定', 'policy', true], election: ['選挙結果', 'policy'], development: ['技術の確立', 'policy'], 'focus-completed': ['国家方針の完了', 'policy'],
};

const departures = { dead: '死去', exiled: '亡命', retired: '退位・引退', disgraced: '失脚' };

export function dispatchHeadlines(world) {
  if (!world.people) return {};
  const heads = {};
  for (const [id, court] of Object.entries(world.people.courts)) {
    const crown = formationCrown(world, id);
    const person = world.peopleRules.people[crown ? crown.id : court.head];
    if (person) heads[id] = { id: person.id, name: person.name };
  }
  return heads;
}

export function dispatchNews(world, eventCountry) {
  const timeline = world.governance?.timeline ?? [];
  const rows = [];
  // The chronological archive is append-only. Its positions also survive older saves.
  for (let index = timeline.length - 1; index >= 0 && rows.length < 80; index--) {
    const recorded = timeline[index];
    const format = dispatchKinds[recorded.kind];
    if (!format || !canReadChronicleEvent(world, recorded) || eventCountry && !recorded.countries.includes(eventCountry)) continue;
    const event = disclosedChronicleEvent(world, recorded);
    const [label, category, important = false] = format;
    const title = departures[event.press?.status] ?? (event.kind === 'person-appointed' && event.press?.action === 'dismiss'
      ? '人物の解任' : event.kind === 'person-appointed' && event.press?.action ? '人物の任命' : label);
    const ids = Array.isArray(event.press?.people) ? event.press.people : [];
    const people = ids.map(id => world.peopleRules?.people[id]).filter(Boolean)
      .map(row => ({ id: row.id, name: row.name }));
    const names = event.countries.map(id => event.countryNames?.[id] ?? countryIdentity(world, id).name);
    const artwork = event.kind === 'revolution' && event.countries.includes('fr') ? 'bastille' : undefined;
    rows.push({ id: 'news-' + index + '-' + event.timestamp, opened: event.timestamp, title,
      artwork,
      text: names.join('・'), countries: event.countries, detail: event.detail, category, important, people });
  }
  return rows;
}
