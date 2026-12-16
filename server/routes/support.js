'use strict';
const express = require('express');
const db = require('../db');
const auth = require('../lib/auth');
const { clean, rateLimit, ApiError } = require('../lib/util');

const router = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const CATEGORIES = ['general', 'account', 'verification', 'deposit', 'withdrawal', 'trading', 'technical', 'complaint'];

function decorateTicket(t) {
  const last = db.get('SELECT body, author_type, created_at FROM support_messages WHERE ticket_id = ? ORDER BY id DESC LIMIT 1', [t.id]);
  return { ...t, lastMessage: last || null, messageCount: db.get('SELECT COUNT(*) AS c FROM support_messages WHERE ticket_id = ?', [t.id]).c };
}

router.get('/tickets', auth.requireAuth, h(async (req, res) => {
  const tickets = db.all('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC LIMIT 100', [req.user.id]).map(decorateTicket);
  res.json({ tickets, categories: CATEGORIES });
}));

router.post('/tickets', auth.requireAuth, h(async (req, res) => {
  if (!rateLimit(`ticket:${req.user.id}`, 8, 60 * 60 * 1000)) throw new ApiError(429, 'Too many support requests. Please wait before opening another.');
  const b = req.body || {};
  const subject = clean(b.subject, 160);
  const category = CATEGORIES.includes(b.category) ? b.category : 'general';
  const body = clean(b.message, 4000);
  if (subject.length < 4) throw new ApiError(400, 'Enter a descriptive subject (at least 4 characters).');
  if (body.length < 10) throw new ApiError(400, 'Describe your issue in at least 10 characters.');
  const ticket = db.tx(() => {
    const r = db.run('INSERT INTO support_tickets (user_id, subject, category, priority, status) VALUES (?, ?, ?, ?, ?)',
      [req.user.id, subject, category, b.priority === 'high' ? 'high' : 'normal', 'open']);
    db.run('INSERT INTO support_messages (ticket_id, author_type, author_id, body) VALUES (?, ?, ?, ?)', [r.lastInsertRowid, 'user', req.user.id, body]);
    return db.get('SELECT * FROM support_tickets WHERE id = ?', [r.lastInsertRowid]);
  });
  auth.audit(req.user.id, 'support.ticket_created', req, { ticketId: ticket.id });
  auth.sendEmail(req.user.email, `TRADE RAKA support — ${ticket.subject}`, `We received your support request #${ticket.id}. Our team will reply here and by email.`);
  res.status(201).json({ ticket });
}));

router.get('/tickets/:id', auth.requireAuth, h(async (req, res) => {
  const t = db.get('SELECT * FROM support_tickets WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  if (!t) throw new ApiError(404, 'Ticket not found.');
  const messages = db.all('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY id', [t.id]);
  res.json({ ticket: t, messages });
}));

router.post('/tickets/:id/messages', auth.requireAuth, h(async (req, res) => {
  const t = db.get('SELECT * FROM support_tickets WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  if (!t) throw new ApiError(404, 'Ticket not found.');
  if (t.status === 'closed') throw new ApiError(400, 'This ticket is closed. Open a new ticket if you need further help.');
  const body = clean((req.body || {}).body, 4000);
  if (body.length < 2) throw new ApiError(400, 'Enter a message.');
  db.run('INSERT INTO support_messages (ticket_id, author_type, author_id, body) VALUES (?, ?, ?, ?)', [t.id, 'user', req.user.id, body]);
  db.run("UPDATE support_tickets SET status = 'open', updated_at = ? WHERE id = ?", [db.nowIso(), t.id]);
  res.status(201).json({ ok: true });
}));

router.post('/tickets/:id/close', auth.requireAuth, h(async (req, res) => {
  const t = db.get('SELECT * FROM support_tickets WHERE id = ? AND user_id = ?', [Number(req.params.id), req.user.id]);
  if (!t) throw new ApiError(404, 'Ticket not found.');
  db.run("UPDATE support_tickets SET status = 'closed', updated_at = ? WHERE id = ?", [db.nowIso(), t.id]);
  res.json({ ok: true });
}));

module.exports = router;
