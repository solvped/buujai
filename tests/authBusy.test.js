import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const CLIENT = path.join(ROOT, 'src/client');
const loader = createAmdLoader({
  jsDir: path.join(CLIENT, 'js'),
  templatesDir: path.join(CLIENT, 'templates'),
  handlebars: null,
});
const authBusy = loader.load('util/auth-busy');

const FLAG_BY_ACTION = {
  password: 'passwordBusy',
  passkey: 'passkeyBusy',
  recovery: 'recoveryBusy',
  setup: 'setupBusy',
  unlock: 'unlockBusy',
  create: 'createBusy',
};

describe('045 auth busy state helpers', () => {
  test('each action starts only its own flag and clears on success/cancel/rejection', () => {
    for (const action of authBusy.ACTIONS) {
      const busy = authBusy.create();
      expect(busy.start(action)).toBe(true);
      expect(busy.isBusy()).toBe(true);
      expect(busy.current()).toBe(action);
      expect(busy.is(action)).toBe(true);
      const flags = busy.flags();
      for (const [key, value] of Object.entries(flags)) {
        expect(value).toBe(key === FLAG_BY_ACTION[action]);
      }

      // Overlapping actions are ignored while one is active.
      const other = action === 'password' ? 'passkey' : 'password';
      expect(busy.start(other)).toBe(false);
      expect(busy.current()).toBe(action);
      expect(busy.flags()[FLAG_BY_ACTION[action]]).toBe(true);
      expect(busy.flags()[FLAG_BY_ACTION[other]]).toBe(false);

      // Success / cancel / rejection all clear every flag.
      busy.clear();
      expect(busy.isBusy()).toBe(false);
      expect(busy.current()).toBeNull();
      expect(busy.is(action)).toBe(false);
      expect(busy.flags()).toEqual({
        passwordBusy: false,
        passkeyBusy: false,
        recoveryBusy: false,
        setupBusy: false,
        unlockBusy: false,
        createBusy: false,
      });

      // The same action can start again after clearing.
      expect(busy.start(action)).toBe(true);
      busy.clear();
    }
  });

  test('unknown actions and clearing an idle state are safe', () => {
    const busy = authBusy.create();
    expect(busy.start('unknown')).toBe(false);
    expect(busy.isBusy()).toBe(false);
    busy.clear();
    expect(busy.flags().passwordBusy).toBe(false);
    expect(authBusy.ACTIONS).toEqual([
      'password',
      'passkey',
      'recovery',
      'setup',
      'unlock',
      'create',
    ]);
  });

  test('promise success, rejection and cancellation each clear only their action', async () => {
    async function runAction(action, outcome) {
      const busy = authBusy.create();
      expect(busy.start(action)).toBe(true);
      try {
        await new Promise((resolve, reject) => {
          if (outcome === 'reject') reject(new Error('failed'));
          else resolve();
        });
      } catch {
        /* rejection is handled by the view */
      } finally {
        busy.clear();
      }
      expect(busy.isBusy()).toBe(false);
      expect(busy.flags()).toEqual({
        passwordBusy: false,
        passkeyBusy: false,
        recoveryBusy: false,
        setupBusy: false,
        unlockBusy: false,
        createBusy: false,
      });
    }

    for (const action of authBusy.ACTIONS) {
      await runAction(action, 'success');
      await runAction(action, 'reject');
      await runAction(action, 'cancel');
    }
  });
});
