import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type * as schema from '../db/schema';

export interface Bindings {
  DB: D1Database;
  JWT_SECRET?: string;
  ALLOWED_ORIGIN?: string;
  ENABLE_DEMO_MODE?: string;
}

export interface AuthUser {
  id: string;
  role: 'customer' | 'merchant';
  name: string;
  mobile: string;
  email: string | null;
  avatarInitials: string;
  joinedAt: string;
  shopId: string | null;
  notifStampUpdates: boolean;
  notifRewardAlerts: boolean;
  notifPromotionalOffers: boolean;
  shareVisitStats: boolean;
  hideFullPhoneFromStaff: boolean;
}

export interface Variables {
  db: DrizzleD1Database<typeof schema>;
  user: AuthUser | null;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: Variables;
}
