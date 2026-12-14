export const FACTORY_RUN_ENDED: 'factory.run.ended';

export interface UsdRate {
  /** USD per million input tokens, as a nonnegative decimal with up to 18 whole and 3 fractional digits. */
  input: string;
  /** USD per million output tokens, as a nonnegative decimal with up to 18 whole and 3 fractional digits. */
  output: string;
  /** Use only when the directional totals and rates already cover the provider's special token classes. */
  tokenPolicy?: 'flat';
}
export type PriceTable = Readonly<Record<string, UsdRate>>;

type RunIdentity = { project: string; issue?: string | null; runId: string; model: string };
export type NormalizedRun = RunIdentity & (
  | { usageStatus: 'reported'; inputTokens: number; outputTokens: number }
  | { usageStatus: 'unreported' | 'unsplittable'; inputTokens?: number; outputTokens?: number }
);
export interface NormalizedInput {
  runs: readonly NormalizedRun[];
  prices: PriceTable;
}

export interface FactoryScope {
  orgId: string;
  factoryProjectId: string;
}
export interface FactoryTokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
  cacheCreationInputTokens?: number;
  cacheCreationInputTokens5m?: number;
  cacheCreationInputTokens1h?: number;
}
export type FactoryRunUsage = { status: 'unreported' } | {
  status: 'recorded';
  totals: FactoryTokenUsage;
  steps: readonly FactoryTokenUsage[];
  stepCount: number;
  stepsTruncated?: number;
  sharedWithKickoffIds?: readonly string[];
};
export interface FactoryAuditEvent {
  id: string;
  action: string;
  targets: readonly { type: string; id: string; name?: string }[];
  metadata?: { kickoffId?: string; sessionId?: string; role?: string; startedAt?: number; usage?: FactoryRunUsage; [key: string]: unknown };
  orgId?: string;
  factoryProjectId?: string | null;
  actorId?: string;
  actorType?: string;
  occurredAt?: string | Date;
  projectRepositoryId?: string | null;
  context?: object;
}
export interface FactoryAuditPage {
  events: readonly FactoryAuditEvent[];
  actors?: Readonly<Record<string, { id: string; name: string; avatarUrl?: string }>>;
  nextCursor?: string;
}
export interface FactoryWorkItem extends Partial<FactoryScope> {
  id: string;
  externalSource?: { integrationId?: string; type?: string; externalId?: string; workspaceId?: string; url?: string } | null;
}
export interface FactorySessionLink extends Partial<FactoryScope> {
  sessionId: string;
  workItemId: string;
}
export interface FactoryRunModel extends Partial<FactoryScope> {
  kickoffId: string;
  model: string;
  /** Explicit approved tariff for this kickoff. Omit to use historical selection when configured. */
  priceKey?: string;
  source?: string;
}
export interface VerifiedInterval extends Partial<FactoryScope> {
  effectiveFrom: string;
  effectiveUntil?: string | null;
  source?: string;
}
export interface FactoryModelInterval extends VerifiedInterval { sessionId: string; model: string }
export interface FactoryPriceInterval extends VerifiedInterval { model: string; priceKey: string }
export interface FactoryInput extends FactoryAuditPage {
  prices: PriceTable;
  scope?: FactoryScope;
  workItems?: readonly FactoryWorkItem[];
  sessionLinks?: readonly FactorySessionLink[];
  runModels?: readonly FactoryRunModel[];
  modelHistory?: readonly FactoryModelInterval[];
  priceHistory?: readonly FactoryPriceInterval[];
  /** UTC month of run end. Shared groups are resolved before applying filters. */
  period?: string;
  workItemId?: string;
}

export type NormalizedReason = 'unreported' | 'unsplittable' | 'unknown_model_price';
export type FactoryReason = NormalizedReason | 'invalid_usage' | 'unknown_model' | 'unsupported_token_pricing' | 'historical_price_unavailable';
export interface IssueSummary<Reason extends string = NormalizedReason> {
  project: string;
  issue: string | null;
  runs: number;
  pricedRuns: number;
  reportedInputTokens: string;
  reportedOutputTokens: string;
  estimatedKnownCostUSD: string;
  complete: boolean;
  unknownReasons: Partial<Record<Reason, number>>;
}
export interface UnknownRun<Reason extends string = NormalizedReason> {
  project: string;
  issue: string | null;
  runId: string;
  reason: Reason;
}
export interface Report<Reason extends string = NormalizedReason> {
  currency: 'USD';
  uniqueRuns: number;
  duplicateRuns: number;
  estimatedKnownCostUSD: string;
  complete: boolean;
  unknownRuns: UnknownRun<Reason>[];
  issues: IssueSummary<Reason>[];
}
export interface FactoryRunDetail {
  orgId: string;
  project: string;
  issue: string | null;
  runId: string;
  auditEventId: string;
  kickoffId: string | null;
  sessionId: string | null;
  workItemId: string | null;
  role: string | null;
  model: string | null;
  priceKey: string | null;
  occurredAt: string | null;
  modelEvidence: 'kickoff' | 'session_history' | null;
  modelSource: string | null;
  priceEvidence: 'explicit' | 'history' | 'table' | null;
  priceSource: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: string | null;
  estimatedCostUSD: string | null;
  reason: FactoryReason | null;
}
export interface SharedUsageGroup {
  orgId: string;
  project: string;
  kickoffIds: string[];
  observedRuns: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: string | null;
}
export interface FactoryReport extends Report<FactoryReason> {
  source: 'mastra-factory';
  period?: string;
  undatedRuns?: number;
  ignoredEvents: number;
  unattributedRuns: number;
  hasMoreAuditEvents: boolean;
  sharedGroups: SharedUsageGroup[];
  runs: FactoryRunDetail[];
  unknownRuns: (UnknownRun<FactoryReason> & { orgId: string; auditEventId: string })[];
  issues: (IssueSummary<FactoryReason> & { orgId: string; reportedTotalTokens: string; runsWithTotals: number })[];
}

export function summarize(input: NormalizedInput): Report;
export function summarizeFactory(input: FactoryInput): FactoryReport;
export function analyze(input: FactoryInput): FactoryReport;
export function analyze(input: NormalizedInput): Report;
/** Validate an untrusted JSON document and dispatch to the appropriate report engine. */
export function analyze(input: unknown): Report | FactoryReport;
export function collectFactoryAudit(
  loadPage: (options: { before?: string; signal?: AbortSignal }) => FactoryAuditPage | Promise<FactoryAuditPage>,
  options?: { maxPages?: number; signal?: AbortSignal },
): Promise<{ events: FactoryAuditEvent[] }>;
