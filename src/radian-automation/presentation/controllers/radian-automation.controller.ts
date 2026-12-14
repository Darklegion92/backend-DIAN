import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { memoryStorage } from 'multer';
import { User } from '@/auth/domain/entities/user.entity';
import { CurrentUser } from '@/auth/presentation/decorators/current-user.decorator';
import { JwtAuthGuard } from '@/auth/presentation/guards/jwt-auth.guard';
import { RadianAutomationOrchestratorService } from '../../application/services/radian-automation-orchestrator.service';
import {
  BranchDocumentsQueryDto,
  RadianBatchQueryDto,
  RadianReviewItemQueryDto,
  UploadRadianExcelDto,
} from '../dtos/radian-config.dto';

@ApiTags('⚡ Automatización RADIAN')
@Controller('radian-automation')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class RadianAutomationController {
  constructor(
    private readonly orchestratorService: RadianAutomationOrchestratorService,
  ) {}

  @Post('upload')
  @ApiOperation({
    summary: 'Subir Excel DIAN, consultar sucursales en rango de fechas y ejecutar automatización RADIAN',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        companyId: { type: 'integer', example: 1 },
        dateFrom: { type: 'string', format: 'date', example: '2026-11-18' },
        dateTo: { type: 'string', format: 'date', example: '2026-11-18' },
        dryRun: { type: 'boolean', example: false },
      },
      required: ['file', 'companyId', 'dateFrom', 'dateTo'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 20 * 1024 * 1024 },
      fileFilter: (req, file, cb) => {
        const lower = (file.originalname || '').toLowerCase();
        if (
          lower.endsWith('.xlsx') ||
          lower.endsWith('.xls') ||
          lower.endsWith('.csv')
        ) {
          cb(null, true);
        } else {
          cb(
            new BadRequestException(
              'Formato inválido. Solo se permiten archivos .xlsx, .xls o .csv',
            ),
            false,
          );
        }
      },
    }),
  )
  async uploadExcel(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadRadianExcelDto,
    @CurrentUser() currentUser: User,
  ) {
    const batch = await this.orchestratorService.startAutomationBatch(
      dto,
      file,
      currentUser,
    );
    return {
      success: true,
      message:
        'El proceso se ejecutará en segundo plano y te avisaremos por correo cuando esté listo',
      notifyEmails: batch.notifyEmails || null,
      data: batch,
    };
  }

  @Get('batches')
  @ApiOperation({
    summary: 'Listar ejecuciones (lotes) de automatización RADIAN',
  })
  async listBatches(
    @Query() query: RadianBatchQueryDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.orchestratorService.listBatches(
      currentUser,
      query.companyId,
      query.page || 1,
      query.limit || 10,
    );
  }

  @Get('batches/:batchId')
  @ApiOperation({
    summary: 'Consultar estado y resumen de un lote específico',
  })
  async getBatch(
    @Param('batchId') batchId: string,
    @CurrentUser() currentUser: User,
  ) {
    const batch = await this.orchestratorService.getBatchById(batchId, currentUser);
    return { success: true, data: batch };
  }

  @Get('batches/:batchId/items')
  @ApiOperation({
    summary: 'Listar detalle paginado de ítems revisados y acuses aplicados en un lote',
  })
  async getBatchItems(
    @Param('batchId') batchId: string,
    @Query() query: RadianReviewItemQueryDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.orchestratorService.getBatchItems(batchId, currentUser, query);
  }

  @Get('batches/:batchId/branch-documents')
  @ApiOperation({
    summary: 'Listar documentos consultados desde las sucursales para un lote',
  })
  async getBranchDocuments(
    @Param('batchId') batchId: string,
    @Query() query: BranchDocumentsQueryDto,
    @CurrentUser() currentUser: User,
  ) {
    return this.orchestratorService.getBatchBranchDocuments(
      batchId,
      currentUser,
      query,
    );
  }

  @Get('batches/:batchId/export')
  @ApiOperation({
    summary: 'Descargar reporte consolidado en Excel (.xlsx) del lote',
  })
  async exportBatch(
    @Param('batchId') batchId: string,
    @CurrentUser() currentUser: User,
    @Res() res: Response,
  ) {
    const { buffer, filename } = await this.orchestratorService.exportBatchExcel(
      batchId,
      currentUser,
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }

  @Post('batches/:batchId/retry-events')
  @ApiOperation({
    summary: 'Reintentar acuses fallidos o aplicar acuses pendientes de un lote dryRun',
  })
  async retryEvents(
    @Param('batchId') batchId: string,
    @CurrentUser() currentUser: User,
  ) {
    const batch = await this.orchestratorService.retryFailedEvents(
      batchId,
      currentUser,
    );
    return {
      success: true,
      message: 'Reintento de eventos RADIAN completado',
      data: batch,
    };
  }
}
