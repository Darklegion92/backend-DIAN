import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  BranchAuthType,
  BranchConnectionMode,
} from '../../domain/enums/radian-automation.enums';

const toNumber = ({ value }: { value: any }) =>
  value === '' || value === null || value === undefined ? undefined : Number(value);

const toBoolean = ({ value }: { value: any }) => {
  if (value === undefined || value === null || value === '') return undefined;
  return value === true || value === 'true' || value === '1' || value === 1;
};

export class UpsertCompanyRadianConfigDto {
  @ApiProperty({
    description: 'Correos destino separados por coma para recibir el resultado total',
    example: 'contabilidad@empresa.com, radian@empresa.com',
  })
  @IsString()
  @IsNotEmpty()
  resultEmails: string;

  @ApiPropertyOptional({
    description: 'Tolerancia en pesos para diferencias por redondeo en Total, IVA y Otros Impuestos',
    example: 1.0,
    default: 1.0,
  })
  @IsOptional()
  @Transform(toNumber)
  @IsNumber()
  @Min(0)
  @Max(10000)
  amountTolerance?: number;

  @ApiPropertyOptional({
    description: 'Aplicar automáticamente los 3 acuses RADIAN si pasa la revisión y es a crédito',
    example: true,
    default: true,
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  autoApplyEvents?: boolean;

  @ApiPropertyOptional({
    description: 'Indica si la configuración RADIAN está activa',
    example: true,
    default: true,
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class BranchCredentialsDto {
  @ApiPropertyOptional({ example: 'usuario_sucursal' })
  @IsOptional()
  @IsString()
  username?: string;

  @ApiPropertyOptional({ example: 'clave_secreta' })
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ example: 'eyJhbGciOiJIUzI1NiIs...' })
  @IsOptional()
  @IsString()
  token?: string;

  @ApiPropertyOptional({ example: 'api-key-secreta' })
  @IsOptional()
  @IsString()
  apiKey?: string;

  @ApiPropertyOptional({ example: 'X-API-Key' })
  @IsOptional()
  @IsString()
  headerName?: string;
}

export class CreateCompanyBranchDto {
  @ApiPropertyOptional({
    enum: BranchConnectionMode,
    example: BranchConnectionMode.TUNNEL,
    default: BranchConnectionMode.HTTP,
  })
  @IsOptional()
  @IsEnum(BranchConnectionMode)
  connectionMode?: BranchConnectionMode;

  @ApiProperty({ example: 'Autoservicio La Campiña Patios' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'CAMPINA' })
  @IsOptional()
  @IsString()
  code?: string;

  @ApiPropertyOptional({
    description:
      'Códigos de empresa en SysPlus (ej. "001,002") enviados a esta sucursal para resolver las bases Firebird',
    example: '001,002',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_,\s;-]{0,500}$/, {
    message:
      'Los códigos de empresa solo pueden contener letras, números, guiones, guion bajo o comas',
  })
  companyCode?: string;

  @ApiPropertyOptional({
    description: 'Lista de códigos de empresa en SysPlus (ej. ["001", "002"])',
    type: [String],
    example: ['001', '002'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_-]{1,50}$/, {
    each: true,
    message: 'Cada código de empresa solo puede contener letras, números, guiones o guion bajo',
  })
  companyCodes?: string[];

  @ApiPropertyOptional({ example: 'https://sucursal1.empresa.com/api/radian' })
  @ValidateIf((o) => (o.connectionMode ?? BranchConnectionMode.HTTP) === BranchConnectionMode.HTTP)
  @IsUrl({ require_tld: false })
  @IsNotEmpty()
  serviceUrl?: string;

  @ApiPropertyOptional({ enum: BranchAuthType, example: BranchAuthType.LOGIN_TOKEN })
  @ValidateIf((o) => (o.connectionMode ?? BranchConnectionMode.HTTP) === BranchConnectionMode.HTTP)
  @IsEnum(BranchAuthType)
  authType?: BranchAuthType;

  @ApiPropertyOptional({ example: 'https://sucursal1.empresa.com/api/auth/login' })
  @IsOptional()
  @ValidateIf((o) => Boolean(o.authLoginUrl))
  @IsUrl({ require_tld: false })
  authLoginUrl?: string;

  @ApiPropertyOptional({ type: BranchCredentialsDto })
  @ValidateIf((o) => (o.connectionMode ?? BranchConnectionMode.HTTP) === BranchConnectionMode.HTTP)
  @ValidateNested()
  @Type(() => BranchCredentialsDto)
  credentials?: BranchCredentialsDto;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCompanyBranchDto {
  @ApiPropertyOptional({ enum: BranchConnectionMode })
  @IsOptional()
  @IsEnum(BranchConnectionMode)
  connectionMode?: BranchConnectionMode;

  @ApiPropertyOptional({ example: 'Autoservicio La Campiña Patios' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiPropertyOptional({ example: 'CAMPINA' })
  @IsOptional()
  @IsString()
  code?: string;

  @ApiPropertyOptional({
    description:
      'Códigos de empresa en SysPlus (ej. "001,002") enviados a esta sucursal para resolver las bases Firebird',
    example: '001,002',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_,\s;-]{0,500}$/, {
    message:
      'Los códigos de empresa solo pueden contener letras, números, guiones, guion bajo o comas',
  })
  companyCode?: string;

  @ApiPropertyOptional({
    description: 'Lista de códigos de empresa en SysPlus (ej. ["001", "002"])',
    type: [String],
    example: ['001', '002'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Matches(/^[A-Za-z0-9_-]{1,50}$/, {
    each: true,
    message: 'Cada código de empresa solo puede contener letras, números, guiones o guion bajo',
  })
  companyCodes?: string[];

  @ApiPropertyOptional({ example: 'https://sucursal1.empresa.com/api/radian' })
  @IsOptional()
  @ValidateIf((o) => o.serviceUrl !== undefined && o.serviceUrl !== '')
  @IsUrl({ require_tld: false })
  serviceUrl?: string;

  @ApiPropertyOptional({ enum: BranchAuthType })
  @IsOptional()
  @IsEnum(BranchAuthType)
  authType?: BranchAuthType;

  @ApiPropertyOptional({ example: 'https://sucursal1.empresa.com/api/auth/login' })
  @IsOptional()
  @ValidateIf((o) => o.authLoginUrl !== undefined && o.authLoginUrl !== '')
  @IsUrl({ require_tld: false })
  authLoginUrl?: string;

  @ApiPropertyOptional({ type: BranchCredentialsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BranchCredentialsDto)
  credentials?: BranchCredentialsDto;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UploadRadianExcelDto {
  @ApiProperty({ description: 'ID de la empresa', example: 1 })
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  companyId: number;

  @ApiProperty({ description: 'Fecha inicial (YYYY-MM-DD)', example: '2026-11-18' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dateFrom debe tener formato YYYY-MM-DD',
  })
  dateFrom: string;

  @ApiProperty({ description: 'Fecha final (YYYY-MM-DD)', example: '2026-11-18' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'dateTo debe tener formato YYYY-MM-DD',
  })
  dateTo: string;

  @ApiPropertyOptional({
    description: 'Si es true, realiza consulta y cruce sin enviar acuses a la DIAN',
    example: false,
    default: false,
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  dryRun?: boolean;
}

export class RadianBatchQueryDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  companyId?: number;

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 10, default: 10 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RadianReviewItemQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reviewStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  radianStatus?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  branchId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class BranchDocumentsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  branchId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 25 })
  @IsOptional()
  @Transform(toNumber)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
