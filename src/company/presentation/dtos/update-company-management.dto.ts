import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, ValidateIf } from 'class-validator';

export class UpdateCompanyManagementDto {
  @ApiPropertyOptional({
    description: 'Fecha de vencimiento del servicio para el cliente (YYYY-MM-DD, o null para quitar)',
    example: '2026-12-31',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'La fecha de vencimiento debe tener formato YYYY-MM-DD',
  })
  expiration_date?: string | null;

  @ApiPropertyOptional({
    description: 'ID del distribuidor (DEALER) o usuario Soltec asignado a la empresa (solo ADMIN)',
    example: 'a1b2c3d4-e5f6-7890-ab12-cd34ef567890',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'El ID del distribuidor debe ser una cadena de texto' })
  soltec_user_id?: string | null;
}
