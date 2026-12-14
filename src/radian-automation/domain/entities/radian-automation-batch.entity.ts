import {
  Entity,
  Column,
  PrimaryColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RadianBatchStatus } from '../enums/radian-automation.enums';
import { BranchSyncResult } from '../interfaces/branch-service-contract.interface';

@Entity('radian_automation_batches')
export class RadianAutomationBatch {
  @ApiProperty({ example: 'c47e7e6c-6a23-4ef5-9f9a-5d23f6090001' })
  @PrimaryColumn({ type: 'varchar', length: 36 })
  id: string;

  @Column({ name: 'company_id', type: 'bigint', unsigned: true })
  companyId: number;

  @Column({ name: 'company_nit', type: 'varchar', length: 50 })
  companyNit: string;

  @Column({ name: 'triggered_by_user_id', type: 'varchar', length: 36 })
  triggeredByUserId: string;

  @Column({ name: 'original_filename', type: 'varchar', length: 255 })
  originalFilename: string;

  @Column({
    name: 'status',
    type: 'enum',
    enum: RadianBatchStatus,
    default: RadianBatchStatus.PENDING,
  })
  status: RadianBatchStatus;

  @Column({ name: 'dry_run', type: 'tinyint', width: 1, default: 0 })
  dryRun: boolean;

  @Column({ name: 'date_from', type: 'date' })
  dateFrom: string;

  @Column({ name: 'date_to', type: 'date' })
  dateTo: string;

  @Column({ name: 'total_excel_rows', type: 'int', default: 0 })
  totalExcelRows: number;

  @Column({ name: 'total_invoices', type: 'int', default: 0 })
  totalInvoices: number;

  @Column({ name: 'total_non_invoices', type: 'int', default: 0 })
  totalNonInvoices: number;

  @Column({ name: 'total_invalid_rows', type: 'int', default: 0 })
  totalInvalidRows: number;

  @Column({ name: 'total_branch_documents', type: 'int', default: 0 })
  totalBranchDocuments: number;

  @Column({ name: 'total_matched_ok', type: 'int', default: 0 })
  totalMatchedOk: number;

  @Column({ name: 'total_discrepancies', type: 'int', default: 0 })
  totalDiscrepancies: number;

  @Column({ name: 'total_not_found', type: 'int', default: 0 })
  totalNotFound: number;

  @Column({ name: 'total_credit_eligible', type: 'int', default: 0 })
  totalCreditEligible: number;

  @Column({ name: 'total_non_credit', type: 'int', default: 0 })
  totalNonCredit: number;

  @Column({ name: 'total_events_applied', type: 'int', default: 0 })
  totalEventsApplied: number;

  @Column({ name: 'total_events_failed', type: 'int', default: 0 })
  totalEventsFailed: number;

  @ApiPropertyOptional()
  @Column({ name: 'branch_sync_summary', type: 'json', nullable: true })
  branchSyncSummary: BranchSyncResult[] | null;

  @Column({ name: 'email_sent', type: 'tinyint', width: 1, default: 0 })
  emailSent: boolean;

  @Column({ name: 'email_sent_to', type: 'varchar', length: 1000, nullable: true })
  emailSentTo: string | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ name: 'started_at', type: 'datetime', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'finished_at', type: 'datetime', nullable: true })
  finishedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
