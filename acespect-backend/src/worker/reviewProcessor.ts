import { prisma } from '../lib/prisma';
import { ReviewJobData } from '../lib/queue';

/**
 * Processor for one review job: marks it DONE. No automatic check is connected, so nothing is sent anywhere from here and no findings are
 * saved (AgentResult and ReviewSummary only hold older rows). Throwing lets the queue retry with backoff.
 */
export async function processReview(job: { id: string; data: ReviewJobData }): Promise<void> {
  const now = new Date();
  await prisma.reviewJob.update({
    where: { id: job.data.reviewJobId },
    data: { status: 'DONE', attempts: { increment: 1 }, startedAt: now, finishedAt: now, error: null },
  });
}
