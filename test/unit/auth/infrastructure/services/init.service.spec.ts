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

  it('includes company_code column in CREATE TABLE IF NOT EXISTS company_branches', async () => {
    dataSourceMock.query.mockResolvedValue([{ count: 1 }]);

    await service.onModuleInit();

    const createBranchesCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('CREATE TABLE IF NOT EXISTS `company_branches`'),
    );

    expect(createBranchesCall).toBeDefined();
    expect(createBranchesCall![0]).toContain('`company_code` varchar(500) NULL');
    expect(createBranchesCall![0]).toContain("`connection_mode` enum('HTTP', 'TUNNEL')");
    expect(createBranchesCall![0]).toContain('`tunnel_token_hash` varchar(64) NULL');
    expect(createBranchesCall![0]).toContain('`tunnel_connected_at` datetime NULL');
  });

  it('adds missing company_branches columns when missing', async () => {
    dataSourceMock.query.mockImplementation(async (sql: string, params?: any[]) => {
      if (
        typeof sql === 'string' &&
        sql.includes('FROM information_schema.COLUMNS') &&
        Array.isArray(params) &&
        params[0] === 'company_branches' &&
        ['company_code', 'connection_mode', 'tunnel_token_hash', 'tunnel_connected_at'].includes(
          params[1],
        )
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
          'ALTER TABLE `company_branches` ADD COLUMN `company_code` VARCHAR(500) NULL AFTER `code`',
        ),
    );

    expect(alterCall).toBeDefined();

    const alterModeCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_branches` ADD COLUMN `connection_mode`'),
    );
    expect(alterModeCall).toBeDefined();

    const alterHashCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_branches` ADD COLUMN `tunnel_token_hash`'),
    );
    expect(alterHashCall).toBeDefined();

    const alterConnectedCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_branches` ADD COLUMN `tunnel_connected_at`'),
    );
    expect(alterConnectedCall).toBeDefined();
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
        sql.includes('ALTER TABLE `company_branches` ADD COLUMN `company_code`'),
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
        params[0] === 'company_branches' &&
        params[1] === 'company_code'
      ) {
        return [{ count: 0 }];
      }
      if (
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_branches` ADD COLUMN `company_code`')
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

  it('widens company_branches.company_code from VARCHAR(50) to VARCHAR(500) when needed', async () => {
    dataSourceMock.query.mockImplementation(async (sql: string) => {
      if (
        typeof sql === 'string' &&
        sql.includes('SELECT CHARACTER_MAXIMUM_LENGTH AS maxLength')
      ) {
        return [{ maxLength: 50 }];
      }
      if (typeof sql === 'string' && sql.includes('FROM information_schema.COLUMNS')) {
        return [{ count: 1 }];
      }
      return [];
    });

    await service.onModuleInit();

    const modifyCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('ALTER TABLE `company_branches` MODIFY COLUMN `company_code` VARCHAR(500) NULL'),
    );
    expect(modifyCall).toBeDefined();
  });

  it('updates radian_review_items.radian_status ENUM when APPLIED_030_ONLY is missing', async () => {
    dataSourceMock.query.mockImplementation(async (sql: string) => {
      if (
        typeof sql === 'string' &&
        sql.includes('SELECT COLUMN_TYPE AS columnType')
      ) {
        return [{ columnType: "enum('PENDING','APPLIED_ALL_3','FAILED')" }];
      }
      if (typeof sql === 'string' && sql.includes('FROM information_schema.COLUMNS')) {
        return [{ count: 1 }];
      }
      return [];
    });

    await service.onModuleInit();

    const enumAlterCall = dataSourceMock.query.mock.calls.find(
      ([sql]) =>
        typeof sql === 'string' &&
        sql.includes('MODIFY COLUMN `radian_status` ENUM(') &&
        sql.includes("'APPLIED_030_ONLY'"),
    );
    expect(enumAlterCall).toBeDefined();
  });
});
