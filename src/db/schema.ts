import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    role: text('role', { enum: ['customer', 'merchant'] }).notNull(),
    name: text('name').notNull(),
    mobile: text('mobile').notNull(),
    mobileDigits: text('mobile_digits').notNull(),
    email: text('email'),
    avatarInitials: text('avatar_initials').notNull(),
    joinedAt: text('joined_at').notNull(),
    shopId: text('shop_id'),
    notifStampUpdates: integer('notif_stamp_updates', { mode: 'boolean' })
      .notNull()
      .default(true),
    notifRewardAlerts: integer('notif_reward_alerts', { mode: 'boolean' })
      .notNull()
      .default(true),
    notifPromotionalOffers: integer('notif_promotional_offers', { mode: 'boolean' })
      .notNull()
      .default(false),
    shareVisitStats: integer('share_visit_stats', { mode: 'boolean' })
      .notNull()
      .default(true),
    hideFullPhoneFromStaff: integer('hide_full_phone_from_staff', { mode: 'boolean' })
      .notNull()
      .default(true),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('users_mobile_digits_idx').on(table.mobileDigits),
    index('users_role_idx').on(table.role),
  ]
);

export const shops = sqliteTable(
  'shops',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id').references(() => users.id, { onDelete: 'set null' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    category: text('category', {
      enum: ['Cafe', 'Tea Stall', 'Juice Shop', 'Bakery', 'Restaurant', 'Retail'],
    }).notNull(),
    address: text('address').notNull(),
    area: text('area').notNull(),
    hours: text('hours').notNull(),
    ownerName: text('owner_name').notNull(),
    phone: text('phone').notNull(),
    email: text('email').notNull(),
    logoCode: text('logo_code').notNull(),
    description: text('description').notNull(),
    qrStatus: text('qr_status', { enum: ['active', 'revoked'] })
      .notNull()
      .default('active'),
    qrVersion: integer('qr_version').notNull().default(1),
    qrLastUpdated: text('qr_last_updated').notNull(),
  },
  (table) => [
    uniqueIndex('shops_slug_idx').on(table.slug),
    index('shops_category_area_idx').on(table.category, table.area),
  ]
);

export const rewardPrograms = sqliteTable(
  'reward_programs',
  {
    id: text('id').primaryKey(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type', {
      enum: ['free_item', 'fixed_discount', 'percentage_discount', 'custom'],
    }).notNull(),
    offerHeadline: text('offer_headline').notNull(),
    description: text('description').notNull(),
    requiredStamps: integer('required_stamps').notNull(),
    validityDays: integer('validity_days').notNull(),
    terms: text('terms').notNull(),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('reward_programs_shop_status_idx').on(table.shopId, table.status)]
);

export const loyaltyCards = sqliteTable(
  'loyalty_cards',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    customerName: text('customer_name').notNull(),
    customerMobileMasked: text('customer_mobile_masked').notNull(),
    customerInitials: text('customer_initials').notNull(),
    customerJoinedAt: text('customer_joined_at').notNull(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    programId: text('program_id')
      .notNull()
      .references(() => rewardPrograms.id, { onDelete: 'restrict' }),
    stampsEarned: integer('stamps_earned').notNull().default(0),
    totalLifetimeStamps: integer('total_lifetime_stamps').notNull().default(0),
    requiredStamps: integer('required_stamps').notNull(),
    status: text('status', { enum: ['active', 'completed'] })
      .notNull()
      .default('active'),
    customerStatus: text('customer_status', { enum: ['active', 'inactive'] })
      .notNull()
      .default('active'),
    lastStampAt: text('last_stamp_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('loyalty_cards_customer_shop_idx').on(table.customerId, table.shopId),
    index('loyalty_cards_shop_idx').on(table.shopId),
  ]
);

export const stampRequests = sqliteTable(
  'stamp_requests',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    customerName: text('customer_name').notNull(),
    customerInitials: text('customer_initials').notNull(),
    customerMobileMasked: text('customer_mobile_masked').notNull(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    shopName: text('shop_name').notNull(),
    shopLogoCode: text('shop_logo_code').notNull(),
    cardId: text('card_id')
      .notNull()
      .references(() => loyaltyCards.id, { onDelete: 'cascade' }),
    decidedById: text('decided_by_id').references(() => users.id, { onDelete: 'set null' }),
    status: text('status', { enum: ['pending', 'approved', 'rejected', 'expired'] })
      .notNull()
      .default('pending'),
    createdAt: text('created_at').notNull(),
    dateLabel: text('date_label').notNull(),
    timeLabel: text('time_label').notNull(),
    decidedAt: text('decided_at'),
    rejectionReason: text('rejection_reason'),
  },
  (table) => [
    index('stamp_requests_shop_status_idx').on(table.shopId, table.status),
    index('stamp_requests_customer_status_idx').on(table.customerId, table.status),
  ]
);

export const customerRewards = sqliteTable(
  'customer_rewards',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    customerId: text('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    customerName: text('customer_name').notNull(),
    customerMobileMasked: text('customer_mobile_masked').notNull(),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    shopName: text('shop_name').notNull(),
    programId: text('program_id')
      .notNull()
      .references(() => rewardPrograms.id, { onDelete: 'restrict' }),
    cardId: text('card_id').references(() => loyaltyCards.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    terms: text('terms').notNull(),
    status: text('status', { enum: ['available', 'redeemed', 'expired'] })
      .notNull()
      .default('available'),
    unlockedAt: text('unlocked_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    redeemedAt: text('redeemed_at'),
    redeemedById: text('redeemed_by_id').references(() => users.id, { onDelete: 'set null' }),
  },
  (table) => [
    uniqueIndex('customer_rewards_code_idx').on(table.code),
    index('customer_rewards_customer_status_idx').on(table.customerId, table.status),
    index('customer_rewards_shop_status_idx').on(table.shopId, table.status),
  ]
);

export const visitHistory = sqliteTable(
  'visit_activities',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    shopId: text('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    shopName: text('shop_name').notNull(),
    shopLogoCode: text('shop_logo_code').notNull(),
    type: text('type', {
      enum: ['stamp_approved', 'reward_unlocked', 'reward_redeemed'],
    }).notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull(),
    timestamp: text('timestamp').notNull(),
    dateISO: text('date_iso').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('visit_activities_customer_idx').on(table.customerId, table.dateISO)]
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    targetRole: text('target_role', { enum: ['customer', 'merchant'] }).notNull(),
    targetUserId: text('target_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    message: text('message').notNull(),
    read: integer('read', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    linkTo: text('link_to'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('notifications_user_role_idx').on(table.targetUserId, table.targetRole, table.read),
  ]
);

export const otpChallenges = sqliteTable(
  'otp_challenges',
  {
    id: text('id').primaryKey(),
    mobileDigits: text('mobile_digits').notNull(),
    code: text('code').notNull(),
    expiresAt: integer('expires_at').notNull(),
    consumedAt: integer('consumed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('otp_challenges_mobile_idx').on(table.mobileDigits)]
);
