import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

export class AddDealerLimitsAndCompanyExpiration1764860000000
  implements MigrationInterface
{
  name = 'AddDealerLimitsAndCompanyExpiration1764860000000';

  private async indexExists(
    queryRunner: QueryRunner,
    tableName: string,
    indexName: string,
  ): Promise<boolean> {
    const result = await queryRunner.query(
      `SELECT COUNT(*) AS count
       FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = ?
         AND INDEX_NAME = ?`,
      [tableName, indexName],
    );
    return Number(result[0]?.count || 0) > 0;
  }

  private async addColumnIfMissing(
    queryRunner: QueryRunner,
    tableName: string,
    column: TableColumn,
  ): Promise<void> {
    const tableExists = await queryRunner.hasTable(tableName);
    if (!tableExists) {
      return;
    }
    const exists = await queryRunner.hasColumn(tableName, column.name);
    if (!exists) {
      await queryRunner.addColumn(tableName, column);
    }
  }

  private async dropColumnIfExists(
    queryRunner: QueryRunner,
    tableName: string,
    columnName: string,
  ): Promise<void> {
    const tableExists = await queryRunner.hasTable(tableName);
    if (!tableExists) {
      return;
    }
    const exists = await queryRunner.hasColumn(tableName, columnName);
    if (exists) {
      await queryRunner.dropColumn(tableName, columnName);
    }
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await this.addColumnIfMissing(
      queryRunner,
      'users_soltec',
      new TableColumn({
        name: 'max_companies',
        type: 'int',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'soltec_user_id',
        type: 'varchar',
        length: '50',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'expiration_date',
        type: 'date',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'client_expiration_notified_at',
        type: 'datetime',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'client_expiration_notified_for',
        type: 'date',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'certificate_expiration_notified_at',
        type: 'datetime',
        isNullable: true,
        default: null,
      }),
    );

    await this.addColumnIfMissing(
      queryRunner,
      'companies',
      new TableColumn({
        name: 'certificate_expiration_notified_for',
        type: 'date',
        isNullable: true,
        default: null,
      }),
    );

    if (await queryRunner.hasTable('companies')) {
      if (!(await this.indexExists(queryRunner, 'companies', 'IDX_companies_soltec_user_id'))) {
        await queryRunner.query(
          'CREATE INDEX IDX_companies_soltec_user_id ON companies (soltec_user_id)',
        );
      }

      if (!(await this.indexExists(queryRunner, 'companies', 'IDX_companies_expiration_date'))) {
        await queryRunner.query(
          'CREATE INDEX IDX_companies_expiration_date ON companies (expiration_date)',
        );
      }
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await this.indexExists(queryRunner, 'companies', 'IDX_companies_expiration_date')) {
      await queryRunner.query(
        'DROP INDEX IDX_companies_expiration_date ON companies',
      );
    }

    if (await this.indexExists(queryRunner, 'companies', 'IDX_companies_soltec_user_id')) {
      await queryRunner.query(
        'DROP INDEX IDX_companies_soltec_user_id ON companies',
      );
    }

    await this.dropColumnIfExists(
      queryRunner,
      'companies',
      'certificate_expiration_notified_for',
    );
    await this.dropColumnIfExists(
      queryRunner,
      'companies',
      'certificate_expiration_notified_at',
    );
    await this.dropColumnIfExists(
      queryRunner,
      'companies',
      'client_expiration_notified_for',
    );
    await this.dropColumnIfExists(
      queryRunner,
      'companies',
      'client_expiration_notified_at',
    );
    await this.dropColumnIfExists(queryRunner, 'companies', 'expiration_date');
    await this.dropColumnIfExists(queryRunner, 'users_soltec', 'max_companies');
  }
}
