import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class GenerateTestPayrollDto {
  @ApiProperty({
    description: 'NIT de la empresa que realizará el set de pruebas de nómina',
    example: '900123456',
  })
  @IsString({ message: 'El NIT debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El NIT de la empresa es requerido' })
  nit: string;

  @ApiProperty({
    description: 'TestSetId proporcionado por la DIAN para la habilitación de nómina electrónica',
    example: '85d66719-3d34-4a53-9dca-e1a38a2a63fd',
  })
  @IsString({ message: 'El testId debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El testId es requerido' })
  testId: string;
}

export interface TestPayrollDocumentResult {
  index: number;
  number: string;
  accepted: boolean;
  cune?: string;
  zipKey?: string;
  predecessorNumber?: string;
  error?: string;
}

export interface GenerateTestPayrollResult {
  allAccepted: boolean;
  totalDocuments: number;
  acceptedCount: number;
  switchedToProduction: boolean;
  productionError?: string;
  payrolls: TestPayrollDocumentResult[];
  adjustNotes: TestPayrollDocumentResult[];
  message: string;
}
