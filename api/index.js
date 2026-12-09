// Vercel serverless entry: reuses the Express app from server/index.js.
// REST endpoints (auth, explore, messages, wallet, Daraja callback) run here;
// Socket.IO matchmaking needs a long-lived server (see README) — on Vercel
// the socket transport falls back to polling and may drop between instances.
import { app, flushDb } from '../server/index.js'

export default async (req, res) => {
  res.on('finish', () => { flushDb().catch(() => {}) })
  return app(req, res)
}
