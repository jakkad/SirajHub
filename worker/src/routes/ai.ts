import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { createDb } from "../db/client";
import { aiCache, aiJobs, items } from "../db/schema";
import { resolveAiQueueIntervalMinutes } from "../lib/user-settings";
import {
  computeFinalSuggestMetric,
  getLatestJob,
  getManualBoost,
  getRecentBoost,
  getRunAfterFromInterval,
  getTrendingBoost,
  isRecommendationEligible,
  listJobs,
  processAiQueue,
  queueAiJob,
  repeatAiJob,
  retryAiJob,
  serializeJob,
  type AiJobType,
} from "../services/ai-queue";
import type { Env } from "../types";

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type Variables = { userId: string };

const router = new Hono<{ Bindings: Env; Variables: Variables }>();

function normalizeAnalysisResult(value: unknown) {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const toText = (entry: unknown) => (typeof entry === "string" ? entry : "");
  const toList = (entry: unknown) =>
    Array.isArray(entry) ? entry.filter((item): item is string => typeof item === "string") : [];

  return {
    summary: toText(record.summary),
    contentAnalysis: toText(record.contentAnalysis),
    tagSuggestions: toList(record.tagSuggestions),
    topicSuggestions: toList(record.topicSuggestions),
  };
}

router.get("/analyze/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);

  await processAiQueue(c.env);

  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.id, id), eq(items.userId, userId)));

  if (!item) return c.json({ error: "Not found" }, 404);

  const [cached] = await db
    .select()
    .from(aiCache)
    .where(and(eq(aiCache.contentId, id), eq(aiCache.analysisType, "summary")));

  const isFresh =
    cached &&
    Date.now() - cached.createdAt < CACHE_MAX_AGE_MS &&
    item.updatedAt <= cached.createdAt;

  const latestJob = await getLatestJob(db, userId, "analyze_item", id);

  return c.json({
    cached: Boolean(isFresh),
    result: cached ? normalizeAnalysisResult(JSON.parse(cached.result)) : null,
    savedAt: cached?.createdAt ?? null,
    modelUsed: cached?.modelUsed ?? null,
    job: latestJob ? serializeJob(latestJob) : null,
  });
});

router.post("/analyze/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);

  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.id, id), eq(items.userId, userId)));

  if (!item) return c.json({ error: "Not found" }, 404);

  const [cached] = await db
    .select()
    .from(aiCache)
    .where(and(eq(aiCache.contentId, id), eq(aiCache.analysisType, "summary")));

  const intervalMinutes = await resolveAiQueueIntervalMinutes(db, userId);
  const job = await queueAiJob(
    db,
    userId,
    "analyze_item",
    { itemId: id },
    getRunAfterFromInterval(intervalMinutes),
    id
  );

  await processAiQueue(c.env);
  const latestJob = await getLatestJob(db, userId, "analyze_item", id);

  return c.json({
    queued: true,
    result: cached ? normalizeAnalysisResult(JSON.parse(cached.result)) : null,
    savedAt: cached?.createdAt ?? null,
    modelUsed: cached?.modelUsed ?? null,
    intervalMinutes,
    job: serializeJob(latestJob ?? job),
  });
});

router.post("/score/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);

  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.id, id), eq(items.userId, userId)));

  if (!item) return c.json({ error: "Not found" }, 404);

  const intervalMinutes = await resolveAiQueueIntervalMinutes(db, userId);
  const job = await queueAiJob(
    db,
    userId,
    "score_item",
    { itemId: id },
    getRunAfterFromInterval(intervalMinutes),
    id
  );

  await processAiQueue(c.env);
  const latestJob = await getLatestJob(db, userId, "score_item", id);

  return c.json({
    queued: true,
    intervalMinutes,
    job: serializeJob(latestJob ?? job),
  });
});

router.get("/next", async (c) => {
  const userId = c.get("userId");
  const db = createDb(c.env.DB);
  const contentType = c.req.query("content_type");

  const now = Date.now();
  const filters = [eq(items.userId, userId), eq(items.status, "suggestions")];
  if (contentType) filters.push(eq(items.contentType, contentType));

  const scoreJobs = await db.select().from(aiJobs)
    .where(and(
      eq(aiJobs.userId, userId),
      eq(aiJobs.jobType, "score_item"),
      inArray(aiJobs.status, ["queued", "processing"]),
      inArray(aiJobs.itemId, db.select({ id: items.id }).from(items).where(and(...filters)))
    ))
    .orderBy(desc(aiJobs.createdAt));
  const rankingItems = await db.select().from(items).where(and(...filters));

  const eligibleItems = rankingItems.filter((item) => isRecommendationEligible(item, now));
  const eligibleIds = new Set(eligibleItems.map((item) => item.id));
  const relevantJobs = scoreJobs.filter((job) => job.itemId && eligibleIds.has(job.itemId));
  const activeScoreJob = relevantJobs.find((job) => job.status === "processing") ?? relevantJobs[0];

  if (relevantJobs.some((job) => job.status === "queued" && job.runAfter <= now)) {
    c.executionCtx.waitUntil(processAiQueue(c.env));
  }

  const result = eligibleItems
    .map((item) => ({ ...item, score: computeFinalSuggestMetric(item, now) }))
    .sort((a, b) => {
      const scoreDifference = (b.score ?? -1) - (a.score ?? -1);
      if (scoreDifference !== 0) return scoreDifference;
      if ((b.suggestMetricUpdatedAt ?? 0) !== (a.suggestMetricUpdatedAt ?? 0)) {
        return (b.suggestMetricUpdatedAt ?? 0) - (a.suggestMetricUpdatedAt ?? 0);
      }
      if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
      return a.title.localeCompare(b.title);
    })
    .map((item) => ({
      id: item.id,
      score: item.score,
      baseScore: item.suggestMetricBase,
      explanation: item.suggestMetricReason,
      boosts: {
        recent: getRecentBoost(item.createdAt, item.status, now),
        trending: getTrendingBoost(item.trendingBoostEnabled),
        manual: getManualBoost(item.manualBoost),
      },
      pending: item.suggestMetricBase == null,
      updatedAt: item.suggestMetricUpdatedAt,
      needsMoreInfo: item.suggestMetricNeedsMoreInfo,
      moreInfoRequest: item.suggestMetricMoreInfoRequest,
      modelUsed: item.suggestMetricModelUsed,
      hidden: item.hiddenFromRecommendations,
      cooldownUntil: item.cooldownUntil,
    }));

  return c.json({
    result,
    savedAt: result[0]?.updatedAt ?? null,
    modelUsed: result[0]?.modelUsed ?? null,
    job: activeScoreJob ? serializeJob(activeScoreJob) : null,
  });
});

router.get("/jobs", async (c) => {
  const userId = c.get("userId");
  const db = createDb(c.env.DB);
  await processAiQueue(c.env);
  const jobs = await listJobs(db, userId);
  const itemIds = jobs.map((job) => job.itemId).filter((value): value is string => Boolean(value));

  const relatedItems =
    itemIds.length > 0
      ? await db
          .select({ id: items.id, title: items.title })
          .from(items)
          .where(inArray(items.id, itemIds))
      : [];

  const titleById = Object.fromEntries(relatedItems.map((item) => [item.id, item.title]));

  return c.json({
    jobs: jobs.map((job) => ({
      ...serializeJob(job),
      itemTitle: job.itemId ? titleById[job.itemId] ?? null : null,
    })),
  });
});

router.post("/jobs/:id/retry", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);
  const job = await retryAiJob(db, userId, id);

  if (!job) {
    return c.json({ error: "Job not found" }, 404);
  }

  await processAiQueue(c.env);
  const jobs = await listJobs(db, userId);
  const latest = jobs.find((entry) => entry.id === id) ?? job;

  return c.json({
    ok: true,
    job: serializeJob(latest),
  });
});

router.post("/jobs/:id/repeat", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);
  const job = await repeatAiJob(db, userId, id);

  if (!job) {
    return c.json({ error: "Completed job not found" }, 404);
  }

  await processAiQueue(c.env);
  const latest = await getLatestJob(db, userId, job.jobType as AiJobType, job.itemId ?? undefined);

  return c.json({
    ok: true,
    job: serializeJob(latest ?? job),
  });
});

router.delete("/jobs/:id", async (c) => {
  const userId = c.get("userId");
  const id = c.req.param("id");
  const db = createDb(c.env.DB);

  const [job] = await db
    .select()
    .from(aiJobs)
    .where(and(eq(aiJobs.id, id), eq(aiJobs.userId, userId)));

  if (!job) {
    return c.json({ error: "Job not found" }, 404);
  }

  if (job.status !== "queued" && job.status !== "failed") {
    return c.json({ error: "Only queued or failed jobs can be deleted" }, 400);
  }

  await db.delete(aiJobs).where(eq(aiJobs.id, id));

  return c.json({ ok: true });
});

export default router;
