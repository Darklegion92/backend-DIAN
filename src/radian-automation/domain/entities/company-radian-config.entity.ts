import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Company } from '@/company/domain/entities/company.entity';

@Entity('company_radian_configs')
export class CompanyRadianConfig {
  @ApiProperty({ example: 1 })
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: number;

  @ApiProperty({ example: 1 })
  @Column({ name: 'company_id', type: 'bigint', unsigned: true, unique: true })
  companyId: number;

  @ApiPropertyOptional({
    example: '001',
    description: 'Código de empresa en SysPlus para seleccionar la carpeta Firebird (ej. 001, 002)',
  })
  @Column({ name: 'company_code', type: 'varchar', length: 50, nullable: true })
  companyCode: string | null;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company?: Company;

  @ApiProperty({ example: 'contabilidad@empresa.com,gerencia@empresa.com' })
  @Column({ name: 'result_emails', type: 'varchar', length: 1000 })
  resultEmails: string;

  @ApiProperty({ example: 1.0 })
  @Column({ name: 'amount_tolerance', type: 'decimal', precision: 10, scale: 2, default: 1.0 })
  amountTolerance: number;

  @ApiProperty({ example: true })
  @Column({ name: 'auto_apply_events', type: 'tinyint', width: 1, default: 1 })
  autoApplyEvents: boolean;

  @ApiProperty({ example: true })
  @Column({ name: 'is_active', type: 'tinyint', width: 1, default: 1 })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
