import { and, desc, eq, lt, ne } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from '../db/schema';
import type { AuthUser } from '../types/env';

const CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeMobileDigits(mobile: string): string {
  return mobile.replace(/\D/g, '').slice(-10);
}

export function maskMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, '');
  if (digits.length < 6) return mobile;
  const last4 = digits.slice(-4);
  const first2 = digits.slice(-10, -8) || '98';
  return `+91 ${first2}*** **${last4}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || `shop-${Date.now()}`
  );
}

export function getTodayISODate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function formatNowLabels() {
  const now = new Date();
  const dateLabel = now.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeLabel = now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
  const iso = now.toISOString();
  const dateISO = iso.slice(0, 10);
  return { dateLabel, timeLabel, iso, dateISO, timestamp: `${dateLabel}, ${timeLabel}` };
}

export async function generateUniqueRewardCode(
  db: DrizzleD1Database<typeof schema>,
  prefix: string
): Promise<string> {
  const cleanPrefix =
    (prefix || 'ST').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4) || 'ST';
  const existing = await db
    .select({ code: schema.customerRewards.code })
    .from(schema.customerRewards);
  const existingSet = new Set(existing.map((r) => r.code.toUpperCase()));

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let suffix = '';
    for (let i = 0; i < bytes.length; i += 1) {
      suffix += CODE_CHARSET[bytes[i] % CODE_CHARSET.length];
    }
    const candidate = `${cleanPrefix}-${suffix}`;
    if (!existingSet.has(candidate)) return candidate;
  }

  return `${cleanPrefix}-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

export async function normalizeExpiredRewards(
  db: DrizzleD1Database<typeof schema>
): Promise<void> {
  const todayISO = getTodayISODate();
  await db
    .update(schema.customerRewards)
    .set({ status: 'expired' })
    .where(
      and(
        eq(schema.customerRewards.status, 'available'),
        lt(schema.customerRewards.expiresAt, todayISO),
        ne(schema.customerRewards.status, 'redeemed')
      )
    );
}

export function toFrontendUser(user: AuthUser | typeof schema.users.$inferSelect) {
  return {
    id: user.id,
    role: user.role,
    name: user.name,
    mobile: user.mobile,
    email: user.email ?? undefined,
    avatarInitials: user.avatarInitials,
    joinedAt: user.joinedAt,
    shopId: user.shopId ?? undefined,
    notificationPrefs: {
      stampUpdates: user.notifStampUpdates,
      rewardAlerts: user.notifRewardAlerts,
      promotionalOffers: user.notifPromotionalOffers,
    },
    privacyPrefs: {
      shareVisitStats: user.shareVisitStats,
      hideFullPhoneFromStaff: user.hideFullPhoneFromStaff,
    },
  };
}

export async function buildBootstrapPayload(
  db: DrizzleD1Database<typeof schema>,
  user: AuthUser | null
) {
  await normalizeExpiredRewards(db);

  const shops = await db.select().from(schema.shops);
  const rewardPrograms = await db
    .select()
    .from(schema.rewardPrograms)
    .orderBy(desc(schema.rewardPrograms.createdAt));

  if (!user) {
    return {
      users: [],
      currentUserId: null,
      shops,
      rewardPrograms,
      loyaltyCards: [],
      stampRequests: [],
      rewards: [],
      visitHistory: [],
      notifications: [],
    };
  }

  const loyaltyCards =
    user.role === 'customer'
      ? await db
          .select()
          .from(schema.loyaltyCards)
          .where(eq(schema.loyaltyCards.customerId, user.id))
          .orderBy(desc(schema.loyaltyCards.updatedAt))
      : user.shopId
      ? await db
          .select()
          .from(schema.loyaltyCards)
          .where(eq(schema.loyaltyCards.shopId, user.shopId))
          .orderBy(desc(schema.loyaltyCards.updatedAt))
      : [];

  const stampRequests =
    user.role === 'customer'
      ? await db
          .select()
          .from(schema.stampRequests)
          .where(eq(schema.stampRequests.customerId, user.id))
          .orderBy(desc(schema.stampRequests.createdAt))
      : user.shopId
      ? await db
          .select()
          .from(schema.stampRequests)
          .where(eq(schema.stampRequests.shopId, user.shopId))
          .orderBy(desc(schema.stampRequests.createdAt))
      : [];

  const rewards =
    user.role === 'customer'
      ? await db
          .select()
          .from(schema.customerRewards)
          .where(eq(schema.customerRewards.customerId, user.id))
          .orderBy(desc(schema.customerRewards.unlockedAt))
      : user.shopId
      ? await db
          .select()
          .from(schema.customerRewards)
          .where(eq(schema.customerRewards.shopId, user.shopId))
          .orderBy(desc(schema.customerRewards.unlockedAt))
      : [];

  const visitHistory =
    user.role === 'customer'
      ? await db
          .select()
          .from(schema.visitHistory)
          .where(eq(schema.visitHistory.customerId, user.id))
          .orderBy(desc(schema.visitHistory.createdAt))
      : user.shopId
      ? await db
          .select()
          .from(schema.visitHistory)
          .where(eq(schema.visitHistory.shopId, user.shopId))
          .orderBy(desc(schema.visitHistory.createdAt))
      : [];

  const notifications = await db
    .select()
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.targetUserId, user.id),
        eq(schema.notifications.targetRole, user.role)
      )
    )
    .orderBy(desc(schema.notifications.sortOrder));

  return {
    users: [toFrontendUser(user)],
    currentUserId: user.id,
    shops,
    rewardPrograms,
    loyaltyCards,
    stampRequests,
    rewards,
    visitHistory,
    notifications,
  };
}
