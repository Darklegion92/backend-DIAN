import { ConfigService } from '@nestjs/config';
import { Queue } from 'bull';
import { DocumentSendLockService } from '@/document/infrastructure/services/document-send-lock.service';

describe('DocumentSendLockService', () => {
  const identity = {
    nit: '901234567',
    typeDocumentId: 1,
    prefix: 'COOA',
    number: '151280',
  };

  const createConfigService = (overrides: Record<string, string> = {}) =>
    ({
      get: jest.fn((key: string) => overrides[key]),
    }) as unknown as ConfigService;

  it('adquiere lock en Redis con SET NX PX, bloquea duplicados y libera con Lua eval', async () => {
    const redisClient = {
      status: 'ready',
      set: jest
        .fn()
        .mockResolvedValueOnce('OK')
        .mockResolvedValueOnce(null),
      eval: jest.fn().mockResolvedValue(1),
    };
    const queue = { client: redisClient } as unknown as Queue;
    const service = new DocumentSendLockService(queue, createConfigService());

    const first = await service.acquire(identity);
    const duplicate = await service.acquire(identity);

    expect(first.acquired).toBe(true);
    expect(first.backend).toBe('redis');
    expect(first.key).toBe('doc_send_lock:901234567:1:COOA:151280');
    expect(first.token).toBeTruthy();

    expect(redisClient.set).toHaveBeenNthCalledWith(
      1,
      'doc_send_lock:901234567:1:COOA:151280',
      first.token,
      'PX',
      150000,
      'NX',
    );
    expect(duplicate.acquired).toBe(false);
    expect(duplicate.backend).toBe('redis');

    await service.release(first);

    expect(redisClient.eval).toHaveBeenCalledWith(
      expect.stringContaining('redis.call("get", KEYS[1]) == ARGV[1]'),
      1,
      first.key,
      first.token,
    );
  });

  it('usa fallback en memoria cuando Redis no está listo', async () => {
    const queue = { client: { status: 'reconnecting' } } as unknown as Queue;
    const service = new DocumentSendLockService(queue, createConfigService());

    const first = await service.acquire(identity);
    const duplicate = await service.acquire(identity);
    const other = await service.acquire({ ...identity, number: '151281' });

    expect(first.acquired).toBe(true);
    expect(first.backend).toBe('memory');
    expect(duplicate.acquired).toBe(false);
    expect(duplicate.backend).toBe('memory');
    expect(other.acquired).toBe(true);
    expect(other.backend).toBe('memory');

    await service.release(first);

    const reacquired = await service.acquire(identity);
    expect(reacquired.acquired).toBe(true);
    expect(reacquired.backend).toBe('memory');
  });

  it('extrae el prefijo correctamente desde header', () => {
    const queue = { client: { status: 'close' } } as unknown as Queue;
    const service = new DocumentSendLockService(queue, createConfigService());

    expect(
      service.extractPrefixFromHeader('H|1|2|COOA-151280|2026-12-28 11:33:55'),
    ).toBe('COOA');
    expect(service.extractPrefixFromHeader('H|1|2')).toBe('');
    expect(service.extractPrefixFromHeader('')).toBe('');
    expect(service.extractPrefixFromHeader(undefined)).toBe('');
  });
});
