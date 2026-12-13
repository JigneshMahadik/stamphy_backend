import { zValidator } from '@hono/zod-validator';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import * as schema from '../db/schema';
import {
  buildBootstrapPayload,
  formatNowLabels,
  getInitials,
} from '../lib/helpers';
import { requireMerchant } from '../middleware/auth';
import type { AppEnv } from '../types/env';

const shopRoutes = new Hono<AppEnv>();

const updateShopSchema = z.object({
  name: z.string().trim().min(1).optional(),
  category: z
    .enum(['Cafe', 'Tea Stall', 'Juice Shop', 'Bakery', 'Restaurant', 'Retail'])
    .optional(),
  ownerName: z.string().trim().min(1).optional(),
  phone: z.string().trim().min(1).optional(),
  email: z.string().trim().min(1).optional(),
  address: z.string().trim().min(1).optional(),
  hours: z.string().trim().min(1).optional(),
  description: z.string().trim().optional(),
});

shopRoutes.get('/', async (c) => {
  const db = c.get('db');
  const shops = await db.select().from(schema.shops);
  return c.json({ ok: true, shops });
});

shopRoutes.get('/:slug', async (c) => {
  const db = c.get('db');
  const slug = c.req.param('slug').toLowerCase();
  const [shop] = await db
    .select()
    .from(schema.shops)
    .where(eq(schema.shops.slug, slug))
    .limit(1);

  if (!shop) {
    return c.json({ ok: false, error: 'Shop not found.' }, 404);
  }

  const programs = await db
    .select()
    .from(schema.rewardPrograms)
    .where(eq(schema.rewardPrograms.shopId, shop.id));

  return c.json({ ok: true, shop, programs });
});

shopRoutes.patch(
  '/:shopId',
  requireMerchant,
  zValidator('json', updateShopSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const shopId = c.req.param('shopId');

    if (user.shopId !== shopId) {
      return c.json({ ok: false, error: 'Forbidden.' }, 403);
    }

    const updates = c.req.valid('json');
    if (Object.keys(updates).length > 0) {
      await db.update(schema.shops).set(updates).where(eq(schema.shops.id, shopId));
    }

    let updatedUser = user;
    if (updates.ownerName) {
      const initials = getInitials(updates.ownerName);
      await db
        .update(schema.users)
        .set({ name: updates.ownerName, avatarInitials: initials })
        .where(eq(schema.users.id, user.id));
      const [refreshed] = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, user.id))
        .limit(1);
      if (refreshed) updatedUser = refreshed;
    }

    const state = await buildBootstrapPayload(db, updatedUser);
    return c.json({ ok: true, state });
  }
);

shopRoutes.post('/:shopId/qr/replace', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const shopId = c.req.param('shopId');
  if (user.shopId !== shopId) return c.json({ ok: false, error: 'Forbidden.' }, 403);

  const [shop] = await db
    .select()
    .from(schema.shops)
    .where(eq(schema.shops.id, shopId))
    .limit(1);
  if (!shop) return c.json({ ok: false, error: 'Shop not found.' }, 404);

  const now = formatNowLabels();
  await db
    .update(schema.shops)
    .set({
      qrStatus: 'active',
      qrVersion: shop.qrVersion + 1,
      qrLastUpdated: now.dateISO,
    })
    .where(eq(schema.shops.id, shopId));

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

shopRoutes.post('/:shopId/qr/revoke', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const shopId = c.req.param('shopId');
  if (user.shopId !== shopId) return c.json({ ok: false, error: 'Forbidden.' }, 403);

  const now = formatNowLabels();
  await db
    .update(schema.shops)
    .set({ qrStatus: 'revoked', qrLastUpdated: now.dateISO })
    .where(eq(schema.shops.id, shopId));

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

shopRoutes.post('/:shopId/qr/reactivate', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const shopId = c.req.param('shopId');
  if (user.shopId !== shopId) return c.json({ ok: false, error: 'Forbidden.' }, 403);

  const now = formatNowLabels();
  await db
    .update(schema.shops)
    .set({ qrStatus: 'active', qrLastUpdated: now.dateISO })
    .where(eq(schema.shops.id, shopId));

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

export { shopRoutes };
