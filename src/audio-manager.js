export const audioDefaults = Object.freeze({
  master: .70, musicVolume: .35, effectsVolume: .50, ambienceVolume: .20, music: true,
  effects: true, ambience: false, muted: false, dynamic: true, era: true, shuffle: false,
  background: true, favorites: [], excluded: [],
});
const audioStorageKey = 'revolution-and-empire:audio:v1';
const volumeKeys = ['master', 'musicVolume', 'effectsVolume', 'ambienceVolume'];
const toggleKeys = ['music', 'effects', 'ambience', 'muted', 'dynamic', 'era', 'shuffle', 'background'];
const minimumTrackTime = 40_000;
const stableSceneTime = 8_000;
const switchCooldown = 18_000;
const crossfadeSeconds = 2.6;

function normalizeAudioSettings(input, ids) {
  const settings = { ...audioDefaults };
  for (const key of volumeKeys) if (Number.isFinite(input?.[key])) settings[key] = Math.min(1, Math.max(0, input[key]));
  for (const key of toggleKeys) if (typeof input?.[key] === 'boolean') settings[key] = input[key];
  for (const key of ['favorites', 'excluded']) if (Array.isArray(input?.[key])) settings[key] = [...new Set(input[key].filter(id => ids.has(id)))];
  return settings;
}

export function eligibleAudioTracks(tracks, { settings, year, failed }) {
  return tracks.filter(track => !failed.has(track.id) && !settings.excluded.includes(track.id) &&
    (!settings.era || track.year <= year));
}

export function sceneAudioTrack(tracks, { scene, current, settings, random = Math.random, reverse = false, preferScene = true }) {
  const matches = preferScene && settings.dynamic ? tracks.filter(track => track.scenes.includes(scene)) : [];
  const pool = matches.length ? matches : tracks;
  if (!pool.length) return null;
  const position = pool.findIndex(track => track.id === current);
  if (!settings.shuffle || reverse) {
    if (position === -1) return reverse ? pool.at(-1) : pool[0];
    return pool[(position + pool.length + (reverse ? -1 : 1)) % pool.length];
  }
  const others = pool.filter(track => track.id !== current);
  const bag = others.length ? others : pool;
  const favorites = bag.filter(track => settings.favorites.includes(track.id));
  const weighted = [...bag, ...favorites];
  return weighted[Math.floor(random() * weighted.length)];
}

function smoothAudioGain(parameter, value, context, seconds = .055) {
  const now = context.currentTime;
  parameter.cancelScheduledValues(now);
  parameter.setTargetAtTime(value, now, seconds);
}

export class AudioManager {
  constructor(manifest, { base, storage, now = () => performance.now(), createMedia = () => new Audio(),
    createContext = () => {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      return Context ? new Context() : null;
    }, fetchFile = url => fetch(url), random = Math.random, setTimer = (fn, delay) => setTimeout(fn, delay),
    clearTimer = timer => clearTimeout(timer), onChange = () => {} } = {}) {
    Object.assign(this, { manifest, base, storage, now, createMedia, createContext, fetchFile, random, setTimer, clearTimer, onChange });
    this.tracks = new Map(manifest.tracks.map(track => [track.id, track]));
    this.effects = new Map(manifest.effects.map(clip => [clip.id, clip]));
    this.ambience = new Map(manifest.ambience.map(clip => [clip.id, clip]));
    this.buffers = new Map();
    this.recentAmbience = [];
    this.activeEffects = new Map();
    this.lastEffects = new Map();
    this.failed = new Set();
    this.history = [];
    this.settings = this.readSettings();
    this.scene = 'menu';
    this.year = 1789;
    this.sceneSince = this.now();
    this.lastSwitch = -Infinity;
    this.lastEffect = -Infinity;
    this.lastEffectCritical = false;
    this.activeEffectsCount = 0;
    this.sequence = 0;
    this.ambientRevision = 0;
    this.enabled = false;
    this.hidden = false;
    this.userPaused = false;
    this.status = '';
    this.speed = 1;
  }

  readSettings() {
    try { return normalizeAudioSettings(JSON.parse(this.storage?.getItem(audioStorageKey) ?? 'null'), this.tracks); }
    catch { return normalizeAudioSettings(null, this.tracks); }
  }

  setSettings(changes) {
    const before = this.settings;
    this.settings = normalizeAudioSettings({ ...before, ...changes }, this.tracks);
    try { this.storage?.setItem(audioStorageKey, JSON.stringify(this.settings)); }
    catch { /* Sound remains available when browser storage is restricted. */ }
    this.applyVolume();
    if (!this.settings.music || this.settings.muted) this.pauseMusic();
    else if (this.enabled) {
      if (this.current && !this.available().some(track => track.id === this.current.track.id)) void this.advance();
      else if (!before.music || before.muted) this.resumeMusic();
      else if (!this.current && (before.era !== this.settings.era || before.excluded.join() !== this.settings.excluded.join())) this.resumeMusic();
    }
    if (this.enabled && before.background !== this.settings.background && this.hidden) this.applyVisibility();
    if (before.ambience !== this.settings.ambience || before.muted !== this.settings.muted) this.updateAmbience();
    if (this.status === '完全ミュート中' && !this.settings.muted) this.status = '';
    this.emit();
  }

  emit() { this.onChange(this); }
  available() { return eligibleAudioTracks(this.manifest.tracks, this); }
  foreground() { return !this.hidden || !this.settings.background; }
  musicAllowed() { return this.enabled && this.settings.music && !this.settings.muted && !this.userPaused && this.foreground(); }
  source(file) { return new URL(file, this.base).href; }

  initialize() {
    if (this.decks) return;
    try {
      this.context = this.createContext();
      if (this.context) {
        this.masterGain = this.context.createGain();
        this.masterGain.connect(this.context.destination);
        this.channels = {};
        for (const name of ['music', 'effects', 'ambience']) {
          const gain = this.context.createGain();
          gain.connect(this.masterGain);
          this.channels[name] = gain;
        }
      }
    } catch { this.context = null; }
    this.decks = [0, 1].map(() => {
      const element = this.createMedia();
      element.preload = 'none';
      element.setAttribute('playsinline', '');
      const deck = { element, mix: 0 };
      if (this.context) {
        try {
          deck.gain = this.context.createGain();
          deck.gain.gain.value = 0;
          this.context.createMediaElementSource(element).connect(deck.gain);
          deck.gain.connect(this.channels.music);
        } catch { deck.gain = null; }
      }
      element.addEventListener('ended', () => {
        if (this.current?.deck === deck && this.musicAllowed()) void this.advance();
      });
      element.addEventListener('error', () => {
        if (this.current?.deck !== deck || this.loading) return;
        this.failed.add(this.current.track.id);
        if (this.musicAllowed()) void this.advance();
      });
      return deck;
    });
    this.applyVolume();
  }

  unlock() {
    try { this.initialize(); }
    catch {
      this.status = 'この端末で音声を初期化できませんでした。';
      this.emit();
      return;
    }
    this.enabled = true;
    this.userPaused = false;
    this.recover();
    this.resumeMusic();
    this.updateAmbience();
    this.emit();
  }

  recover() {
    if (!this.enabled || !this.foreground() || !this.context || this.context.state === 'running') return;
    this.context.resume().catch(() => {});
  }

  applyVolume() {
    const settings = this.settings;
    if (this.context) {
      smoothAudioGain(this.masterGain.gain, settings.muted ? 0 : settings.master, this.context);
      for (const key of ['music', 'effects', 'ambience']) {
        smoothAudioGain(this.channels[key].gain, settings[key] ? settings[key + 'Volume'] : 0, this.context);
      }
    }
    for (const deck of this.decks ?? []) if (!deck.gain) {
      try { deck.element.volume = settings.muted || !settings.music ? 0 : settings.master * settings.musicVolume * deck.mix; }
      catch { /* Some mobile engines expose a fixed media volume. */ }
      // Some mobile browsers expose a fixed media volume. Mute remains supported.
      deck.element.muted = settings.muted || !settings.music || deck.mix === 0 || !settings.master || !settings.musicVolume;
    }
  }

  deckLevel(deck, level, seconds = 0) {
    deck.mix = level;
    if (!deck.gain) { this.applyVolume(); return; }
    const parameter = deck.gain.gain;
    const now = this.context.currentTime;
    if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(now);
    else {
      const current = parameter.value;
      parameter.cancelScheduledValues(now);
      parameter.setValueAtTime(current, now);
    }
    if (seconds) parameter.linearRampToValueAtTime(level, now + seconds);
    else parameter.setValueAtTime(level, now);
  }

  release(deck) {
    deck.element.pause();
    deck.element.removeAttribute('src');
    deck.element.load();
    this.deckLevel(deck, 0);
  }

  nextTrack(options) {
    return sceneAudioTrack(this.available(), { scene: this.scene, current: this.current?.track.id,
      settings: this.settings, random: this.random, ...options });
  }

  async advance({ preferScene = true, reverse = false } = {}) {
    if (!this.musicAllowed()) return;
    const available = this.available();
    const history = reverse ? this.history.findLast(id => available.some(track => track.id === id)) : null;
    const track = history ? this.tracks.get(history) : this.nextTrack({ preferScene, reverse });
    if (!track) {
      this.pauseMusic();
      this.status = this.failed.size ? '読み込める対象曲がありません。' : '設定と年代に合う曲がありません。';
      this.emit();
      return;
    }
    if (history) this.history.splice(this.history.lastIndexOf(history));
    await this.startTrack(track, !reverse);
  }

  select(id) {
    const track = this.available().find(choice => choice.id === id);
    if (!track || this.settings.muted) return;
    try { this.initialize(); }
    catch {
      this.status = 'この端末で音声を初期化できませんでした。';
      this.emit();
      return;
    }
    this.enabled = true;
    this.userPaused = false;
    if (!this.settings.music) this.setSettings({ music: true });
    this.recover();
    this.updateAmbience();
    return this.startTrack(track);
  }

  async startTrack(track, record = true, activatedDeck = null) {
    if (!this.musicAllowed()) return;
    const last = this.current;
    if (last?.track.id === track.id && !this.loading) {
      if (last.deck.element.ended) last.deck.element.currentTime = 0;
      this.resumeMusic();
      return;
    }
    const id = ++this.sequence;
    const deck = activatedDeck ?? this.decks.find(item => item !== last?.deck);
    this.loading = true;
    this.status = '読み込み中…';
    this.clearTimer(this.fadeTimer);
    this.release(deck);
    // Use a low, nonzero level on the first deck to keep mobile autoplay gesture checks consistent.
    this.deckLevel(deck, last && deck.gain ? 0 : 1);
    deck.element.src = this.source(track.file);
    deck.element.preload = 'auto';
    this.emit();
    try {
      await deck.element.play();
    } catch (error) {
      if (id !== this.sequence) return;
      this.loading = false;
      this.release(deck);
      if (error?.name === 'NotAllowedError' && last && !activatedDeck) {
        // A browser may license playback per media element after the first gesture.
        if (record) this.remember(last.track.id);
        this.current = null;
        await this.startTrack(track, false, last.deck);
        return;
      }
      if (error?.name === 'NotAllowedError' || error?.name === 'AbortError') {
        this.status = '再生ボタンを押して音声を再開できます。';
        this.emit();
      } else {
        this.failed.add(track.id);
        void this.advance();
      }
      return;
    }
    if (id !== this.sequence) return;
    this.loading = false;
    this.current = { track, deck };
    this.status = '';
    this.lastSwitch = this.now();
    if (last) {
      if (record) this.remember(last.track.id);
      const duration = deck.gain && last.deck.gain && !last.deck.element.paused ? crossfadeSeconds : 0;
      this.deckLevel(deck, 1, duration);
      this.deckLevel(last.deck, 0, duration);
      if (duration) this.fadeTimer = this.setTimer(() => this.release(last.deck), (duration + .08) * 1000);
      else this.release(last.deck);
    }
    if (!this.musicAllowed()) this.pauseMusic();
    this.emit();
  }

  remember(id) {
    this.history.push(id);
    if (this.history.length > 40) this.history.shift();
  }

  pauseMusic() {
    if (!this.decks) return;
    this.sequence++;
    this.loading = false;
    this.clearTimer(this.fadeTimer);
    for (const deck of this.decks) {
      if (deck === this.current?.deck) {
        deck.element.pause();
        this.deckLevel(deck, 1);
      } else this.release(deck);
    }
    if (this.status === '読み込み中…') this.status = '';
  }

  togglePause() {
    if (this.current && !this.current.deck.element.paused || this.loading) {
      this.userPaused = true;
      this.pauseMusic();
      this.emit();
    } else {
      if (this.settings.muted) {
        this.status = '完全ミュート中';
        this.emit();
        return;
      }
      if (this.enabled && !this.settings.music) this.setSettings({ music: true });
      this.unlock();
    }
  }

  resumeMusic() {
    if (!this.musicAllowed() || this.loading) return;
    if (!this.current || !this.available().some(track => track.id === this.current.track.id)) { void this.advance(); return; }
    const { element } = this.current.deck;
    const current = this.current;
    if (!element.paused) return;
    if (element.ended) { void this.advance(); return; }
    element.play().then(() => { this.status = ''; this.emit(); }, error => {
      if (!this.musicAllowed() || this.current !== current) return;
      if (error?.name !== 'NotAllowedError' && error?.name !== 'AbortError') {
        this.failed.add(current.track.id);
        void this.advance();
      } else {
        this.status = '再生ボタンを押して音声を再開できます。';
        this.emit();
      }
    });
  }

  setScene(scene, year = this.year, speed = this.speed) {
    const changedYear = this.year !== year;
    this.year = year;
    this.speed = speed;
    if (scene !== this.scene) {
      this.scene = scene;
      this.sceneSince = this.now();
    }
    // Restoring an earlier date can immediately make a loaded track ineligible.
    if (changedYear && this.current && !this.available().some(track => track.id === this.current.track.id)) {
      this.pauseMusic();
      this.resumeMusic();
    }
    if (changedYear) this.emit();
  }

  considerScene() {
    if (!this.musicAllowed() || !this.settings.dynamic || !this.current || this.loading || this.current.deck.element.paused) return;
    const now = this.now();
    const track = this.current.track;
    if (track.scenes.includes(this.scene) || now - this.sceneSince < stableSceneTime ||
      now - this.lastSwitch < switchCooldown || this.current.deck.element.currentTime * 1000 < minimumTrackTime) return;
    if (this.available().some(row => row.scenes.includes(this.scene))) void this.advance();
  }

  buffer(clip) {
    if (this.ambience.has(clip.id)) {
      this.recentAmbience = [...this.recentAmbience.filter(id => id !== clip.id), clip.id];
      if (this.recentAmbience.length > 3) this.buffers.delete(this.recentAmbience.shift());
    }
    if (!this.buffers.has(clip.id)) this.buffers.set(clip.id, this.fetchFile(this.source(clip.file)).then(response => {
      if (!response.ok) throw Error('Audio unavailable');
      return response.arrayBuffer();
    }).then(data => this.context.decodeAudioData(data)).catch(() => null));
    return this.buffers.get(clip.id);
  }

  async effect(id, critical = false) {
    if (!this.enabled || !this.foreground() || !this.settings.effects || this.settings.muted || !this.context) return false;
    const clip = this.effects.get(id);
    const now = this.now();
    const delay = this.speed >= 24 ? critical ? 650 : 1450 : critical ? 110 : 200;
    const throttled = (this.speed >= 24 || !critical || this.lastEffectCritical) && now - this.lastEffect < delay;
    if (!clip || this.activeEffectsCount >= 3 || this.activeEffects.has(id) ||
      throttled || now - (this.lastEffects.get(id) ?? -Infinity) < delay * 2) return false;
    this.lastEffect = now;
    this.lastEffectCritical = critical;
    this.lastEffects.set(id, now);
    this.activeEffects.set(id, null);
    this.activeEffectsCount++;
    const buffer = await this.buffer(clip);
    if (!buffer || !this.foreground() || !this.settings.effects || this.settings.muted) {
      this.finishEffect(id);
      return false;
    }
    try {
      const source = this.context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.channels.effects);
      source.onended = () => this.finishEffect(id);
      this.activeEffects.set(id, source);
      source.start();
      return true;
    } catch {
      this.finishEffect(id);
      return false;
    }
  }

  finishEffect(id) {
    if (this.activeEffects.delete(id)) this.activeEffectsCount--;
  }

  setAmbience(id) {
    if (this.ambientId === id) return;
    this.ambientId = id;
    this.updateAmbience();
  }

  async updateAmbience() {
    const revision = ++this.ambientRevision;
    const previous = this.ambientSound;
    const enabled = this.enabled && this.foreground() && this.settings.ambience && !this.settings.muted && this.context;
    const clip = enabled ? this.ambience.get(this.ambientId) : null;
    if (previous?.id === clip?.id) return;
    if (previous) {
      smoothAudioGain(previous.mix.gain, 0, this.context, .24);
      previous.source.stop(this.context.currentTime + 1.2);
      this.ambientSound = null;
    }
    if (!clip) return;
    const buffer = await this.buffer(clip);
    if (!buffer || revision !== this.ambientRevision) return;
    try {
      const mix = this.context.createGain();
      mix.gain.value = 0;
      mix.connect(this.channels.ambience);
      const source = this.context.createBufferSource();
      source.loop = true;
      source.buffer = buffer;
      source.connect(mix);
      source.onended = () => mix.disconnect();
      source.start();
      this.ambientSound = { id: clip.id, source, mix };
      smoothAudioGain(mix.gain, 1, this.context, .29);
    } catch { /* Audio asset failures are local to the sound layer. */ }
  }

  setHidden(hidden) {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    this.applyVisibility();
  }

  applyVisibility() {
    if (!this.enabled) return;
    if (!this.foreground()) {
      this.pauseMusic();
      for (const source of this.activeEffects.values()) if (source) source.stop();
      this.updateAmbience();
      this.context?.suspend().catch(() => {});
    } else {
      this.recover();
      this.resumeMusic();
      this.updateAmbience();
    }
    this.emit();
  }
}
