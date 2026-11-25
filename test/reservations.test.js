'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createReservationBook, ReservationError } = require('../src/reservations');

const TODAY = '2026-12-01';
const fixedNow = () => new Date(`${TODAY}T10:00:00Z`);

function newBook(tables) {
  return createReservationBook({ tables, now: fixedNow });
}

function booking(overrides = {}) {
  return { name: 'Kovács Anna', date: '2026-12-05', time: '18:00', partySize: 2, ...overrides };
}

function assertRejects(fn, status, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof ReservationError, `ReservationError helyett: ${error}`);
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    return true;
  });
}

test('a legkisebb megfelelő asztalt osztja ki', () => {
  const book = newBook();
  assert.equal(book.create(booking({ partySize: 2 })).tableId, 1);
  assert.equal(book.create(booking({ partySize: 3 })).tableId, 3);
  assert.equal(book.create(booking({ partySize: 7 })).tableId, 6);
});

test('a foglalás két órára szól, a nevet levágja', () => {
  const reservation = newBook().create(booking({ name: '  Nagy Béla  ', time: '18:30' }));
  assert.equal(reservation.endTime, '20:30');
  assert.equal(reservation.name, 'Nagy Béla');
  assert.equal(reservation.id, 1);
});

test('átfedő foglalás másik asztalt kap', () => {
  const book = newBook();
  const first = book.create(booking());
  const second = book.create(booking({ time: '19:00' }));
  assert.notEqual(first.tableId, second.tableId);
});

test('ha a kis asztalok foglaltak, nagyobb asztalt ad', () => {
  const book = newBook([{ id: 1, seats: 2 }, { id: 2, seats: 4 }]);
  book.create(booking());
  assert.equal(book.create(booking()).tableId, 2);
});

test('nincs szabad asztal: 409', () => {
  const book = newBook([{ id: 1, seats: 2 }]);
  book.create(booking({ time: '18:00' }));
  assertRejects(() => book.create(booking({ time: '19:30' })), 409, 'NO_TABLE_AVAILABLE');
  assertRejects(() => book.create(booking({ time: '16:30' })), 409, 'NO_TABLE_AVAILABLE');
});

test('pontosan egymás utáni foglalás ugyanarra az asztalra megengedett', () => {
  const book = newBook([{ id: 1, seats: 2 }]);
  book.create(booking({ time: '16:00' }));
  assert.equal(book.create(booking({ time: '18:00' })).tableId, 1);
  assert.equal(book.create(booking({ time: '14:00' })).tableId, 1);
});

test('másik napon ugyanaz az asztal szabad', () => {
  const book = newBook([{ id: 1, seats: 2 }]);
  book.create(booking({ date: '2026-12-05' }));
  assert.equal(book.create(booking({ date: '2026-12-06' })).tableId, 1);
});

test('nyitvatartás határai', () => {
  const book = newBook();
  assert.equal(book.create(booking({ time: '11:00' })).time, '11:00');
  assert.equal(book.create(booking({ time: '20:00' })).endTime, '22:00');
  assertRejects(() => book.create(booking({ time: '10:30' })), 422, 'OUTSIDE_OPENING_HOURS');
  assertRejects(() => book.create(booking({ time: '20:30' })), 422, 'OUTSIDE_OPENING_HOURS');
});

test('érvénytelen időpont', () => {
  const book = newBook();
  for (const time of ['18:15', '25:00', '18', '6:00', '', null, 1800]) {
    assertRejects(() => book.create(booking({ time })), 422, 'INVALID_TIME');
  }
});

test('dátum ellenőrzése', () => {
  const book = newBook();
  assert.equal(book.create(booking({ date: TODAY })).date, TODAY);
  assertRejects(() => book.create(booking({ date: '2026-11-30' })), 422, 'DATE_IN_PAST');
  for (const date of ['2026-02-30', '2026-13-01', '2026.12.05', '05/12/2026', '', undefined]) {
    assertRejects(() => book.create(booking({ date })), 422, 'INVALID_DATE');
  }
});

test('mai napra csak jövőbeli időpont foglalható', () => {
  // fixedNow is 10:00 UTC, which is 11:00 in Budapest in December.
  const book = newBook();
  assertRejects(() => book.create(booking({ date: TODAY, time: '11:00' })), 422, 'TIME_IN_PAST');
  assert.equal(book.create(booking({ date: TODAY, time: '11:30' })).time, '11:30');
  assert.equal(book.create(booking({ date: '2026-12-02', time: '11:00' })).time, '11:00');
});

test('a "ma" budapesti idő szerint értendő', () => {
  // 23:30 UTC on 1 December is already 2 December in Budapest.
  const book = createReservationBook({ now: () => new Date('2026-12-01T23:30:00Z') });
  assertRejects(() => book.create(booking({ date: '2026-12-01' })), 422, 'DATE_IN_PAST');
  assert.equal(book.create(booking({ date: '2026-12-02' })).date, '2026-12-02');
});

test('létszám ellenőrzése', () => {
  const book = newBook();
  for (const partySize of [0, -1, 2.5, '2', null, undefined]) {
    assertRejects(() => book.create(booking({ partySize })), 422, 'INVALID_PARTY_SIZE');
  }
  assertRejects(() => book.create(booking({ partySize: 9 })), 422, 'PARTY_TOO_LARGE');
  assert.equal(book.create(booking({ partySize: 8 })).tableId, 6);
});

test('név ellenőrzése', () => {
  const book = newBook();
  for (const name of ['', '   ', undefined, 42, 'x'.repeat(81)]) {
    assertRejects(() => book.create(booking({ name })), 422, 'INVALID_NAME');
  }
  assert.equal(book.create(booking({ name: 'x'.repeat(80) })).name.length, 80);
});

test('hiányzó kéréstörzs', () => {
  assertRejects(() => newBook().create(undefined), 422, 'INVALID_NAME');
});

test('lemondás felszabadítja az asztalt', () => {
  const book = newBook([{ id: 1, seats: 2 }]);
  const reservation = book.create(booking());
  assertRejects(() => book.create(booking()), 409, 'NO_TABLE_AVAILABLE');
  assert.equal(book.cancel(reservation.id).id, reservation.id);
  assert.equal(book.create(booking()).tableId, 1);
});

test('ismeretlen foglalás lemondása: 404', () => {
  const book = newBook();
  assertRejects(() => book.cancel(99), 404, 'NOT_FOUND');
  assertRejects(() => book.cancel(NaN), 404, 'NOT_FOUND');
});

test('listázás nap szerint szűr és idő szerint rendez', () => {
  const book = newBook();
  book.create(booking({ time: '19:00', name: 'B' }));
  book.create(booking({ time: '12:00', name: 'A' }));
  book.create(booking({ date: '2026-12-06', name: 'C' }));
  assert.deepEqual(book.listReservations('2026-12-05').map((r) => r.name), ['A', 'B']);
  assert.equal(book.listReservations().length, 3);
  assertRejects(() => book.listReservations('tegnap'), 422, 'INVALID_DATE');
});

test('a visszaadott objektum módosítása nem hat a tárolt adatra', () => {
  const book = newBook();
  const reservation = book.create(booking());
  reservation.tableId = 99;
  book.listTables()[0].seats = 99;
  assert.equal(book.listReservations()[0].tableId, 1);
  assert.equal(book.listTables()[0].seats, 2);
});
