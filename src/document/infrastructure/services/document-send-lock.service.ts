import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bull';
import { randomUUID } from 'crypto';

export interface DocumentSendLockIdentity {
  nit: string;
  typeDocumentId: number;
  prefix?: string;
  number: string;
  resolutionNumber?: string;
}

export interface DocumentSendLockHandle {
  acquired: boolean;
  key: string;
  token?: string;
  backend: 'redis' | 'memory';
}

const DEFAULT_LOCK_TTL_MS = 150_000;
const REDIS_OP_TIMEOUT_MS = 1_500;
const RELEASE_LUA_SCRIPT =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

@Injectable()
export class DocumentSendLockService {
  private readonly logger = new Logger(DocumentSendLockService.name);
  private readonly lockTtlMs: number;
  private readonly memoryLocks = new Map<
    string,
    { token: string; expiresAt: number }
  >();

  constructor(
    @InjectQueue('mails_queue') private readonly queue: Queue,
    private readonly configService: ConfigService,
  ) {
    const configuredTtl = Number(
      this.configService.get<string>('DOCUMENT_SEND_LOCK_TTL_MS'),
    );
    this.lockTtlMs =
      Number.isFinite(configuredTtl) && configuredTtl > 0
        ? configuredTtl
        : DEFAULT_LOCK_TTL_MS;
  }

  extractPrefixFromHeader(header?: string): string {
    if (!header || typeof header !== 'string') {
      return '';
    }
    const parts = header.split('|');
    if (parts.length < 4 || !parts[3]) {
      return '';
    }
    return parts[3].split('-')[0]?.trim() || '';
  }

  buildKey(identity: DocumentSendLockIdentity): string {
    const nit = String(identity.nit ?? '').trim();
    const type = String(identity.typeDocumentId ?? '').trim();
    const prefix = (identity.prefix || identity.resolutionNumber || '')
      .trim()
      .toUpperCase();
    const number = String(identity.number ?? '').trim();
    return `doc_send_lock:${nit}:${type}:${prefix}:${number}`;
  }

  async acquire(
    identity: DocumentSendLockIdentity,
  ): Promise<DocumentSendLockHandle> {
    const token = randomUUID();
    const key = this.buildKey(identity);
    const redisClient = (this.queue as any)?.client;

    if (redisClient?.status === 'ready') {
      try {
        const result = await this.withTimeout(
          redisClient.set(key, token, 'PX', this.lockTtlMs, 'NX'),
          REDIS_OP_TIMEOUT_MS,
          'Timeout adquiriendo lock de documento en Redis',
        );

        if (result === 'OK') {
          return { acquired: true, key, token, backend: 'redis' };
        }
        return { acquired: false, key, backend: 'redis' };
      } catch (error: any) {
        this.logger.warn(
          `Error adquiriendo lock en Redis (${key}), usando fallback en memoria: ${error?.message || error}`,
        );
      }
    }

    const now = Date.now();
    const existing = this.memoryLocks.get(key);
    if (existing && existing.expiresAt > now) {
      return { acquired: false, key, backend: 'memory' };
    }

    this.memoryLocks.set(key, { token, expiresAt: now + this.lockTtlMs });
    return { acquired: true, key, token, backend: 'memory' };
  }

  async release(handle?: DocumentSendLockHandle | null): Promise<void> {
    if (!handle || !handle.acquired || !handle.token) {
      return;
    }

    if (handle.backend === 'redis') {
      const redisClient = (this.queue as any)?.client;
      if (redisClient?.status === 'ready') {
        try {
          await this.withTimeout(
            redisClient.eval(RELEASE_LUA_SCRIPT, 1, handle.key, handle.token),
            REDIS_OP_TIMEOUT_MS,
            'Timeout liberando lock de documento en Redis',
          );
        } catch (error: any) {
          this.logger.warn(
            `Error liberando lock en Redis (${handle.key}): ${error?.message || error}`,
          );
        }
      }
      return;
    }

    const existing = this.memoryLocks.get(handle.key);
    if (existing?.token === handle.token) {
      this.memoryLocks.delete(handle.key);
    }
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    message: string,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(message)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}
