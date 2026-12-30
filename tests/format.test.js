import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const CLIENT = path.join(ROOT, 'src/client');
const loader = createAmdLoader({
  jsDir: path.join(CLIENT, 'js'),
  templatesDir: path.join(CLIENT, 'templates'),
  handlebars: null,
});
const format = loader.load('util/format');
const money = loader.load('util/money');
const idle = loader.load('util/idle');
const theme = loader.load('util/theme');

describe('017 deterministic currency formatting', () => {
  test('formatMinor renders CAD/USD/AUD/EUR/GBP/JPY and falls back to CAD', () => {
    expect(format.formatMinor(123456, 'CAD')).toBe('$1,234.56');
    expect(format.formatMinor(123456, 'USD')).toBe('$1,234.56');
    expect(format.formatMinor(123456, 'AUD')).toBe('$1,234.56');
    expect(format.formatMinor(123456, 'EUR')).toBe('€1,234.56');
    expect(format.formatMinor(123456, 'GBP')).toBe('£1,234.56');
    expect(format.formatMinor(1234, 'JPY')).toBe('¥1,234');
    expect(format.formatMinor(-123456, 'CAD')).toBe('\u2212$1,234.56');
    expect(format.formatMinor(-1234, 'JPY')).toBe('\u2212¥1,234');
    expect(format.formatMinor(0, 'CAD')).toBe('$0.00');
    expect(format.formatMinor(123456)).toBe('$1,234.56');
    expect(format.formatMinor(123456, 'ZZZ')).toBe('$1,234.56');
  });

  test('formatSignedMinor prefixes + only for positive values', () => {
    expect(money.formatSignedMinor(123456, 'CAD')).toBe('+$1,234.56');
    expect(money.formatSignedMinor(0, 'CAD')).toBe('$0.00');
    expect(money.formatSignedMinor(-123456, 'CAD')).toBe('\u2212$1,234.56');
  });

  test('parseAmountInput and minorToInput respect currency decimals without floats', () => {
    expect(money.parseAmountInput('42.10', 'CAD')).toEqual({ minor: 4210 });
    expect(money.parseAmountInput('-42', 'CAD')).toEqual({ minor: -4200 });
    expect(money.parseAmountInput('42.123', 'CAD').error).toBe('Enter an amount like -42.10');
    expect(money.parseAmountInput('42', 'JPY')).toEqual({ minor: 42 });
    expect(money.parseAmountInput('42.5', 'JPY').error).toBe('Enter a whole yen amount like -42');
    expect(money.parseAmountInput('42.00', 'JPY').error).toBe('Enter a whole yen amount like -42');
    expect(money.minorToInput(4210, 'CAD')).toBe('42.10');
    expect(money.minorToInput(42, 'JPY')).toBe('42');
    expect(money.minorToInput(-5, 'CAD')).toBe('-0.05');
  });

  test('047 formatCount and formatStorageBytes format quota values', () => {
    expect(format.formatCount(0)).toBe('0');
    expect(format.formatCount(1234567)).toBe('1,234,567');
    expect(format.formatCount(250000)).toBe('250,000');
    expect(format.formatCount(1234.9)).toBe('1,234');
    expect(format.formatCount(NaN)).toBe('0');
    expect(format.formatCount(Infinity)).toBe('0');

    expect(format.formatStorageBytes(0)).toBe('0 B');
    expect(format.formatStorageBytes(1023)).toBe('1023 B');
    expect(format.formatStorageBytes(1024)).toBe('1 KB');
    expect(format.formatStorageBytes(1536)).toBe('1.5 KB');
    expect(format.formatStorageBytes(1048576)).toBe('1 MB');
    expect(format.formatStorageBytes(1572864)).toBe('1.5 MB');
    expect(format.formatStorageBytes(268435456)).toBe('256 MB');
    expect(format.formatStorageBytes(33554432)).toBe('32 MB');
    expect(format.formatStorageBytes(1024 ** 4)).toBe('1 TB');
    expect(format.formatStorageBytes(-5)).toBe('0 B');
    expect(format.formatStorageBytes(Infinity)).toBe('0 B');
    expect(format.formatStorageBytes(NaN)).toBe('0 B');
  });
});

describe('017 idle pure math', () => {
  test('computeIdleState phases and remaining time', () => {
    const timeoutMinutes = 30;
    const minute = 60000;
    expect(
      idle.computeIdleState({ lastActivityAt: 0, now: 28 * minute, timeoutMinutes, warningMs: 60000 })
    ).toEqual({ phase: 'active', remainingMs: 2 * minute });
    expect(
      idle.computeIdleState({ lastActivityAt: 0, now: 29 * minute, timeoutMinutes, warningMs: 60000 })
    ).toEqual({ phase: 'warning', remainingMs: 60000 });
    expect(
      idle.computeIdleState({ lastActivityAt: 0, now: 29 * minute + 30000, timeoutMinutes, warningMs: 60000 })
    ).toEqual({ phase: 'warning', remainingMs: 30000 });
    expect(
      idle.computeIdleState({ lastActivityAt: 0, now: 30 * minute, timeoutMinutes, warningMs: 60000 })
    ).toEqual({ phase: 'expired', remainingMs: 0 });
    expect(
      idle.computeIdleState({ lastActivityAt: 0, now: 365 * 24 * 60 * minute, timeoutMinutes: null, warningMs: 60000 })
    ).toEqual({ phase: 'active', remainingMs: Infinity });
  });

  test('exposes the documented storage keys and timeout options', () => {
    expect(idle.IDLE_WARNING_MS).toBe(60000);
    expect(idle.ACTIVITY_HEARTBEAT_INTERVAL_MS).toBe(10000);
    expect(idle.IDLE_TIMEOUT_OPTIONS).toEqual([2, 5, 15, 30, 60, 240, 480]);
    expect(idle.DEFAULT_IDLE_TIMEOUT_MINUTES).toBe(30);
    expect(idle.IDLE_ACTIVITY_STORAGE_KEY).toBe('buujai.activity.v1');
    expect(idle.IDLE_LOGOUT_STORAGE_KEY).toBe('buujai.idleLogout.v1');
    expect(idle.isValidTimeout(null)).toBe(true);
    expect(idle.isValidTimeout(2)).toBe(true);
    expect(idle.isValidTimeout(5)).toBe(true);
    expect(idle.isValidTimeout(3)).toBe(false);
    expect(idle.isValidTimeout(45)).toBe(false);
  });
});

describe('017 theme module & CSS tokens', () => {
  test('theme storage key and CSS dark token block', () => {
    expect(theme.THEME_STORAGE_KEY).toBe('buujai.theme.v1');
    const css = fs.readFileSync(path.join(CLIENT, 'css/app.css'), 'utf8');
    expect(css).toMatch(/:root\s*\{[\s\S]*--buu-bg:\s*#f4f5f7/);
    const dark = /\[data-bs-theme="dark"\]\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(dark).toBeTruthy();
    const block = dark[1];
    expect(block).toMatch(/--buu-bg:\s*#121418/);
    expect(block).toMatch(/--buu-surface:\s*#1b1e24/);
    expect(block).toMatch(/--buu-ink:\s*#f2f4f7/);
    expect(block).toMatch(/--buu-on-accent:\s*#16181d/);
    expect(block).toMatch(/--bs-body-bg:\s*var\(--buu-bg\)/);
    expect(block).toMatch(/--bs-body-color:\s*var\(--buu-ink\)/);
    expect(block).toMatch(/color-scheme:\s*dark/);
  });
});
