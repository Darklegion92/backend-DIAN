import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule } from '@nestjs/config';
import * as http from 'http';
import * as https from 'https';
import { CommonModule } from '@/common/common.module';
import { CompaniesModule } from '@/company/companies.module';
import { ProcessSupportDocumentUseCase } from './application/use-cases/process-support-document.use-case';

@Module({
  imports: [
    HttpModule.register({
      httpAgent: new http.Agent({ keepAlive: true, maxSockets: 50 }),
      httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 50 }),
    }),
    ConfigModule,
    CommonModule,
    CompaniesModule,
  ],
  providers: [
    ProcessSupportDocumentUseCase,
  ],
  exports: [
    ProcessSupportDocumentUseCase,
  ],
})
export class SupportDocumentModule {}