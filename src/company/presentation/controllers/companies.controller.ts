import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';

import { UpdateEnvironmentUseCase } from '@/company/application/use-cases/update-environment.use-case';
import { UpdateEnvironmentDto } from '@/company/presentation/dtos/update-environment.dto';
import { UpdateEnvironmentResponseDto } from '@/company/presentation/dtos/update-environment-response.dto';
import { JwtAuthGuard } from '@/auth/presentation/guards/jwt-auth.guard';
import {
  CompanyService,
  DealerQuotaResponse,
} from '@/company/application/services/company.service';
import {
  BatchExpirationCheckResult,
  CompanyExpirationNotificationService,
  ManualExpirationReminderResult,
} from '@/company/application/services/company-expiration-notification.service';
import { CompanyFilterQueryDto } from '@/company/presentation/dtos/company-filter-query.dto';
import { User } from '@/auth/domain/entities/user.entity';
import { CurrentUser } from '@/auth/presentation/decorators/current-user.decorator';
import { PaginatedResponseDto } from '@/common/presentation/dtos/paginated-response.dto';
import { CompanyWithCertificateDto } from '@/company/presentation/dtos/company-with-certificate.dto';
import { CreateCompanyExternalDto } from '@/company/presentation/dtos/create-company-external.dto';
import { UpdateCompanyManagementDto } from '@/company/presentation/dtos/update-company-management.dto';
import { SendExpirationReminderDto } from '@/company/presentation/dtos/send-expiration-reminder.dto';
import { DealerAccessService } from '@/common/infrastructure/services/dealer-access.service';

@ApiTags('🏢 Gestión de Empresas')
@Controller('companies')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CompaniesController {
  private readonly logger = new Logger(CompaniesController.name);

  constructor(
    private readonly updateEnvironmentUseCase: UpdateEnvironmentUseCase,
    private readonly companyService: CompanyService,
    private readonly expirationNotificationService: CompanyExpirationNotificationService,
    private readonly dealerAccessService: DealerAccessService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Listar compañías con filtro de búsqueda general',
    description: `
      **📋 Obtiene una lista paginada de compañías con filtro de búsqueda general.**

      ### 👥 **DEALER/USER** (Usuario Estándar)
      - 🔒 **Acceso Limitado**: Solo compañías asignadas a su usuario
    `,
  })
  @ApiQuery({
    name: 'dato',
    required: false,
    description: 'Filtrar por documento o nombre de la empresa',
    example: '900123456',
  })
  async getCompanies(
    @Query() filterQuery: CompanyFilterQueryDto,
    @CurrentUser() currentUser: User,
  ): Promise<PaginatedResponseDto<CompanyWithCertificateDto>> {
    this.logger.debug(
      `Consultando lista de compañías. Usuario: ${currentUser.username} (ID: ${currentUser.id})`,
    );
    return this.companyService.getCompaniesByUserPaginated(
      currentUser,
      filterQuery,
    );
  }

  @Get('dealer-quota')
  @ApiOperation({
    summary: 'Consultar cupo de clientes del distribuidor actual',
    description:
      'Retorna la cantidad de empresas asignadas, el límite máximo permitido y los cupos disponibles.',
  })
  async getDealerQuota(
    @CurrentUser() currentUser: User,
  ): Promise<DealerQuotaResponse> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    return this.companyService.getDealerQuota(currentUser);
  }

  @Post('notifications/check-expirations')
  @ApiOperation({
    summary: 'Ejecutar verificación de vencimientos próximos (7 días)',
    description:
      'Revisa empresas y certificados próximos a vencer en los siguientes 7 días y envía correos de recordatorio. Solo ADMIN.',
  })
  async checkUpcomingExpirations(
    @CurrentUser() currentUser: User,
  ): Promise<BatchExpirationCheckResult> {
    this.dealerAccessService.assertAdmin(currentUser);
    return this.expirationNotificationService.checkAndSendUpcomingExpirationReminders(
      7,
    );
  }

  @Get('by-nit/:nit')
  @ApiOperation({
    summary: 'Buscar empresa por NIT',
    description:
      'Busca una empresa específica por su NIT aplicando filtros de seguridad según el rol',
  })
  async getCompanyByNit(
    @Param('nit') nit: string,
    @CurrentUser() currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    if (!nit || !nit.trim()) {
      throw new NotFoundException('El NIT es requerido');
    }

    const nitPattern = /^[0-9]+$/;
    if (!nitPattern.test(nit.trim())) {
      throw new NotFoundException('El NIT debe contener solo números');
    }

    try {
      const company = await this.companyService.getCompanyByNit(
        nit,
        currentUser,
      );

      if (!company) {
        throw new NotFoundException(
          `No se encontró una empresa con el NIT: ${nit}`,
        );
      }

      return company;
    } catch (error: any) {
      if (
        error instanceof NotFoundException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }
      throw new NotFoundException(
        `Error al buscar empresa con NIT ${nit}: ${error.message}`,
      );
    }
  }

  @Get(':id/logo')
  @ApiOperation({
    summary: 'Obtener logo de la compañía',
    description:
      'Obtiene el logo de la compañía desde el servicio apidian. Devuelve la imagen en formato JPG.',
  })
  async getCompanyLogo(
    @Param('id', ParseIntPipe) companyId: number,
    @CurrentUser() currentUser: User,
    @Res() res: Response,
  ): Promise<void> {
    await this.dealerAccessService.assertCanAccessCompanyById(
      currentUser,
      companyId,
    );

    try {
      const logoBuffer = await this.companyService.getCompanyLogo(companyId);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', logoBuffer.length);
      res.send(logoBuffer);
    } catch (error: any) {
      if (error.message.includes('no encontrada')) {
        throw new NotFoundException(error.message);
      }
      throw new NotFoundException(`Error al obtener el logo: ${error.message}`);
    }
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Obtener empresa específica',
    description:
      'Obtiene una empresa específica. ADMIN puede ver cualquiera, DEALER solo si le pertenece.',
  })
  async getCompanyById(
    @Param('id', ParseIntPipe) companyId: number,
    @CurrentUser() currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    const company = await this.companyService.getCompanyWithCertificateById(
      companyId,
      currentUser,
    );

    if (!company) {
      throw new NotFoundException('Empresa no encontrada');
    }

    return company;
  }

  @Post()
  @ApiOperation({
    summary: 'Crear nueva empresa',
    description:
      'Registra una nueva empresa en el servicio externo de la DIAN y la guarda localmente.',
  })
  async createCompany(
    @Body() companyData: CreateCompanyExternalDto,
    @CurrentUser() currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    return this.companyService.createCompanyInExternalService(
      companyData,
      currentUser,
    );
  }

  @Patch(':id/management')
  @ApiOperation({
    summary: 'Actualizar fecha de vencimiento y/o distribuidor asignado',
    description:
      'Permite asignar/actualizar la fecha de vencimiento del cliente (ADMIN o DEALER dueño) y el distribuidor asignado (solo ADMIN).',
  })
  async updateCompanyManagement(
    @Param('id', ParseIntPipe) companyId: number,
    @Body() updateDto: UpdateCompanyManagementDto,
    @CurrentUser() currentUser: User,
  ): Promise<CompanyWithCertificateDto> {
    return this.companyService.updateCompanyManagement(
      companyId,
      updateDto,
      currentUser,
    );
  }

  @Post(':id/send-expiration-reminder')
  @ApiOperation({
    summary: 'Enviar correo recordatorio de vencimiento (cliente y/o certificado)',
    description:
      'Envía un correo electrónico de recordatorio de vencimiento del servicio o del certificado digital para una empresa.',
  })
  async sendExpirationReminder(
    @Param('id', ParseIntPipe) companyId: number,
    @Body() reminderDto: SendExpirationReminderDto,
    @CurrentUser() currentUser: User,
  ): Promise<ManualExpirationReminderResult> {
    return this.expirationNotificationService.sendManualExpirationReminder(
      companyId,
      reminderDto,
      currentUser,
    );
  }

  @Post(':id/icon')
  @ApiOperation({
    summary: 'Actualizar icono de la compañía',
    description:
      'Actualiza el icono de la compañía recibiendo la imagen en base64.',
  })
  @HttpCode(204)
  async updateCompanyIcon(
    @Param('id', ParseIntPipe) companyId: number,
    @Body('iconBase64') iconBase64: string,
    @CurrentUser() currentUser: User,
  ): Promise<{ success: boolean; message: string }> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    await this.dealerAccessService.assertCanAccessCompanyById(
      currentUser,
      companyId,
    );
    return this.companyService.updateCompanyIcon(companyId, iconBase64);
  }

  @Put('environment')
  @ApiOperation({
    summary: 'Actualizar ambiente de empresa',
    description:
      'Actualiza la configuración del ambiente de una empresa específica.',
  })
  async updateEnvironment(
    @Body() updateEnvironmentDto: UpdateEnvironmentDto,
    @CurrentUser() currentUser: User,
  ): Promise<UpdateEnvironmentResponseDto> {
    this.dealerAccessService.assertDealerOrAdmin(currentUser);
    await this.dealerAccessService.assertCanAccessCompanyByApiToken(
      currentUser,
      updateEnvironmentDto.token,
    );
    return this.updateEnvironmentUseCase.execute(updateEnvironmentDto);
  }
}
