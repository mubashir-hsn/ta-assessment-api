import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '../config';
import { logger } from '../logger';
import db from '../db/connection';

let connection: IORedis | null = null;

function getConnection(): IORedis {
  if (!connection) {
    connection = new IORedis({
      host: config.redis.host,
      port: config.redis.port,
      maxRetriesPerRequest: null, // required by BullMQ
    });
  }
  return connection;
}

// lazy-init queues so tests don't need redis
let scanQueue: Queue | null = null;
let notifyQueue: Queue | null = null;

function getScanQueue(): Queue {
  if (!scanQueue) {
    scanQueue = new Queue('file-scan', { connection: getConnection() });
  }
  return scanQueue;
}

function getNotifyQueue(): Queue {
  if (!notifyQueue) {
    notifyQueue = new Queue('notify-reviewer', { connection: getConnection() });
  }
  return notifyQueue;
}

export async function enqueueSubmissionJobs(submissionId: string) {
  await getScanQueue().add('scan', { submissionId }, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  });

  await getNotifyQueue().add('notify', { submissionId }, {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  });

  logger.info({ submissionId }, 'Background jobs enqueued');
}

export function startWorkers() {
  const conn = getConnection();

  const scanWorker = new Worker('file-scan', async (job: Job) => {
    const { submissionId } = job.data;
    logger.info({ submissionId, jobId: job.id }, 'File scan started');

    // stub: in production this would call a virus scanning API
    // simulate processing time
    await new Promise((r) => setTimeout(r, 500));

    // mark as clean (in a real system this would depend on scan result)
    await db('submissions')
      .where('id', submissionId)
      .update({ scan_status: 'clean', updated_at: new Date() });

    logger.info({ submissionId }, 'File scan complete — marked clean');
  }, {
    connection: conn,
    concurrency: 5,
  });

  const notifyWorker = new Worker('notify-reviewer', async (job: Job) => {
    const { submissionId } = job.data;
    logger.info({ submissionId, jobId: job.id }, 'Reviewer notification started');

    // stub: would send email via SendGrid/SES
    const submission = await db('submissions')
      .join('candidates', 'submissions.candidate_id', 'candidates.id')
      .join('assessment_briefs', 'submissions.assessment_id', 'assessment_briefs.id')
      .where('submissions.id', submissionId)
      .select('candidates.name', 'assessment_briefs.title')
      .first();

    if (submission) {
      logger.info({
        submissionId,
        candidateName: submission.name,
        assessmentTitle: submission.title,
      }, 'Email notification sent (stubbed)');
    }
  }, {
    connection: conn,
    concurrency: 3,
  });

  // dead-letter handling: on permanent failure, mark submission as needing attention
  scanWorker.on('failed', async (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts || 3)) {
      logger.error({ submissionId: job.data.submissionId, err }, 'File scan permanently failed — marking needs_attention');
      await db('submissions')
        .where('id', job.data.submissionId)
        .update({ scan_status: 'error', updated_at: new Date() });
    }
  });

  notifyWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Notify worker failed');
  });

  logger.info('Background workers started');

  return { scanWorker, notifyWorker };
}

export async function closeQueues() {
  if (scanQueue) await scanQueue.close();
  if (notifyQueue) await notifyQueue.close();
  if (connection) await connection.quit();
  connection = null;
  scanQueue = null;
  notifyQueue = null;
}
