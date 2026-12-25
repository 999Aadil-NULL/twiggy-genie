// Postgres schema (MASTER_GUIDE §4). Column names are snake_case in the database.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// ---- Enums ----
export const dietEnum = pgEnum("diet", ["veg", "eggetarian", "jain", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);
export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// ---- Users and auth ----
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(), // null for eval users
  passwordHash: text("password_hash"), // null for eval users
  name: text("name"),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: createdAt(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  city: text("city").notNull(),
  addressLabel: text("address_label"),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  defaultBudget: integer("default_budget").notNull().default(500),
});

export const apiTokens = pgTable("api_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  // Only the SHA-256 hash is stored. The unique constraint also creates the
  // api_tokens(token_hash) index required by §4.
  tokenHash: text("token_hash").notNull().unique(),
  label: text("label"),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

// ---- Catalogue (loaded from twiggy_genie_v1/, ids kept verbatim) ----
export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(), // 'R001'
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(), // untrusted, see sanitize.ts
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
    descriptionFlagged: boolean("description_flagged").notNull().default(false),
  },
  (t) => [index("restaurants_city_idx").on(t.city)],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(), // 'D0001'
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull(),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (t) => [index("dishes_restaurant_id_idx").on(t.restaurantId)],
);

// ---- Carts ----
export const carts = pgTable("carts", {
  id: uuid("id").primaryKey().defaultRandom(),
  // unique: one active cart per user
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id),
  restaurantId: text("restaurant_id"), // null while the cart is empty
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id),
    quantity: integer("quantity").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.dishId] }),
    // The database itself rejects quantities outside 1..20.
    check("cart_items_quantity_check", sql`${t.quantity} BETWEEN 1 AND 20`),
  ],
);

// ---- Confirmations and orders (§6.4) ----
export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(), // 'cf_' + 16 random bytes base64url
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id),
  cartHash: text("cart_hash").notNull(),
  restaurantId: text("restaurant_id").notNull(),
  total: integer("total").notNull(),
  itemSnapshot: jsonb("item_snapshot").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  requiresHighValueAck: boolean("requires_high_value_ack").notNull(),
  requiresBudgetAck: boolean("requires_budget_ack").notNull().default(false), // total > profile budget at preview
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }), // set once, atomically, by place_order
  createdAt: createdAt(),
});

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(), // 'ord_' + random
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    restaurantId: text("restaurant_id").notNull(),
    items: jsonb("items").notNull(), // snapshot at order time
    total: integer("total").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    addressLabel: text("address_label"),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    status: orderStatusEnum("status").notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    // unique: one confirmation id can produce at most one order
    confirmationId: text("confirmation_id")
      .notNull()
      .unique()
      .references(() => confirmations.id),
  },
  (t) => [index("orders_user_id_placed_at_idx").on(t.userId, t.placedAt.desc())],
);

export const orderEvents = pgTable("order_events", {
  orderId: text("order_id")
    .notNull()
    .references(() => orders.id),
  status: orderStatusEnum("status").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
});

// ---- Chat history (UI review round 2: Genie chats survive a reload) ----
// A user's chat sessions; /chat restores the most recently updated one.
export const chatSessions = pgTable(
  "chat_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_sessions_user_id_updated_at_idx").on(t.userId, t.updatedAt.desc())],
);

// One row per UI message, in order. user_id is repeated so every read filters by it directly.
export const chatMessages = pgTable(
  "chat_messages",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    messageId: text("message_id").notNull(),
    role: text("role").notNull(), // "user" | "assistant"
    text: text("text").notNull(), // the message's text parts, joined
    parts: jsonb("parts").notNull(), // every UI part: text, tool calls with results (trace, cards), data parts
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.position] })],
);
