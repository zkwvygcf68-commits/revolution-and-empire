import { worldCountryName } from './relations.js';
import { campaignAssessment, captureWorldIndicators, reviewSettlements, worldIntelligence } from './world-review.js';

const reportDay = 86400000;
export const campaignReportKinds = {
  monthly: '月次財政報告', annual: '年次国家報告', military: '軍事報告', diplomacy: '外交報告',
  economy: '経済報告', population: '人口報告', colonies: '植民地報告', peace: '戦争終結報告', final: 'キャンペーン終局報告',
};

const reportNumber = value => Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
const reportLine = (label, value, unit = '') => ({ label, value: typeof value === 'string' ? value : reportNumber(value), unit });
const reportSection = (label, rows) => ({ label, rows });
const reportChange = (before, after) => Number.isFinite(before) && Number.isFinite(after) ? after - before : null;

function majorFiscalChanges(previous, current) {
  if (!previous?.days || !current?.days) return [];
  const components = row => ({
    税収: row.tax, 輸出収入: row.exports, 海外領収入: row.colonial,
    その他の歳入: row.revenue - row.tax - row.exports - row.colonial,
    軍事費: -row.armed, 利払費: -row.interest, 輸入費: -row.imports,
    投資支出: -row.investment, 未払いの清算: -row.arrearsPaid,
    その他の歳出: -(row.spending - row.armed - row.interest - row.imports - row.arrearsPaid),
  });
  const prior = components(previous), now = components(current);
  return Object.entries(now).map(([label, value]) => reportLine(label, value / current.days - prior[label] / previous.days, '／日'))
    .filter(row => row.value).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 4);
}

function monthlyFinanceReport(nation, options, result) {
  const rows = nation.monthlyFinance ?? [];
  result.periods = rows.map(row => ({ value: row.month, date: row.month })).reverse();
  const current = rows.find(row => row.month === options.period) ?? rows.at(-1);
  if (!current) return { ...result, error: '月次決済の記録がまだありません。' };
  result.period = current.month;
  result.periodSummary = `決済観測 ${current.days}日`;
  result.sections = [reportSection('月次決済', [
    reportLine('歳入', current.revenue), reportLine('歳出・投資', current.spending + current.investment),
    reportLine('財政収支', current.balance), reportLine('決済最終日の国庫', current.treasury),
    reportLine('決済最終日の債務', current.debt), reportLine('決済最終日の未払い', current.arrears),
    reportLine('税収', current.tax), reportLine('軍事費', current.armed), reportLine('利払いの請求額', current.interest),
  ])];
  const previousDate = new Date(current.month);
  const preceding = Date.UTC(previousDate.getUTCFullYear(), previousDate.getUTCMonth() - 1);
  const drivers = majorFiscalChanges(rows.find(row => row.month === preceding), current);
  if (drivers.length) result.sections.push(reportSection('前月との日次収支の差に寄与した費目', drivers));
  return result;
}

function reviewClauses(world, clauses) {
  const kinds = { indemnity: '賠償', cession: '割譲', release: '解放', charter: '新国家', annex: '併合',
    restore: '王政復古', regime: '政体変更', sphere: '勢力圏', subject: '保護国化', succession: '王朝規定',
    guarantee: '保障', commerce: '通商権', renounce: '独立承認', 'arms-limit': '軍備制限' };
  return (clauses ?? []).map(row => {
    const province = world.military.provinces.get(row.provinceId)?.name;
    const detail = [worldCountryName(world, row.from), worldCountryName(world, row.to)].join(' → ');
    return reportLine(kinds[row.kind] ?? '条項', [detail, province, row.amount, row.ceiling].filter(Boolean).join(' ／ '));
  });
}

function peaceReport(world, id, options, result) {
  const treaties = reviewSettlements(world, id);
  const latest = treaties.find(row => row.id === options.period) ?? treaties.at(-1);
  const opponent = row => worldCountryName(world, row.attacker === id ? row.defender : row.attacker);
  result.periods = treaties.slice().reverse().map(row => ({ value: row.id, date: row.endedAt, label: opponent(row) }));
  if (!latest) return { ...result, error: '署名済みの講和はまだありません。' };
  result.period = latest.id;
  result.periodSummary = opponent(latest) + 'との講和';
  const goal = latest.goals[id];
  const position = latest.conference?.find(row => row.id === id);
  result.sections = [reportSection('実際の講和結果', [
    reportLine('継戦日数', Math.floor((latest.endedAt - latest.since) / reportDay), '日'),
    reportLine('自国の戦争目的', goal?.aim?.label ?? '記録なし'),
    reportLine('自国の目的の結果', goal?.aim ? (goal.fulfilled ? '達成' : '未達成') : '記録なし'),
    reportLine('自国の会戦損失（降伏を含む）', latest.field?.[id]?.losses, '人'),
    reportLine('自国の戦争配分維持費', latest.expenditure?.[id], 'リーヴル'),
    reportLine('調印時の自国の講和圧力', position?.pressure), reportLine('要求を受け入れる水準', position?.required),
  ]), reportSection('合意した条項', latest.clauses.length ? reviewClauses(world, latest.clauses) : [reportLine('講和条約', '白紙講和')])];
  return result;
}

function chapterReports(world, id, kind, year, result) {
  const nation = world.nations.states[id];
  const frameStart = Date.UTC(year, 0, 1), frameEnd = Date.UTC(year + 1, 0, 1);
  const samples = world.reviewArchive?.samples ?? [];
  const previous = samples.find(frame => frame.at === frameStart)?.countries[id];
  const current = (world.time.timestamp < frameEnd ? captureWorldIndicators(world)[id] :
    samples.find(frame => frame.at === frameEnd)?.countries[id]);
  const annual = nation.annualEconomy?.[year];
  const detail = annual?.detail;
  const demography = nation.demographicYears?.[year];
  const treaties = reviewSettlements(world, id, frameStart, frameEnd);
  const events = (world.governance.timeline ?? []).filter(row => row.timestamp >= frameStart && row.timestamp < frameEnd && row.countries.includes(id));
  const recordKinds = {
    annual: ['bankruptcy','fiscal-recovery','historical-choice','revolution','civil-war-start','border-change','state-founded','state-dissolved','election'],
    military: ['battle','naval-battle','field-operation','war','civil-war-start','peace'],
    diplomacy: ['alliance','non-aggression','commercial-agreement','containment','war','guarantee','congress','peace'],
    economy: ['cabinet-policy','commercial-agreement','bankruptcy','fiscal-recovery','debt-accord','technology-rollout','law'],
    population: ['revolution','civil-war-start','border-change','capital-changed','colonial-independence'],
    colonies: ['convoy-interrupted','colonial-policy','colonial-independence','border-change'],
  };
  const relevant = events.filter(row => recordKinds[kind].includes(row.kind));
  result.events = relevant.slice(-12).reverse().map(row => ({ at: row.timestamp, detail: row.detail }));
  result.eventCount = relevant.length;
  result.periodSummary = `${year}年` + (annual ? ` ／ 年間決済の観測${annual.days}日` : '');
  if (detail && detail.days < annual.days) result.periodSummary += ` ／ 追加指標${detail.days}日`;
  if (kind === 'military') result.sections = [reportSection('軍備と損失', [
    reportLine('陸軍兵力', current?.army, '人'), reportLine('艦艇数', current?.navy, '隻'),
    reportLine('陸軍の損失', reportChange(previous?.landLosses, current?.landLosses), '人'),
    reportLine('会戦・追撃・降伏による損失', reportChange(previous?.battleLosses, current?.battleLosses), '人'),
    reportLine('内戦会戦での損失（降伏含む）', reportChange(previous?.civilBattleLosses, current?.civilBattleLosses), '人'),
    reportLine('補給不足による損失', reportChange(previous?.shortageLosses, current?.shortageLosses), '人'),
    reportLine('天候による損失', reportChange(previous?.weatherLosses, current?.weatherLosses), '人'),
    reportLine('病気による損失', reportChange(previous?.diseaseLosses, current?.diseaseLosses), '人'),
    reportLine('軍事費（記録期間）', detail?.armed, 'リーヴル'),
  ])];
  if (kind === 'diplomacy') result.sections = [reportSection('当年の外交記録', [
    reportLine('条約・協定・同盟', relevant.filter(row => ['alliance','commercial-agreement','non-aggression','containment','guarantee'].includes(row.kind)).length, '件'),
    reportLine('宣戦の記録', relevant.filter(row => row.kind === 'war').length, '件'),
    reportLine('署名した講和', treaties.length, '件'),
    reportLine('うち自国の戦争目的を達成', treaties.filter(row => row.goals[id]?.fulfilled).length, '件'),
    reportLine('外交的影響力の増減', reportChange(previous?.prestige, current?.prestige)),
  ])];
  if (kind === 'economy') result.sections = [reportSection('年間の実績', [
    reportLine('実質生産（基準価格）', annual?.output, 'リーヴル'), reportLine('家計消費（基準価格）', annual?.consumption, 'リーヴル'),
    reportLine('工業純生産', detail?.industry, 'リーヴル'), reportLine('穀物生産', detail?.harvest, '単位'),
    reportLine('公的投資', annual?.publicInvestment, 'リーヴル'), reportLine('民間投資', annual?.privateInvestment, 'リーヴル'),
    reportLine('輸出', annual?.exports, 'リーヴル'), reportLine('輸入', annual?.imports, 'リーヴル'),
    reportLine('貿易収支', annual && annual.exports - annual.imports, 'リーヴル'),
    reportLine('食料不足日数', annual?.foodDeficitDays, '日'), reportLine('食料価格指数', current?.foodPrice), reportLine('生活物価指数', current?.prices),
  ])];
  if (kind === 'population') {
    result.periodSummary += demography ? ` ／ 人口動態の観測${demography.months}か月` : '';
    result.sections = [reportSection('人口の変化と内訳', [
      reportLine('人口', current?.population, '人'), reportLine('年初からの人口増減', reportChange(previous?.population, current?.population), '人'),
      reportLine('出生', demography?.births, '人'), reportLine('死亡', demography?.deaths, '人'),
      reportLine('純移民（国外）', demography?.crossBorder, '人'), reportLine('国内移住（総数）', demography?.migrants, '人'),
      reportLine('失業率', current?.unemployment, '%'), reportLine('生活水準', current?.living),
    ])];
  }
  if (kind === 'colonies') result.sections = [reportSection('海外領の統治と決済', [
    reportLine('実効支配にある海外領', current?.colonies), reportLine('実効支配数の変化', reportChange(previous?.colonies, current?.colonies)),
    reportLine('実際に本国政府が受け取った海外領収入', detail?.colonial, 'リーヴル'),
    reportLine('海外行政費', detail?.colonialAdministration, 'リーヴル'),
    reportLine('受取収入と海外行政費の差', detail && detail.colonial - detail.colonialAdministration, 'リーヴル'),
    reportLine('支配下の海外領の平均不満', current?.colonialUnrest),
    reportLine('当年の独立記録', relevant.filter(row => row.kind === 'colonial-independence').length, '件'),
  ])];
  if (kind === 'annual') result.sections = [reportSection('国勢と年初からの変化', [
    reportLine('人口', current?.population, '人'), reportLine('人口増減', reportChange(previous?.population, current?.population), '人'),
    reportLine('政治安定度', current?.stability), reportLine('政治安定度の変化', reportChange(previous?.stability, current?.stability)),
    reportLine('所有州の変化', reportChange(previous?.territory, current?.territory)), reportLine('占領されている自国の州', current?.occupied),
    reportLine('制度・技術の変化', reportChange(previous?.technology, current?.technology)),
    reportLine('暦年の歳入', annual?.revenue, 'リーヴル'), reportLine('暦年の財政収支', annual?.balance, 'リーヴル'),
    reportLine('債務残高', current?.debt, 'リーヴル'), reportLine('債務残高の変化', reportChange(previous?.debt, current?.debt), 'リーヴル'),
  ])];
  return result;
}

export function worldReport(world, options = {}) {
  const id = Object.hasOwn(world.nations.states, options.focus) ? options.focus : world.governance.actor;
  const kind = Object.hasOwn(campaignReportKinds, options.report) ? options.report : 'monthly';
  const result = { kind, kinds: campaignReportKinds, country: id, name: worldCountryName(world, id), period: null,
    periods: [], timestamp: world.time.timestamp, sections: [], events: [] };
  if (worldIntelligence(world, id) !== 'exact') return { ...result, error: '報告書の内訳は自国または観戦で閲覧できます。他国の公開・推計値は世界統計にあります。' };
  if (kind === 'monthly') return monthlyFinanceReport(world.nations.states[id], options, result);
  if (kind === 'peace') return peaceReport(world, id, options, result);
  if (kind === 'final') return world.time.ended ? { ...result, review: campaignAssessment(world, id) } :
    { ...result, error: 'キャンペーンの最終日まで進行すると終局評価を発行します。' };
  const lastYear = new Date(world.time.timestamp).getUTCFullYear();
  const firstYear = new Date(world.reviewArchive?.samples[0]?.at ?? world.time.timestamp).getUTCFullYear();
  const year = Number.isSafeInteger(options.period) && options.period >= firstYear && options.period <= lastYear ? options.period : lastYear;
  result.period = year;
  for (let value = lastYear; value >= firstYear; value--) result.periods.push({ value, label: value + '年' });
  return chapterReports(world, id, kind, year, result);
}
