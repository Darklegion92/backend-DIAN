import { firstValueFrom } from 'rxjs';
import { IReceivedDocumentRepository } from '@/received-document/domain/repositories/received-document.repository.interface';
import { PaginatedResult } from '@/received-document/domain/interfaces/paginated-result.interface';
import { ReceivedDocument } from '@/received-document/domain/entities/received-document.entity';
import { HttpService } from '@nestjs/axios';
import { Injectable, Logger, Inject, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@/auth/domain/entities/user.entity';
import { CompanyService } from '@/company/application/services/company.service';
import { ReceivedDocumentFilters } from '@/received-document/domain/interfaces/received-document-filters.interface';

// Interfaces para el servicio
export interface ImapReceiptAcknowledgmentRequest {
    start_date: string;
    end_date: string;
    only_read: boolean;
    base64_attacheddocument: boolean;
}

export interface ImapReceiptAcknowledgmentResponse {
    success: boolean;
    message: string;
    data: any;
}

export interface DataSendInvoiceEvent {
    event_id: string;
    document_reference: {
        cufe: string;
    };
    issuer_party: {
        identification_number: string;
        first_name: string;
        last_name: string;
        organization_department: string;
        job_title: string;
    };
}

export interface ResponseEventDian {
    success: boolean;
    message: string;
    ResponseDian?: {
        Envelope?: {
            Body?: {
                SendEventUpdateStatusResponse?: {
                    SendEventUpdateStatusResult?: {
                        IsValid?: string;
                        ErrorMessage?: {
                            string?: string;
                        };
                    };
                };
            };
        };
    };
}

export interface ResponseSendEvent {
    success: boolean;
    message: string;
}

export type SingleRadianEventStatus = 'PENDING' | 'APPLIED' | 'ALREADY_EXISTS' | 'FAILED' | 'SKIPPED';

export interface ThreeEventsApplyResult {
    event030: SingleRadianEventStatus;
    event032: SingleRadianEventStatus;
    event033: SingleRadianEventStatus;
    isNotCredit: boolean;
    overallStatus: 'APPLIED_ALL_3' | 'APPLIED_030_ONLY' | 'SKIPPED_NOT_CREDIT' | 'PARTIAL_ERROR' | 'FAILED';
    responses: {
        event030?: ResponseEventDian;
        event032?: ResponseEventDian;
        event033?: ResponseEventDian;
    };
    errorMessage?: string;
}

@Injectable()
export class ReceivedDocumentService {
    private readonly logger = new Logger(ReceivedDocumentService.name);
    private readonly externalApiUrl: string;

    constructor(
        @Inject('IReceivedDocumentRepository')
        private readonly receivedDocumentRepository: IReceivedDocumentRepository,
        private readonly httpService: HttpService,
        private readonly configService: ConfigService,
        private readonly companyService: CompanyService,
    ) {
        this.externalApiUrl = this.configService.get<string>('EXTERNAL_SERVER_URL');
        if (!this.externalApiUrl) {
            throw new Error('EXTERNAL_SERVER_URL no está configurada en las variables de entorno');
        }
    }

    async findAll(filters: ReceivedDocumentFilters): Promise<PaginatedResult<ReceivedDocument>> {
        console.log("Filters", filters);
        return this.receivedDocumentRepository.findAll(filters);
    }

    /**
     * Fetch invoices email from the external API
     * @param start_date - Start date
     * @param end_date - End date
     * @param document_company - Document company
     * @returns ImapReceiptAcknowledgmentResponse
     */
    async fetchInvoicesEmail(start_date: string, end_date: string, document_company: string): Promise<ImapReceiptAcknowledgmentResponse> {
        const company = await this.companyService.getCompanyByNit(document_company);

        if (!company || !company.tokenDian) {
            throw new HttpException('La compañía no existe o no tiene configurado tokenDian en la base de datos', HttpStatus.BAD_REQUEST);
        }

        // Verificar si end_date es el día actual
        const today = new Date().toISOString().split('T')[0];
        if (end_date === today) {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            end_date = tomorrow.toISOString().split('T')[0];
        }

        const request: ImapReceiptAcknowledgmentRequest = {
            start_date: start_date,
            end_date: end_date,
            only_read: true,
            base64_attacheddocument: false,
        };

        try {
            this.logger.log(`Consultando servicio IMAP externo: ${this.externalApiUrl}/imap_receipt_acknowledgment para el NIT ${document_company}`);

            const response = await firstValueFrom(
                this.httpService.post<ImapReceiptAcknowledgmentResponse>(
                    `${this.externalApiUrl}/imap_receipt_acknowledgment`,
                    request,
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${company.tokenDian}`,
                        },
                        timeout: 20000000,
                    },
                ),
            );

            return response.data;
        } catch (error: any) {
            const errorData = error.response?.data;
            const status = error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR;
            const errorMessage = errorData?.message || errorData || error.message;

            this.logger.error(`Error de API externa IMAP (${status}): ${JSON.stringify(errorMessage)}`);

            throw new HttpException(
                {
                    success: false,
                    message: `Falla en API externa IMAP: ${typeof errorMessage === 'object' ? JSON.stringify(errorMessage) : errorMessage}`,
                    details: errorData || null,
                },
                status,
            );
        }
    }

    /**
     * Send event data to the external API
     * @param dataSend - Data send
     * @param token - Token
     * @returns any
     */
    private async sendDianEvent(dataSend: DataSendInvoiceEvent, token: string): Promise<ResponseEventDian> {
        const response = await firstValueFrom(
            this.httpService.post<ResponseEventDian>(
                `${this.externalApiUrl}/send-event-data`,
                dataSend,
                {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    }
                }
            )
        );

        return response.data;
    }

    /**
     * Send event to the external API
     * @param cufes - CUFEs
     * @param user - User
     * @param document_company - Document company
     * @returns ResponseSendEvent
     */
    async sendEvent(cufes: string[], user: User, document_company: string): Promise<ResponseSendEvent> {
        const company = await this.companyService.getCompanyByNit(document_company);
        
        for (const cufe of cufes) {
            const dataSend: DataSendInvoiceEvent = {
                event_id: "1",
                document_reference: {
                    cufe
                },
                issuer_party: {
                    identification_number: user.document_person_responsible,
                    first_name: user.first_name_person_responsible,
                    last_name: user.last_name_person_responsible,
                    organization_department: user.organization_department_person_responsible,
                    job_title: user.job_title_person_responsible
                }
            }

            const response = await this.sendDianEvent(dataSend, company.tokenDian);
            
            this.logger.log("Response 1", response);
            
            if(response?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult?.ErrorMessage?.string?.includes("LGC62")){
                await this.receivedDocumentRepository.update({ state_document_id: 0 }, { where: { cufe } });
            } else if (response.message === 'Ya se registro este evento para este documento.' || response.success || response?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult?.IsValid === "true" 
                || response?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult?.ErrorMessage?.string?.includes("LGC01")) {
            
                const dataSend2: DataSendInvoiceEvent = {
                    event_id: "3",
                    document_reference: {
                        cufe
                    },
                    issuer_party: {
                        identification_number: user.document_person_responsible,
                        first_name: user.first_name_person_responsible,
                        last_name: user.last_name_person_responsible,
                        organization_department: user.organization_department_person_responsible,
                        job_title: user.job_title_person_responsible
                    }
                }

                const response2 = await this.sendDianEvent(dataSend2, company.tokenDian);
                this.logger.log("Response 2", response2);
                
                if (response2.message === 'Ya se registro este evento para este documento.' || response2?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult?.IsValid === "true"  
                    || response2.success || response2?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult?.ErrorMessage?.string?.includes("LGC01")) {

                    const dataSend3: DataSendInvoiceEvent = {
                        event_id: "4",
                        document_reference: {
                            cufe
                        },
                        issuer_party: {
                            identification_number: user.document_person_responsible,
                            first_name: user.first_name_person_responsible,
                            last_name: user.last_name_person_responsible,
                            organization_department: user.organization_department_person_responsible,
                            job_title: user.job_title_person_responsible
                        }
                    }

                    const response3 = await this.sendDianEvent(dataSend3, company.tokenDian);
                    this.logger.log("Response 3", response3);
                }
            }
        }

        return {
            success: true,
            message: 'Evento de aceptación enviado correctamente'
        }
    }

    async findByCufe(cufe: string): Promise<ReceivedDocument | null> {
        return this.receivedDocumentRepository.findByCufe(cufe);
    }

    private extractDianErrorText(response: ResponseEventDian): string {
        const result = response?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult as any;
        const err = result?.ErrorMessage?.string;
        if (Array.isArray(err)) {
            return err.join(' | ');
        }
        if (typeof err === 'string' && err.trim() !== '') {
            return err;
        }
        if (typeof result?.StatusMessage === 'string' && result.StatusMessage.trim() !== '') {
            return result.StatusMessage;
        }
        return response?.message || 'Error desconocido al enviar evento RADIAN';
    }

    private isDianEventAccepted(response: ResponseEventDian): { accepted: boolean; alreadyExists: boolean; isNotCredit: boolean; errorMessage?: string } {
        const result = response?.ResponseDian?.Envelope?.Body?.SendEventUpdateStatusResponse?.SendEventUpdateStatusResult as any;
        const errRaw = result?.ErrorMessage?.string;
        const errText = Array.isArray(errRaw) ? errRaw.join(' | ') : (errRaw || '');

        if (errText.includes('LGC62')) {
            return { accepted: false, alreadyExists: false, isNotCredit: true, errorMessage: errText };
        }

        if (
            response?.message === 'Ya se registro este evento para este documento.' ||
            errText.includes('LGC01')
        ) {
            return { accepted: true, alreadyExists: true, isNotCredit: false };
        }

        const isValid = result?.IsValid;
        if (isValid === 'false') {
            return {
                accepted: false,
                alreadyExists: false,
                isNotCredit: false,
                errorMessage: this.extractDianErrorText(response),
            };
        }

        if (isValid === 'true' || response?.success === true) {
            return { accepted: true, alreadyExists: false, isNotCredit: false };
        }

        return {
            accepted: false,
            alreadyExists: false,
            isNotCredit: false,
            errorMessage: this.extractDianErrorText(response),
        };
    }

    /**
     * Aplica secuencialmente los 3 acuses RADIAN (1=030, 3=032, 4=033) para un CUFE
     */
    async applyThreeEventsForCufe(
        cufe: string,
        user: Pick<
            User,
            | 'document_person_responsible'
            | 'first_name_person_responsible'
            | 'last_name_person_responsible'
            | 'organization_department_person_responsible'
            | 'job_title_person_responsible'
        >,
        document_company: string,
    ): Promise<ThreeEventsApplyResult> {
        return this.applyEventsForCufe(cufe, user, document_company, false);
    }

    /**
     * Aplica únicamente el 1er acuse RADIAN (1=030 Acuse de recibo) para un CUFE
     */
    async applyFirstEventForCufe(
        cufe: string,
        user: Pick<
            User,
            | 'document_person_responsible'
            | 'first_name_person_responsible'
            | 'last_name_person_responsible'
            | 'organization_department_person_responsible'
            | 'job_title_person_responsible'
        >,
        document_company: string,
    ): Promise<ThreeEventsApplyResult> {
        return this.applyEventsForCufe(cufe, user, document_company, true);
    }

    private async applyEventsForCufe(
        cufe: string,
        user: Pick<
            User,
            | 'document_person_responsible'
            | 'first_name_person_responsible'
            | 'last_name_person_responsible'
            | 'organization_department_person_responsible'
            | 'job_title_person_responsible'
        >,
        document_company: string,
        onlyFirstEvent: boolean,
    ): Promise<ThreeEventsApplyResult> {
        const company = await this.companyService.getCompanyByNit(document_company);

        if (!company || !company.tokenDian) {
            throw new HttpException(
                'La compañía no existe o no tiene configurado tokenDian en la base de datos',
                HttpStatus.BAD_REQUEST,
            );
        }

        const result: ThreeEventsApplyResult = {
            event030: 'PENDING',
            event032: onlyFirstEvent ? 'SKIPPED' : 'PENDING',
            event033: onlyFirstEvent ? 'SKIPPED' : 'PENDING',
            isNotCredit: false,
            overallStatus: 'FAILED',
            responses: {},
        };

        const steps: Array<{
            eventId: '1' | '3' | '4';
            key: 'event030' | 'event032' | 'event033';
        }> = onlyFirstEvent
            ? [{ eventId: '1', key: 'event030' }]
            : [
                  { eventId: '1', key: 'event030' },
                  { eventId: '3', key: 'event032' },
                  { eventId: '4', key: 'event033' },
              ];

        let anyApplied = false;

        for (let i = 0; i < steps.length; i++) {
            const step = steps[i];
            const payload: DataSendInvoiceEvent = {
                event_id: step.eventId,
                document_reference: { cufe },
                issuer_party: {
                    identification_number: user.document_person_responsible,
                    first_name: user.first_name_person_responsible,
                    last_name: user.last_name_person_responsible,
                    organization_department: user.organization_department_person_responsible,
                    job_title: user.job_title_person_responsible,
                },
            };

            try {
                const response = await this.sendDianEvent(payload, company.tokenDian);
                result.responses[step.key] = response;
                const check = this.isDianEventAccepted(response);

                if (check.isNotCredit) {
                    await this.receivedDocumentRepository.update({ state_document_id: 0 }, { where: { cufe } });
                    result[step.key] = 'FAILED';
                    for (let j = i + 1; j < steps.length; j++) {
                        result[steps[j].key] = 'SKIPPED';
                    }
                    result.isNotCredit = true;
                    result.overallStatus = 'SKIPPED_NOT_CREDIT';
                    result.errorMessage = check.errorMessage;
                    return result;
                }

                if (!check.accepted) {
                    result[step.key] = 'FAILED';
                    for (let j = i + 1; j < steps.length; j++) {
                        result[steps[j].key] = 'SKIPPED';
                    }
                    result.overallStatus = anyApplied ? 'PARTIAL_ERROR' : 'FAILED';
                    result.errorMessage = check.errorMessage;
                    return result;
                }

                result[step.key] = check.alreadyExists ? 'ALREADY_EXISTS' : 'APPLIED';
                anyApplied = true;
            } catch (error: any) {
                const errorMsg =
                    error?.response?.data?.message ||
                    error?.message ||
                    'Error de comunicación con servicio APIDIAN';
                result[step.key] = 'FAILED';
                for (let j = i + 1; j < steps.length; j++) {
                    result[steps[j].key] = 'SKIPPED';
                }
                result.overallStatus = anyApplied ? 'PARTIAL_ERROR' : 'FAILED';
                result.errorMessage = errorMsg;
                return result;
            }
        }

        result.overallStatus = onlyFirstEvent ? 'APPLIED_030_ONLY' : 'APPLIED_ALL_3';
        return result;
    }

    /**
     * Reject document
     * @param cufe - CUFE
     * @param user - User
     * @param document_company - Document company
     * @returns ResponseSendEvent
     */
    async rejectDocument(cufe: string, user: User, document_company: string): Promise<ResponseSendEvent> {
        const company = await this.companyService.getCompanyByNit(document_company);
        
        const dataSend: DataSendInvoiceEvent = {
            event_id: "2",
            document_reference: {
                cufe
            },
            issuer_party: {
                identification_number: user.document_person_responsible,
                first_name: user.first_name_person_responsible,
                last_name: user.last_name_person_responsible,
                organization_department: user.organization_department_person_responsible,
                job_title: user.job_title_person_responsible
            }
        }

        await this.sendDianEvent(dataSend, company.tokenDian);

        return {
            success: true,
            message: 'Evento de rechazo enviado correctamente'
        }
    }
} 