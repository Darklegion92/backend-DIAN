import { InitService } from '@/auth/infrastructure/services/init.service';
import { Logger } from '@nestjs/common';

describe('InitService', () => {
  let service: InitService;
  let dataSourceMock: { query: jest.Mock };
  let userRepositoryMock: { findByEmail: jest.Mock; create: jest.Mock };

  beforeEach(() => {
    dataSourceMock = {
      query: jest.fn(),
    };
    userRepositoryMock = {
      findByEmail: jest.fn().mockResolvedValue({ id: 'admin' }),
      create: jest.fn(),
    };

    service = new InitService(dataSourceMock as any, userRepositoryMock as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('includes company_code column in CREATE TABLE IF NOT EXISTS company_radian_configs', async () => {
    dataSourceMock.query.mockResolvedValue([{ count: 1 }]);

    await service.onModuleInit();

    const createConfigCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('CREATE TABLE IF NOT EXISTS `company_radian_configs`'),
    );

    expect(createConfigCall).toBeDefined();
    expect(createConfigCall![0]).toContain('`company_code` varchar(50) NULL');
  });

  it('adds company_code column to company_radian_configs when missing', async () => {
    dataSourceMock.query.mockImplementation(async (sql: string, params?: any[]) => {
      if (
        typeof sql === 'string' &&
        sql.includes('FROM information_schema.COLUMNS') &&
        Array.isArray(params) &&
        params[0] === 'company_radian_configs' &&
        params[1] === 'company_code'
      ) {
        return [{ count: '0' }];
      }
      if (typeof sql === 'string' && sql.includes('FROM information_schema.COLUMNS')) {
        return [{ count: 1 }];
      }
      return [];
    });

    await service.onModuleInit();

    const alterCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes(
          'ALTER TABLE `company_radian_configs` ADD COLUMN `company_code` VARCHAR(50) NULL AFTER `company_id`',
        ),
    );

    expect(alterCall).toBeDefined();
  });

  it('skips ALTER TABLE when company_code column already exists', async () => {
    dataSourceMock.query.mockImplementation(async (sql: string) => {
      if (typeof sql === 'string' && sql.includes('FROM information_schema.COLUMNS')) {
        return [{ count: 1 }];
      }
      return [];
    });

    await service.onModuleInit();

    const alterCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_radian_configs` ADD COLUMN `company_code`'),
    );

    expect(alterCall).toBeUndefined();
  });

  it('handles duplicate column error (errno 1060 / ER_DUP_FIELDNAME) gracefully without throwing or logging error', async () => {
    const loggerErrorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    dataSourceMock.query.mockImplementation(async (sql: string, params?: any[]) => {
      if (
        typeof sql === 'string' &&
        sql.includes('FROM information_schema.COLUMNS') &&
        Array.isArray(params) &&
        params[0] === 'company_radian_configs' &&
        params[1] === 'company_code'
      ) {
        return [{ count: 0 }];
      }
      if (
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_radian_configs` ADD COLUMN `company_code`')
      ) {
        const dupError: any = new Error("Duplicate column name 'company_code'");
        dupError.errno = 1060;
        dupError.code = 'ER_DUP_FIELDNAME';
        throw dupError;
      }
      if (typeof sql === 'string' && sql.includes('FROM information_schema.COLUMNS')) {
        return [{ count: 1 }];
      }
      return [];
    });

    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(loggerErrorSpy).not.toHaveBeenCalled();
  });
});
