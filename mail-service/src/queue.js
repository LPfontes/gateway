import IORedis from 'ioredis';
import { Queue } from 'bullmq';
import { CONFIG } from './config.js';

let redisConnection = null;
let emailQueue = null;

export function getRedisConnection() {
  if (!redisConnection) {
    redisConnection = new IORedis(CONFIG.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true
    });
  }
  return redisConnection;
}

export function getEmailQueue() {
  if (!emailQueue) {
    emailQueue = new Queue(CONFIG.queueName, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 5000
        },
        removeOnComplete: {
          age: 24 * 3600,
          count: 1000
        },
        removeOnFail: {
          age: 7 * 24 * 3600
        }
      }
    });
  }
  return emailQueue;
}

export async function enfileirarEmail(payload) {
  const queue = getEmailQueue();
  const options = {};

  if (payload.idempotencyKey) {
    options.jobId = String(payload.idempotencyKey);
  }

  const job = await queue.add('send-email', payload, options);
  return {
    jobId: job.id,
    status: 'queued'
  };
}

export async function consultarStatusEmail(jobId) {
  const queue = getEmailQueue();
  const job = await queue.getJob(jobId);
  if (!job) return null;

  const state = await job.getState();
  return {
    jobId: job.id,
    status: state,
    attemptsMade: job.attemptsMade,
    failedReason: job.failedReason || null,
    timestamp: job.timestamp,
    finishedOn: job.finishedOn || null
  };
}

export async function verificarSaudeRedis() {
  try {
    const pong = await getRedisConnection().ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

export async function fecharFila() {
  if (emailQueue) {
    await emailQueue.close();
    emailQueue = null;
  }
  if (redisConnection) {
    await redisConnection.quit();
    redisConnection = null;
  }
}
