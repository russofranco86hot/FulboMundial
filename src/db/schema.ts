import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  numeric,
  jsonb,
  pgEnum,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

// ─── Enums ────────────────────────────────────────────────────────────────
export const matchStatusEnum = pgEnum("match_status", ["open", "closed", "finished"]);
export const teamEnum = pgEnum("team_side", ["A", "B"]);
export const resultEnum = pgEnum("match_result", ["A", "B", "draw"]);
export const finalStatusEnum = pgEnum("final_status", ["playing", "substitute"]);
export const groupMemberRoleEnum = pgEnum("group_member_role", ["admin", "member"]);
export const groupMemberStatusEnum = pgEnum("group_member_status", ["active", "pending", "banned"]);
export const joinRequestStatusEnum = pgEnum("join_request_status", ["pending", "approved", "rejected"]);

// ─── players ──────────────────────────────────────────────────────────────
export const players = pgTable(
  "players",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    // Ranking. Lower = higher priority. Ties allowed (e.g. JuanCe / Lucho).
    priorityOrder: integer("priority_order").notNull().default(999),
    isHistorico: boolean("is_historico").notNull().default(false),
    isGuest: boolean("is_guest").notNull().default(false),
    isGoalkeeper: boolean("is_goalkeeper").notNull().default(false),
    // 0..5, half-steps allowed.
    stars: numeric("stars", { precision: 3, scale: 1 }).notNull().default("0"),
    preferredPosition: text("preferred_position").default("MED"), // 'GK', 'DEF', 'MID', 'FWD'
    preferredFoot: text("preferred_foot").default("R"), // 'R', 'L', 'BOTH'
    // Ajustes manuales del historial (el admin puede corregir G/E/P; pueden ser negativos).
    adjWon: integer("adj_won").notNull().default(0),
    adjDrawn: integer("adj_drawn").notNull().default(0),
    adjLost: integer("adj_lost").notNull().default(0),
    googleId: text("google_id"),
    email: text("email"),
    phone: text("phone"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    googleIdx: uniqueIndex("players_google_id_uniq").on(t.googleId),
  })
);

// ─── groups ───────────────────────────────────────────────────────────────
export const groups = pgTable(
  "groups",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(), // URL-friendly, ej: "futbol-miercoles"
    description: text("description"),
    format: text("format").notNull().default("F5"), // 'F5', 'F6', 'F7', 'F8', 'F11'
    defaultCapacity: integer("default_capacity").notNull().default(10),
    defaultDayOfWeek: integer("default_day_of_week"), // 0=Dom..6=Sáb, null=sin recurrencia fija
    defaultTime: text("default_time"), // "22:00"
    inviteCode: text("invite_code").notNull(), // código corto 6 chars
    ptsWin: integer("pts_win").notNull().default(3),
    ptsDraw: integer("pts_draw").notNull().default(2),
    ptsLoss: integer("pts_loss").notNull().default(1),
    teamAName: text("team_a_name").notNull().default("Claro"),
    teamBName: text("team_b_name").notNull().default("Oscuro"),
    // Preferencias de notificaciones de administración
    adminNotifyPreference: text("admin_notify_preference").notNull().default("both"), // 'both' | 'email' | 'push' | 'none'
    // Orden de criterios para selección de titulares/suplentes
    signupPriorityOrder: text("signup_priority_order")
      .notNull()
      .default("historicos,presencia,tabla,llegada"),
    // Campeonato (nombre, fecha fin, inicio del ciclo actual, resumen e historial estático)
    championshipName: text("championship_name"),
    championshipEndDate: text("championship_end_date"), // "YYYY-MM-DD"
    championshipStartedAt: timestamp("championship_started_at", { withTimezone: true }),
    championshipSummary: text("championship_summary"),
    championshipHistory: jsonb("championship_history"),
    // Monetización / Plan PRO (Freemium B2C)
    isPro: boolean("is_pro").notNull().default(false),
    proPlan: text("pro_plan"), // 'pro_monthly' | 'pro_annual' | 'pro_lifetime'
    proExpiresAt: timestamp("pro_expires_at", { withTimezone: true }),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    mpPreapprovalId: text("mp_preapproval_id"),
    createdBy: integer("created_by").references(() => players.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    slugUniq: uniqueIndex("groups_slug_uniq").on(t.slug),
    inviteCodeUniq: uniqueIndex("groups_invite_code_uniq").on(t.inviteCode),
  })
);

// ─── group_members ────────────────────────────────────────────────────────
export const groupMembers = pgTable(
  "group_members",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    role: groupMemberRoleEnum("role").notNull().default("member"),
    status: groupMemberStatusEnum("status").notNull().default("active"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniq: uniqueIndex("group_members_uniq").on(t.groupId, t.playerId),
    byGroup: index("group_members_group_idx").on(t.groupId),
    byPlayer: index("group_members_player_idx").on(t.playerId),
  })
);

// ─── join_requests ────────────────────────────────────────────────────────
export const joinRequests = pgTable(
  "join_requests",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    message: text("message"),
    status: joinRequestStatusEnum("status").notNull().default("pending"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: integer("resolved_by").references(() => players.id, { onDelete: "set null" }),
  },
  (t) => ({
    byGroup: index("join_requests_group_idx").on(t.groupId),
    // Un jugador solo puede tener una solicitud pendiente por grupo
    uniqPending: uniqueIndex("join_requests_pending_uniq").on(t.groupId, t.playerId),
  })
);

// ─── matches ──────────────────────────────────────────────────────────────
export const matches = pgTable("matches", {
  id: serial("id").primaryKey(),
  groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
  matchDate: timestamp("match_date", { withTimezone: true }).notNull(),
  signupOpensAt: timestamp("signup_opens_at", { withTimezone: true }).notNull(),
  signupClosesAt: timestamp("signup_closes_at", { withTimezone: true }).notNull(),
  status: matchStatusEnum("status").notNull().default("open"),
  capacity: integer("capacity").notNull().default(10),
  format: text("format").notNull().default("F5"),
  teamAName: text("team_a_name"),
  teamBName: text("team_b_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── signups ──────────────────────────────────────────────────────────────
export const signups = pgTable(
  "signups",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    signupAt: timestamp("signup_at", { withTimezone: true }).notNull().defaultNow(),
    withdrawn: boolean("withdrawn").notNull().default(false),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    // Cacheado al cierre: titular o suplente.
    finalStatus: finalStatusEnum("final_status"),
    // Orden manual asignado por el admin para el partido (1, 2, ... N)
    manualOrder: integer("manual_order"),
  },
  (t) => ({
    uniq: uniqueIndex("signups_match_player_uniq").on(t.matchId, t.playerId),
    byMatch: index("signups_match_idx").on(t.matchId),
  })
);

// ─── teams ────────────────────────────────────────────────────────────────
export const teams = pgTable(
  "teams",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    team: teamEnum("team").notNull(),
    playerId: integer("player_id").references(() => players.id, { onDelete: "set null" }),
    // Para invitados que no son players: guardamos nombre suelto.
    guestName: text("guest_name"),
    isGuest: boolean("is_guest").notNull().default(false),
  },
  (t) => ({
    byMatch: index("teams_match_idx").on(t.matchId),
  })
);

// ─── results ──────────────────────────────────────────────────────────────
export const results = pgTable("results", {
  id: serial("id").primaryKey(),
  matchId: integer("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  scoreA: integer("score_a").notNull().default(0),
  scoreB: integer("score_b").notNull().default(0),
  result: resultEnum("result").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── push_subscriptions ───────────────────────────────────────────────────
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: serial("id").primaryKey(),
    playerId: integer("player_id").references(() => players.id, { onDelete: "set null" }),
    endpoint: text("endpoint").notNull(),
    keys: jsonb("keys").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    endpointUniq: uniqueIndex("push_endpoint_uniq").on(t.endpoint),
  })
);

// ─── attendance_log ───────────────────────────────────────────────────────
export const attendanceLog = pgTable("attendance_log", {
  id: serial("id").primaryKey(),
  playerId: integer("player_id")
    .notNull()
    .references(() => players.id, { onDelete: "cascade" }),
  matchId: integer("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  attended: boolean("attended").notNull().default(true),
});

// ─── Tipos inferidos ──────────────────────────────────────────────────────
export type Player = typeof players.$inferSelect;
export type NewPlayer = typeof players.$inferInsert;
export type Group = typeof groups.$inferSelect;
export type NewGroup = typeof groups.$inferInsert;
export type GroupMember = typeof groupMembers.$inferSelect;
export type JoinRequest = typeof joinRequests.$inferSelect;
export type Match = typeof matches.$inferSelect;
export type Signup = typeof signups.$inferSelect;
export type Team = typeof teams.$inferSelect;
export type Result = typeof results.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;

// ─── match_notes ──────────────────────────────────────────────────────────
export const matchNotes = pgTable("match_notes", {
  id: serial("id").primaryKey(),
  matchId: integer("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  playerId: integer("player_id")
    .notNull()
    .references(() => players.id, { onDelete: "cascade" }),
  note: text("note").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── match_votes ──────────────────────────────────────────────────────────
export const voteCategoryEnum = pgEnum("vote_category", ["mvp", "tronco", "gol"]);

export const matchVotes = pgTable(
  "match_votes",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    voterId: integer("voter_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    categoryId: voteCategoryEnum("category_id").notNull(),
    candidateId: integer("candidate_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    // Un jugador solo puede votar una vez por categoría en un partido
    uniqVote: uniqueIndex("match_votes_uniq").on(t.matchId, t.voterId, t.categoryId),
  })
);

// ─── match_third_half ─────────────────────────────────────────────────────
export const matchThirdHalf = pgTable(
  "match_third_half",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    staying: boolean("staying").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniqPlayerMatch: uniqueIndex("match_third_half_uniq").on(t.matchId, t.playerId),
  })
);

// ─── group_player_comments ────────────────────────────────────────────────
export const groupPlayerComments = pgTable(
  "group_player_comments",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    comment: text("comment").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    matchId: integer("match_id").references(() => matches.id, { onDelete: "set null" }),
  },
  (t) => ({
    uniqPlayerGroup: uniqueIndex("group_player_comments_uniq").on(t.groupId, t.playerId),
    byGroup: index("group_player_comments_group_idx").on(t.groupId),
  })
);

export type MatchNote = typeof matchNotes.$inferSelect;
export type MatchVote = typeof matchVotes.$inferSelect;
export type MatchThirdHalf = typeof matchThirdHalf.$inferSelect;
export type GroupPlayerComment = typeof groupPlayerComments.$inferSelect;

// ─── player_credentials ───────────────────────────────────────────────────
export const playerCredentials = pgTable(
  "player_credentials",
  {
    id: serial("id").primaryKey(),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniqEmail: uniqueIndex("player_credentials_email_uniq").on(t.email),
    byPlayer: index("player_credentials_player_idx").on(t.playerId),
  })
);

export type PlayerCredential = typeof playerCredentials.$inferSelect;

// ─── match_payments ───────────────────────────────────────────────────────
export const matchPayments = pgTable("match_payments", {
  id: serial("id").primaryKey(),
  matchId: integer("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" })
    .unique(),
  totalPrice: integer("total_price").notNull().default(0),
  paymentAlias: text("payment_alias"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── player_payments ──────────────────────────────────────────────────────
export const playerPayments = pgTable(
  "player_payments",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    paid: boolean("paid").notNull().default(false),
    notified: boolean("notified").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniq: uniqueIndex("player_payments_uniq").on(t.matchId, t.playerId),
    byMatch: index("player_payments_match_idx").on(t.matchId),
  })
);

// ─── match_goals ──────────────────────────────────────────────────────────
export const matchGoals = pgTable(
  "match_goals",
  {
    id: serial("id").primaryKey(),
    matchId: integer("match_id")
      .notNull()
      .references(() => matches.id, { onDelete: "cascade" }),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    goals: integer("goals").notNull().default(1),
    assists: integer("assists").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniq: uniqueIndex("match_goals_player_match_uniq").on(t.matchId, t.playerId),
    byMatch: index("match_goals_match_idx").on(t.matchId),
    byPlayer: index("match_goals_player_idx").on(t.playerId),
  })
);

export type MatchPayment = typeof matchPayments.$inferSelect;
export type PlayerPayment = typeof playerPayments.$inferSelect;
export type MatchGoal = typeof matchGoals.$inferSelect;

// ─── name_change_requests ──────────────────────────────────────────────────
export const nameChangeRequests = pgTable(
  "name_change_requests",
  {
    id: serial("id").primaryKey(),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    currentName: text("current_name").notNull(),
    requestedName: text("requested_name").notNull(),
    groupId: integer("group_id").references(() => groups.id, { onDelete: "set null" }),
    status: text("status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: integer("resolved_by").references(() => players.id, { onDelete: "set null" }),
  },
  (t) => ({
    byStatus: index("name_change_requests_status_idx").on(t.status),
    byPlayer: index("name_change_requests_player_idx").on(t.playerId),
  })
);

export type NameChangeRequest = typeof nameChangeRequests.$inferSelect;

// ─── subscription_transactions (Pagos PRO / Webhooks Idempotentes) ────────
export const subscriptionTransactions = pgTable(
  "subscription_transactions",
  {
    id: serial("id").primaryKey(),
    provider: text("provider").notNull(), // 'mercadopago' | 'stripe' | 'manual'
    externalEventId: text("external_event_id").notNull(),
    paymentId: text("payment_id"),
    groupId: integer("group_id").references(() => groups.id, { onDelete: "cascade" }),
    playerId: integer("player_id").references(() => players.id, { onDelete: "set null" }),
    planId: text("plan_id").notNull(), // 'pro_monthly' | 'pro_annual' | 'pro_lifetime'
    amount: integer("amount").notNull().default(0),
    currency: text("currency").notNull().default("ARS"),
    status: text("status").notNull(), // 'approved' | 'pending' | 'rejected' | 'cancelled'
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniqEvent: uniqueIndex("subscription_tx_event_uniq").on(t.externalEventId),
    byGroup: index("subscription_tx_group_idx").on(t.groupId),
  })
);

export type SubscriptionTransaction = typeof subscriptionTransactions.$inferSelect;



// ─── rate_limits (contador de ventana fija para login, registro e IA) ─────
// La crea src/lib/rate-limit.ts con CREATE TABLE IF NOT EXISTS; está acá para que
// `db:push` la conozca y no la proponga borrar.
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
  count: integer("count").notNull().default(0),
});

// ─── password_reset_tokens (recuperación de contraseña por email) ─────────
// Se guarda solo el hash SHA-256 del token; el token en claro viaja únicamente en el email.
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    playerId: integer("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tokenUniq: uniqueIndex("password_reset_token_uniq").on(t.tokenHash),
    byPlayer: index("password_reset_player_idx").on(t.playerId),
  })
);

// ─── team_polls (encuesta de alternativas de equipos) ─────────────────────
// options: [{ teamA: [{playerId, isGuest, name}], teamB: [...], diff }]
// votes:   { "<playerId>": <índice de opción> }
export const teamPolls = pgTable("team_polls", {
  id: serial("id").primaryKey(),
  matchId: integer("match_id")
    .notNull()
    .unique("team_polls_match_uniq")
    .references(() => matches.id, { onDelete: "cascade" }),
  options: jsonb("options").notNull(),
  votes: jsonb("votes").notNull().default({}),
  status: text("status").notNull().default("open"), // 'open' | 'chosen'
  chosenIndex: integer("chosen_index"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── match_lineup_changes (bajas con equipos armados, para avisar al admin) ─
export const matchLineupChanges = pgTable("match_lineup_changes", {
  id: serial("id").primaryKey(),
  matchId: integer("match_id")
    .notNull()
    .references(() => matches.id, { onDelete: "cascade" }),
  summary: text("summary").notNull(),
  dismissed: boolean("dismissed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ─── championship_photos (fotos del torneo, visibles para el grupo) ───────
// photo_key identifica el torneo (inicio del campeonato); data = imagen en base64 (comprimida en el
// navegador, ≤ 600 KB). Sin almacenamiento de archivos externo.
export const championshipPhotos = pgTable(
  "championship_photos",
  {
    id: serial("id").primaryKey(),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    photoKey: text("photo_key").notNull(),
    mime: text("mime").notNull(),
    data: text("data").notNull(),
    caption: text("caption"),
    uploadedBy: integer("uploaded_by").references(() => players.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    byGroupKey: index("championship_photos_group_key_idx").on(t.groupId, t.photoKey),
  })
);
