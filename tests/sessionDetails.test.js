import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const CLIENT = path.join(ROOT, 'src/client');

function read(rel) {
  return readFileSync(path.join(CLIENT, rel), 'utf8');
}

describe('040 session details modal — static checks', () => {
  test('session-details-modal.hbs carries the full modal structure and fields', () => {
    const tpl = read('templates/session-details-modal.hbs');
    expect(tpl).toContain('id="session-details-modal"');
    expect(tpl).toMatch(
      /class="modal-dialog modal-dialog-centered modal-dialog-scrollable modal-fullscreen-sm-down"/
    );
    expect(tpl).toContain('<h5 class="modal-title">Session details</h5>');
    expect(tpl).toContain('id="session-details-list"');
    expect(tpl).toContain('id="session-details-browser"');
    expect(tpl).toContain('{{this.browserLabel}}');
    expect(tpl).toContain('{{#if this.current}}');
    expect(tpl).toContain('id="session-details-current"');
    expect(tpl).toContain('This browser');
    expect(tpl).toContain('id="session-details-user-agent"');
    expect(tpl).toContain('class="app-details-code">{{this.userAgent}}');
    expect(tpl).toContain('id="session-details-created">{{this.createdAtDisplay}}');
    expect(tpl).toContain('id="session-details-last-seen">{{this.lastSeenAtDisplay}}');
    expect(tpl).toContain('{{#each extraRows}}');
    expect(tpl).toContain('class="app-details-row app-details-row--extra"');
    expect(tpl).toContain('<dt>{{this.label}}</dt>');
    expect(tpl).toContain('<dd>{{this.value}}</dd>');
    expect(tpl).toMatch(/id="session-details-close"[^>]*data-autofocus/);
  });

  test('settings.hbs session browser cell is a details button with friendly label and raw UA title', () => {
    const tpl = read('templates/settings.hbs');
    expect(tpl).toMatch(
      /<button type="button" class="app-session-details-trigger app-session-agent"\s+data-action="session-details" data-session-id="\{\{this\.id\}\}"\s+data-session-user-agent title="\{\{this\.userAgent\}\}"\s+aria-label="Session details: \{\{this\.browserLabel\}\}">\{\{this\.browserLabel\}\}<\/button>/
    );
    expect(tpl).not.toContain('<span class="app-session-agent"');
    expect(tpl).toContain('id="current-session-badge"');
  });

  test('settings.js imports and wires the session details modal', () => {
    const js = read('js/views/settings.js');
    expect(js).toContain("'hbs!templates/session-details-modal'");
    expect(js).toContain('sessionDetailsTpl');
    expect(js).toContain('function openSessionDetailsModal(target)');
    expect(js).toContain('sessionDetailsTpl,');
    expect(js).toContain('browserLabelUtil.browserLabel(target.userAgent || \'Unknown browser\')');
    expect(js).toContain("userAgent: target.userAgent || 'Unknown browser'");
    expect(js).toContain('createdAtDisplay: format.formatDateTime(target.createdAt)');
    expect(js).toContain('lastSeenAtDisplay: format.formatDateTime(target.lastSeenAt)');
    expect(js).toContain('extraRows: [], // future: push');
    expect(js).toContain("label: 'IP address'");
    expect(js).toContain('showModal(');
    expect(js).toContain('row.querySelector(\'[data-action="session-details"]\')');
    expect(js).toContain("modalEl.querySelector('#session-details-close')");
    expect(js).toContain("modalEl.querySelector('.btn-close')");
    expect(js).toContain('modal.hide()');
  });

  test('app.css styles the trigger and details list with tokens and phone stacking', () => {
    const css = read('css/app.css');
    const trigger = /\.app-session-details-trigger\s*\{([^}]*)\}/.exec(css);
    expect(trigger).toBeTruthy();
    expect(trigger[1]).toContain('appearance: none');
    expect(trigger[1]).toContain('background: none');
    expect(trigger[1]).toContain('border: 0');
    expect(trigger[1]).toContain('font: inherit');
    expect(trigger[1]).toContain('cursor: pointer');
    expect(trigger[1]).toContain('text-decoration-style: dotted');
    expect(trigger[1]).toContain('--buu-muted');
    expect(css).toMatch(
      /\.app-session-details-trigger:hover,\s*\.app-session-details-trigger:focus-visible\s*\{[^}]*--buu-accent-strong/
    );
    expect(css).toMatch(
      /\.app-session-details-trigger:focus-visible\s*\{[^}]*outline: 2px solid var\(--buu-accent\)/
    );
    const list = /\.app-details-list\s*\{([^}]*)\}/.exec(css);
    expect(list).toBeTruthy();
    expect(list[1]).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    const row = /\.app-details-row\s*\{([^}]*)\}/.exec(css);
    expect(row).toBeTruthy();
    expect(row[1]).toContain('display: grid');
    const code = /\.app-details-code\s*\{([^}]*)\}/.exec(css);
    expect(code).toBeTruthy();
    expect(code[1]).toContain('overflow-wrap: anywhere');
    expect(code[1]).toContain('--buu-surface-subtle');
    expect(code[1]).toContain('--buu-border');
    expect(code[1]).toContain('--buu-radius-field');
    expect(css).toMatch(
      /@media \(max-width: 575\.98px\)\s*\{\s*\.app-details-row\s*\{[^}]*grid-template-columns: 1fr;/
    );
    expect(css).toContain('#session-details-current');
  });

  test('confirm modals keep the raw user agent attribute', () => {
    expect(read('templates/session-revoke-modal.hbs')).toContain('data-session-user-agent>{{userAgent}}</span>');
    expect(read('templates/session-forget-modal.hbs')).toContain('data-session-user-agent>{{userAgent}}</span>');
  });
});
