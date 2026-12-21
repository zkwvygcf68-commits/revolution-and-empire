const realmCount = new Intl.NumberFormat('ja-JP');
const realmDate = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeZone: 'UTC' });
const realmLocalPolicy = { compact: '自治協約', contribution: '期限付き拠出', uniform: '統一税制' };

export function mountRealmCouncils(initial, send) {
  const node = id => document.getElementById(id);
  const panel = node('realm-council-panel');
  const actor = initial.definitions.scenario.playerCountryId;
  if (!initial.governance) return { update() {} };
  const governmentColumn = panel.parentElement;
  const governmentSibling = panel.nextElementSibling;
  const observationPanel = node('world-nation-panel');
  let revision;
  let current;
  let quote;
  let request = -100000;
  const container = node('realm-councils');
  const result = node('realm-council-feedback');
  const conditionList = node('realm-council-conditions');
  const sign = node('realm-council-sign');
  let governance = initial.governance;
  const supported=['gb','at','hre','pr','ru','es','pt','nl','pl','ot'];
  const updateAvailability=()=>{
    const observing=governance.mode==='spectator';
    panel.hidden=!observing && !supported.includes(governance.actor ?? actor);
    if (observing && panel.parentElement !== observationPanel) observationPanel.append(panel);
    if (!observing && panel.parentElement !== governmentColumn) governmentColumn.insertBefore(panel,governmentSibling);
  };
  updateAvailability();
  const maySign = () => governance.mode === 'direct' || governance.mode === 'partial' && !governance.permissions.politics.enabled;
  const read = () => send({ type: 'realm-council-state' });

  function showRows(list, rows) {
    list.replaceChildren(...rows.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }

  function resetQuote() {
    quote = null;
    current = null;
    sign.hidden = true;
    conditionList.replaceChildren();
  }

  function preview(council, order) {
    resetQuote();
    current = { council, action: order.action, district: order.district, target: order.target, warId: order.warId };
    result.textContent = '';
    send({ type: 'realm-council-preview', requestId: --request, ...current });
  }

  function line(text) {
    const p = document.createElement('p');
    p.className = 'society-meta';
    p.textContent = text;
    return p;
  }

  function button(text, callback) {
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'path-button';
    control.textContent = text;
    control.addEventListener('click', callback);
    return control;
  }

  function detailsFor(key, view, parent) {
    if (key === 'national') {
      const delegates=document.createElement('ul');
      delegates.className='society-events';
      showRows(delegates,view.blocs.map(row=>row.name+'　'+(row.present ? row.seats+'票' : '議席を行使できません')));
      parent.append(line(view.description),line('議決方式　'+view.rule),delegates);
      if (view.adopted.length) {
        const archive=document.createElement('details');
        const title=document.createElement('summary');
        title.textContent='成立した議決 '+view.adopted.length+'件';
        const list=document.createElement('ul');
        showRows(list,view.adopted.map(row=>realmDate.format(row.at)+'　'+row.name+'　'+row.yes+'／'+row.total+'票'));
        archive.append(title,list);
        parent.append(archive);
      }
      return;
    }
    if (key === 'westminster') {
      const seats = rows => rows.map(row => row.name + ' ' + row.count + '議席').join('、');
      parent.append(line('国王・摂政 ' + (view.head ?? '空位') + '　首相 ' + (view.premier ?? '職務代行') + '　与党 ' + view.party),
        line('庶民院　' + seats(view.commons)), line('貴族院　' + seats(view.lords)),
        line('次の総選挙 ' + realmDate.format(view.nextElection)));
      if (view.union) parent.append(line('アイルランド合同法　庶民院 ' + view.union.commons.yes + '／' + view.union.commons.required +
        '　貴族院 ' + view.union.lords.yes + '／' + view.union.lords.required + '　ダブリン ' + view.union.irish.yes + '／151議席。' +
        (view.union.error || '国家方針または外交の国家再編で合同を審議できます。')));
      else parent.append(line('合同法施行中。アイルランドの議席を含む。'));
      for (const grant of view.grants) parent.append(line(grant.name + '　期限 ' + realmDate.format(grant.until) +
        (grant.remaining ? '　枠 ' + realmCount.format(grant.remaining) : '')));
      return;
    }
    if (key === 'imperial') {
      parent.append(line(view.dissolved !== null ? '帝冠は廃止され、帝国議会は解散しました。' :
        '皇帝 ' + (view.figure ?? '空位') + '　帝国権威 ' + view.authority + '／100'),
        line('議会参加 ' + (view.members.map(row => row.name).join('、') || 'なし')));
      const electoral = document.createElement('details');
      const heading = document.createElement('summary');
      heading.textContent = '選帝侯と管区';
      const list = document.createElement('ul');
      list.className = 'society-events';
      showRows(list, view.electors.map(row => [row.name, row.circle, row.active ? '投票可' : '投票停止'].join(' · ')));
      electoral.append(heading, list);
      parent.append(electoral);
      if (view.reforms.length) parent.append(line('施行済み　' + view.reforms.join('、')));
      if (view.defense && view.dissolved === null) parent.append(line(view.defense.name + '　招集期限 ' + realmDate.format(view.defense.until)));
      return;
    }
    for (const district of view.districts) parent.append(line(district.name + '　支配下人口 ' + realmCount.format(district.secured) +
      '／' + realmCount.format(district.population) + '　支持 ' + district.approval + (district.decision ? '　' + realmLocalPolicy[district.decision] : '')));
    parent.append(line('地方拠出による徴税係数 ×' + view.multiplier.toFixed(3)));
  }

  function render(view) {
    const signature = JSON.stringify(view);
    if (signature === revision) return;
    revision = signature;
    if (!Object.keys(view).length) {
      container.replaceChildren(line('この国には閲覧できる固有評議会がありません。'));
      return;
    }
    container.replaceChildren(...Object.entries(view).map(([key, section]) => {
      const card = document.createElement('section');
      const title = document.createElement('h3');
      title.textContent = section.heading;
      card.append(title);
      detailsFor(key, section, card);
      if (key === 'imperial' && section.emperor !== actor) return card;
      const actions = document.createElement('div');
      actions.className = 'realm-council-actions';
      for (const order of section.actions) {
        const district = section.districts?.find(row => row.id === order.district);
        const title = district ? district.name + ' · ' + order.name : order.name ?? order.action;
        const variants = key === 'imperial' && order.action === 'muster' && section.wars.length
          ? section.wars.map(war => ({ ...order, warId: war.id, label: title + ' · ' + war.name }))
          : key === 'imperial' && order.action === 'mediate'
            ? section.members.filter(row=>row.id!==actor).map(row=>({ ...order,target:row.id,label:title+' · '+row.name }))
            : [{ ...order, label: title }];
        for (const variant of variants) actions.append(button(variant.label, () => preview(key, variant)));
      }
      card.append(actions);
      return card;
    }));
  }

  function showQuote(response) {
    quote = response;
    const rows = [];
    for (const [name, chamber] of [['庶民院',response.commons],['貴族院',response.lords]]) {
      if (chamber) rows.push(name + '　賛成 ' + chamber.yes + '／必要 ' + chamber.required + '（全' + chamber.total + '議席）');
    }
    if (response.assent !== undefined) rows.push(response.assent ? '国王・摂政が裁可' : '国王・摂政の裁可なし');
    for (const college of response.colleges ?? []) rows.push(college.name + '　賛成 ' + college.yes + '／必要 ' + college.required);
    if (response.delegates) {
      rows.push(response.description,'賛成 '+response.yes+'／必要 '+response.required+'票（'+response.rule+'）');
      rows.push(...response.delegates.map(row=>row.name+'　'+(row.present ? '賛成 '+row.yes+'／'+row.seats+'票' : '欠席')));
      rows.push(...response.conditions.filter(row=>!row.met).map(row=>row.text));
    }
    if (response.score !== undefined) rows.push('地方等族の支持 ' + response.score + '／必要 ' + response.required);
    if (response.cost !== undefined) rows.push('事務費 ' + realmCount.format(response.cost) + 'リーヴル');
    showRows(conditionList, rows);
    result.textContent = response.error || response.name + 'を可決できる条件が揃っています。';
    sign.hidden = Boolean(response.error) || !maySign();
  }

  panel.addEventListener('toggle', () => { if (panel.open) read(); });
  sign.addEventListener('click', () => {
    if (!quote?.error && current && maySign() && window.confirm(quote.name + 'を確定しますか？')) {
      sign.hidden = true;
      send({ type: 'realm-council-order', requestId: --request, ...current });
    }
  });
  let lastDay;
  return {
    update(message) {
      if (message.type === 'governance-state' || message.type === 'governance-result') {
        const changed=message.view && (message.view.nation?.id!==governance.nation?.id || message.view.mode!==governance.mode);
        if (message.view) governance = message.view;
        updateAvailability();
        if (!maySign()) sign.hidden = true;
        if (changed && panel.open && !panel.hidden) { --request; resetQuote(); read(); }
      }
      if (message.type === 'realm-council-state') render(message.view);
      if (message.requestId === request && (message.type === 'realm-council-result' || message.type === 'governance-denied')) {
        if (message.preview) showQuote(message.result);
        else {
          if (message.view) render(message.view);
          resetQuote();
          result.textContent = message.result.error || message.result.title;
        }
      }
      if (panel.open && message.time) {
        const date = Math.floor(message.time.timestamp / 86400000);
        if (lastDay !== date) { lastDay = date; read(); }
      }
    },
  };
}
