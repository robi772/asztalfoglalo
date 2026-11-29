'use strict';

const path = require('node:path');
const express = require('express');
const {
  createReservationBook,
  ReservationError,
  OPENING_TIME,
  CLOSING_TIME,
  RESERVATION_MINUTES,
  TIME_STEP_MINUTES,
} = require('./reservations');

function createApp({
  book = createReservationBook(),
  version = process.env.APP_VERSION || 'dev',
  commit = process.env.GIT_COMMIT || 'local',
} = {}) {
  const app = express();
  const startedAt = Date.now();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));

  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      version,
      commit,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  // The web UI reads version and commit from here, not from /health: some
  // browser privacy filters block URLs ending in /health.
  app.get('/api/info', (req, res) => {
    res.json({
      version,
      commit,
      openingTime: OPENING_TIME,
      closingTime: CLOSING_TIME,
      reservationMinutes: RESERVATION_MINUTES,
      timeStepMinutes: TIME_STEP_MINUTES,
    });
  });

  app.get('/api/tables', (req, res) => {
    res.json(book.listTables());
  });

  app.get('/api/reservations', (req, res) => {
    res.json(book.listReservations(req.query.date));
  });

  app.post('/api/reservations', (req, res) => {
    const reservation = book.create(req.body);
    res.status(201).location(`/api/reservations/${reservation.id}`).json(reservation);
  });

  app.delete('/api/reservations/:id', (req, res) => {
    const id = /^\d+$/.test(req.params.id) ? Number(req.params.id) : NaN;
    book.cancel(id);
    res.status(204).end();
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Nincs ilyen végpont.' } });
  });

  // Express recognises an error handler by its four parameters.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ReservationError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
      res
        .status(err.status)
        .json({ error: { code: 'INVALID_BODY', message: 'A kérés törzse nem érvényes JSON.' } });
      return;
    }
    console.error(err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Váratlan hiba történt.' } });
  });

  return app;
}

module.exports = { createApp };
