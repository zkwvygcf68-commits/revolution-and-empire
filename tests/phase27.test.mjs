import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import audioManifest from '../assets/audio/manifest.json' with { type: 'json' };
import { AudioManager, audioDefaults, eligibleAudioTracks, sceneAudioTrack } from '../src/audio-manager.js';
import { campaignAudioScene, createCampaignAudioPresentation, provinceAudioAmbience } from '../src/audio-ui.js';
import { loadArtifact, openWorker } from './support/worker-harness.mjs';

class TestMedia extends EventTarget {
  preload = 'none';
  paused = true;
  currentTime = 0;
  src = '';
  setAttribute() {}
  removeAttribute() { this.src = ''; }
  load() {}
  pause() { this.paused = true; }
  async play() {
    if (this.src.includes('missing')) throw Object.assign(Error('404'), { name: 'NotSupportedError' });
    this.paused = false;
  }
}

function playerFixture() {
  let clock = 0;
  const timers = [];
  const requests = [];
  const decks = [];
  const gains = [];
  const sources = [];
  const preferences = new Map();
  const storage = { getItem: key => preferences.get(key), setItem: (key, value) => preferences.set(key, value) };
  const context = {
    currentTime: 0, destination: {}, state: 'suspended',
    async resume() { this.state = 'running'; },
    async suspend() { this.state = 'suspended'; },
    async decodeAudioData(input) { return input; },
    createGain() {
      const calls = [];
      const gain = {
        value: 0, cancelScheduledValues() {}, setValueAtTime(value) { this.value = value; },
        setTargetAtTime(value) { this.value = value; },
        linearRampToValueAtTime(value, time) { calls.push([value, time]); this.value = value; },
      };
      gains.push(calls);
      return { gain, connect() {}, disconnect() {} };
    },
    createMediaElementSource() { return { connect() {} }; },
    createBufferSource() {
      const source = { connect() {}, start() { sources.push(this); }, stop() { this.onended?.(); } };
      return source;
    },
  };
  const track = (id, year, scenes) => ({ id, file: id + '.mp3', year, scenes });
  const manifest = {
    tracks: [track('menu', 1780, ['menu', 'peace']), track('missing', 1770, ['growth']), track('war', 1785, ['war']),
      track('future', 1810, ['war'])],
    effects: ['press', 'victory', 'defeat', 'warning'].map(id => ({ id, file: 'effects/' + id + '.mp3' })),
    ambience: [{ id: 'wind', file: 'ambience/wind.mp3' }],
  };
  const manager = new AudioManager(manifest, { base: 'https://example.test/assets/audio/', storage, createContext: () => context,
    createMedia: () => { const deck = new TestMedia(); decks.push(deck); return deck; },
    fetchFile: async url => {
      requests.push(url);
      return { ok: true, arrayBuffer: () => new ArrayBuffer(1) };
    },
    now: () => clock, setTimer: fn => (timers.push(fn), timers.length - 1), clearTimer: index => { delete timers[index]; },
  });
  return { manager, decks, context, gains, timers, requests, sources, manifest, storage, setClock: now => { clock = now; } };
}
const settleAudio = () => new Promise(resolve => setImmediate(resolve));

test('sound stays unloaded until enabled and preserves independent volume, music and mute preferences', async () => {
  const { manager, decks, context, storage, manifest, requests } = playerFixture();
  manager.setAmbience('wind');
  manager.setSettings({ ambience: true, master: .48, effectsVolume: .25, musicVolume: .31, ambienceVolume: .16 });
  assert.equal(await manager.effect('press'), false);
  assert.equal(decks.length + requests.length, 0);
  manager.unlock();
  await settleAudio();
  assert.equal(context.state, 'running');
  assert.equal(manager.current.track.id, 'menu');
  assert.equal(manager.current.deck.element.paused, false);
  assert.equal(manager.masterGain.gain.value, .48);
  assert.equal(manager.channels.effects.gain.value, .25);
  assert.equal(manager.channels.ambience.gain.value, .16);
  assert.equal(requests.length, 1);
  manager.setSettings({ muted: true, favorites: ['war'], excluded: ['missing'] });
  const restored = new AudioManager(manifest, { storage });
  assert.deepEqual(restored.settings, manager.settings);
  assert.equal(restored.enabled, false);
  assert.equal(manager.masterGain.gain.value, 0);
  assert.equal(manager.current.deck.element.paused, true);
  manager.togglePause();
  assert.equal(manager.settings.muted, true);
});

test('actual playback time, transition stability and a real-time crossfade govern dynamic music', async () => {
  const { manager, timers, gains, setClock } = playerFixture();
  manager.unlock();
  await settleAudio();
  const menu = manager.current.deck.element;
  manager.setScene('war', 1789, 2400);
  menu.currentTime = 38;
  setClock(50_000);
  manager.considerScene();
  assert.equal(manager.current.track.id, 'menu');
  manager.setScene('court');
  manager.setScene('war');
  setClock(55_000);
  menu.currentTime = 60;
  manager.considerScene();
  assert.equal(manager.current.track.id, 'menu');
  setClock(59_000);
  manager.considerScene();
  await settleAudio();
  assert.equal(manager.current.track.id, 'war');
  assert.equal(menu.paused, false);
  assert.ok(gains.some(events => events.some(([value, t]) => value === 0 && t === 2.6)));
  timers.find(Boolean)();
  assert.equal(menu.paused, true);
  manager.togglePause();
  assert.equal(manager.current.deck.element.paused, true);
  manager.togglePause();
  await settleAudio();
  assert.equal(manager.current.deck.element.paused, false);
});

test('missing MP3 is skipped, old dates exclude upcoming tracks and previous returns to the played track', async () => {
  const { manager, manifest } = playerFixture();
  manager.setScene('growth');
  manager.unlock();
  await settleAudio();
  assert.equal(manager.failed.has('missing'), true);
  assert.equal(manager.current.track.id, 'menu');
  assert.equal(manager.available().some(row => row.id === 'future'), false);
  manager.setSettings({ era: false, shuffle: true, favorites: ['future'], excluded: ['missing'] });
  assert.equal(sceneAudioTrack(manifest.tracks, { scene: 'war', current: 'war', settings: manager.settings, random: () => .99 }).id, 'future');
  await manager.select('future');
  assert.equal(manager.current.track.id, 'future');
  await manager.advance({ reverse: true });
  assert.equal(manager.current.track.id, 'menu');
  await manager.select('future');
  manager.setSettings({ era: true });
  await settleAudio();
  assert.notEqual(manager.current.track.id, 'future');
  assert.equal(eligibleAudioTracks(manifest.tracks, { settings: audioDefaults, failed: new Set(), year: 1789 }).length, 3);
});

test('high-speed effects are rate limited; backgrounds pause or continue per preference and ambient remains one loop', async () => {
  const { manager, context, sources, requests, setClock } = playerFixture();
  manager.unlock();
  manager.setAmbience('wind');
  manager.setSettings({ ambience: true });
  await settleAudio();
  assert.equal(sources.filter(source => source.loop).length, 1);
  manager.setScene('war', 1789, 2400);
  assert.equal(await manager.effect('victory', true), true);
  assert.equal(await manager.effect('warning'), false);
  setClock(400);
  assert.equal(await manager.effect('defeat', true), false);
  setClock(800);
  assert.equal(await manager.effect('defeat', true), true);
  manager.setHidden(true);
  assert.equal(context.state, 'suspended');
  assert.equal(manager.current.deck.element.paused, true);
  manager.setHidden(false);
  await settleAudio();
  assert.equal(manager.current.deck.element.paused, false);
  assert.equal(requests.filter(url => url.endsWith('wind.mp3')).length, 1);
  manager.setSettings({ background: false });
  manager.setHidden(true);
  assert.equal(manager.current.deck.element.paused, false);
});

test('musical scenes and ambience derive from the campaign, region and zoom', () => {
  for (const [state, scene] of [
    [{ menu: true, wars: 2 }, 'menu'], [{}, 'peace'], [{ growth: true }, 'growth'], [{ court: true }, 'court'],
    [{ tension: true }, 'tension'], [{ wars: 1 }, 'war'], [{ wars: 3 }, 'major-war'], [{ unrest: 80 }, 'revolution'],
    [{ civilWar: true, wars: 3 }, 'civil-war'], [{ crisis: true }, 'crisis'], [{ victory: 'victory' }, 'victory'],
    [{ ended: true, outcome: 'annexed' }, 'defeat'], [{ ended: true }, 'end'],
  ]) {
    assert.equal(campaignAudioScene(state), scene);
    assert.ok(audioManifest.tracks.some(track => track.scenes.includes(scene)));
  }
  const province = { terrain: '沿岸', port: true };
  assert.equal(provinceAudioAmbience({ province, zoom: 1 }), 'wind');
  assert.equal(provinceAudioAmbience({ province, zoom: 2 }), 'waves');
  assert.equal(provinceAudioAmbience({ province, zoom: 4 }), 'harbor');
  assert.equal(provinceAudioAmbience({ province, zoom: 4, combat: true }), 'distant');
  assert.equal(provinceAudioAmbience({ province: { terrain: '湿地' }, zoom: 3, month: 11 }), 'rain');
});

test('battle presentation respects national perspective, avoids replays and handles taking over from observation', () => {
  const effects = [];
  const manager = {
    effect: id => effects.push(id), setScene() {}, setAmbience() {}, considerScene() {},
  };
  const presenter = createCampaignAudioPresentation(manager, () => ({}));
  const view = (mode, id) => ({ mode, actor: 'fr', nation: { id } });
  const at = Date.UTC(1792, 3, 20);
  const ready = { type: 'ready', definitions: { scenario: { playerCountryId: 'fr' } }, governance: view('direct', 'fr'),
    time: { timestamp: at, speed: 1 }, battles: [{ id: 7, startedAt: at - 100, endedAt: at, winner: 'enemy' }] };
  presenter.update(ready);
  assert.deepEqual(effects, []);
  const battle = { id: 8, countries: ['fr', 'at'], startedAt: at, winner: 'enemy' };
  presenter.update({ type: 'tick', battles: [battle] });
  presenter.update({ type: 'tick', battles: [{ ...battle, endedAt: at + 1 }] });
  presenter.update({ type: 'tick', battles: [{ ...battle, endedAt: at + 1 }] });
  assert.deepEqual(effects, ['battle-start', 'defeat']);
  presenter.update({ type: 'governance-state', view: view('spectator', 'gb') });
  presenter.update({ type: 'tick', battles: [{ id: 9, countries: ['fr', 'ru'], startedAt: at + 2 }] });
  presenter.update({ type: 'tick', worldRelations: { events: [
    { kind: 'battle', countries: ['gb', 'es'], timestamp: at + 4, detail: '損失 20人。 勝者 gb' },
  ] } });
  presenter.update({ type: 'governance-result', view: view('direct', 'fr') });
  presenter.update({ type: 'tick', battles: [{ id: 10, countries: ['fr', 'es'], endedAt: at + 5, winner: 'player' }] });
  assert.deepEqual(effects, ['battle-start', 'defeat', 'victory', 'victory']);
});

test('the addition of audio in Phase 27 kept the Phase 26 Worker byte-identical', {
  skip: !process.env.PHASE26_ARTIFACT || !process.env.PHASE27_ARTIFACT,
}, async () => {
  const baseline = await loadArtifact(process.env.PHASE26_ARTIFACT);
  const withAudio = await loadArtifact(process.env.PHASE27_ARTIFACT);
  assert.equal(withAudio.workerSha256, baseline.workerSha256);
});

test('audio presentation and settings leave current Worker messages and save state identical for the same seed', async () => {
  const artifact = await loadArtifact();
  const launch = { mode: 'grand-fr', atlas: 'expanded', seed: 1790, control: 'spectator', observe: 'gb' };
  const quiet = await openWorker(artifact, launch);
  const audible = await openWorker(artifact, launch);
  const { manager } = playerFixture();
  const presentation = createCampaignAudioPresentation(manager, () => ({ menu: false }));
  presentation.update(audible.ready);
  manager.unlock();
  for (const worker of [quiet, audible]) {
    worker.command({ type: 'set-speed', speed: 240 });
    worker.command({ type: 'toggle-pause' });
  }
  for (let i = 0; i < 4; i++) {
    const quietTick = quiet.tick();
    const audioTick = audible.tick();
    manager.setSettings({ muted: i % 2 === 0, shuffle: Boolean(i % 2), ambience: true });
    presentation.update(audioTick);
    presentation.refresh();
    assert.deepEqual(audioTick, quietTick);
  }
  assert.deepEqual(audible.snapshot(), quiet.snapshot());
  assert.equal(audible.snapshot().version, 29);
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(index, /data:audio\//);
});
