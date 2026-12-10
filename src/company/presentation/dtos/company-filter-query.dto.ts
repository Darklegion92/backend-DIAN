import { PaginationQueryDto } from '@/common/presentation/dtos/pagination-query.dto';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

export class CompanyFilterQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filtrar por documento o nombre de la empresa',
    example: '900123456',
  })
  @IsOptional()
  @IsString()
  dato?: string;

  @ApiPropertyOptional({
    description: 'Filtrar por estado de vencimiento del cliente',
    enum: ['expiring_soon', 'expired', 'valid', 'no_date'],
  })
  @IsOptional()
  @IsIn(['expiring_soon', 'expired', 'valid', 'no_date'])
  expirationStatus?: 'expiring_soon' | 'expired' | 'valid' | 'no_date';

  @ApiPropertyOptional({
    description: 'Filtrar por ID de distribuidor asignado (solo ADMIN)',
  })
  @IsOptional()
  @IsString()
  dealerId?: string;
} 