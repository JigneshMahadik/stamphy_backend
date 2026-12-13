import { zValidator } from '@hono/zod-validator';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import * as schema from '../db/schema';
import {
  DEMO_CUSTOMER_ID,
  DEMO_MERCHANT_ID,
  resetAndSeedDatabase,
} from '../db/seed';
import {
  buildBootstrapPayload,
  formatNowLabels,
  getInitials,
  normalizeMobileDigits,
  slugify,
  toFrontendUser,
} from '../lib/helpers';
import {
  clearSessionCookie,
  getJwtSecret,
  setSessionCookie,
  signJwt,
} from '../lib/jwt';
import type { AppEnv } from '../types/env';

const DEMO_OTP_CODE = '1234';

const authRoutes = new Hono<AppEnv>();

const requestOtpSchema = z.object({
  mobile: z.string().min(6),
  mode: z.enum(['login', 'register']),
});

const loginSchema = z.object({
  mobile: z.string().min(6),
  otp: z.string().length(4),
});

const registerSchema = z.object({
  role: z.enum(['customer', 'merchant']),
  name: z.string().trim().min(1),
  mobile: z.string().min(6),
  otp: z.string().length(4),
  email: z.string().trim().optional(),
  shopName: z.string().trim().optional(),
  shopCategory: z
    .enum(['Cafe', 'Tea Stall', 'Juice Shop', 'Bakery', 'Restaurant', 'Retail'])
    .optional(),
  shopAddress: z.string().trim().optional(),
  shopArea: z.string().trim().optional(),
});

const demoSwitchSchema = z.object({
  role: z.enum(['customer', 'merchant']),
});

const demoResetSchema = z.object({
  keepRole: z.enum(['customer', 'merchant']).nullable().optional(),
});

authRoutes.get('/me', (c) => {
  const user = c.get('user');
  return c.json({ ok: true, user: user ? toFrontendUser(user) : null });
});

authRoutes.post('/request-otp', zValidator('json', requestOtpSchema), async (c) => {
  const db = c.get('db');
  const { mobile, mode } = c.req.valid('json');
  const digits = normalizeMobileDigits(mobile);

  if (digits.length < 10) {
    return c.json({ ok: false, error: 'Please enter a valid 10-digit mobile number.' }, 400);
  }

  const [existing] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.mobileDigits, digits))
    .limit(1);

  if (mode === 'login' && !existing) {
    return c.json(
      {
        ok: false,
        error:
          'No account found for this mobile number. Try the demo accounts below or register a new account.',
      },
      404
    );
  }

  if (mode === 'register' && existing) {
    return c.json(
      {
        ok: false,
        error: 'An account with this mobile number already exists. Please sign in instead.',
      },
      409
    );
  }

  const nowMs = Date.now();
  await db.insert(schema.otpChallenges).values({
    id: `otp-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    mobileDigits: digits,
    code: DEMO_OTP_CODE,
    expiresAt: nowMs + 10 * 60 * 1000,
    createdAt: nowMs,
  });

  return c.json({ ok: true, message: 'OTP issued.' });
});

authRoutes.post('/login', zValidator('json', loginSchema), async (c) => {
  const db = c.get('db');
  const { mobile, otp } = c.req.valid('json');
  const digits = normalizeMobileDigits(mobile);

  if (otp.trim() !== DEMO_OTP_CODE) {
    return c.json(
      { ok: false, error: `Invalid demo OTP. Enter ${DEMO_OTP_CODE} to continue.` },
      400
    );
  }

  const [challenge] = await db
    .select()
    .from(schema.otpChallenges)
    .where(
      and(
        eq(schema.otpChallenges.mobileDigits, digits),
        isNull(schema.otpChallenges.consumedAt)
      )
    )
    .orderBy(desc(schema.otpChallenges.createdAt))
    .limit(1);

  if (challenge) {
    await db
      .update(schema.otpChallenges)
      .set({ consumedAt: Date.now() })
      .where(eq(schema.otpChallenges.id, challenge.id));
  }

  const [user] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.mobileDigits, digits))
    .limit(1);

  if (!user) {
    return c.json({ ok: false, error: 'Account not found.' }, 404);
  }

  const token = await signJwt({ sub: user.id, role: user.role }, getJwtSecret(c));
  setSessionCookie(c, token);

  const state = await buildBootstrapPayload(db, user);
  return c.json({ ok: true, token, user: toFrontendUser(user), state });
});

authRoutes.post('/register', zValidator('json', registerSchema), async (c) => {
  const db = c.get('db');
  const payload = c.req.valid('json');
  const digits = normalizeMobileDigits(payload.mobile);

  if (digits.length < 10) {
    return c.json({ ok: false, error: 'Please enter a valid 10-digit mobile number.' }, 400);
  }

  if (payload.otp.trim() !== DEMO_OTP_CODE) {
    return c.json(
      { ok: false, error: `Invalid demo OTP. Enter ${DEMO_OTP_CODE} to continue.` },
      400
    );
  }

  const [existing] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.mobileDigits, digits))
    .limit(1);

  if (existing) {
    return c.json({ ok: false, error: 'Mobile number is already registered.' }, 409);
  }

  const now = formatNowLabels();
  const userId = `user-${Date.now()}`;
  const initials = getInitials(payload.name);
  let shopId: string | null = null;

  const newUserRow = {
    id: userId,
    role: payload.role,
    name: payload.name.trim(),
    mobile: payload.mobile.trim(),
    mobileDigits: digits,
    email: payload.email?.trim() || null,
    avatarInitials: initials,
    joinedAt: now.dateISO,
    shopId: null as string | null,
    notifStampUpdates: true,
    notifRewardAlerts: true,
    notifPromotionalOffers: false,
    shareVisitStats: true,
    hideFullPhoneFromStaff: true,
    createdAt: now.iso,
  };

  if (payload.role === 'merchant') {
    shopId = `shop-${Date.now()}`;
    newUserRow.shopId = shopId;
  }

  await db.insert(schema.users).values(newUserRow);

  if (payload.role === 'merchant' && shopId) {
    const shopTitle = payload.shopName?.trim() || `${payload.name}'s Shop`;
    let candidateSlug = slugify(shopTitle);
    const [slugConflict] = await db
      .select({ id: schema.shops.id })
      .from(schema.shops)
      .where(eq(schema.shops.slug, candidateSlug))
      .limit(1);
    if (slugConflict) {
      candidateSlug = `${candidateSlug}-${Date.now().toString().slice(-4)}`;
    }

    await db.insert(schema.shops).values({
      id: shopId,
      ownerId: userId,
      slug: candidateSlug,
      name: shopTitle,
      category: payload.shopCategory || 'Cafe',
      address: payload.shopAddress?.trim() || '12 Main Street, Bengaluru',
      area: payload.shopArea?.trim() || 'Indiranagar',
      hours: '09:00 AM – 09:30 PM',
      ownerName: payload.name.trim(),
      phone: payload.mobile.trim(),
      email: payload.email?.trim() || `hello@${candidateSlug}.in`,
      logoCode: getInitials(shopTitle),
      description: 'Digital loyalty rewards powered by Stamphy.',
      qrStatus: 'active',
      qrVersion: 1,
      qrLastUpdated: now.dateISO,
    });

    await db.insert(schema.rewardPrograms).values({
      id: `prog-${Date.now()}`,
      shopId,
      name: 'Free Regular Item',
      type: 'free_item',
      offerHeadline: 'Buy 5, Get 1 Free',
      description: 'Collect 5 approved stamps and unlock your 6th purchase free.',
      requiredStamps: 5,
      validityDays: 30,
      terms: 'One stamp per billing visit. Show one-time voucher code to redeem.',
      status: 'active',
      createdAt: now.dateISO,
    });
  }

  const [createdUser] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);

  const token = await signJwt(
    { sub: createdUser.id, role: createdUser.role },
    getJwtSecret(c)
  );
  setSessionCookie(c, token);

  const state = await buildBootstrapPayload(db, createdUser);
  return c.json({ ok: true, token, user: toFrontendUser(createdUser), state });
});

authRoutes.post('/logout', async (c) => {
  const db = c.get('db');
  clearSessionCookie(c);
  const state = await buildBootstrapPayload(db, null);
  return c.json({ ok: true, state });
});

authRoutes.post('/demo-switch', zValidator('json', demoSwitchSchema), async (c) => {
  if (c.env.ENABLE_DEMO_MODE !== 'true') {
    return c.json({ ok: false, error: 'Demo mode is disabled in this environment.' }, 403);
  }
  const db = c.get('db');
  const { role } = c.req.valid('json');
  const targetId = role === 'customer' ? DEMO_CUSTOMER_ID : DEMO_MERCHANT_ID;

  let [targetUser] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, targetId))
    .limit(1);

  if (!targetUser) {
    await resetAndSeedDatabase(db);
    [targetUser] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, targetId))
      .limit(1);
  }

  const token = await signJwt(
    { sub: targetUser.id, role: targetUser.role },
    getJwtSecret(c)
  );
  setSessionCookie(c, token);

  const state = await buildBootstrapPayload(db, targetUser);
  return c.json({ ok: true, token, user: toFrontendUser(targetUser), state });
});

authRoutes.post('/demo-reset', zValidator('json', demoResetSchema), async (c) => {
  if (c.env.ENABLE_DEMO_MODE !== 'true') {
    return c.json({ ok: false, error: 'Demo mode is disabled in this environment.' }, 403);
  }
  const db = c.get('db');
  const { keepRole } = c.req.valid('json');
  await resetAndSeedDatabase(db);

  let activeUser: typeof schema.users.$inferSelect | null = null;
  let issuedToken: string | undefined;
  if (keepRole) {
    const targetId = keepRole === 'customer' ? DEMO_CUSTOMER_ID : DEMO_MERCHANT_ID;
    const [found] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, targetId))
      .limit(1);
    if (found) {
      activeUser = found;
      issuedToken = await signJwt({ sub: found.id, role: found.role }, getJwtSecret(c));
      setSessionCookie(c, issuedToken);
    }
  } else {
    clearSessionCookie(c);
  }

  const state = await buildBootstrapPayload(db, activeUser);
  return c.json({ ok: true, ...(issuedToken ? { token: issuedToken } : {}), state });
});

export { authRoutes };
