import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, 'Ui16 Video Trigger.js'), 'utf8');

function makeHarness(initialMask = 0) {
  const states = new Map();
  const writes = [];
  let mask = initialMask;
  const cache = new Map();
  const ws = { put: (key, value) => cache.set(key, value), get: key => cache.get(key) ?? null };
  let player = {
    isPlaying: () => true,
    getMediaName: () => '#demo.mp4',
    getMedia: () => '/media/#demo.mp4',
    getDuration: () => 100000,
    getCurrentTime: () => 1000,
  };
  for (const bus of [1, 2, 3]) {
    for (const channel of [1, 2, 5, 6, 7, 8, 9, 10, 11, 12]) {
      states.set(bus + '-' + channel, false);
    }
  }
  const soundcraft = {
    conn: () => ({
      aux: bus => ({
        input: channel => {
          const key = bus + '-' + channel;
          return {
            isMute: () => states.get(key),
            mute: () => { states.set(key, true); writes.push('mute:' + key); },
            unmute: () => { states.set(key, false); writes.push('unmute:' + key); },
          };
        },
      }),
    }),
    saveStateFromMessage: () => {},
    getSettings: (_id, key) => key === 'SETD^mgmask' ? ws.get(key) : null,
    request: (_id, command) => {
      const match = /^SETD\^mgmask\^(\d+)$/.exec(command);
      if (!match) throw new Error('unexpected command ' + command);
      mask = Number(match[1]);
      soundcraft.saveStateFromMessage(ws, command);
      writes.push('mask:' + mask);
    },
  };
  const logs = [];
  const h = {
    log: (...args) => logs.push(args),
    getReceiverInfo: () => ({ type: 'soundcraft' }),
    getPlayer: () => player,
  };
  const context = {
    h,
    jsc: { soundcraft },
    Date,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    isFinite,
    parseInt,
    console,
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'Ui16 Video Trigger.js' });
  context.startup({ id: 'test-instance', settings: { digital_mixer_id: 'ui16' } });
  soundcraft.saveStateFromMessage(ws, 'SETD^mgmask^' + initialMask);
  return {
    context, states, writes, logs,
    get mask() { return mask; },
    set player(value) { player = value; },
  };
}

{
  const h = makeHarness(0b100100);
  h.states.set('1-1', true); // já estava mutado antes do vídeo
  h.states.set('3-12', true);
  h.context.ui16VT_onDisplaying({ name: '#demo.mp4' });
  assert.equal(h.mask, 0b100101, 'Mute Group 01 deve ser ativado sem alterar outros bits');
  assert.equal(h.context.ui16VT_session.muted, true);
  assert.equal(h.writes.filter(x => x.startsWith('mute:')).length, 28);
  assert.equal(h.states.get('1-1'), true);
  assert.equal(h.states.get('3-12'), true);

  // Se um alvo que o módulo mutou for desmutado manualmente, o loop o reconcilia.
  h.states.set('1-2', false);
  h.context.ui16VT_loop();
  assert.equal(h.states.get('1-2'), true, 'o módulo deve reaplicar o mute durante o vídeo');

  // 8 segundos restantes: libera os canais e apenas o bit do grupo 01.
  h.player = {
    isPlaying: () => true,
    getMediaName: () => '#demo.mp4',
    getMedia: () => '/media/#demo.mp4',
    getDuration: () => 100000,
    getCurrentTime: () => 92000,
  };
  h.context.ui16VT_loop();
  assert.equal(h.context.ui16VT_session.muted, false);
  assert.equal(h.mask, 0b100100, 'os demais Mute Groups devem permanecer como estavam');
  assert.equal(h.states.get('1-1'), true, 'mute preexistente deve ser preservado');
  assert.equal(h.states.get('3-12'), true, 'mute preexistente deve ser preservado');
  assert.equal(h.states.get('1-2'), false, 'mute aplicado pelo módulo deve ser devolvido');
}

{
  const h = makeHarness();
  h.context.ui16VT_onDisplaying({ name: 'sem-marcador.mp4' });
  assert.equal(h.context.ui16VT_session, null);
  assert.equal(h.writes.length, 0, 'vídeos sem # não podem alterar a mesa');
}

{
  const h = makeHarness();
  h.context.ui16VT_onDisplaying({ name: '#interrompido.mp4' });
  assert.equal(h.context.ui16VT_session.muted, true);
  h.context.ui16VT_onClosing({ name: '#interrompido.mp4' });
  assert.equal(h.context.ui16VT_session, null);
  assert.equal(h.mask, 0);
  assert.equal([...h.states.values()].some(Boolean), false, 'closing deve devolver os mutes do módulo');
}


{
  const h = makeHarness(0b1); // Mute Group 01 já estava ativo antes do vídeo.
  h.context.ui16VT_onDisplaying({ name: '#grupo-ja-mutado.mp4' });
  assert.equal(h.mask, 0b1);
  h.context.ui16VT_onClosing({ name: '#grupo-ja-mutado.mp4' });
  assert.equal(h.mask, 0b1, 'o grupo que já estava mutado deve continuar mutado');
}

{
  const h = makeHarness();
  h.player = {
    isPlaying: () => true,
    getMediaName: () => '#curto.mp4',
    getMedia: () => '/media/#curto.mp4',
    getDuration: () => 5000,
    getCurrentTime: () => 0,
  };
  h.context.ui16VT_onDisplaying({ name: '#curto.mp4' });
  assert.equal(h.context.ui16VT_session.muted, false, 'vídeo de até 8 segundos não deve sofrer mute breve');
  assert.equal(h.writes.length, 0);
}

console.log('Ui16 Video Trigger: testes simulados aprovados.');
