import { sqliteTable, text, real, integer, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
export const regions = sqliteTable('regions', {
  id: text('id').primaryKey(), name: text('name').notNull(), district: text('district').notNull(),
  latitude: real('latitude').notNull(), longitude: real('longitude').notNull(), radius_km: integer('radius_km').notNull(),
  commodity: text('commodity').notNull(), variety: text('variety').notNull(), updated_at: text('updated_at').notNull(),
  confirmed_at: text('confirmed_at'), area_evidence: text('area_evidence'),
});
export const snapshots = sqliteTable('snapshots', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), scope: text('scope').notNull(),
  provider: text('provider').notNull(), payload: text('payload').notNull(), fetched_at: text('fetched_at').notNull(),
}, t => [uniqueIndex('snapshot_scope_provider').on(t.region_id, t.scope, t.provider)]);
export const runs = sqliteTable('ingestion_runs', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), provider: text('provider').notNull(),
  status: text('status').notNull(), count: integer('count').notNull(), message: text('message').notNull(), created_at: text('created_at').notNull(),
}, t => [index('runs_region_time').on(t.region_id, t.created_at)]);
export const prices = sqliteTable('market_prices', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), commodity: text('commodity').notNull(),
  variety: text('variety').notNull(), date: text('date').notNull(), price: real('price').notNull(), source: text('source').notNull(),
  ingested_at: text('ingested_at').notNull(),
}, t => [uniqueIndex('price_series_date').on(t.region_id, t.commodity, t.variety, t.date)]);
export const forecasts = sqliteTable('forecast_runs', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), commodity: text('commodity').notNull(),
  variety: text('variety').notNull(), payload: text('payload').notNull(), created_at: text('created_at').notNull(),
  invalidated_at: text('invalidated_at'),
}, t => [index('forecasts_region_time').on(t.region_id, t.created_at)]);
export const evaluations = sqliteTable('research_evaluations', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), commodity: text('commodity').notNull(),
  variety: text('variety').notNull(), payload: text('payload').notNull(), created_at: text('created_at').notNull(), invalidated_at: text('invalidated_at'),
});
export const participants = sqliteTable('participants', {
  id: text('id').primaryKey(), region_id: text('region_id').notNull(), name: text('name').notNull(), phone: text('phone').notNull(),
  language: text('language').notNull(), consent: text('consent').notNull(), consent_at: text('consent_at').notNull(),
  consent_evidence: text('consent_evidence').notNull(), created_at: text('created_at').notNull(),
}, t => [uniqueIndex('participant_phone').on(t.phone)]);
export const consentEvents = sqliteTable('consent_events', {
  id: text('id').primaryKey(), participant_id: text('participant_id').notNull(), consent: text('consent').notNull(),
  evidence: text('evidence').notNull(), created_at: text('created_at').notNull(),
});
export const messageDrafts = sqliteTable('message_drafts', {
  id: text('id').primaryKey(), participant_id: text('participant_id').notNull(), region_id: text('region_id').notNull(),
  text: text('text').notNull(), language: text('language').notNull(), status: text('status').notNull(), created_at: text('created_at').notNull(),
});
export const pilotFeedback = sqliteTable('pilot_feedback', {
  id: text('id').primaryKey(), participant_id: text('participant_id').notNull(), kind: text('kind').notNull(), note: text('note').notNull(),
  sale_price: real('sale_price'), sale_date: text('sale_date'), created_at: text('created_at').notNull(),
});
export const boundaryReviews = sqliteTable('boundary_reviews', {
  id: integer('id').primaryKey({autoIncrement:true}), region_id: text('region_id').notNull(),
  scope: text('scope').notNull(), dataset_version: text('dataset_version').notNull(), feature_id: text('feature_id').notNull(),
  status: text('status').notNull(), evidence_source: text('evidence_source').notNull(), notes: text('notes').notNull(),
  reviewer: text('reviewer').notNull(), review_date: text('review_date').notNull(), created_at: text('created_at').notNull(),
}, t => [index('boundary_review_lookup').on(t.region_id,t.scope,t.dataset_version,t.feature_id,t.id)]);
