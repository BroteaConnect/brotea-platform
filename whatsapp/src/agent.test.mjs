import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemPrompt, callerLine } from './agent.js';

const base = { projectName: 'Inmobiliaria', locale: 'es' };
const manager = { ...base, contactName: 'Ana', role: 'manager', userId: null };
const agent = { ...base, contactName: 'Luis', role: 'agent', userId: 'abcdefghijklmno' };

test('an agent with a linked user is announced as that user, a manager is not', () => {
  const a = systemPrompt(agent);
  assert.match(a, /an agent of the agency, linked to CRM user abcdefghijklmno/);
  assert.match(a, /"my leads" means the leads assigned to them/);
  const m = systemPrompt(manager);
  assert.match(m, /Ana, the manager of the agency/);
  assert.doesNotMatch(m, /CRM user/);
});

test('an agent without a linked user is told the bot cannot act for them', () => {
  const line = callerLine({ contactName: 'Luis', role: 'agent', userId: null });
  assert.match(line, /no CRM user linked yet/);
  assert.doesNotMatch(line, /linked to CRM user/);
});

test('everything that varies per contact sits after a prefix shared by the project', () => {
  const a = systemPrompt(agent); const m = systemPrompt(manager);
  const cut = 'Who you are talking to:';
  assert.equal(a.slice(0, a.indexOf(cut)), m.slice(0, m.indexOf(cut)));
  assert.ok(a.indexOf(cut) > a.indexOf('How to behave:'));
  assert.doesNotMatch(a.slice(0, a.indexOf(cut)), /Luis|abcdefghijklmno/);
});

test('the prompt speaks the contact locale and falls back to Spanish', () => {
  assert.match(systemPrompt({ ...manager, locale: 'en' }), /Answer in English/);
  assert.match(systemPrompt({ ...manager, locale: 'xx' }), /Answer in Spanish/);
});
