import { Module, forwardRef } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import * as http from 'http';
import * as https from 'https';
import { InvoiceService } from '@/invoice/infrastructure/services/invoice.service';
import { CommonModule } from '@/common/common.module';
import { CatalogModule } from '@/catalog/catalog.module';
import { DocumentModule } from '@/document/document.module';
import { CompaniesModule } from '@/company/companies.module';
import { InvoiceController } from './presentation/controllers/invoice.controller';
import { ProcessInvoiceUseCase } from './application/use-cases/process-invoice.use-case';
import { ProcessInvoiceContingencyUseCase } from './application/use-cases/process-invoice-contingency.use-case';

@Module({
  imports: [
    HttpModule.register({
      httpAgent: new http.Agent({ keepAlive: true, maxSockets: 50 }),
      httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 50 }),
    }),
    CommonModule,
    CatalogModule,
    CompaniesModule,
    forwardRef(() => DocumentModule)
  ],
  controllers: [InvoiceController],
  providers: [
    InvoiceService,
    ProcessInvoiceUseCase,
    ProcessInvoiceContingencyUseCase
  ],
  exports: [
    InvoiceService,
    ProcessInvoiceUseCase,
    ProcessInvoiceContingencyUseCase
  ]
})
export class InvoiceModule {} 