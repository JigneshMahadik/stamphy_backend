import { zValidator } from '@hono/zod-validator';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import * as schema from '../db/schema';
import {
  buildBootstrapPayload,
  formatNowLabels,
  generateUniqueRewardCode,
  getInitials,
  getTodayISODate,
  maskMobile,
  normalizeExpiredRewards,
} from '../lib/helpers';
import { requireAuth, requireCustomer } from '../middleware/auth';
import type { AppEnv } from '../types/env';

const customerRoutes = new Hono<AppEnv>();

const stampRequestSchema = z.object({
  shopId: z.string().min(1),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(1),
  email: z.string().trim().optional(),
});

const updatePreferencesSchema = z.object({
  notificationPrefs: z
    .object({
      stampUpdates: z.boolean().optional(),
      rewardAlerts: z.boolean().optional(),
      promotionalOffers: z.boolean().optional(),
    })
    .optional(),
  privacyPrefs: z
    .object({
      shareVisitStats: z.boolean().optional(),
      hideFullPhoneFromStaff: z.boolean().optional(),
    })
    .optional(),
});

customerRoutes.post(
  '/stamp-requests',
  requireCustomer,
  zValidator('json', stampRequestSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const { shopId } = c.req.valid('json');

    const [shop] = await db
      .select()
      .from(schema.shops)
      .where(eq(schema.shops.id, shopId))
      .limit(1);

    if (!shop) {
      return c.json({ ok: false, error: 'Shop not found.' }, 404);
    }

    if (shop.qrStatus === 'revoked') {
      return c.json(
        {
          ok: false,
          error: 'This shop QR code is currently revoked and cannot accept new requests.',
        },
        400
      );
    }

    const [existingPending] = await db
      .select()
      .from(schema.stampRequests)
      .where(
        and(
          eq(schema.stampRequests.customerId, user.id),
          eq(schema.stampRequests.shopId, shopId),
          eq(schema.stampRequests.status, 'pending')
        )
      )
      .limit(1);

    if (existingPending) {
      return c.json(
        {
          ok: false,
          error: `You already have pending request #${existingPending.code} at ${shop.name}.`,
        },
        409
      );
    }

    const programs = await db
      .select()
      .from(schema.rewardPrograms)
      .where(eq(schema.rewardPrograms.shopId, shopId));
    const program = programs.find((p) => p.status === 'active') ?? programs[0];

    if (!program) {
      return c.json(
        { ok: false, error: 'No loyalty program configured for this shop yet.' },
        400
      );
    }

    const now = formatNowLabels();
    const code = String(Math.floor(1000 + Math.random() * 9000));

    let [targetCard] = await db
      .select()
      .from(schema.loyaltyCards)
      .where(
        and(
          eq(schema.loyaltyCards.customerId, user.id),
          eq(schema.loyaltyCards.shopId, shopId)
        )
      )
      .limit(1);

    if (!targetCard) {
      const cardId = `card-${Date.now()}`;
      const newCard = {
        id: cardId,
        customerId: user.id,
        customerName: user.name,
        customerMobileMasked: maskMobile(user.mobile),
        customerInitials: user.avatarInitials,
        customerJoinedAt: now.dateISO,
        shopId,
        programId: program.id,
        stampsEarned: 0,
        totalLifetimeStamps: 0,
        requiredStamps: program.requiredStamps,
        status: 'active' as const,
        customerStatus: 'active' as const,
        lastStampAt: null,
        updatedAt: now.iso,
      };
      await db.insert(schema.loyaltyCards).values(newCard);
      targetCard = newCard;
    }

    const newReq = {
      id: `req-${Date.now()}`,
      code,
      customerId: user.id,
      customerName: user.name,
      customerInitials: user.avatarInitials,
      customerMobileMasked: maskMobile(user.mobile),
      shopId,
      shopName: shop.name,
      shopLogoCode: shop.logoCode,
      cardId: targetCard.id,
      decidedById: null,
      status: 'pending' as const,
      createdAt: now.iso,
      dateLabel: now.dateLabel,
      timeLabel: now.timeLabel,
      decidedAt: null,
      rejectionReason: null,
    };

    await db.insert(schema.stampRequests).values(newReq);

    const sortBase = Math.floor(Date.now() / 1000);
    await db.insert(schema.notifications).values({
      id: `notif-c-${Date.now()}`,
      targetRole: 'customer',
      targetUserId: user.id,
      title: `Request #${code} Sent`,
      message: `Your stamp request at ${shop.name} is waiting for merchant approval.`,
      read: false,
      createdAt: 'Just now',
      linkTo: '/customer/stamp-requests',
      sortOrder: sortBase,
    });

    if (shop.ownerId) {
      await db.insert(schema.notifications).values({
        id: `notif-m-${Date.now() + 1}`,
        targetRole: 'merchant',
        targetUserId: shop.ownerId,
        title: `New Stamp Request #${code}`,
        message: `${user.name} requested a stamp at ${shop.name}.`,
        read: false,
        createdAt: 'Just now',
        linkTo: '/merchant/requests',
        sortOrder: sortBase + 1,
      });
    }

    const state = await buildBootstrapPayload(db, user);
    return c.json({ ok: true, request: newReq, state });
  }
);

customerRoutes.post('/cards/:cardId/ensure-reward', requireCustomer, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const cardId = c.req.param('cardId');

  await normalizeExpiredRewards(db);

  const [card] = await db
    .select()
    .from(schema.loyaltyCards)
    .where(and(eq(schema.loyaltyCards.id, cardId), eq(schema.loyaltyCards.customerId, user.id)))
    .limit(1);

  if (!card) {
    return c.json({ ok: false, error: 'Loyalty card not found.' }, 404);
  }

  const todayISO = getTodayISODate();
  const [existingAvailable] = await db
    .select()
    .from(schema.customerRewards)
    .where(
      and(
        eq(schema.customerRewards.customerId, card.customerId),
        eq(schema.customerRewards.shopId, card.shopId),
        eq(schema.customerRewards.status, 'available')
      )
    )
    .orderBy(desc(schema.customerRewards.unlockedAt))
    .limit(1);

  if (existingAvailable && existingAvailable.expiresAt >= todayISO) {
    const state = await buildBootstrapPayload(db, user);
    return c.json({ ok: true, reward: existingAvailable, state });
  }

  const isCompleted = card.status === 'completed' || card.stampsEarned >= card.requiredStamps;
  if (!isCompleted) {
    return c.json({ ok: false, error: 'Card is not completed yet.' }, 400);
  }

  const [shop] = await db
    .select()
    .from(schema.shops)
    .where(eq(schema.shops.id, card.shopId))
    .limit(1);
  const programs = await db
    .select()
    .from(schema.rewardPrograms)
    .where(eq(schema.rewardPrograms.shopId, card.shopId));
  const program =
    programs.find((p) => p.id === card.programId) ??
    programs.find((p) => p.status === 'active') ??
    programs[0];

  if (!shop || !program) {
    return c.json({ ok: false, error: 'Shop or reward program not found.' }, 404);
  }

  const now = formatNowLabels();
  const expires = new Date(Date.now() + program.validityDays * 86400000)
    .toISOString()
    .slice(0, 10);
  const code = await generateUniqueRewardCode(db, shop.logoCode);

  const createdReward = {
    id: `rew-${Date.now()}`,
    code,
    customerId: card.customerId,
    customerName: card.customerName,
    customerMobileMasked: card.customerMobileMasked,
    shopId: shop.id,
    shopName: shop.name,
    programId: program.id,
    cardId: card.id,
    title: program.name,
    description: program.description,
    terms: program.terms,
    status: 'available' as const,
    unlockedAt: now.dateISO,
    expiresAt: expires,
    redeemedAt: null,
    redeemedById: null,
  };

  await db.insert(schema.customerRewards).values(createdReward);
  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, reward: createdReward, state });
});

customerRoutes.patch(
  '/users/me',
  requireAuth,
  zValidator('json', updateProfileSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const updates = c.req.valid('json');
    const initials = getInitials(updates.name);

    await db
      .update(schema.users)
      .set({
        name: updates.name.trim(),
        email: updates.email?.trim() || null,
        avatarInitials: initials,
      })
      .where(eq(schema.users.id, user.id));

    await db
      .update(schema.loyaltyCards)
      .set({
        customerName: updates.name.trim(),
        customerInitials: initials,
      })
      .where(eq(schema.loyaltyCards.customerId, user.id));

    const [refreshed] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, user.id))
      .limit(1);

    const state = await buildBootstrapPayload(db, refreshed ?? user);
    return c.json({ ok: true, state });
  }
);

customerRoutes.patch(
  '/users/me/preferences',
  requireAuth,
  zValidator('json', updatePreferencesSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const { notificationPrefs, privacyPrefs } = c.req.valid('json');

    await db
      .update(schema.users)
      .set({
        notifStampUpdates: notificationPrefs?.stampUpdates ?? user.notifStampUpdates,
        notifRewardAlerts: notificationPrefs?.rewardAlerts ?? user.notifRewardAlerts,
        notifPromotionalOffers:
          notificationPrefs?.promotionalOffers ?? user.notifPromotionalOffers,
        shareVisitStats: privacyPrefs?.shareVisitStats ?? user.shareVisitStats,
        hideFullPhoneFromStaff:
          privacyPrefs?.hideFullPhoneFromStaff ?? user.hideFullPhoneFromStaff,
      })
      .where(eq(schema.users.id, user.id));

    const [refreshed] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, user.id))
      .limit(1);

    const state = await buildBootstrapPayload(db, refreshed ?? user);
    return c.json({ ok: true, state });
  }
);

customerRoutes.post('/notifications/mark-read', requireAuth, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;

  await db
    .update(schema.notifications)
    .set({ read: true })
    .where(
      and(
        eq(schema.notifications.targetUserId, user.id),
        eq(schema.notifications.targetRole, user.role)
      )
    );

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

export { customerRoutes };
