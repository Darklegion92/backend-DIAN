import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { User } from '@/auth/domain/entities/user.entity';
import { CurrentUser } from '@/auth/presentation/decorators/current-user.decorator';
import { JwtAuthGuard } from '@/auth/presentation/guards/jwt-auth.guard';
import { CompanyRadianConfigService } from '../../application/services/company-radian-config.service';
import {
  CreateCompanyBranchDto,
  UpdateCompanyBranchDto,
  UpsertCompanyRadianConfigDto,
} from '../dtos/radian-config.dto';

@ApiTags('🏢 Configuración RADIAN y Sucursales')
@Controller('companies/:companyId')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class CompanyRadianConfigController {
  constructor(
    private readonly configService: CompanyRadianConfigService,
  ) {}

  @Get('radian-config')
  @ApiOperation({
    summary: 'Obtener configuración de automatización RADIAN de la empresa',
  })
  async getConfig(
    @Param('companyId', ParseIntPipe) companyId: number,
    @CurrentUser() currentUser: User,
  ) {
    const data = await this.configService.getConfig(companyId, currentUser);
    return { success: true, data };
  }

  @Put('radian-config')
  @ApiOperation({
    summary: 'Crear o actualizar configuración de automatización RADIAN (correos y tolerancia)',
  })
  async upsertConfig(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Body() dto: UpsertCompanyRadianConfigDto,
    @CurrentUser() currentUser: User,
  ) {
    const data = await this.configService.upsertConfig(companyId, dto, currentUser);
    return {
      success: true,
      message: 'Configuración RADIAN guardada correctamente',
      data,
    };
  }

  @Get('branches')
  @ApiOperation({
    summary: 'Listar sucursales configuradas de la empresa (con credenciales enmascaradas)',
  })
  async listBranches(
    @Param('companyId', ParseIntPipe) companyId: number,
    @CurrentUser() currentUser: User,
    @Req() req: Request,
  ) {
    const data = await this.configService.listBranches(
      companyId,
      currentUser,
      req.headers?.host,
    );
    return { success: true, data };
  }

  @Post('branches')
  @ApiOperation({
    summary: 'Crear una nueva sucursal con URL y credenciales cifradas o Túnel Seguro',
  })
  async createBranch(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Body() dto: CreateCompanyBranchDto,
    @CurrentUser() currentUser: User,
    @Req() req: Request,
  ) {
    const data = await this.configService.createBranch(
      companyId,
      dto,
      currentUser,
      req.headers?.host,
    );
    return {
      success: true,
      message: 'Sucursal creada correctamente',
      data,
    };
  }

  @Put('branches/:branchId')
  @ApiOperation({
    summary: 'Actualizar una sucursal existente',
  })
  async updateBranch(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Param('branchId', ParseIntPipe) branchId: number,
    @Body() dto: UpdateCompanyBranchDto,
    @CurrentUser() currentUser: User,
    @Req() req: Request,
  ) {
    const data = await this.configService.updateBranch(
      companyId,
      branchId,
      dto,
      currentUser,
      req.headers?.host,
    );
    return {
      success: true,
      message: 'Sucursal actualizada correctamente',
      data,
    };
  }

  @Post('branches/:branchId/rotate-tunnel-token')
  @ApiOperation({
    summary: 'Generar o rotar el token del túnel WebSocket seguro para una sucursal',
  })
  async rotateTunnelToken(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Param('branchId', ParseIntPipe) branchId: number,
    @CurrentUser() currentUser: User,
    @Req() req: Request,
  ) {
    const data = await this.configService.rotateTunnelToken(
      companyId,
      branchId,
      currentUser,
      req.headers?.host,
    );
    return {
      success: true,
      message: 'Token de túnel generado correctamente',
      data,
    };
  }

  @Delete('branches/:branchId')
  @ApiOperation({
    summary: 'Eliminar una sucursal de la empresa',
  })
  async deleteBranch(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Param('branchId', ParseIntPipe) branchId: number,
    @CurrentUser() currentUser: User,
  ) {
    return this.configService.deleteBranch(companyId, branchId, currentUser);
  }

  @Post('branches/:branchId/test-connection')
  @ApiOperation({
    summary: 'Probar conectividad y credenciales del servicio externo de una sucursal',
  })
  async testConnection(
    @Param('companyId', ParseIntPipe) companyId: number,
    @Param('branchId', ParseIntPipe) branchId: number,
    @CurrentUser() currentUser: User,
  ) {
    return this.configService.testBranchConnection(companyId, branchId, currentUser);
  }
}
