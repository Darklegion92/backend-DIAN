import { 
  IsNumber, 
  IsString, 
  IsEmail, 
  IsNotEmpty, 
  Length, 
  Matches, 
  IsPositive,
  Min,
  Max,
  IsOptional,
  ValidateIf
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCompanyExternalDto {
  @ApiProperty({
    description: 'Número de Identificación Tributaria (NIT) sin dígito de verificación',
    example: '900123456',
    minLength: 8,
    maxLength: 15,
    pattern: '^[0-9]+$',
  })
  @IsString()
  @IsNotEmpty()
  @Length(5, 15)
  @Matches(/^[0-9]+$/, { message: 'El NIT debe contener solo números' })
  nit: string;

  @ApiProperty({
    description: 'Dígito de verificación del NIT',
    example: '7',
    minLength: 1,
    maxLength: 1,
    pattern: '^[0-9]$',
  })
  @IsString()
  @IsNotEmpty()
  @Length(1, 1)
  @Matches(/^[0-9]$/, { message: 'El dígito debe ser un número del 0 al 9' })
  digito: string;

  @ApiProperty({
    description: 'ID del tipo de documento de identificación según catálogo DIAN',
    example: 6,
    minimum: 1,
    maximum: 100,
  })
  @IsNumber({}, { message: 'Debe ser un número válido' })
  @IsPositive({ message: 'Debe ser un número positivo' })
  @Min(1)
  @Max(100)
  type_document_identification_id: number;

  @ApiProperty({
    description: 'ID del tipo de organización según catálogo DIAN',
    example: 2,
    minimum: 1,
    maximum: 50,
  })
  @IsNumber({}, { message: 'Debe ser un número válido' })
  @IsPositive({ message: 'Debe ser un número positivo' })
  @Min(1)
  @Max(50)
  type_organization_id: number;

  @ApiProperty({
    description: 'ID del tipo de régimen tributario según catálogo DIAN',
    example: 2,
    minimum: 1,
    maximum: 10,
  })
  @IsNumber({}, { message: 'Debe ser un número válido' })
  @IsPositive({ message: 'Debe ser un número positivo' })
  @Min(1)
  @Max(10)
  type_regime_id: number;

  @ApiProperty({
    description: 'ID del tipo de responsabilidad tributaria según catálogo DIAN',
    example: 14,
    minimum: 1,
    maximum: 999,
  })
  @IsNumber({}, { message: 'Debe ser un número válido' })
  @IsPositive({ message: 'Debe ser un número positivo' })
  @Min(1)
  @Max(999)
  type_liability_id: number;

  @ApiProperty({
    description: 'Razón social de la empresa',
    example: 'EMPRESA EJEMPLO S.A.S.',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @Length(2, 255)
  business_name: string;

  @ApiProperty({
    description: 'Número de matrícula mercantil en la cámara de comercio',
    example: '12345678',
    minLength: 6,
    maxLength: 20,
  })
  @IsString()
  @IsNotEmpty()
  @Length(6, 20)
  merchant_registration: string;

  @ApiProperty({
    description: 'ID del municipio según catálogo DIAN',
    example: 149,
    minimum: 1,
    maximum: 9999,
  })
  @IsNumber({}, { message: 'Debe ser un número válido' })
  @IsPositive({ message: 'Debe ser un número positivo' })
  @Min(1)
  @Max(9999)
  municipality_id: number;

  @ApiProperty({
    description: 'Dirección física de la empresa',
    example: 'Carrera 123 #45-67, Oficina 801',
    minLength: 10,
    maxLength: 255,
  })
  @IsString()
  @IsNotEmpty()
  @Length(10, 255)
  address: string;

  @ApiProperty({
    description: 'Número de teléfono de contacto de la empresa (incluyendo código de país)',
    example: '+57 1 123 4567',
    minLength: 7,
    maxLength: 20,
    pattern: '^[+]?[0-9\\s\\-()]{7,20}$',
  })
  @IsString()
  @IsNotEmpty()
  @Length(7, 20)
  @Matches(/^[+]?[0-9\s\-()]{7,20}$/, { 
    message: 'El teléfono debe tener un formato válido' 
  })
  phone: string;

  @ApiProperty({
    description: 'Correo electrónico corporativo de la empresa',
    example: 'contacto@empresaejemplo.com',
    format: 'email',
    maxLength: 100,
  })
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  @IsNotEmpty()
  @Length(5, 100)
  email: string;

  @ApiProperty({
    description: 'Servidor de correo electrónico para RADIAN',
    example: 'imap.gmail.com',
  })
  @IsOptional()
  @IsString()
  imap_server: string;

  @ApiProperty({
    description: 'Usuario de correo electrónico para RADIAN',
    example: 'usuario@gmail.com',
  })
  @IsOptional()
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  imap_user: string;

  @ApiProperty({
    description: 'Contraseña SMTP de correo electrónico para RADIAN',
    example: '1234567890',
  })
  @IsOptional()
  @IsString()
  imap_password: string;

  @ApiProperty({
    description: 'Encriptación de correo electrónico para RADIAN',
    example: 'SSL',
  })
  @IsOptional()
  @IsString()
  imap_encryption: string;

  @ApiProperty({
    description: 'Puerto de correo electrónico para RADIAN',
    example: '993',
  })
  @IsOptional()
  @IsString()
  imap_port: string;

  @ApiProperty({
    description: 'Host del servidor SMTP',
    example: 'smtp.zeptomail.com',
    required: false,
    default: 'smtp.zeptomail.com',
  })
  @IsOptional()
  @IsString()
  mail_host?: string;

  @ApiProperty({
    description: 'Puerto del servidor SMTP',
    example: '587',
    required: false,
    default: '587',
  })
  @IsOptional()
  @IsString()
  mail_port?: string;

  @ApiProperty({
    description: 'Usuario del correo SMTP',
    example: 'emailapikey',
    required: false,
    default: 'emailapikey',
  })
  @IsOptional()
  @IsString()
  mail_username?: string;

  @ApiProperty({
    description: 'Contraseña del correo SMTP',
    example: 'wSsVR60irxX3Xax6zTKpIug9nQlQVlnyQBkr31WhuXT/HKzHpcc/xRGbAQ6vT6UaETZvQGNBo+h7yh8I0Dpb3d0lnFsJWSiF9mqRe1U4J3x17qnvhDzIXmtYmxSMLYgNwQRsm2ZpE8wm+g==',
    required: false,
  })
  @IsOptional()
  @IsString()
  mail_password?: string;

  @ApiProperty({
    description: 'Tipo de encriptación del servidor SMTP',
    example: 'tls',
    required: false,
    default: 'tls',
  })
  @IsOptional()
  @IsString()
  mail_encryption?: string;

  @ApiProperty({
    description: 'Dirección de correo del remitente',
    example: 'facturador@tecnologiaydesarrollo.net',
    required: false,
    default: 'facturador@tecnologiaydesarrollo.net',
  })
  @IsOptional()
  @IsEmail({}, { message: 'Debe ser un correo electrónico válido' })
  mail_from_address?: string;

  @ApiProperty({
    description: 'Nombre del remitente',
    example: 'Facturacion Electronica',
    required: false,
    default: 'Facturacion Electronica',
  })
  @IsOptional()
  @IsString()
  mail_from_name?: string;

  @ApiPropertyOptional({
    description: 'Fecha de vencimiento del servicio para el cliente (YYYY-MM-DD)',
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
    description: 'ID del distribuidor (DEALER) asignado (solo aplicable cuando crea ADMIN)',
    example: 'a1b2c3d4-e5f6-7890-ab12-cd34ef567890',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  soltec_user_id?: string | null;
} 