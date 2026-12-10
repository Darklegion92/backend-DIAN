import {
  Controller,
  Put,
  Body,
  UseGuards,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '@/auth/presentation/guards/jwt-auth.guard';
import { CurrentUser } from '@/auth/presentation/decorators/current-user.decorator';
import { User } from '@/auth/domain/entities/user.entity';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';
import { CertificateService } from '@/certificates/application/services/certificate.service';
import { CreateCertificateDto } from '@/certificates/application/ports/input/dtos/create-certificate.dto';
import { CertificateResponseDto } from '@/certificates/application/ports/output/dtos/certificate-response.dto';

/**
 * Controlador de certificados en la capa de presentación
 * Siguiendo la arquitectura hexagonal, maneja las peticiones HTTP relacionadas con certificados
 */
@ApiTags('Certificados')
@Controller('certificate')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CertificateController {
  constructor(
    private readonly certificateService: CertificateService,
    private readonly dealerAccessService: DealerAccessService,
  ) {}

  @Put('')
  @ApiOperation({
    summary: 'Crear certificado',
    description: `
      Crea un nuevo certificado enviando los datos al servicio externo configurado.
      Solo accesible para ADMIN y DEALER.
      
      El endpoint requiere:
      - Autenticación con Bearer Token (JWT) en el header
      - Certificado en formato base64 en el body
      - Contraseña del certificado en el body
      - Bearer token para el servicio externo en el body
      
      El bearer token del body se reenvía al servicio externo para autenticación.
      Después guarda la información del certificado en la base de datos local.
    `,
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Certificado creado exitosamente',
    type: CertificateResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Datos de entrada inválidos',
    schema: {
      type: 'object',
      properties: {
        statusCode: { type: 'number', example: 400 },
        message: {
          type: 'array',
          items: { type: 'string' },
          example: [
            'El certificado es requerido',
            'La contraseña es requerida',
            'El bearer token es requerido',
          ],
        },
        error: { type: 'string', example: 'Bad Request' },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'No autorizado - Token JWT requerido',
    schema: {
      type: 'object',
      properties: {
        statusCode: { type: 'number', example: 401 },
        message: { type: 'string', example: 'Unauthorized' },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    description: 'Error interno del servidor o del servicio externo',
    schema: {
      type: 'object',
      properties: {
        statusCode: { type: 'number', example: 500 },
        message: {
          type: 'string',
          example: 'Error del servicio externo: mensaje de error',
        },
      },
    },
  })
  async createCertificate(
    @Body() createCertificateDto: CreateCertificateDto,
    @CurrentUser() currentUser: User,
  ): Promise<CertificateResponseDto> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    await this.dealerAccessService.assertCanAccessCompanyByApiToken(
      currentUser,
      createCertificateDto.bearerToken,
    );
    return this.certificateService.createCertificate(createCertificateDto);
  }
} 