import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { buildBootstrapPayload } from './lib/helpers';
import { attachDbAndAuth } from './middleware/auth';
import { authRoutes } from './routes/auth';
import { customerRoutes } from './routes/customer';
import { merchantRoutes } from './routes/merchant';
import { shopRoutes } from './routes/shops';
import type { AppEnv } from './types/env';

const app = new Hono<AppEnv>();

function isOriginAllowed(origin: string, allowedEnv: string): boolean {
  if (
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return true;
  }

  const allowedList = allowedEnv
    .split(',')
    .map((entry) => entry.trim().replace(/\/$/, ''))
    .filter(Boolean);

  if (allowedList.includes(origin)) {
    return true;
  }

  if (origin.startsWith('https://') && origin.endsWith('.vercel.app')) {
    return true;
  }

  return false;
}

app.use('/api/*', async (c, next) => {
  const allowedOrigin = c.env.ALLOWED_ORIGIN || 'http://localhost:5173';
  const fallbackOrigin =
    allowedOrigin
      .split(',')
      .map((entry) => entry.trim())
      .find(Boolean) || 'http://localhost:5173';

  const middleware = cors({
    origin: (origin) => {
      if (!origin) return fallbackOrigin;
      if (isOriginAllowed(origin, allowedOrigin)) {
        return origin;
      }
      return fallbackOrigin;
    },
    credentials: true,
    allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
  });
  return middleware(c, next);
});

app.use('/api/*', attachDbAndAuth);

app.get('/api/health', (c) => {
  return c.json({ ok: true, service: 'stamphy-api', runtime: 'cloudflare-workers' });
});

app.get('/api/bootstrap', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

app.route('/api/auth', authRoutes);
app.route('/api/shops', shopRoutes);
app.route('/api', customerRoutes);
app.route('/api', merchantRoutes);

app.onError((err, c) => {
  console.error('Unhandled Worker error:', err);
  return c.json({ ok: false, error: 'Internal server error.' }, 500);
});

export default app;
