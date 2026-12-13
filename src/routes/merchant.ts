import { zValidator } from '@hono/zod-validator';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import * as schema from '../db/schema';
import {
  buildBootstrapPayload,
  formatNowLabels,
  generateUniqueRewardCode,
  getTodayISODate,
  normalizeExpiredRewards,
} from '../lib/helpers';
import { requireMerchant } from '../middleware/auth';
import type { AppEnv } from '../types/env';

const merchantRoutes = new Hono<AppEnv>();

const rejectSchema = z.object({
  reason: z.string().trim().optional(),
});

const validateRewardSchema = z.object({
  code: z.string().trim().min(1),
});

const rewardProgramInputSchema = z.object({
  name: z.string().trim().min(1),
  type: z.enum(['free_item', 'fixed_discount', 'percentage_discount', 'custom']),
  offerHeadline: z.string().trim().min(1),
  description: z.string().trim(),
  requiredStamps: z.number().int().min(1).max(20),
  validityDays: z.number().int().min(1).max(365),
  terms: z.string().trim(),
});

const rewardProgramUpdateSchema = rewardProgramInputSchema.partial();

merchantRoutes.post('/stamp-requests/:requestId/approve', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const requestId = c.req.param('requestId');

  const [req] = await db
    .select()
    .from(schema.stampRequests)
    .where(eq(schema.stampRequests.id, requestId))
    .limit(1);

  if (!req) return c.json({ ok: false, error: 'Request not found.' }, 404);
  if (req.shopId !== user.shopId) return c.json({ ok: false, error: 'Forbidden.' }, 403);
  if (req.status !== 'pending') {
    return c.json({ ok: false, error: 'This request has already been processed.' }, 400);
  }

  const [card] = await db
    .select()
    .from(schema.loyaltyCards)
    .where(eq(schema.loyaltyCards.id, req.cardId))
    .limit(1);

  if (!card) return c.json({ ok: false, error: 'Loyalty card not found.' }, 404);

  const programs = await db
    .select()
    .from(schema.rewardPrograms)
    .where(eq(schema.rewardPrograms.shopId, req.shopId));
  const program =
    programs.find((p) => p.id === card.programId) ??
    programs.find((p) => p.status === 'active') ??
    programs[0];

  const now = formatNowLabels();
  const baseStamps =
    card.status === 'completed' || card.stampsEarned >= card.requiredStamps
      ? 0
      : card.stampsEarned;
  const nextStamps = Math.min(card.requiredStamps, baseStamps + 1);
  const completed = nextStamps >= card.requiredStamps;

  await db
    .update(schema.loyaltyCards)
    .set({
      stampsEarned: nextStamps,
      totalLifetimeStamps: card.totalLifetimeStamps + 1,
      status: completed ? 'completed' : 'active',
      customerStatus: 'active',
      lastStampAt: now.dateISO,
      updatedAt: now.iso,
    })
    .where(eq(schema.loyaltyCards.id, card.id));

  await db
    .update(schema.stampRequests)
    .set({ status: 'approved', decidedAt: now.iso, decidedById: user.id })
    .where(eq(schema.stampRequests.id, requestId));

  let unlockedReward: typeof schema.customerRewards.$inferSelect | undefined;
  if (completed && program) {
    const expires = new Date(Date.now() + program.validityDays * 86400000)
      .toISOString()
      .slice(0, 10);
    const code = await generateUniqueRewardCode(db, req.shopLogoCode || 'ST');
    const newReward = {
      id: `rew-${Date.now()}`,
      code,
      customerId: card.customerId,
      customerName: card.customerName,
      customerMobileMasked: card.customerMobileMasked,
      shopId: req.shopId,
      shopName: req.shopName,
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
    await db.insert(schema.customerRewards).values(newReward);
    unlockedReward = newReward;
  }

  await db.insert(schema.visitHistory).values({
    id: `vis-s-${Date.now()}`,
    customerId: req.customerId,
    shopId: req.shopId,
    shopName: req.shopName,
    shopLogoCode: req.shopLogoCode,
    type: 'stamp_approved',
    title: `Stamp Approved (#${req.code})`,
    summary: `Earned 1 stamp — card progress updated to ${nextStamps}/${card.requiredStamps}.`,
    timestamp: now.timestamp,
    dateISO: now.dateISO,
    createdAt: now.iso,
  });

  if (unlockedReward) {
    await db.insert(schema.visitHistory).values({
      id: `vis-r-${Date.now() + 1}`,
      customerId: req.customerId,
      shopId: req.shopId,
      shopName: req.shopName,
      shopLogoCode: req.shopLogoCode,
      type: 'reward_unlocked',
      title: `Reward Unlocked — ${unlockedReward.title}`,
      summary: `Completed ${card.requiredStamps}/${card.requiredStamps} stamps. Voucher ${unlockedReward.code} added to My Rewards.`,
      timestamp: now.timestamp,
      dateISO: now.dateISO,
      createdAt: new Date(Date.now() + 1).toISOString(),
    });
  }

  await db.insert(schema.notifications).values({
    id: `notif-app-${Date.now()}`,
    targetRole: 'customer',
    targetUserId: req.customerId,
    title: unlockedReward ? 'Reward Unlocked!' : 'Stamp Approved',
    message: unlockedReward
      ? `You completed your ${req.shopName} card and unlocked ${unlockedReward.title} (${unlockedReward.code}).`
      : `${req.shopName} approved your stamp request #${req.code}.`,
    read: false,
    createdAt: 'Just now',
    linkTo: unlockedReward ? '/customer/rewards' : '/customer/loyalty-cards',
    sortOrder: Math.floor(Date.now() / 1000),
  });

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, unlockedReward, state });
});

merchantRoutes.post(
  '/stamp-requests/:requestId/reject',
  requireMerchant,
  zValidator('json', rejectSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const requestId = c.req.param('requestId');
    const { reason } = c.req.valid('json');

    const [req] = await db
      .select()
      .from(schema.stampRequests)
      .where(eq(schema.stampRequests.id, requestId))
      .limit(1);

    if (!req) return c.json({ ok: false, error: 'Request not found.' }, 404);
    if (req.shopId !== user.shopId) return c.json({ ok: false, error: 'Forbidden.' }, 403);
    if (req.status !== 'pending') {
      return c.json({ ok: false, error: 'This request has already been processed.' }, 400);
    }

    const now = formatNowLabels();
    const trimmedReason = reason?.trim() || 'Request declined by merchant.';

    await db
      .update(schema.stampRequests)
      .set({
        status: 'rejected',
        decidedAt: now.iso,
        decidedById: user.id,
        rejectionReason: trimmedReason,
      })
      .where(eq(schema.stampRequests.id, requestId));

    await db.insert(schema.notifications).values({
      id: `notif-rej-${Date.now()}`,
      targetRole: 'customer',
      targetUserId: req.customerId,
      title: `Stamp Request #${req.code} Rejected`,
      message: `${req.shopName}: ${trimmedReason}`,
      read: false,
      createdAt: 'Just now',
      linkTo: '/customer/stamp-requests',
      sortOrder: Math.floor(Date.now() / 1000),
    });

    const state = await buildBootstrapPayload(db, user);
    return c.json({ ok: true, state });
  }
);

merchantRoutes.post(
  '/rewards/validate',
  requireMerchant,
  zValidator('json', validateRewardSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const { code } = c.req.valid('json');
    const cleaned = code.trim().toUpperCase();

    await normalizeExpiredRewards(db);

    const [reward] = await db
      .select()
      .from(schema.customerRewards)
      .where(
        and(
          eq(schema.customerRewards.code, cleaned),
          eq(schema.customerRewards.shopId, user.shopId!)
        )
      )
      .limit(1);

    if (!reward) {
      return c.json(
        { ok: false, error: 'No reward found for this shop matching that code.' },
        404
      );
    }

    if (reward.status === 'redeemed') {
      return c.json(
        {
          ok: false,
          reward,
          error: `Code ${reward.code} was already redeemed on ${reward.redeemedAt ?? 'a previous visit'}.`,
        },
        400
      );
    }

    if (reward.status === 'expired' || reward.expiresAt < getTodayISODate()) {
      return c.json(
        {
          ok: false,
          reward: { ...reward, status: 'expired' as const },
          error: `Code ${reward.code} expired on ${reward.expiresAt}.`,
        },
        400
      );
    }

    return c.json({ ok: true, reward });
  }
);

merchantRoutes.post('/rewards/:rewardId/redeem', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const rewardId = c.req.param('rewardId');
  const shopId = user.shopId!;

  await normalizeExpiredRewards(db);

  const [reward] = await db
    .select()
    .from(schema.customerRewards)
    .where(
      and(
        eq(schema.customerRewards.id, rewardId),
        eq(schema.customerRewards.shopId, shopId)
      )
    )
    .limit(1);

  if (!reward) return c.json({ ok: false, error: 'Reward not found.' }, 404);
  if (reward.status === 'expired' || reward.expiresAt < getTodayISODate()) {
    return c.json(
      { ok: false, error: `Code ${reward.code} expired on ${reward.expiresAt}.` },
      400
    );
  }
  if (reward.status !== 'available') {
    return c.json(
      { ok: false, error: 'This reward code can no longer be redeemed.' },
      400
    );
  }

  const now = formatNowLabels();
  const [shop] = await db
    .select()
    .from(schema.shops)
    .where(eq(schema.shops.id, shopId))
    .limit(1);

  await db
    .update(schema.customerRewards)
    .set({ status: 'redeemed', redeemedAt: now.dateISO, redeemedById: user.id })
    .where(eq(schema.customerRewards.id, rewardId));

  // Reset completed card for next cycle while preserving totalLifetimeStamps
  const [card] = await db
    .select()
    .from(schema.loyaltyCards)
    .where(
      and(
        eq(schema.loyaltyCards.customerId, reward.customerId),
        eq(schema.loyaltyCards.shopId, shopId)
      )
    )
    .limit(1);

  if (card && (card.status === 'completed' || card.stampsEarned >= card.requiredStamps)) {
    await db
      .update(schema.loyaltyCards)
      .set({ stampsEarned: 0, status: 'active', updatedAt: now.iso })
      .where(eq(schema.loyaltyCards.id, card.id));
  }

  await db.insert(schema.visitHistory).values({
    id: `vis-red-${Date.now()}`,
    customerId: reward.customerId,
    shopId,
    shopName: reward.shopName,
    shopLogoCode: shop?.logoCode || 'ST',
    type: 'reward_redeemed',
    title: `Reward Redeemed — ${reward.title}`,
    summary: `Voucher ${reward.code} redeemed at ${reward.shopName}.`,
    timestamp: now.timestamp,
    dateISO: now.dateISO,
    createdAt: now.iso,
  });

  await db.insert(schema.notifications).values({
    id: `notif-red-${Date.now()}`,
    targetRole: 'customer',
    targetUserId: reward.customerId,
    title: 'Reward Redeemed',
    message: `Your voucher ${reward.code} at ${reward.shopName} has been marked as redeemed.`,
    read: false,
    createdAt: 'Just now',
    linkTo: '/customer/rewards',
    sortOrder: Math.floor(Date.now() / 1000),
  });

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, state });
});

merchantRoutes.post(
  '/reward-programs',
  requireMerchant,
  zValidator('json', rewardProgramInputSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const input = c.req.valid('json');
    const now = formatNowLabels();

    const newProg = {
      id: `prog-${Date.now()}`,
      shopId: user.shopId!,
      name: input.name.trim(),
      type: input.type,
      offerHeadline: input.offerHeadline.trim(),
      description: input.description.trim() || input.offerHeadline.trim(),
      requiredStamps: Math.max(1, Math.min(20, input.requiredStamps)),
      validityDays: Math.max(1, input.validityDays),
      terms: input.terms.trim(),
      status: 'active' as const,
      createdAt: now.dateISO,
    };

    await db.insert(schema.rewardPrograms).values(newProg);
    const state = await buildBootstrapPayload(db, user);
    return c.json({ ok: true, program: newProg, state });
  }
);

merchantRoutes.patch(
  '/reward-programs/:programId',
  requireMerchant,
  zValidator('json', rewardProgramUpdateSchema),
  async (c) => {
    const db = c.get('db');
    const user = c.get('user')!;
    const programId = c.req.param('programId');
    const input = c.req.valid('json');

    const [existing] = await db
      .select()
      .from(schema.rewardPrograms)
      .where(eq(schema.rewardPrograms.id, programId))
      .limit(1);

    if (!existing) return c.json({ ok: false, error: 'Reward program not found.' }, 404);
    if (existing.shopId !== user.shopId) {
      return c.json({ ok: false, error: 'Forbidden.' }, 403);
    }

    await db
      .update(schema.rewardPrograms)
      .set(input)
      .where(eq(schema.rewardPrograms.id, programId));

    const state = await buildBootstrapPayload(db, user);
    return c.json({ ok: true, state });
  }
);

merchantRoutes.post('/reward-programs/:programId/toggle', requireMerchant, async (c) => {
  const db = c.get('db');
  const user = c.get('user')!;
  const programId = c.req.param('programId');

  const [existing] = await db
    .select()
    .from(schema.rewardPrograms)
    .where(eq(schema.rewardPrograms.id, programId))
    .limit(1);

  if (!existing) return c.json({ ok: false, error: 'Reward program not found.' }, 404);
  if (existing.shopId !== user.shopId) {
    return c.json({ ok: false, error: 'Forbidden.' }, 403);
  }

  const nextStatus = existing.status === 'active' ? 'paused' : 'active';
  await db
    .update(schema.rewardPrograms)
    .set({ status: nextStatus })
    .where(eq(schema.rewardPrograms.id, programId));

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, status: nextStatus, state });
});

export { merchantRoutes };
