import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeClients, normalizePhone, normalizeEmail} from '../src/merge.mjs';
import {fetchAll} from '../src/fetch.mjs';

const crm = (id, phone, email, amount = 200, extra = {}) => ({id, name: id, phone, email, amount, updated_at: '2026-10-01T10:00:00Z', status: 'active', ...extra});
const erp = (code, phones, emails, balance = 200, extra = {}) => ({code, full_name: code, contacts: {phones, emails}, balance, changed: '2026-10-02T10:00:00Z', ...extra});

test('normalizes Russian phone variants and email; rejects invalid contacts', () => {
  for (const value of ['8 (999) 123-45-67', '+7 999 1234567', '9991234567']) assert.equal(normalizePhone(value), '+79991234567');
  for (const value of ['', 'abc', '123', '+18005551234']) assert.equal(normalizePhone(value), null);
  assert.equal(normalizeEmail(' BOB@Site.RU '), 'bob@site.ru');
  assert.equal(normalizeEmail('bad email'), null);
});

test('merges a transitive cross-source chain; latest name; exact decimal sum', () => {
  const {result} = mergeClients([
    crm('a', '+79160000001', 'a@x.ru', 100.1),
    crm('b', '+79160000002', 'b@x.ru', 100.2, {name: 'Latest', updated_at: '2026-10-05T00:00:00Z'})
  ], [erp('c', ['+79160000001', '+79160000002'], [], 0.3)]);
  assert.deepEqual(result.clients, [{name: 'Latest', phones: ['+79160000001', '+79160000002'], emails: ['a@x.ru', 'b@x.ru'], amount: 200.6, sources: ['crm', 'erp']}]);
  assert.equal(result.stats.duplicates_merged, 2);
});

test('drops spam before graph construction, even when it could join valid clients', () => {
  const {result} = mergeClients([
    crm('a', '+79160000001', 'a@x.ru'),
    crm('b', '+79160000002', 'b@x.ru'),
    crm('spam', '+79160000001', 'b@x.ru', 100, {status: 'spam'}),
    crm('invalid', '123', '')
  ], [erp('invalid', ['abc'], [])]);
  assert.deepEqual(result.stats, {crm_fetched: 4, erp_fetched: 1, records_dropped: 3, duplicates_merged: 0, unique_clients: 2});
});

test('shared phone and email do not join different clients or appear in output', () => {
  const {result, sharedContacts} = mergeClients([
    crm('a', '+74951234567', 'a@corp.ru'),
    crm('b', '+74951234567', 'b@corp.ru'),
    crm('c', '+74951234567', 'c@corp.ru'),
    crm('d', '+79160000001', 'info@corp.ru'),
    crm('e', '+79160000002', 'info@corp.ru'),
    crm('f', '+79160000003', 'info@corp.ru')
  ], []);
  assert.deepEqual(sharedContacts.sort(), ['+74951234567', 'info@corp.ru']);
  assert.equal(result.clients.length, 6);
  assert.equal(JSON.stringify(result).includes('+74951234567'), false);
  assert.equal(JSON.stringify(result).includes('info@corp.ru'), false);
});

test('three occurrences are not sufficient: contacts must link three different clients', () => {
  const {result, sharedContacts} = mergeClients([
    crm('a', '+79160000001', 'a@x.ru'), crm('b', '+79160000001', 'a@x.ru'), crm('c', '', 'a@x.ru')
  ], []);
  assert.deepEqual(sharedContacts, []);
  assert.equal(result.clients.length, 1);
  assert.equal(result.stats.duplicates_merged, 2);
});

test('repeated runs and input reordering produce identical output', () => {
  const rows = [crm('a', '+79160000001', 'a@x.ru'), crm('b', '+79160000001', 'b@x.ru'), crm('c', '', 'c@x.ru')];
  assert.deepEqual(mergeClients(rows, []), mergeClients([...rows].reverse(), []));
  assert.deepEqual(mergeClients(rows, []), mergeClients(rows, []));
});

test('filters final totals below 200 after merging; keeps 200; preserves pre-filter stats', () => {
  const {result} = mergeClients([
    crm('a', '+79160000001', 'a@x.ru', 120),
    crm('b', '+79160000002', 'b@x.ru', 199.99),
    crm('c', '+79160000003', 'c@x.ru', 200),
    crm('d', '+79160000004', 'd@x.ru', -1),
    crm('e', '+79160000005', 'e@x.ru', 80)
  ], [
    erp('aa', ['+79160000001'], [], 90),
    erp('ee', ['+79160000005'], [], 90)
  ]);
  assert.deepEqual(result.clients.map(x => x.amount).sort((a, b) => a - b), [200, 210]);
  assert.deepEqual(result.stats, {crm_fetched: 5, erp_fetched: 2, records_dropped: 0, duplicates_merged: 2, unique_clients: 2});
});

test('fetches all total_pages with token header and checks counts', async () => {
  const calls = [];
  const fetchMock = async (url, options) => {
    calls.push([url, options.headers]);
    const page = Number(new URL(url).searchParams.get('page'));
    return Response.json({page, total_pages: 3, total: 3, items: [{id: 'L' + page}]});
  };
  const result = await fetchAll('crm', 'test-secret', fetchMock);
  assert.equal(result.length, 3);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([url, headers]) => headers['X-Auth-Token'] === 'test-secret' && !url.includes('test-secret')));
});

test('fails instead of publishing partial, duplicate or unauthorized data', async () => {
  await assert.rejects(fetchAll('crm', 'x', async () => new Response('', {status: 401})), /HTTP 401/);
  await assert.rejects(fetchAll('crm', 'x', async () => Response.json({page: 1, total_pages: 1, total: 2, items: [{id: 'a'}]})), /incomplete/);
  await assert.rejects(fetchAll('crm', 'x', async () => Response.json({page: 1, total_pages: 1, total: 2, items: [{id: 'a'}, {id: 'a'}]})), /repeated/);
});
