'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { createReservationBook } = require('../src/reservations');

let server;
let baseUrl;

before(async () => {
  const book = createReservationBook({
    tables: [{ id: 1, seats: 2 }, { id: 2, seats: 4 }],
    now: () => new Date('2026-12-01T10:00:00Z'),
  });
  const app = createApp({ book, version: '1.2.3', commit: 'abc1234' });
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

function post(body, raw = false) {
  return fetch(`${baseUrl}/api/reservations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? body : JSON.stringify(body),
  });
}

const valid = { name: 'Teszt Elek', date: '2026-12-05', time: '18:00', partySize: 4 };

test('GET /health a verziót és a commitot is visszaadja', async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.version, '1.2.3');
  assert.equal(body.commit, 'abc1234');
  assert.equal(typeof body.uptimeSeconds, 'number');
});

test('GET /api/tables és /api/info', async () => {
  const tables = await (await fetch(`${baseUrl}/api/tables`)).json();
  assert.deepEqual(tables, [{ id: 1, seats: 2 }, { id: 2, seats: 4 }]);
  const info = await (await fetch(`${baseUrl}/api/info`)).json();
  assert.equal(info.openingTime, '11:00');
  assert.equal(info.version, '1.2.3');
  assert.equal(info.commit, 'abc1234');
  assert.equal(info.reservationMinutes, 120);
});

test('foglalás teljes életútja: létrehozás, listázás, ütközés, lemondás', async () => {
  const created = await post(valid);
  assert.equal(created.status, 201);
  const reservation = await created.json();
  assert.equal(reservation.tableId, 2);
  assert.equal(created.headers.get('location'), `/api/reservations/${reservation.id}`);

  const list = await (await fetch(`${baseUrl}/api/reservations?date=2026-12-05`)).json();
  assert.deepEqual(list.map((r) => r.id), [reservation.id]);

  const conflict = await post(valid);
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error.code, 'NO_TABLE_AVAILABLE');

  const url = `${baseUrl}/api/reservations/${reservation.id}`;
  assert.equal((await fetch(url, { method: 'DELETE' })).status, 204);
  assert.equal((await fetch(url, { method: 'DELETE' })).status, 404);
  assert.equal((await post(valid)).status, 201);
});

test('érvénytelen adat: 422 hibakóddal', async () => {
  const response = await post({ ...valid, partySize: 0 });
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.error.code, 'INVALID_PARTY_SIZE');
  assert.equal(typeof body.error.message, 'string');
});

test('hibás JSON: 400', async () => {
  const response = await post('{"name": ', true);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error.code, 'INVALID_BODY');
});

test('nem szám azonosító lemondása: 404', async () => {
  const response = await fetch(`${baseUrl}/api/reservations/abc`, { method: 'DELETE' });
  assert.equal(response.status, 404);
});

test('érvénytelen dátumszűrő: 422', async () => {
  const response = await fetch(`${baseUrl}/api/reservations?date=holnap`);
  assert.equal(response.status, 422);
});

test('ismeretlen útvonal: 404 JSON', async () => {
  const response = await fetch(`${baseUrl}/api/nincs-ilyen`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'NOT_FOUND');
});

test('a kezdőlap a webes felületet adja', async () => {
  const response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /Asztalfoglaló/);
});

test('nincs X-Powered-By fejléc', async () => {
  const response = await fetch(`${baseUrl}/health`);
  assert.equal(response.headers.get('x-powered-by'), null);
});
