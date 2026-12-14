import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { BullModule } from '@nestjs/bull';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from '@/common/common.module';
import { CompaniesModule } from '@/company/companies.module';
import { ReceivedDocumentModule } from '@/received-document/received-document.module';
import { CompanyRadianConfig } from './domain/entities/company-radian-config.entity';
import { CompanyBranch } from './domain/entities/company-branch.entity';
import { RadianAutomationBatch } from './domain/entities/radian-automation-batch.entity';
import { BranchDocument } from './domain/entities/branch-document.entity';
import { RadianReviewItem } from './domain/entities/radian-review-item.entity';
import { CredentialsCryptoService } from './infrastructure/services/credentials-crypto.service';
import { ExcelRadianParserService } from './infrastructure/services/excel-radian-parser.service';
import { BranchDocumentClientService } from './infrastructure/services/branch-document-client.service';
import { BranchTunnelService } from './infrastructure/services/branch-tunnel.service';
import { RadianReportMailerService } from './infrastructure/services/radian-report-mailer.service';
import { RadianAutomationProcessor } from './infrastructure/queue/radian-automation.processor';
import { CompanyRadianConfigService } from './application/services/company-radian-config.service';
import { RadianCrossCheckService } from './application/services/radian-cross-check.service';
import { RadianAutomationOrchestratorService } from './application/services/radian-automation-orchestrator.service';
import { CompanyRadianConfigController } from './presentation/controllers/company-radian-config.controller';
import { RadianAutomationController } from './presentation/controllers/radian-automation.controller';

@Module({
  imports: [
    HttpModule,
    CommonModule,
    CompaniesModule,
    ReceivedDocumentModule,
    TypeOrmModule.forFeature([
      CompanyRadianConfig,
      CompanyBranch,
      RadianAutomationBatch,
      BranchDocument,
      RadianReviewItem,
    ]),
    BullModule.registerQueue({
      name: 'radian_automation_queue',
    }),
  ],
  controllers: [CompanyRadianConfigController, RadianAutomationController],
  providers: [
    CredentialsCryptoService,
    ExcelRadianParserService,
    BranchTunnelService,
    BranchDocumentClientService,
    RadianReportMailerService,
    CompanyRadianConfigService,
    RadianCrossCheckService,
    RadianAutomationOrchestratorService,
    RadianAutomationProcessor,
  ],
  exports: [
    BranchTunnelService,
    CompanyRadianConfigService,
    RadianAutomationOrchestratorService,
  ],
})
export class RadianAutomationModule {}
