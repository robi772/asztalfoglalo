'use strict';

const OPENING_TIME = '11:00';
const CLOSING_TIME = '22:00';
const RESERVATION_MINUTES = 120;
const TIME_STEP_MINUTES = 30;
const MAX_NAME_LENGTH = 80;
const TIME_ZONE = 'Europe/Budapest';

const DEFAULT_TABLES = Object.freeze([
  { id: 1, seats: 2 },
  { id: 2, seats: 2 },
  { id: 3, seats: 4 },
  { id: 4, seats: 4 },
  { id: 5, seats: 6 },
  { id: 6, seats: 8 },
]);

class ReservationError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ReservationError';
    this.status = status;
    this.code = code;
  }
}

function invalid(code, message) {
  return new ReservationError(422, code, message);
}

function toMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function toTime(totalMinutes) {
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function todayIn(timeZone, now) {
  // The sv-SE locale formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now);
}

function minutesNowIn(timeZone, now) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return toMinutes(time);
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateDate(date, today) {
  if (!isCalendarDate(date)) {
    throw invalid('INVALID_DATE', 'A dátum formátuma ÉÉÉÉ-HH-NN, és létező nap kell legyen.');
  }
  if (date < today) {
    throw invalid('DATE_IN_PAST', 'Múltbeli napra nem lehet foglalni.');
  }
}

function validateTime(time) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw invalid('INVALID_TIME', 'Az időpont formátuma ÓÓ:PP.');
  }
  const start = toMinutes(time);
  if (start % TIME_STEP_MINUTES !== 0) {
    throw invalid('INVALID_TIME', `Foglalni ${TIME_STEP_MINUTES} perces lépésekben lehet.`);
  }
  const latestStart = toMinutes(CLOSING_TIME) - RESERVATION_MINUTES;
  if (start < toMinutes(OPENING_TIME) || start > latestStart) {
    throw invalid(
      'OUTSIDE_OPENING_HOURS',
      `Foglalás ${OPENING_TIME} és ${toTime(latestStart)} közötti kezdéssel adható le.`,
    );
  }
}

function validateName(name) {
  if (typeof name !== 'string' || name.trim() === '') {
    throw invalid('INVALID_NAME', 'A név megadása kötelező.');
  }
  if (name.trim().length > MAX_NAME_LENGTH) {
    throw invalid('INVALID_NAME', `A név legfeljebb ${MAX_NAME_LENGTH} karakter lehet.`);
  }
}

function validatePartySize(partySize, largestTable) {
  if (!Number.isInteger(partySize) || partySize < 1) {
    throw invalid('INVALID_PARTY_SIZE', 'A létszám pozitív egész szám.');
  }
  if (partySize > largestTable) {
    throw invalid('PARTY_TOO_LARGE', `Legfeljebb ${largestTable} főre lehet foglalni.`);
  }
}

function createReservationBook({ tables = DEFAULT_TABLES, now = () => new Date() } = {}) {
  // Smallest tables first, so a small party never takes a large table needlessly.
  const sortedTables = [...tables].sort((a, b) => a.seats - b.seats || a.id - b.id);
  const largestTable = Math.max(...sortedTables.map((table) => table.seats));
  const reservations = new Map();
  let nextId = 1;

  function isTableFree(tableId, date, start, end) {
    for (const reservation of reservations.values()) {
      if (reservation.tableId !== tableId || reservation.date !== date) {
        continue;
      }
      const otherStart = toMinutes(reservation.time);
      const otherEnd = toMinutes(reservation.endTime);
      if (start < otherEnd && otherStart < end) {
        return false;
      }
    }
    return true;
  }

  function listTables() {
    return sortedTables.map((table) => ({ ...table }));
  }

  function listReservations(date) {
    if (date !== undefined && !isCalendarDate(date)) {
      throw invalid('INVALID_DATE', 'A dátum formátuma ÉÉÉÉ-HH-NN, és létező nap kell legyen.');
    }
    return [...reservations.values()]
      .filter((reservation) => date === undefined || reservation.date === date)
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.tableId - b.tableId,
      )
      .map((reservation) => ({ ...reservation }));
  }

  function create(input) {
    const { name, date, time, partySize } = input ?? {};
    const currentTime = now();
    const today = todayIn(TIME_ZONE, currentTime);
    validateName(name);
    validateDate(date, today);
    validateTime(time);
    validatePartySize(partySize, largestTable);

    const start = toMinutes(time);
    if (date === today && start <= minutesNowIn(TIME_ZONE, currentTime)) {
      throw invalid('TIME_IN_PAST', 'Ez az időpont ma már elmúlt.');
    }
    const end = start + RESERVATION_MINUTES;
    const table = sortedTables.find(
      (candidate) => candidate.seats >= partySize && isTableFree(candidate.id, date, start, end),
    );
    if (!table) {
      throw new ReservationError(
        409,
        'NO_TABLE_AVAILABLE',
        'Erre az időpontra nincs szabad asztal a megadott létszámhoz.',
      );
    }

    const reservation = {
      id: nextId,
      name: name.trim(),
      date,
      time,
      endTime: toTime(end),
      partySize,
      tableId: table.id,
    };
    nextId += 1;
    reservations.set(reservation.id, reservation);
    return { ...reservation };
  }

  function cancel(id) {
    const reservation = reservations.get(id);
    if (!reservation) {
      throw new ReservationError(404, 'NOT_FOUND', 'Nincs ilyen foglalás.');
    }
    reservations.delete(id);
    return { ...reservation };
  }

  return { listTables, listReservations, create, cancel };
}

module.exports = {
  createReservationBook,
  ReservationError,
  DEFAULT_TABLES,
  OPENING_TIME,
  CLOSING_TIME,
  RESERVATION_MINUTES,
  TIME_STEP_MINUTES,
};
