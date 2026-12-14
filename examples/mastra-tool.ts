import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { summarize } from '../sdk/index.mjs';

const identity = z.object({
  project: z.string().min(1),
  issue: z.string().min(1).nullable().optional(),
  runId: z.string().min(1),
  model: z.string().min(1),
});
const token = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const rate = z.string().regex(/^\d{1,18}(\.\d{1,3})?$/);

export const issueCostTool = createTool({
  id: 'issue-cost-report',
  description: 'Compute known cost and pricing coverage from normalized AI usage records.',
  inputSchema: z.object({
    prices: z.record(z.string(), z.object({ input: rate, output: rate })),
    runs: z.array(z.discriminatedUnion('usageStatus', [
      identity.extend({ usageStatus: z.literal('reported'), inputTokens: token, outputTokens: token }),
      identity.extend({ usageStatus: z.literal('unreported') }),
      identity.extend({ usageStatus: z.literal('unsplittable') }),
    ])),
  }),
  execute: async input => summarize(input),
});
