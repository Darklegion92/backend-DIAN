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
import { BranchAuthType, BranchConnectionMode } from '../enums/radian-automation.enums';

@Entity('company_branches')
export class CompanyBranch {
  @ApiProperty({ example: 1 })
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: number;

  @ApiProperty({ example: 1 })
  @Column({ name: 'company_id', type: 'bigint', unsigned: true })
  companyId: number;

  @ManyToOne(() => Company)
  @JoinColumn({ name: 'company_id' })
  company?: Company;

  @ApiProperty({ example: 'Sucursal La Campiña Patios' })
  @Column({ name: 'name', type: 'varchar', length: 150 })
  name: string;

  @ApiPropertyOptional({ example: 'CAMPINA' })
  @Column({ name: 'code', type: 'varchar', length: 50, nullable: true })
  code: string | null;

  @ApiPropertyOptional({
    example: '001,002',
    description:
      'Códigos de empresa en SysPlus (separados por coma) para seleccionar las carpetas Firebird en esta sucursal (ej. 001, 002)',
  })
  @Column({ name: 'company_code', type: 'varchar', length: 500, nullable: true })
  companyCode: string | null;

  @ApiProperty({ enum: BranchConnectionMode, example: BranchConnectionMode.TUNNEL })
  @Column({
    name: 'connection_mode',
    type: 'enum',
    enum: BranchConnectionMode,
    default: BranchConnectionMode.HTTP,
  })
  connectionMode: BranchConnectionMode;

  @Column({ name: 'tunnel_token_hash', type: 'varchar', length: 64, nullable: true })
  tunnelTokenHash: string | null;

  @ApiPropertyOptional()
  @Column({ name: 'tunnel_connected_at', type: 'datetime', nullable: true })
  tunnelConnectedAt: Date | null;

  @ApiProperty({ example: 'https://sucursal1.empresa.com/api/radian' })
  @Column({ name: 'service_url', type: 'varchar', length: 500 })
  serviceUrl: string;

  @ApiProperty({ enum: BranchAuthType, example: BranchAuthType.LOGIN_TOKEN })
  @Column({
    name: 'auth_type',
    type: 'enum',
    enum: BranchAuthType,
    default: BranchAuthType.LOGIN_TOKEN,
  })
  authType: BranchAuthType;

  @ApiPropertyOptional({ example: 'https://sucursal1.empresa.com/api/auth/login' })
  @Column({ name: 'auth_login_url', type: 'varchar', length: 500, nullable: true })
  authLoginUrl: string | null;

  @Column({ name: 'credentials_encrypted', type: 'text' })
  credentialsEncrypted: string;

  @ApiProperty({ example: true })
  @Column({ name: 'is_active', type: 'tinyint', width: 1, default: 1 })
  isActive: boolean;

  @ApiPropertyOptional()
  @Column({ name: 'last_sync_at', type: 'datetime', nullable: true })
  lastSyncAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
