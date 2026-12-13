import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { MiddlewareHandler } from 'hono';
import * as schema from '../db/schema';
import { resetAndSeedDatabase } from '../db/seed';
import { getJwtSecret, getSessionToken, verifyJwt } from '../lib/jwt';
import type { AppEnv, AuthUser } from '../types/env';

let seededCheckDone = false;

export const attachDbAndAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const db = drizzle(c.env.DB, { schema });
  c.set('db', db);

  if (!seededCheckDone) {
    if (c.env.ENABLE_DEMO_MODE === 'true') {
      const existing = await db
        .select({ id: schema.customerRewards.id })
        .from(schema.customerRewards)
        .limit(1);
      if (existing.length === 0) {
        await resetAndSeedDatabase(db);
      }
    }
    seededCheckDone = true;
  }

  let authUser: AuthUser | null = null;
  const token = getSessionToken(c);
  if (token) {
    const payload = await verifyJwt(token, getJwtSecret(c));
    if (payload) {
      const [found] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, payload.sub))
        .limit(1);
      if (found) {
        authUser = found;
      }
    }
  }

  c.set('user', authUser);
  await next();
};

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('user')) {
    return c.json({ ok: false, error: 'Authentication required.' }, 401);
  }
  await next();
};

export const requireCustomer: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ ok: false, error: 'Authentication required.' }, 401);
  if (user.role !== 'customer') {
    return c.json({ ok: false, error: 'Customer access required.' }, 403);
  }
  await next();
};

export const requireMerchant: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ ok: false, error: 'Authentication required.' }, 401);
  if (user.role !== 'merchant' || !user.shopId) {
    return c.json({ ok: false, error: 'Merchant access required.' }, 403);
  }
  await next();
};

export function resetSeedGuard() {
  seededCheckDone = false;
}
