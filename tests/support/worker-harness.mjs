import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createContext, Script } from 'node:vm';

export const HOUR_MS = 3_600_000;
export const defaultArtifact = new URL('../../index.html', import.meta.url);
export const sha256 = value => createHash('sha256').update(value).digest('hex');

export function extractWorker(html) {
  const match = /^const workerCode = ("(?:[^"\\\r\n]|\\.)*");\r?$/gm;
  const assignments = [...html.matchAll(match)];
  assert.equal(assignments.length, 1, 'Expected exactly one embedded worker string');
  return JSON.parse(assignments[0][1]);
}

export async function loadArtifact(path = defaultArtifact) {
  const html = await readFile(path, 'utf8');
  const source = extractWorker(html);
  return { htmlSha256: sha256(html), workerSha256: sha256(source), source };
}

/**
 * Executes the deployed Worker entry point with a manual timer queue and a
 * structured-clone message boundary. No UI or replacement simulation loop.
 * Only run trusted project artifacts: Node's vm is not a security sandbox.
 */
export async function openWorker(artifact, { mode, save, seed, control, observe, atlas = 'classic', realtime = false } = {}) {
  const messages = new Map();
  const timers = new Map();
  let nextTimer = 0;
  let clock = 0;
  const self = {
    postMessage(message) {
      messages.set(message.type, structuredClone(message));
    },
  };
  const context = createContext({
    self,
    performance: { now: () => { clock += 8; return clock; } },
    setTimeout(callback, delay) {
      const handle = ++nextTimer;
      timers.set(handle, { callback, delay });
      return handle;
    },
    clearTimeout(handle) {
      timers.delete(handle);
    },
  });
  new Script(artifact.source, { filename: 'deployed-worker.js' }).runInContext(context);

  function send(command) {
    self.onmessage({ data: structuredClone(command) });
    const error = messages.get('error');
    if (error) throw new Error(error.message);
  }

  send({ type: 'start-campaign', mode, save, seed, control, observe, atlas, realtime });
  await new Promise(resolve => setImmediate(resolve));
  const ready = messages.get('ready');
  if (!ready) throw new Error(messages.get('error')?.message ?? 'Worker did not finish initialization');
  const inspect = expression => structuredClone(new Script(expression, { filename: 'audit-probe.js' }).runInContext(context));
  let time = ready.time;
  let nextRequest = 0;

  function runTimer() {
    assert.equal(timers.size, 1, 'An unpaused Worker must have exactly one scheduled tick');
    const [[handle, pending]] = timers;
    timers.delete(handle);
    messages.delete('tick');
    pending.callback();
    const tick = messages.get('tick');
    if (tick) time = tick.time;
    return tick;
  }

  return {
    ready,
    inspect,
    get time() { return time; },
    get pendingTimers() { return timers.size; },
    message: type => messages.get(type),
    command(command, responseType) {
      messages.delete('time');
      if (responseType) messages.delete(responseType);
      const requestId = ++nextRequest;
      send({ ...command, requestId });
      const result = messages.get(responseType);
      time = result?.time ?? messages.get('time')?.time ?? time;
      if (responseType) assert.ok(result, 'Missing worker reply: ' + responseType);
      return result;
    },
    runTimer,
    tick() {
      const previous = time.timestamp;
      const tick = runTimer();
      assert.ok(tick, 'Scheduled callback did not emit a tick');
      assert.ok(tick.time.timestamp > previous, 'Worker clock did not advance');
      assert.equal(timers.size, Number(!time.paused && !time.ended));
      return tick;
    },
    snapshot() {
      send({ type: 'save-campaign' });
      return messages.get('campaign-save').save;
    },
  };
}
