import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export enum ExpirationReminderType {
  CLIENT = 'CLIENT',
  CERTIFICATE = 'CERTIFICATE',
  BOTH = 'BOTH',
}

export class SendExpirationReminderDto {
  @ApiProperty({
    description: 'Tipo de recordatorio a enviar',
    enum: ExpirationReminderType,
    example: ExpirationReminderType.BOTH,
  })
  @IsEnum(ExpirationReminderType, {
    message: 'El tipo de recordatorio debe ser CLIENT, CERTIFICATE o BOTH',
  })
  type: ExpirationReminderType;

  @ApiPropertyOptional({
    description: 'Correo electrónico destinatario (por defecto usa el correo registrado de la empresa)',
    example: 'cliente@empresa.com',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null && value !== '')
  @IsEmail({}, { message: 'El correo destinatario no es válido' })
  recipientEmail?: string;

  @ApiPropertyOptional({
    description: 'Correo electrónico en copia (CC)',
    example: 'distribuidor@empresa.com',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== undefined && value !== null && value !== '')
  @IsEmail({}, { message: 'El correo en copia no es válido' })
  ccEmail?: string;

  @ApiPropertyOptional({
    description: 'Incluir copia al distribuidor asignado si tiene correo registrado',
    example: true,
  })
  @IsOptional()
  @IsBoolean({ message: 'includeDealerCopy debe ser un booleano' })
  includeDealerCopy?: boolean;

  @ApiPropertyOptional({
    description: 'Mensaje personalizado adicional en el correo',
    example: 'Por favor comuníquese con nosotros para gestionar la renovación.',
  })
  @IsOptional()
  @IsString({ message: 'El mensaje personalizado debe ser texto' })
  @MaxLength(1000, {
    message: 'El mensaje personalizado no puede superar los 1000 caracteres',
  })
  customMessage?: string;
}
