/** Wire protocol. Every inbound message is validated with these schemas. */
import { z } from 'zod';
import { PROTOCOL_VERSION } from './constants.ts';

const requestId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const fen = z.string().min(10).max(100);
const uci = z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/);

export const contextSchema = z.object({
  source: z.enum(['webapp', 'userscript']),
  /** Userscript requests must come from the analysis board. */
  page: z.literal('analysis').optional(),
}).strict();

export const analyzeSchema = z.object({
  requestId,
  fen,
  depth: z.number().int().min(1).max(30).optional(),
  multipv: z.number().int().min(1).max(5).optional(),
  previous: z.object({ fen, move: uci }).strict().optional(),
  context: contextSchema,
}).strict();

export const explainSchema = z.object({
  requestId,
  analysisId: z.string().uuid(),
  language: z.enum(['hu', 'en']).optional(),
}).strict();

export const gameSchema = z.object({
  requestId,
  pgn: z.string().min(2).max(100_000),
  depth: z.number().int().min(4).max(24).optional(),
  context: contextSchema,
}).strict();

export const fairplaySchema = z.object({
  holder: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  active: z.boolean(),
}).strict();

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auth'), token: z.string().min(10).max(600), protocol: z.literal(PROTOCOL_VERSION) }).strict(),
  z.object({ type: z.literal('ping'), t: z.number() }).strict(),
  analyzeSchema.extend({ type: z.literal('analyze') }),
  z.object({ type: z.literal('cancel'), requestId }).strict(),
  explainSchema.extend({ type: z.literal('explain') }),
  gameSchema.extend({ type: z.literal('analyze_game') }),
  z.object({ type: z.literal('history'), requestId, limit: z.number().int().min(1).max(50).optional() }).strict(),
  z.object({ type: z.literal('status'), requestId }).strict(),
  fairplaySchema.extend({ type: z.literal('fairplay') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type AnalyzeRequest = z.infer<typeof analyzeSchema>;
export type GameRequest = z.infer<typeof gameSchema>;
export type ExplainRequest = z.infer<typeof explainSchema>;

export const settingsSchema = z.object({
  engine: z.object({
    depth: z.number().int().min(1).max(30),
    multipv: z.number().int().min(1).max(5),
    movetimeMs: z.number().int().min(100).max(60_000),
    gameDepth: z.number().int().min(4).max(24),
    threads: z.number().int().min(1).max(64),
    hashMb: z.number().int().min(16).max(1024),
    poolSize: z.number().int().min(1).max(4),
    cpuLimitPercent: z.number().int().min(10).max(100),
  }).strict(),
  ai: z.object({
    enabled: z.boolean(),
    model: z.string().regex(/^@(cf|hf)\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/).max(120),
    language: z.enum(['hu', 'en']),
  }).strict(),
  history: z.object({
    enabled: z.boolean(),
    maxAnalyses: z.number().int().min(10).max(5000),
  }).strict(),
}).strict();

export type ErrorCode =
  | 'BAD_MESSAGE' | 'AUTH_FAILED' | 'FORBIDDEN' | 'INVALID_FEN' | 'INVALID_PGN' | 'INVALID_MOVE'
  | 'DUPLICATE_REQUEST' | 'RATE_LIMITED' | 'ENGINE_UNAVAILABLE' | 'ENGINE_ERROR' | 'QUEUE_FULL'
  | 'NOT_FOUND' | 'FAIRPLAY_LOCK' | 'BUSY' | 'CANCELLED' | 'INTERNAL' | 'TIMEOUT' | 'OFFLINE';
