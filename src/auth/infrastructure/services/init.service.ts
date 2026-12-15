import { Injectable, OnModuleInit, Logger } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UserRepository } from '@/auth/infrastructure/persistence/repositories/user.repository';
import { Role } from '@/auth/domain/enums/role.enum';
import * as bcrypt from 'bcrypt';
import { USER_REPOSITORY } from '@/auth/domain/repositories/user.repository.interface';

@Injectable()
export class InitService implements OnModuleInit {
  private readonly logger = new Logger(InitService.name);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Inject(USER_REPOSITORY)
    private readonly userRepository: UserRepository,
  ) {}

  async onModuleInit() {
    try {
      await this.createUsersSoltecTableIfNotExists();
      await this.createAppVersionsTableIfNotExists();
      await this.checkAndAddCompanyColumns();
      await this.createRadianAutomationTablesIfNotExists();
      await this.checkAndAddRadianAutomationColumns();
      await this.createDefaultAdmin();
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('Error during initialization:', error.message);
      }
    }
  }

  private async createRadianAutomationTablesIfNotExists() {
    const tables: Array<{ name: string; sql: string }> = [
      {
        name: 'company_radian_configs',
        sql: `
          CREATE TABLE IF NOT EXISTS \`company_radian_configs\` (
            \`id\` bigint(20) unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
            \`company_id\` bigint(20) unsigned NOT NULL UNIQUE,
            \`result_emails\` varchar(1000) NOT NULL,
            \`amount_tolerance\` decimal(10,2) NOT NULL DEFAULT 1.00,
            \`auto_apply_events\` tinyint(1) NOT NULL DEFAULT 1,
            \`is_active\` tinyint(1) NOT NULL DEFAULT 1,
            \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `,
      },
      {
        name: 'company_branches',
        sql: `
          CREATE TABLE IF NOT EXISTS \`company_branches\` (
            \`id\` bigint(20) unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
            \`company_id\` bigint(20) unsigned NOT NULL,
            \`name\` varchar(150) NOT NULL,
            \`code\` varchar(50) NULL,
            \`company_code\` varchar(500) NULL,
            \`connection_mode\` enum('HTTP', 'TUNNEL') NOT NULL DEFAULT 'HTTP',
            \`tunnel_token_hash\` varchar(64) NULL,
            \`tunnel_connected_at\` datetime NULL,
            \`service_url\` varchar(500) NOT NULL,
            \`auth_type\` enum('LOGIN_TOKEN', 'BEARER', 'BASIC', 'API_KEY') NOT NULL DEFAULT 'LOGIN_TOKEN',
            \`auth_login_url\` varchar(500) NULL,
            \`credentials_encrypted\` text NOT NULL,
            \`is_active\` tinyint(1) NOT NULL DEFAULT 1,
            \`last_sync_at\` datetime NULL,
            \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX \`idx_company_branches_company_id\` (\`company_id\`),
            INDEX \`idx_company_branches_tunnel_token\` (\`tunnel_token_hash\`)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `,
      },
      {
        name: 'radian_automation_batches',
        sql: `
          CREATE TABLE IF NOT EXISTS \`radian_automation_batches\` (
            \`id\` varchar(36) NOT NULL PRIMARY KEY,
            \`company_id\` bigint(20) unsigned NOT NULL,
            \`company_nit\` varchar(50) NOT NULL,
            \`triggered_by_user_id\` varchar(36) NOT NULL,
            \`original_filename\` varchar(255) NOT NULL,
            \`status\` enum('PENDING','FETCHING_BRANCHES','CROSS_CHECKING','APPLYING_EVENTS','SENDING_EMAIL','COMPLETED','COMPLETED_WITH_ERRORS','FAILED') NOT NULL DEFAULT 'PENDING',
            \`dry_run\` tinyint(1) NOT NULL DEFAULT 0,
            \`date_from\` date NOT NULL,
            \`date_to\` date NOT NULL,
            \`total_excel_rows\` int(11) NOT NULL DEFAULT 0,
            \`total_invoices\` int(11) NOT NULL DEFAULT 0,
            \`total_non_invoices\` int(11) NOT NULL DEFAULT 0,
            \`total_invalid_rows\` int(11) NOT NULL DEFAULT 0,
            \`total_branch_documents\` int(11) NOT NULL DEFAULT 0,
            \`total_matched_ok\` int(11) NOT NULL DEFAULT 0,
            \`total_discrepancies\` int(11) NOT NULL DEFAULT 0,
            \`total_not_found\` int(11) NOT NULL DEFAULT 0,
            \`total_credit_eligible\` int(11) NOT NULL DEFAULT 0,
            \`total_non_credit\` int(11) NOT NULL DEFAULT 0,
            \`total_events_applied\` int(11) NOT NULL DEFAULT 0,
            \`total_events_failed\` int(11) NOT NULL DEFAULT 0,
            \`branch_sync_summary\` json NULL,
            \`email_sent\` tinyint(1) NOT NULL DEFAULT 0,
            \`email_sent_to\` varchar(1000) NULL,
            \`error_message\` text NULL,
            \`started_at\` datetime NULL,
            \`finished_at\` datetime NULL,
            \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX \`idx_radian_batches_company_id\` (\`company_id\`)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `,
      },
      {
        name: 'branch_documents',
        sql: `
          CREATE TABLE IF NOT EXISTS \`branch_documents\` (
            \`id\` bigint(20) unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
            \`batch_id\` varchar(36) NOT NULL,
            \`company_id\` bigint(20) unsigned NOT NULL,
            \`branch_id\` bigint(20) unsigned NOT NULL,
            \`branch_name\` varchar(150) NOT NULL,
            \`external_id\` varchar(100) NULL,
            \`prefix\` varchar(30) NULL,
            \`document_number\` varchar(100) NOT NULL,
            \`full_number\` varchar(130) NOT NULL,
            \`normalized_number\` varchar(130) NOT NULL,
            \`supplier_document\` varchar(50) NOT NULL,
            \`supplier_name\` varchar(255) NULL,
            \`issue_date\` date NULL,
            \`subtotal_amount\` decimal(15,2) NULL,
            \`tax_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`other_taxes_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`taxes_breakdown\` json NULL,
            \`retentions_breakdown\` json NULL,
            \`total_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`payment_form\` varchar(50) NULL,
            \`cufe\` varchar(255) NULL,
            \`raw_payload\` json NULL,
            \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX \`idx_branch_docs_batch_id\` (\`batch_id\`),
            INDEX \`idx_branch_docs_branch_id\` (\`branch_id\`),
            INDEX \`idx_branch_docs_match\` (\`batch_id\`, \`supplier_document\`, \`normalized_number\`)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `,
      },
      {
        name: 'radian_review_items',
        sql: `
          CREATE TABLE IF NOT EXISTS \`radian_review_items\` (
            \`id\` bigint(20) unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY,
            \`batch_id\` varchar(36) NOT NULL,
            \`company_id\` bigint(20) unsigned NOT NULL,
            \`excel_row_number\` int(11) NOT NULL,
            \`excel_document_type\` varchar(100) NULL,
            \`excel_cufe\` varchar(255) NULL,
            \`excel_prefix\` varchar(50) NULL,
            \`excel_folio\` varchar(100) NULL,
            \`excel_document_number\` varchar(150) NULL,
            \`excel_normalized_number\` varchar(150) NULL,
            \`excel_payment_form\` varchar(50) NULL,
            \`is_credit\` tinyint(1) NOT NULL DEFAULT 0,
            \`excel_issue_date\` date NULL,
            \`excel_reception_date\` datetime NULL,
            \`excel_supplier_document\` varchar(50) NULL,
            \`excel_supplier_name\` varchar(255) NULL,
            \`excel_receiver_document\` varchar(50) NULL,
            \`excel_receiver_name\` varchar(255) NULL,
            \`excel_invoice_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`excel_tax_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`excel_other_taxes_amount\` decimal(15,2) NOT NULL DEFAULT 0.00,
            \`excel_taxes_breakdown\` json NULL,
            \`excel_retentions_breakdown\` json NULL,
            \`excel_dian_status\` varchar(100) NULL,
            \`excel_group\` varchar(50) NULL,
            \`branch_document_id\` bigint(20) unsigned NULL,
            \`branch_id\` bigint(20) unsigned NULL,
            \`branch_name\` varchar(150) NULL,
            \`branch_issue_date\` date NULL,
            \`branch_invoice_amount\` decimal(15,2) NULL,
            \`branch_tax_amount\` decimal(15,2) NULL,
            \`branch_other_taxes_amount\` decimal(15,2) NULL,
            \`branch_taxes_breakdown\` json NULL,
            \`amount_difference\` decimal(15,2) NULL,
            \`tax_difference\` decimal(15,2) NULL,
            \`other_taxes_difference\` decimal(15,2) NULL,
            \`review_status\` enum('MATCHED_OK','DISCREPANCY','NOT_FOUND_IN_BRANCHES','DUPLICATE_IN_BRANCHES','SKIPPED_NON_INVOICE','SKIPPED_NOT_RECEIVED','INVALID_EXCEL_ROW') NOT NULL,
            \`mismatch_fields\` json NULL,
            \`review_notes\` text NULL,
            \`radian_status\` enum('PENDING','SKIPPED_NOT_INVOICE','SKIPPED_NOT_RECEIVED','SKIPPED_REVIEW_FAILED','SKIPPED_NOT_CREDIT','SKIPPED_NO_CUFE','SKIPPED_ALREADY_ACCEPTED','SKIPPED_DRY_RUN','APPLIED_030_ONLY','APPLIED_ALL_3','PARTIAL_ERROR','FAILED') NOT NULL DEFAULT 'PENDING',
            \`event_030_status\` varchar(30) NULL,
            \`event_032_status\` varchar(30) NULL,
            \`event_033_status\` varchar(30) NULL,
            \`radian_response_log\` json NULL,
            \`radian_error_message\` text NULL,
            \`processed_at\` datetime NULL,
            \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
            \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX \`idx_radian_review_batch_id\` (\`batch_id\`),
            INDEX \`idx_radian_review_status\` (\`batch_id\`, \`review_status\`, \`radian_status\`)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `,
      },
    ];

    for (const table of tables) {
      await this.dataSource.query(table.sql);
      this.logger.log(`✅ Tabla ${table.name} verificada/creada exitosamente`);
    }
  }

  private async checkAndAddRadianAutomationColumns() {
    const columnMigrations: Array<{
      table: string;
      column: string;
      definition: string;
    }> = [
      {
        table: 'company_branches',
        column: 'company_code',
        definition: 'VARCHAR(500) NULL AFTER `code`',
      },
      {
        table: 'company_branches',
        column: 'connection_mode',
        definition: "ENUM('HTTP', 'TUNNEL') NOT NULL DEFAULT 'HTTP' AFTER `company_code`",
      },
      {
        table: 'company_branches',
        column: 'tunnel_token_hash',
        definition: 'VARCHAR(64) NULL AFTER `connection_mode`',
      },
      {
        table: 'company_branches',
        column: 'tunnel_connected_at',
        definition: 'DATETIME NULL AFTER `tunnel_token_hash`',
      },
    ];

    const checkColumnSQL = `
      SELECT COUNT(*) AS count
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?
    `;

    for (const migration of columnMigrations) {
      try {
        const result = await this.dataSource.query(checkColumnSQL, [
          migration.table,
          migration.column,
        ]);

        if (Number(result?.[0]?.count ?? 0) === 0) {
          this.logger.warn(
            `Aplicando migración automática: agregando columna ${migration.column} a ${migration.table}...`,
          );
          await this.dataSource.query(
            `ALTER TABLE \`${migration.table}\` ADD COLUMN \`${migration.column}\` ${migration.definition}`,
          );
          this.logger.warn(
            `✅ Columna ${migration.column} agregada a ${migration.table} exitosamente`,
          );
        }
      } catch (error: any) {
        const isDuplicateColumn =
          error?.errno === 1060 || error?.code === 'ER_DUP_FIELDNAME';
        if (isDuplicateColumn) {
          this.logger.log(
            `Columna ${migration.column} ya existe en ${migration.table}`,
          );
          continue;
        }
        this.logger.error(
          `❌ Error verificando/agregando columna ${migration.column} en ${migration.table}:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    // Ampliar company_branches.company_code a VARCHAR(500) si ya existía con menor longitud
    try {
      const lengthRows = await this.dataSource.query(
        `
          SELECT CHARACTER_MAXIMUM_LENGTH AS maxLength
          FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'company_branches'
            AND COLUMN_NAME = 'company_code'
        `,
      );
      const maxLength = Number(lengthRows?.[0]?.maxLength ?? 0);
      if (maxLength > 0 && maxLength < 500) {
        this.logger.warn(
          `Ampliando columna company_branches.company_code de VARCHAR(${maxLength}) a VARCHAR(500)...`,
        );
        await this.dataSource.query(
          'ALTER TABLE `company_branches` MODIFY COLUMN `company_code` VARCHAR(500) NULL',
        );
        this.logger.warn('✅ Columna company_branches.company_code ampliada a VARCHAR(500)');
      }
    } catch (error: any) {
      this.logger.error(
        '❌ Error ampliando longitud de company_branches.company_code:',
        error instanceof Error ? error.message : String(error),
      );
    }

    // Asegurar valor 'APPLIED_030_ONLY' en el ENUM radian_review_items.radian_status
    try {
      const enumRows = await this.dataSource.query(
        `
          SELECT COLUMN_TYPE AS columnType
          FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE()
            AND TABLE_NAME = 'radian_review_items'
            AND COLUMN_NAME = 'radian_status'
        `,
      );
      const columnType = String(enumRows?.[0]?.columnType ?? '');
      if (columnType && !columnType.includes("'APPLIED_030_ONLY'")) {
        this.logger.warn(
          "Actualizando ENUM radian_review_items.radian_status para incluir 'APPLIED_030_ONLY'...",
        );
        await this.dataSource.query(`
          ALTER TABLE \`radian_review_items\`
          MODIFY COLUMN \`radian_status\` ENUM(
            'PENDING','SKIPPED_NOT_INVOICE','SKIPPED_NOT_RECEIVED','SKIPPED_REVIEW_FAILED',
            'SKIPPED_NOT_CREDIT','SKIPPED_NO_CUFE','SKIPPED_ALREADY_ACCEPTED','SKIPPED_DRY_RUN',
            'APPLIED_030_ONLY','APPLIED_ALL_3','PARTIAL_ERROR','FAILED'
          ) NOT NULL DEFAULT 'PENDING'
        `);
        this.logger.warn(
          "✅ ENUM radian_review_items.radian_status actualizado con 'APPLIED_030_ONLY'",
        );
      }
    } catch (error: any) {
      this.logger.error(
        '❌ Error actualizando ENUM radian_review_items.radian_status:',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async checkAndAddCompanyColumns() {
    try {
      this.logger.log('Verificando columnas de la tabla companies...');
      
      const checkColumnSQL = `
        SELECT count(*) as count 
        FROM information_schema.COLUMNS 
        WHERE TABLE_NAME = 'companies' AND COLUMN_NAME = 'soltec_user_id' AND TABLE_SCHEMA = DATABASE()
      `;
      const result = await this.dataSource.query(checkColumnSQL);
      
      if (result[0].count == 0) {
        this.logger.log('Agregando columna soltec_user_id a companies...');
        await this.dataSource.query(`ALTER TABLE companies ADD COLUMN soltec_user_id VARCHAR(50) NULL`);
      }
      
      const checkTokenEmpresaSQL = `
        SELECT count(*) as count 
        FROM information_schema.COLUMNS 
        WHERE TABLE_NAME = 'companies' AND COLUMN_NAME = 'tokenEmpresa' AND TABLE_SCHEMA = DATABASE()
      `;
      const resultToken = await this.dataSource.query(checkTokenEmpresaSQL);
      
      if (resultToken[0].count == 0) {
        this.logger.log('Agregando columnas tokenEmpresa y tokenPassword a companies...');
        await this.dataSource.query(`ALTER TABLE companies ADD COLUMN tokenEmpresa VARCHAR(20) NULL`);
        await this.dataSource.query(`ALTER TABLE companies ADD COLUMN tokenPassword VARCHAR(20) NULL`);
      }
      
      this.logger.log('✅ Columnas de companies verificadas');
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('❌ Error verificando columnas de companies:', error.message);
      }
    }
  }

  private async createAppVersionsTableIfNotExists() {
    try {
      this.logger.log('Verificando si la tabla app_versions existe...');

      const createTableSQL = `
        CREATE TABLE IF NOT EXISTS \`app_versions\` (
          \`id\` int(11) NOT NULL AUTO_INCREMENT PRIMARY KEY,
          \`version\` varchar(20) NOT NULL UNIQUE,
          \`downloadUrl\` varchar(500) NOT NULL,
          \`changeLog\` json NOT NULL,
          \`forceUpdate\` tinyint(1) NOT NULL DEFAULT 0,
          \`releaseDate\` date NOT NULL,
          \`fileSize\` bigint(20) NOT NULL,
          \`checksum\` varchar(255) NOT NULL,
          \`fileName\` varchar(255) NULL,
          \`originalFileName\` varchar(255) NULL,
          \`filePath\` varchar(255) NULL,
          \`isActive\` tinyint(1) NOT NULL DEFAULT 1,
          \`isLatest\` tinyint(1) NOT NULL DEFAULT 0,
          \`description\` varchar(500) NULL,
          \`createdAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updatedAt\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `;

      await this.dataSource.query(createTableSQL);
      this.logger.log('✅ Tabla app_versions verificada/creada exitosamente');
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('❌ Error creando tabla app_versions:', error.message);
      }
      throw error;
    }
  }

  private async createUsersSoltecTableIfNotExists() {
    try {
      this.logger.log('Verificando si la tabla users_soltec existe...');

      const createTableSQL = `
        CREATE TABLE IF NOT EXISTS \`users_soltec\` (
          \`id\` varchar(36) NOT NULL PRIMARY KEY,
          \`username\` varchar(255) NOT NULL UNIQUE,
          \`email\` varchar(255) NOT NULL UNIQUE,
          \`password\` varchar(255) NOT NULL,
          \`name\` varchar(255) NOT NULL,
          \`role\` enum('ADMIN', 'DEALER', 'USER') NOT NULL DEFAULT 'USER',
          \`document_person_responsible\` varchar(255) NULL,
          \`first_name_person_responsible\` varchar(255) NULL,
          \`last_name_person_responsible\` varchar(255) NULL,
          \`job_title_person_responsible\` varchar(255) NULL,
          \`company_document\` varchar(255) NULL,
          \`organization_department_person_responsible\` varchar(255) NULL,
          \`created_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
          \`updated_at\` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `;

      await this.dataSource.query(createTableSQL);
      this.logger.log('✅ Tabla users_soltec verificada/creada exitosamente');
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('❌ Error creando tabla users_soltec:', error.message);
      }
      throw error;
    }
  }

  private async createDefaultAdmin() {
    try {
      this.logger.log('Verificando si el usuario admin existe...');
      const adminExists =
        await this.userRepository.findByEmail('admin@example.com');

      if (!adminExists) {
        this.logger.log('Creando usuario admin por defecto...');
        const hashedPassword = await bcrypt.hash('admin123', 10);

        const adminUserData = {
          email: 'admin@example.com',
          username: 'admin',
          password: hashedPassword,
          name: 'Administrador',
          role: Role.ADMIN
        };

        await this.userRepository.create(adminUserData);
        this.logger.log('✅ Usuario admin creado exitosamente');
      } else {
        this.logger.log('✅ Usuario admin ya existe');
      }
    } catch (error) {
      if (error instanceof Error) {
        this.logger.error('❌ Error creando usuario admin:', error.message);
      }
      throw error;
    }
  }
} 