import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { PayrollRequestDto } from '../../presentation/dtos/payroll-request.dto';
import { CreatePayrollResponseDto } from '../../presentation/dtos/payroll-response.dto';
import { PayrollDto } from '@/payroll/infrastructure/dtos/payroll.dto';
import { CatalogService } from '@/catalog/application/services/catalog.service';
import { InjectRepository } from '@nestjs/typeorm';
import { TypeWorker } from '@/catalog/domain/entities/type-worker.entity';
import { Repository } from 'typeorm';
import { TypeContract } from '@/catalog/domain/entities/type-contract.entity';
import { WorkerDto } from '@/payroll/infrastructure/dtos/worker.dto';
import { GenerateDataService } from '@/common/infrastructure/services/generate-data.service';
import { PeriodDto } from '@/payroll/infrastructure/dtos/period.dto';
import { PaymentDto } from '@/payroll/infrastructure/dtos/payment.dto';
import { PaymentDateDto } from '@/payroll/infrastructure/dtos/payment-date.dto';
import { AccruedDto } from '@/payroll/infrastructure/dtos/accrued.dto';
import { HDto } from '@/payroll/infrastructure/dtos/h.dto';
import { CommonVacationDto } from '@/payroll/infrastructure/dtos/common-vacation.dto';
import { PaidVacationDto } from '@/payroll/infrastructure/dtos/paid-vacation.dto';
import { ServiceBonusDto } from '@/payroll/infrastructure/dtos/service-bonus.dto';
import { SeveranceDto } from '@/payroll/infrastructure/dtos/severance.dto';
import { WorkDisabilitiesDto } from '@/payroll/infrastructure/dtos/work-disabilities.dto';
import { NonPaidLeaveDto } from '@/payroll/infrastructure/dtos/non-paid-leave.dto';
import { BonusDto } from '@/payroll/infrastructure/dtos/bonus.dto';
import { AidDto } from '@/payroll/infrastructure/dtos/aid.dto';
import { OtherConceptDto } from '@/payroll/infrastructure/dtos/other-concept.dto';
import { CompensationDto } from '@/payroll/infrastructure/dtos/compensation.dto';
import { EpctvBonusDto } from '@/payroll/infrastructure/dtos/epctv-bonus.dto';
import { CommissionDto } from '@/payroll/infrastructure/dtos/commission.dto';
import { ThirdPartyPaymentDto } from '@/payroll/infrastructure/dtos/third-party-payment.dto';
import { AdvanceDto } from '@/payroll/infrastructure/dtos/advance.dto';
import { DeductionsDto } from '@/payroll/infrastructure/dtos/deductions.dto';
import { SanctionDto } from '@/payroll/infrastructure/dtos/sanction.dto';
import { OrderDto } from '@/payroll/infrastructure/dtos/order.dto';
import { OtherDeductionDto } from '@/payroll/infrastructure/dtos/other-deduction.dto';
import { NoveltyDto } from '@/payroll/infrastructure/dtos/novelty.dto';
import { firstValueFrom } from 'rxjs';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { CompanyService } from '@/company/application/services/company.service';
import { UpdateEnvironmentUseCase } from '@/company/application/use-cases/update-environment.use-case';
import { ResolutionService } from '@/resolutions/application/services/resolution.service';
import { User } from '@/auth/domain/entities/user.entity';
import { DevengadosDto, EnviarPayrollRequestDto, EnviarPayrollResponseDto } from '@/payroll/presentation/dtos/enviar-payroll.dto';
import {
  GenerateTestPayrollResult,
  TestPayrollDocumentResult,
} from '@/payroll/presentation/dtos/generate-test-payroll.dto';
import {
  buildTestPayrollAdjustDeletePayload,
  buildTestPayrollPayload,
} from '@/payroll/domain/data/test-payroll.data';
import { SubTypeWorker } from '@/catalog/domain/entities/sub-type-worker.entity';
import { PaymentMethod } from '@/catalog/domain/entities/payment-method.entity';
import { LaborUnionDto } from '@/payroll/infrastructure/dtos/labor-union.dto';
import { PayrollResponseDto } from '@/payroll/domain/interfaces/payroll-response.interface';


/**
 * Servicio principal para el procesamiento de nóminas electrónicas
 * Implementa la lógica de negocio para validar, generar, firmar y enviar nóminas a la DIAN
 */
@Injectable()
export class ProcessPayrollService {
  private readonly logger = new Logger(ProcessPayrollService.name);
  private readonly externalApiUrl: string;
  private readonly externalApiTimeoutMs: number;

  private memoryCache = new Map<string, any>();
  private getCacheKey(entityName: string, identifier: string): string {
    return `${entityName}:${identifier}`;
  }

  constructor(
    @InjectRepository(TypeWorker)
    private readonly typeWorkerRepository: Repository<TypeWorker>,
    @InjectRepository(TypeContract)
    private readonly typeContractRepository: Repository<TypeContract>,
    @InjectRepository(SubTypeWorker)
    private readonly subTypeWorkerRepository: Repository<SubTypeWorker>,
    @InjectRepository(PaymentMethod)
    private readonly paymentMethodRepository: Repository<PaymentMethod>,
    private readonly catalogService: CatalogService,
    private readonly generateDataService: GenerateDataService,
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly companyService: CompanyService,
    private readonly resolutionService: ResolutionService,
    private readonly updateEnvironmentUseCase: UpdateEnvironmentUseCase,
  ) {
    this.externalApiUrl = this.configService.get<string>('EXTERNAL_SERVER_URL');
    if (!this.externalApiUrl) {
      throw new Error('EXTERNAL_SERVER_URL no está configurada en las variables de entorno');
    }
    const configuredTimeout = Number(
      this.configService.get<string>('EXTERNAL_SERVER_TIMEOUT_MS'),
    );
    this.externalApiTimeoutMs =
      Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : 120000;
  }

  /**
   * Procesa una solicitud de nómina electrónica
   * @param request Datos de la nómina a procesar
   * @returns Respuesta con el resultado del procesamiento
   */
  async processPayroll(request: PayrollRequestDto): Promise<CreatePayrollResponseDto> {

    const { noelNumero, noelTipovinc, noelTipoid, noelCiu, noelTipocont,
      noelNit, noelAltor, noelApe1, noelAp2, noelNom1, noelNom2, noelDir,
      emplSalinteg, emplSalario, noelEmail, noelAno, noelMes, noelFecing, noelDiastot,
      noelTipoCta, noelCuenta, bancNombre, noelDiastr, noelSueldo, noelViaticos,
      noelViaticons, noelDotacion, noelApoyosost, noelTeletrab, noelCompensao, noelAuxtr,
      noelExdhorini, noelExdhorfin, noelExdcant, noelExtrasd, noelExnhorini, noelExnhorfin, noelExncant, noelExtrasn,
      noelRecnhorini, noelRecnhorfin, noelRecncant, noelRecnoct, noelExfhorini, noelExfhorfin, noelExfcant, noelExtrasf,
      noelRecfhorini, noelRecfhorfin, noelRecfcant, noelRecfest, noelExfnhorini, noelExfnhorfin, noelExfncant, noelExtrasfn,
      noelRecfnhorini, noelRecfnhorfin, noelRecfncant, noelRecfn, noelVacini, noelVacfin,
      noelVacacant, noelVacadisf, noelVacacomp, noelPrimadias, noelPrima, noelPrimans,
      noelCesantia, noelIntcesp, noelIntces, noelIncegini, noelIncegfin, noelIncegcant,
      noelIncapeg, noelIncepini, noelIncepfin, noelIncepcant, noelIncapep, noelLicmini,
      noelLicmfin, noelLicmcant, noelLicmat, noelLicinir, noelLicfinr, noelLicrcant,
      noelLicenciar, noelLicnrini, noelLicnrfin, noelLicnrcant, noelBonosal, noelBonons,
      noelAuxilions, noelAuxilios, noelOtros, noelOtrons, noelCompensae, noelAlimentons,
      noelAlimentos, noelBonificas, noelBonificans, noelComisiones, noelPagoterc, noelAnticipo,
      noelDedsalp, noelDedsal, noelDedpensp, noelDedpens, noelDedfsp, noelDedfspsp, noelDedpensvol,
      noelDedembargo, noelAfc, noelDedcoop, noelDedrtefte, noelDedplansal, noelDededuca, noelDedreintegro,
      noelDedpresta, noelDedsancion, noelDedlibnom, noelDedlibranza, noelDedpagot, noelDedanticipo,
      noelDedotro, noelNumant, predecessor, nitCompany
    } = request;
    try {

      const prefix = noelNumero.substring(0, 4);
      const typeWorkedId = await this.getWorkedIdByCode(noelTipovinc);

      const payrollTypeDocumentIdentificationId = await this.catalogService.getDocumentTypeIdByCode(noelTipoid);

      const municipality = await this.catalogService.getMunicipalityByCode(noelCiu);

      const worker: WorkerDto = new WorkerDto(
        typeWorkedId.toString(),
        payrollTypeDocumentIdentificationId.toString(),
        municipality.id.toString(),
        noelTipocont.toString(),
        !noelAltor,
        noelNit,
        noelApe1,
        noelAp2,
        noelNom1,
        noelNom2,
        noelDir,
        emplSalinteg == 'S',
        emplSalario,
        noelEmail,
      );

      // Obtener el primer y último día del mes
      const date = new Date(noelAno, noelMes - 1, 1); // -1 porque en JS los meses van de 0 a 11

      // Primer día del mes
      const startDate = new Date(date);

      // Último día del mes
      const endDate = new Date(date.getFullYear(), date.getMonth() + 1, 0);

      const settlementEndDate = this.generateDataService.formatDate(endDate);
      const settlementStartDate = this.generateDataService.formatDate(startDate);

      const period: PeriodDto = new PeriodDto(
        noelFecing,
        settlementStartDate,
        settlementEndDate,
        noelDiastot.toString(),
        settlementEndDate
      );
      const payment: PaymentDto = new PaymentDto(
        "10"
      );

      if (noelTipoCta !== null) {
        const account = noelCuenta ? noelCuenta : "00000000000000000000";
        const bankName = bancNombre ? bancNombre : "SIN BANCO";
        payment.setAccountNumber(account);
        payment.setBankName(bankName);
        payment.setPaymentMethodId("47");
        if (noelTipoCta === "A") {
          payment.setAccountType("AHORROS");
        } else {
          payment.setAccountType("CORRIENTE");
        }
      }

      const paymentDates: PaymentDateDto[] = [];

      let paymentDateFinal = settlementEndDate;

      if (period.getIssueDate() != null && period.getIssueDate().length > 0) {
        paymentDateFinal = period.getIssueDate();
      }

      const paymentDate: PaymentDateDto = new PaymentDateDto(
        paymentDateFinal,
      );

      paymentDates.push(paymentDate);

      const accrued: AccruedDto = new AccruedDto(
        noelDiastr.toString(),
        noelSueldo.toString(),
      );

      accrued.setSalaryViatics(noelViaticos);
      accrued.setNonSalaryViatics(noelViaticons);
      accrued.setEndowment(noelDotacion);
      accrued.setSustenanceSupport(noelApoyosost);
      accrued.setTelecommuting(noelTeletrab);
      accrued.setCompensation(noelCompensao);
      accrued.setTransportationAllowance(noelAuxtr);

      const hed: HDto = new HDto(noelExdhorini, noelExdhorfin,
        noelExdcant, 1, noelExtrasd);

      if (hed.getPayment() != null && hed.getPayment() !== "0.00") {
        const heds: HDto[] = [];

        heds.push(hed);
        accrued.setHEDs(heds);
      }

      const hen: HDto = new HDto(noelExnhorini, noelExnhorfin,
        noelExncant, 2, noelExtrasn);

      if (hen.getPayment() != null && hen.getPayment() !== "0.00") {
        const hens: HDto[] = [];

        hens.push(hen);
        accrued.setHENs(hens);
      }

      const hrn: HDto = new HDto(noelRecnhorini, noelRecnhorfin,
        noelRecncant, 3, noelRecnoct);

      if (hrn.getPayment() != null && hrn.getPayment() !== "0.00") {
        const hrns: HDto[] = [];

        hrns.push(hrn);
        accrued.setHRNs(hrns);
      }

      const heddf: HDto = new HDto(noelExfhorini, noelExfhorfin,
        noelExfcant, 4, noelExtrasf);

      if (heddf.getPayment() != null && heddf.getPayment() !== "0.00") {
        const heddfs: HDto[] = [];

        heddfs.push(heddf);
        accrued.setHEDDFs(heddfs);
      }

      const hrddf: HDto = new HDto(noelRecfhorini, noelRecfhorfin,
        noelRecfcant, 5, noelRecfest);

      if (hrddf.getPayment() != null && hrddf.getPayment() !== "0.00") {
        const hrddfs: HDto[] = [];

        hrddfs.push(hrddf);
        accrued.setHRDDFs(hrddfs);
      }

      const hendf: HDto = new HDto(noelExfnhorini, noelExfnhorfin,
        noelExfncant, 6, noelExtrasfn);

      if (hendf.getPayment() != null && hendf.getPayment() !== "0.00") {
        const hendfs: HDto[] = [];

        hendfs.push(hendf);
        accrued.setHENDFs(hendfs);
      }

      const hrndf: HDto = new HDto(noelRecfnhorini, noelRecfnhorfin,
        noelRecfncant, 7, noelRecfn);

      if (hrndf.getPayment() != null && hrndf.getPayment() !== "0.00") {
        const hrndfs: HDto[] = [];

        hrndfs.push(hrndf);
        accrued.setHRNDFs(hrndfs);
      }

      const commonVacation: CommonVacationDto = new CommonVacationDto(noelVacini, noelVacfin,
        noelVacacant, noelVacadisf);

      if (commonVacation.getPayment() != null && commonVacation.getPayment() !== "0.00") {
        const commonVacations: CommonVacationDto[] = [];

        commonVacations.push(commonVacation);
        accrued.setCommonVacation(commonVacations);
      }

      const paidVacation: PaidVacationDto = new PaidVacationDto(noelVacacant, noelVacacomp);

      if (paidVacation.getPayment() != null && paidVacation.getPayment() !== "0.00") {
        const paidVacations: PaidVacationDto[] = [];

        paidVacations.push(paidVacation);
        accrued.setPaidVacation(paidVacations);
      }

      const serviceBonus: ServiceBonusDto = new ServiceBonusDto(noelPrimadias, noelPrima,
        noelPrimans);

      if (serviceBonus.getPayment() != null && serviceBonus.getPayment() !== "0.00") {
        const servicesBonus: ServiceBonusDto[] = [];

        servicesBonus.push(serviceBonus);
        accrued.setServiceBonus(servicesBonus);
      }

      const severance: SeveranceDto = new SeveranceDto(noelCesantia,
        noelIntcesp, noelIntces);

      if (severance.getPayment() != null && severance.getPayment() !== "0.00") {
        const severances: SeveranceDto[] = [];

        severances.push(severance);
        accrued.setSeverance(severances);
      }

      const workDisability1: WorkDisabilitiesDto = new WorkDisabilitiesDto(
        noelIncegini, noelIncegfin,
        noelIncegcant, noelIncapeg, 3);

      const workDisability2: WorkDisabilitiesDto = new WorkDisabilitiesDto(
        noelIncepini, noelIncepfin,
        noelIncepcant, noelIncapep, 2);

      const workDisabilities: WorkDisabilitiesDto[] = [];

      if (workDisability1.getPayment() != null && workDisability1.getPayment() !== "0.00") {
        workDisabilities.push(workDisability1);
      }
      if (workDisability2.getPayment() != null && workDisability2.getPayment() !== "0.00") {
        workDisabilities.push(workDisability2);
      }
      if (workDisabilities.length > 0) {
        accrued.setWorkDisabilities(workDisabilities);
      }

      const maternityLeave: CommonVacationDto = new CommonVacationDto(noelLicmini, noelLicmfin,
        noelLicmcant, noelLicmat);

      if (maternityLeave.getPayment() != null && maternityLeave.getPayment() !== "0.00") {
        const maternityLeaves: CommonVacationDto[] = [];

        maternityLeaves.push(maternityLeave);
        accrued.setMaternityLeave(maternityLeaves);
      }

      const paidLeave: CommonVacationDto = new CommonVacationDto(noelLicinir, noelLicfinr,
        noelLicrcant, noelLicenciar);

      if (paidLeave.getPayment() != null && paidLeave.getPayment() !== "0.00") {
        const paidLeaves: CommonVacationDto[] = [];

        paidLeaves.push(paidLeave);
        accrued.setPaidLeave(paidLeaves);
      }

      const nonPaidLeave: NonPaidLeaveDto = new NonPaidLeaveDto(noelLicnrini, noelLicnrfin,
        noelLicnrcant.toString());

      if (nonPaidLeave.getQuantity() != null && nonPaidLeave.getQuantity() !== "0") {
        const nonPaidLeaves: NonPaidLeaveDto[] = [];

        nonPaidLeaves.push(nonPaidLeave);
        accrued.setNonPaidLeave(nonPaidLeaves);
      }

      const bonus: BonusDto = new BonusDto(noelBonosal, noelBonons);
      if ((bonus.getNonSalaryBonus() != null && bonus.getNonSalaryBonus() !== "0.00")
        || (bonus.getSalaryBonus() != null && bonus.getSalaryBonus() !== "0.00")) {
        const bonuses: BonusDto[] = [];
        bonuses.push(bonus);
        accrued.setBonuses(bonuses);
      }

      const aid: AidDto = new AidDto(noelAuxilios, noelAuxilions);
      if ((aid.getNonSalaryAssistance() != null && aid.getNonSalaryAssistance() !== "0.00")
        || (aid.getSalaryAssistance() != null && aid.getSalaryAssistance() !== "0.00")) {
        const aids: AidDto[] = [];
        aids.push(aid);
        accrued.setAid(aids);
      }

      const otherConcept: OtherConceptDto = new OtherConceptDto(noelOtros, noelOtrons, "Otros conceptos");
      if ((otherConcept.getNonSalaryConcept() != null && otherConcept.getNonSalaryConcept() !== "0.00")
        || (otherConcept.getSalaryConcept() != null && otherConcept.getSalaryConcept() !== "0.00")) {
        const otherConcepts: OtherConceptDto[] = [];
        otherConcepts.push(otherConcept);
        accrued.setOtherConcepts(otherConcepts);
      }

      const compensation: CompensationDto = new CompensationDto(noelCompensao, noelCompensae);
      if ((compensation.getExtraordinaryCompensation() != null && compensation.getExtraordinaryCompensation() !== "0.00")
        || (compensation.getOrdinaryCompensation() != null && compensation.getOrdinaryCompensation() !== "0.00")) {
        const compensations: CompensationDto[] = [];
        compensations.push(compensation);
        accrued.setCompensations(compensations);
      }

      const epctvBonus: EpctvBonusDto = new EpctvBonusDto(noelBonificas, noelBonificans);

      if (noelAlimentons !== "0.00") {
        epctvBonus.setSalaryFoodPayment(noelAlimentons);
      }

      if (noelAlimentos !== "0.00") {
        epctvBonus.setNonSalaryFoodPayment(noelAlimentos);
      }

      if ((epctvBonus.getNonSalaryFoodPayment() != null
        && epctvBonus.getNonSalaryFoodPayment() !== "0.00")
        || (epctvBonus.getPaymentNS() != null
          && epctvBonus.getPaymentNS() !== "0.00")
        || (epctvBonus.getPaymentS() != null
          && epctvBonus.getPaymentS() !== "0.00")
        || (epctvBonus.getSalaryFoodPayment() != null
          && epctvBonus.getSalaryFoodPayment() !== "0.00")) {
        const epctvBonuses: EpctvBonusDto[] = [];
        epctvBonuses.push(epctvBonus);
        accrued.setEpctvBonuses(epctvBonuses);
      }

      const commission: CommissionDto = new CommissionDto(noelComisiones);
      if (commission.getCommission() != null && commission.getCommission() !== "0.00") {
        const commissions: CommissionDto[] = [];
        commissions.push(commission);
        accrued.setCommissions(commissions);
      }

      const thirdPartyPayment: ThirdPartyPaymentDto = new ThirdPartyPaymentDto(
        noelPagoterc);
      if (thirdPartyPayment.getThirdPartyPayment() != null
        && thirdPartyPayment.getThirdPartyPayment() !== "0.00") {
        const thirdPartyPayments: ThirdPartyPaymentDto[] = [];
        thirdPartyPayments.push(thirdPartyPayment);
        accrued.setThirdPartyPayments(thirdPartyPayments);
      }


      const advance: AdvanceDto = new AdvanceDto(noelAnticipo);
      if (advance.getAdvance() != null && advance.getAdvance() !== "0.00") {
        const advances: AdvanceDto[] = [];
        advances.push(advance);
        accrued.setAdvances(advances);
      }


      const deductions: DeductionsDto = new DeductionsDto(
        this.obtenerIdLawDeduction(true, noelDedsalp),
        noelDedsal,
        this.obtenerIdLawDeduction(false, noelDedpensp),
        noelDedpens);

      deductions.setFondospDeductionSP(noelDedfsp);
      deductions.setFondospDeductionSub(noelDedfspsp);
      deductions.setVoluntaryPension(noelDedpensvol);
      deductions.setWithholdingAtSource(noelDedembargo);
      deductions.setAfc(noelAfc);
      deductions.setCooperative(noelDedcoop);
      deductions.setTaxLiens(noelDedrtefte);
      deductions.setSupplementaryPlan(noelDedplansal);
      deductions.setEducation(noelDededuca);
      deductions.setRefund(noelDedreintegro);
      deductions.setDebt(noelDedpresta);

      const sanction: SanctionDto = new SanctionDto(noelDedsancion);
      if (sanction.getPrivateSanction() != null && sanction.getPrivateSanction() !== "0.00") {
        const sanctions: SanctionDto[] = [];
        sanctions.push(sanction);
        deductions.setSanctions(sanctions);
      }

      const order: OrderDto = new OrderDto(noelDedlibnom, noelDedlibranza);
      if (order.getDeduction() != null && order.getDeduction() !== "0.00") {
        const orders: OrderDto[] = [];
        orders.push(order);
        deductions.setOrders(orders);
      }

      const thirdPartyPaymentDed: ThirdPartyPaymentDto = new ThirdPartyPaymentDto(
        noelDedpagot);
      if (thirdPartyPaymentDed.getThirdPartyPayment() != null
        && thirdPartyPaymentDed.getThirdPartyPayment() !== "0.00") {
        const thirdPartyPaymentDeds: ThirdPartyPaymentDto[] = [];
        thirdPartyPaymentDeds.push(thirdPartyPaymentDed);
        deductions.setThirdPartyPayments(thirdPartyPaymentDeds);
      }

      const advanceded: AdvanceDto = new AdvanceDto(noelDedanticipo);
      if (advanceded.getAdvance() != null && advanceded.getAdvance() !== "0.00") {
        const advancededs: AdvanceDto[] = [];
        advancededs.push(advanceded);
        deductions.setAdvances(advancededs);
      }

      const otherDeduction: OtherDeductionDto = new OtherDeductionDto(noelDedotro);
      if (otherDeduction.getOtherDeduction() != null
        && otherDeduction.getOtherDeduction() !== "0.00") {
        const otherDeductions: OtherDeductionDto[] = [];
        otherDeductions.push(otherDeduction);
        deductions.setOtherDeductions(otherDeductions);
      }

      const novelty: NoveltyDto = new NoveltyDto();

      const number = noelNumero.substring(4);

      const payroll = new PayrollDto(
        novelty,
        period,
        noelNit,
        prefix,
        number,
        worker,
        payment,
        paymentDates,
        accrued,
        deductions,
      );

      if (noelNumant != null) {
        payroll.setNumAnt(noelNumant);
        payroll.setTypeDocumentId("10");
        payroll.setTypeNote(1);
      }

      payroll.setPredecessor(predecessor);


      const company = await this.companyService.getCompanyByNit(nitCompany);

      const responseDian = await this.sendPayrollToService(payroll, company.tokenDian);

      if (responseDian.ResponseDian) {
        const body = responseDian.ResponseDian.Envelope.Body;
        if (body.SendNominaSyncResponse.SendNominaSyncResult.IsValid === "true") {
          return {
            success: true,
            statusCode: 200,
            message: 'Nómina enviada correctamente',
            data: {
              cufe: responseDian.cune,
              date: this.generateDataService.formatDate(new Date()),
            }
          }
        }
      } else if (responseDian.message = 'Este documento ya fue enviado anteriormente, se registra en la base de datos.') {
        return {
          success: true,
          statusCode: 200,
          message: 'Nómina enviada correctamente',
          data: {
            cufe: responseDian.cune,
            date: this.generateDataService.formatDate(new Date()),
          }
        }
      }

      return {
        success: false,
        statusCode: 400,
        message: 'Nómina no enviada',
        data: {
          cufe: responseDian.cune,
          date: this.generateDataService.formatDate(new Date()),
        }
      }





    } catch (error) {
      this.logger.error(`❌ Error procesando nómina: ${error.message}`, error.stack);
      throw error;
    }
  }

  async sendPayrollToService(payroll: PayrollDto, token: string): Promise<PayrollResponseDto> {
    try {

      let url = `${this.externalApiUrl}/payroll`;

      if (payroll.getPredecessor() != null) {
        url = `${this.externalApiUrl}/payroll-adjust-note`;
      }
      this.logger.log('Enviando solicitud de nómina al servicio externo');
      this.logger.debug('URL del servicio externo:', url);
      this.logger.debug('Token:', token);
      // console.log("Payroll:", JSON.stringify(payroll, null, 2)); // LOG PESADO DEHABILITADO

      const response = await firstValueFrom(
        this.httpService.post<PayrollResponseDto>(
          url,
          payroll,
          {
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
            },
            timeout: this.externalApiTimeoutMs,
          },
        ),
      );
      // console.log(response.data); // LOG PESADO DEHABILITADO

      this.logger.log('Respuesta exitosa del servicio externo');

      return response.data;
    } catch (error) {
      this.logger.error('Error al consumir el servicio externo de facturas', { error });

      if (error.response) {
        const status = error.response.status;
        const message = error.response.data?.message || 'Error en el servicio externo';

        this.logger.error(`Error HTTP ${status}: ${message}`);

        switch (status) {
          case 400:
            throw new HttpException(
              {
                message: 'Datos de factura inválidos',
                details: error.response.data
              },
              HttpStatus.BAD_REQUEST
            );
          case 401:
            throw new HttpException(
              {
                message: 'Token de autenticación inválido',
                details: 'Verifica que el token Bearer sea válido'
              },
              HttpStatus.UNAUTHORIZED
            );
          case 408:
            throw new HttpException(
              {
                message: 'Timeout en el servicio externo',
                details: 'El servicio externo tardó demasiado en responder'
              },
              HttpStatus.REQUEST_TIMEOUT
            );
          case 500:
            throw new HttpException(
              {
                message: 'Error interno del servicio externo',
                details: error.response.data
              },
              HttpStatus.INTERNAL_SERVER_ERROR
            );
          case 503:
            throw new HttpException(
              {
                message: 'Servicio externo no disponible',
                details: 'El servicio externo está temporalmente fuera de servicio'
              },
              HttpStatus.SERVICE_UNAVAILABLE
            );
          default:
            throw new HttpException(
              {
                message: `Error del servicio externo: ${message}`,
                details: error.response.data
              },
              HttpStatus.BAD_GATEWAY
            );
        }
      } else if (error.code === 'ECONNREFUSED') {
        throw new HttpException(
          {
            message: 'No se puede conectar al servicio externo',
            details: `Verifica que el servicio esté ejecutándose en: ${this.externalApiUrl}`
          },
          HttpStatus.SERVICE_UNAVAILABLE
        );
      } else if (
        error.code === 'ETIMEDOUT' ||
        error.code === 'ECONNABORTED' ||
        (typeof error.message === 'string' && error.message.toLowerCase().includes('timeout'))
      ) {
        throw new HttpException(
          {
            message: 'Timeout de conexión al servicio externo',
            details: error.message || 'El servicio externo no respondió en el tiempo esperado'
          },
          HttpStatus.REQUEST_TIMEOUT
        );
      } else {
        throw new HttpException(
          {
            message: 'Error desconocido al comunicarse con el servicio externo',
            details: error.message
          },
          HttpStatus.INTERNAL_SERVER_ERROR
        );
      }
    }
  }

  private obtenerIdLawDeduction(isEps: boolean, percent: string) {

    if (isEps) {
      if (percent === "4.0") {
        return "3";
      } else {

        return "4";
      }
    } else {
      if (percent === "4.0") {
        return "5";
      } else {
        return "6";
      }
    }

  }


  /**
   * Envia una nómina electrónica a la DIAN
   * @param payroll - La nómina electrónica a enviar
   * @returns La respuesta de la DIAN
   */
  async enviarPayroll({ objNomina, tokenEnterprise, tokenPassword }: EnviarPayrollRequestDto): Promise<EnviarPayrollResponseDto> {

    // console.log(objNomina); // LOG PESADO DEHABILITADO

    const { trabajador, periodos, pagos, novedad, fechaEmisionNom, rangoNumeracionNom, consecutivoDocumentoNom, deducciones, devengados, totalDevengados, totalDeducciones } = objNomina;

    if (tokenEnterprise == null || tokenPassword == null) {
      throw new HttpException(
        {
          message: 'Token de autenticación inválido',
          details: 'Verifica que los token no sean nulos'
        },
        HttpStatus.UNAUTHORIZED
      );
    }

    const company = await this.companyService.getCompanyByTokenEmpresa(tokenEnterprise);

    if (company == null) {
      throw new HttpException(
        {
          message: 'Token de autenticación inválido',
          details: 'Verifica que el token sea válido'
        },
        HttpStatus.UNAUTHORIZED
      );
    }

    if (tokenPassword !== company.tokenPassword) {
      throw new HttpException(
        {
          message: 'Token de autenticación inválido',
          details: 'Verifica que el token password sea válido'
        },
        HttpStatus.UNAUTHORIZED
      );
    }

    const match = consecutivoDocumentoNom.match(/^(.*[a-zA-Z])(.*)$/);
    const prefix = match ? match[1] : '';
    const number = match ? match[2] : consecutivoDocumentoNom;

    const novelty = new NoveltyDto(
      novedad.split("|")[1] === "1"
    );

    const period = new PeriodDto(
      periodos[0].fechaIngreso,
      periodos[0].fechaLiquidacionInicio,
      periodos[0].fechaLiquidacionFin,
      periodos[0].tiempoLaborado,
      fechaEmisionNom.split(" ")[0],
    );

    const typeWorkerId = await this.getWorkedIdByCode(trabajador.tipoTrabajador);

    const subTypeWorkerId = await this.getSubTypeWorkerIdByCode(trabajador.tipoTrabajador || '01');

    const payrollTypeDocumentIdentificationId = await this.catalogService.getDocumentTypeIdByCode(trabajador.tipoIdentificacion);

    const municipality = await this.catalogService.getMunicipalityByCode(trabajador.lugarTrabajoMunicipioCiudad);

    const typeContractId = await this.getTypeContractIdByCode(trabajador.tipoContrato);


    const worker = new WorkerDto(
      typeWorkerId.toString(),
      payrollTypeDocumentIdentificationId.toString(),
      municipality.id.toString(),
      typeContractId.toString(),
      trabajador.altoRiesgoPension === "1",
      trabajador.numeroDocumento,
      trabajador.primerApellido,
      trabajador.segundoApellido ?? '',
      trabajador.primerNombre,
      trabajador.otrosNombres,
      trabajador.lugarTrabajoDireccion,
      trabajador.salarioIntegral === "1",
      trabajador.sueldo,
      trabajador.email,
    );

    worker.setSubTypeWorkerId(subTypeWorkerId);

    const paymentDates: PaymentDateDto[] = [];
    let payment: PaymentDto;

    for (const pago of pagos) {

      const paymentMethodId = await this.getPaymentMethodIdByCode(pago.metodoDePago);

      payment = new PaymentDto(
        paymentMethodId
      );

      payment.setBankName(pago.nombreBanco);
      payment.setAccountType(pago.tipoCuenta);
      payment.setAccountNumber(pago.numeroCuenta);



      pago.fechasPagos.forEach(fecha => {
        const paymentDate = new PaymentDateDto(fecha.fechapagonomina);
        paymentDates.push(paymentDate);
      });
    }

    const accrued = await this.getAccrued(devengados, totalDevengados, devengados.basico[0]?.diasTrabajados || '0', trabajador.sueldo);

    const epsTypeLawDeductionsId = await this.obtenerIdLawDeduction(true, deducciones.salud[0]?.porcentaje);
    const pensionTypeLawDeductionsId = await this.obtenerIdLawDeduction(false, deducciones.fondosPensiones[0]?.porcentaje);

    const deductions = new DeductionsDto(
      epsTypeLawDeductionsId,
      deducciones.salud[0]?.deduccion,
      pensionTypeLawDeductionsId,
      deducciones.fondosPensiones[0]?.deduccion,
    );

    deductions.setDeductionsTotal(totalDeducciones);

    if (deducciones.fondosSP?.[0]?.deduccionSP) {
      deductions.setFondosspTypeLawDeductionsId("9");
      deductions.setFondospDeductionSP(deducciones.fondosSP[0].deduccionSP);
    }

    if (deducciones.fondosSP?.[0]?.deduccionSub) {
      deductions.setFondosspSubTypeLawDeductionsId("9");
      deductions.setFondospDeductionSub(deducciones.fondosSP[0].deduccionSub);
    }

    const laborUnion = [];

    deducciones.sindicatos?.forEach(sindicato => {
      laborUnion.push(new LaborUnionDto(
        sindicato.porcentaje,
        sindicato.deduccion,
      ));
    });

    deductions.setLaborUnion(laborUnion);
    
    const advancededs = [];
    deducciones.anticiposNom?.forEach(anticipo => {
      advancededs.push(new AdvanceDto(
        Math.abs(parseFloat(anticipo.montoanticipo || '0')).toString()
      ));
    });
    if (advancededs.length > 0) {
      deductions.setAdvances(advancededs);
    }

    const sanctions = [];

    deducciones.sanciones?.forEach(sancion => {

      const sanction = new SanctionDto(
        sancion.sancionPriv,
      );

      sanction.setPublicSanction(sancion.sancionPublic);

      sanctions.push(sanction);

    });

    deductions.setSanctions(sanctions);

    const payroll = new PayrollDto(
      novelty,
      period,
      objNomina.trabajador.codigoTrabajador,
      prefix,
      number,
      worker,
      payment,
      paymentDates,
      accrued,
      deductions,

    );
    console.log(JSON.stringify(payroll, null, 2));

    const responseDian = await this.sendPayrollToService(payroll, company.tokenDian);


    const body = responseDian?.ResponseDian?.Envelope?.Body;
    if (responseDian?.ResponseDian) {

      console.log(body.SendNominaSyncResponse.SendNominaSyncResult.ErrorMessage);

      if (body?.SendNominaSyncResponse?.SendNominaSyncResult?.IsValid === "true") {
        return {
          codigo: "200",
          mensaje: 'Nómina enviada correctamente',
          resultado: 'Procesado',
          consecutivoDocumento: prefix + number,
          cune: responseDian.cune,
          trackId: "551523",
          reglasNotificacionesTFHKA: [],
          reglasNotificacionesDIAN: body.SendNominaSyncResponse.SendNominaSyncResult.ErrorMessage.strings,
          reglasRechazoTFHKA: [],
          reglasRechazoDIAN: [],
          nitEmpleador: company.identificationNumber,
          nitEmpleado: trabajador.numeroDocumento,
          idSoftware: "SOLTEC",
          qr: responseDian.cune,
          esvalidoDIAN: true,
          xml: "ninguno"
        }
      }
    } else if (responseDian.message = 'Este documento ya fue enviado anteriormente, se registra en la base de datos.') {
      return {
        codigo: "200",
        mensaje: 'Nómina enviada correctamente',
        resultado: 'Procesado',
        consecutivoDocumento: prefix + number,
        cune: responseDian.cune,
        trackId: "551523",
        reglasNotificacionesTFHKA: [],
        reglasNotificacionesDIAN: [],
        reglasRechazoTFHKA: [],
        reglasRechazoDIAN: [],
        nitEmpleador: company.identificationNumber,
        nitEmpleado: trabajador.numeroDocumento,
        idSoftware: "SOLTEC",
        qr: responseDian.cune,
        esvalidoDIAN: true,
        xml: "ninguno"
      }
    }

    return {
      codigo: "400",
      mensaje: 'Nómina no enviada',
      resultado: 'Error',
      consecutivoDocumento: prefix + number,
      cune: responseDian.cune,
      trackId: "551523",
      reglasNotificacionesTFHKA: [],
      reglasNotificacionesDIAN: body.SendNominaSyncResponse.SendNominaSyncResult.ErrorMessage.strings,
      reglasRechazoTFHKA: [],
      reglasRechazoDIAN: [],
      nitEmpleador: company.identificationNumber,
      nitEmpleado: trabajador.numeroDocumento,
      idSoftware: "SOLTEC",
      qr: responseDian.cune,
      esvalidoDIAN: false,
      xml: "ninguno"
    }
  }

  async getAccrued(devengados: DevengadosDto, totalDevengados: string, tiempoLaborado: string, sueldo: string): Promise<AccruedDto> {
    const accrued = new AccruedDto(
      tiempoLaborado,
      sueldo,
    );

    devengados?.transporte?.forEach(transporte => {
      accrued.setTransportationAllowance((parseFloat(accrued.getTransportationAllowance() || '0') + parseFloat(transporte?.auxilioTransporte || '0')).toString());
    });

    accrued.setAccruedTotal(totalDevengados);
    //accrued.setSalaryViatics(devengados.);
    //accrued.setNonSalaryViatics(devengados.viaticos[0].viaticos);

    (devengados?.horasExtras ?? devengados?.horaExtras)?.forEach(horaExtra => {




      const horaInicio = this.formatDateTime(horaExtra.horaInicio);
      const horaFin = this.formatDateTime(horaExtra.horaFin);

      switch (horaExtra.tipoHorasExtra) {
        case "0":
          accrued.setHEDs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            1,
            horaExtra.pago
          )]);
          break;
        case "1":
          accrued.setHENs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            2,
            horaExtra.pago
          )]);
          break;
        case "2":
          accrued.setHRNs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            3,
            horaExtra.pago
          )]);
          break;
        case "3":
          accrued.setHEDDFs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            4,
            horaExtra.pago
          )]);
          break;
        case "4":
          accrued.setHRDDFs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            5,
            horaExtra.pago
          )]);
          break;
        case "5":
          accrued.setHENDFs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            6,
            horaExtra.pago
          )]);
          break;
        case "6":
          accrued.setHRNDFs([new HDto(
            horaInicio,
            horaFin,
            Number(horaExtra.cantidad),
            7,
            horaExtra.pago
          )]);
          break;
      }
    });

    const commonVacations = [];
    devengados?.vacaciones?.vacacionesComunes?.forEach(vacacion => {
      commonVacations.push(new CommonVacationDto(
        vacacion.fechaInicio,
        vacacion.fechaFin,
        Number(vacacion.cantidad),
        vacacion.pago
      ));

    });

    accrued.setCommonVacation(commonVacations);

    const paidVacations = [];
    devengados?.vacaciones?.vacacionesCompensadas?.forEach(vacacion => {
      paidVacations.push(new PaidVacationDto(
        Number(vacacion.cantidad),
        vacacion.pago
      ));
    });

    accrued.setPaidVacation(paidVacations);

    const serviceBonuses = [];
    devengados?.primas?.forEach(prima => {
      serviceBonuses.push(new ServiceBonusDto(
        Number(prima.cantidad),
        prima.pago,
        prima.pagoNS


      ));
    });

    accrued.setSeverance(devengados?.cesantias ? [new SeveranceDto(
      devengados.cesantias?.[0]?.pago,
      devengados.cesantias?.[0]?.porcentaje,
      devengados.cesantias?.[0]?.pagoIntereses
    )] : []);


    const workDisabilities = [];
    devengados?.incapacidades?.forEach(incapacidad => {
      workDisabilities.push(new WorkDisabilitiesDto(
        incapacidad.fechaInicio,
        incapacidad.fechaFin,
        Number(incapacidad.cantidad),
        incapacidad.pago,
        Number(incapacidad.tipo)
      ));
    });

    accrued.setWorkDisabilities(workDisabilities);

    const maternityLeaves = [];

    devengados?.licencias?.licenciaMP?.forEach(licencia => {
      maternityLeaves.push(new CommonVacationDto(
        licencia.fechaInicio,
        licencia.fechaFin,
        Number(licencia.cantidad),
        licencia.pago
      ));
    });

    accrued.setMaternityLeave(maternityLeaves);

    const paidLeaves = [];

    devengados?.licencias?.licenciaR?.forEach(licencia => {
      paidLeaves.push(new CommonVacationDto(
        licencia.fechaInicio,
        licencia.fechaFin,
        Number(licencia.cantidad),
        licencia.pago
      ));
    });

    accrued.setPaidLeave(paidLeaves);

    const nonPaidLeaves = [];

    devengados?.licencias?.licenciaNR?.forEach(licencia => {
      nonPaidLeaves.push(new NonPaidLeaveDto(
        licencia.fechaInicio,
        licencia.fechaFin,
        licencia.cantidad,
      ));
    });

    accrued.setNonPaidLeave(nonPaidLeaves);


    const bonuses = [];

    devengados?.bonificaciones?.forEach(bonificacion => {
      bonuses.push(new BonusDto(
        bonificacion.bonificacionS,
        bonificacion.bonificacionNS
      ));
    });

    accrued.setBonuses(bonuses);

    const aids = [];

    devengados?.auxilios?.forEach(auxilio => {
      aids.push(new AidDto(auxilio.auxilioS, auxilio.auxilioNS));
    });

    accrued.setAid(aids);

    const legalStrikes = [];

    devengados?.huelgaLegales?.forEach(huelga => {
      legalStrikes.push(new NonPaidLeaveDto(
        huelga.fechaInicio,
        huelga.fechaFin,
        huelga.cantidad
      ));
    });

    accrued.setLegalStrike(legalStrikes);

    const otherConcepts = [];

    devengados?.otrosConceptos?.forEach(concepto => {

      otherConcepts.push(new OtherConceptDto(
        concepto.conceptoS,
        concepto.conceptoNS,
        concepto.descripcionConcepto
      ));
    });

    accrued.setOtherConcepts(otherConcepts);

    const compensations = [];

    devengados?.compensaciones?.forEach(compensacion => {
      compensations.push(new CompensationDto(compensacion.compensacionO, compensacion.compensacionE));
    });

    accrued.setCompensations(compensations);

    const epctvBonuses = [];

    devengados?.bonoEPCTV?.forEach(bono => {
      epctvBonuses.push(new EpctvBonusDto(
        bono.pagoAlimentacionS,
        bono.pagoAlimentacionNS,
      ));
    });

    accrued.setEpctvBonuses(epctvBonuses);

    const commissions = [];

    devengados?.comisiones?.forEach(comision => {
      commissions.push(new CommissionDto(comision.montoComision));
    });

    accrued.setCommissions(commissions);

    const thirdPartyPayments = [];

    devengados?.pagosTerceros?.forEach(pago => {
      thirdPartyPayments.push(new ThirdPartyPaymentDto(pago.montopagotercero ?? (pago as { pagoTercero?: string }).pagoTercero ?? '0'));
    });

    accrued.setThirdPartyPayments(thirdPartyPayments);

    const advances = [];

    devengados?.anticiposNom?.forEach(anticipo => {
      advances.push(new AdvanceDto(
        Math.abs(parseFloat(anticipo.montoanticipo || '0')).toString()
      ));
    });

    accrued.setAdvances(advances);

    accrued.setEndowment(devengados.apoyoSost);

    accrued.setSustenanceSupport(devengados.dotacion);

    accrued.setTelecommuting(devengados.teletrabajo);

    accrued.setWithdrawalBonus(devengados.bonifRetiro);

    accrued.setCompensation(devengados.indemnizacion);


    return accrued;
  }



  async getTypeWorkerByCode(code: string) {
    if (!code || code.trim() === '') {
      throw new Error('Código de tipo de trabajador es requerido');
    }

    const cacheKey = this.getCacheKey('TypeWorker', code.trim());
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey);
    }

    const typeWorker = await this.typeWorkerRepository
      .createQueryBuilder('TypeWorker')
      .where('BINARY TypeWorker.code LIKE :code', { code: `%${code.trim()}%` })
      .select(['TypeWorker.id', 'TypeWorker.name', 'TypeWorker.code'])
      .getOne();

    if (!typeWorker) {
      throw new Error(`Tipo de trabajador con código '${code}' no encontrado`);
    }

    this.memoryCache.set(cacheKey, typeWorker);
    return typeWorker;
  }


  async getWorkedIdByCode(code: string) {
    const typeWorker = await this.getTypeWorkerByCode(code);
    return typeWorker.id;
  }

  async getTypeContractByCode(code: string) {
    const cacheKey = this.getCacheKey('TypeContract', code.trim());
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey);
    }

    const typeContract = await this.typeContractRepository.findOne({
      where: { code: code.trim() },
      select: ['id', 'name', 'code']
    });

    if (typeContract) {
      this.memoryCache.set(cacheKey, typeContract);
    }
    return typeContract;
  }

  async getTypeContractIdByCode(code: string) {
    const typeContract = await this.getTypeContractByCode(code);
    return typeContract.id;
  }

  async getSubTypeWorkerIdByCode(code: string) {
    const cacheKey = this.getCacheKey('SubTypeWorker', code.trim());
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey);
    }

    const subTypeWorker = await this.subTypeWorkerRepository.findOne({
      where: { code: code.trim() },
      select: ['id', 'name', 'code']
    });

    const idStr = subTypeWorker?.id?.toString();
    if (idStr) {
      this.memoryCache.set(cacheKey, idStr);
    }
    return idStr;
  }

  async getPaymentMethodIdByCode(code: string) {
    const cacheKey = this.getCacheKey('PaymentMethodId', code.trim());
    if (this.memoryCache.has(cacheKey)) {
      return this.memoryCache.get(cacheKey);
    }

    const paymentMethod = await this.paymentMethodRepository.findOne({
      where: { code: code.trim() },
      select: ['id', 'name', 'code']
    });

    const idStr = paymentMethod.id.toString();
    this.memoryCache.set(cacheKey, idStr);
    return idStr;
  }

  private formatDateTime(dateTime: string): string {
    if (!dateTime) return dateTime;
    return dateTime.replace(' ', 'T');
  }

  /**
   * Ejecuta el set de pruebas de habilitación DIAN para Nómina Electrónica:
   * - Asegura las resoluciones NI (doc 9) y NA (doc 10) de la empresa
   * - Envía 4 nóminas individuales usando la plantilla oficial
   * - Envía 4 notas de ajuste de eliminación (type_note: 2) asociadas a cada nómina
   * - Si los 8 documentos son aceptados por la DIAN, pasa Nómina Electrónica a Producción automáticamente
   */
  async generateTestPayroll(
    nit: string,
    testId: string,
    currentUser: User,
  ): Promise<GenerateTestPayrollResult> {
    const cleanNit = nit.trim();
    const cleanTestId = testId.trim();

    const company = await this.companyService.getCompanyByNit(cleanNit, currentUser);
    if (!company) {
      throw new HttpException(
        { message: `No se encontró una empresa con el NIT ${cleanNit}` },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!company.tokenDian) {
      throw new HttpException(
        { message: 'La empresa no tiene un token DIAN configurado' },
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!company.certificateId) {
      throw new HttpException(
        { message: 'La empresa debe tener un certificado digital cargado antes de ejecutar la habilitación de nómina' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const token = company.tokenDian;

    // 0. Garantizar que Nómina esté en ambiente de Habilitación (2) antes de enviar al TestSetId
    // (En apidian, storeSoftware a veces sobrescribe url_payroll o la empresa puede tener url desalineada)
    await this.ensurePayrollHabilitationEnvironment(company, token);

    // 1. Asegurar resoluciones para Nómina Individual (9 -> NI) y Nota de Ajuste (10 -> NA)
    const { payrollPrefix, adjustPrefix } = await this.ensurePayrollTestResolutions(
      company.id,
      cleanNit,
      token,
    );

    // 2. Consultar consecutivos iniciales para evitar colisión con pruebas previas
    const basePayrollConsecutive = await this.getNextPayrollConsecutive(9, payrollPrefix, token);
    const baseAdjustConsecutive = await this.getNextPayrollConsecutive(10, adjustPrefix, token);

    const payrolls: TestPayrollDocumentResult[] = [];
    const adjustNotes: TestPayrollDocumentResult[] = [];
    const referenceDate = new Date();
    let testSetAlreadyAcceptedByDian = false;

    const acceptedPayrollsMeta: Array<{
      index: number;
      consecutive: number;
      fullNumber: string;
      cune: string;
      issueDate: string;
      period: ReturnType<typeof buildTestPayrollPayload>['period'];
    }> = [];

    // 3. Enviar 4 Nóminas Individuales
    for (let i = 0; i < 4; i++) {
      const consecutive = basePayrollConsecutive + i;
      const fullNumber = `${payrollPrefix}${consecutive}`;
      const payload = buildTestPayrollPayload(consecutive, referenceDate, payrollPrefix);

        // Si durante el envío de cualquier documento la DIAN reporta que el Set de Pruebas
        // ya se encuentra Aceptado, salimos del ciclo de nóminas de inmediato para no demorar la respuesta
        if (testSetAlreadyAcceptedByDian) {
          break;
        }

      let accepted = false;
      let cune: string | undefined;
      let zipKey: string | undefined;
      let errorMsg: string | undefined;

      try {
        this.logger.log(
          `[Habilitación Nómina] Enviando nómina individual ${i + 1}/4 (${fullNumber}) para NIT ${cleanNit}`,
        );
        const sendResp = await this.postToApidian(
          `/payroll/${encodeURIComponent(cleanTestId)}`,
          payload,
          token,
        );

        const parsedSend = this.parsePayrollTestSetResponse(sendResp);
        cune = parsedSend.cune;
        zipKey = parsedSend.zipKey;

        if (parsedSend.testSetAlreadyAccepted) {
          testSetAlreadyAcceptedByDian = true;
          accepted = true;
          this.logger.log(
            `[Habilitación Nómina] La DIAN reporta que el TestSetId ${cleanTestId} ya se encuentra Aceptado.`,
          );
        } else if (parsedSend.error && !zipKey && !parsedSend.syncAccepted) {
          errorMsg = parsedSend.error;
        } else if (parsedSend.syncAccepted) {
          accepted = true;
        } else if (zipKey) {
          const zipStatus = await this.pollPayrollZipStatus(zipKey, cune, token);
          if (zipStatus.testSetAlreadyAccepted) {
            testSetAlreadyAcceptedByDian = true;
            accepted = true;
          } else {
            accepted = zipStatus.accepted;
            if (zipStatus.cune) {
              cune = zipStatus.cune;
            }
            if (!accepted) {
              errorMsg = zipStatus.error || 'Documento rechazado en validación del set de pruebas DIAN';
            }
          }
        } else {
          errorMsg = parsedSend.error || 'No se recibió ZipKey de la DIAN al enviar la nómina';
        }
      } catch (err: any) {
        const extracted = this.extractExternalError(err, 'Error al enviar nómina individual');
        if (this.isTestSetAlreadyAcceptedMessage(extracted)) {
          testSetAlreadyAcceptedByDian = true;
          accepted = true;
        } else {
          errorMsg = extracted;
          this.logger.error(`[Habilitación Nómina] Error en nómina ${fullNumber}: ${errorMsg}`);
        }
      }

      payrolls.push({
        index: i + 1,
        number: fullNumber,
        accepted,
        cune,
        zipKey,
        error: errorMsg,
      });

      if (accepted && cune && !testSetAlreadyAcceptedByDian) {
        acceptedPayrollsMeta.push({
          index: i + 1,
          consecutive,
          fullNumber,
          cune,
          issueDate: payload.period.issue_date,
          period: payload.period,
        });
      }
    }

    // 4. Enviar 4 Notas de Ajuste de Eliminación (type_note: 2)
    for (let i = 0; i < 4; i++) {
      const adjustConsecutive = baseAdjustConsecutive + i;
      const adjustFullNumber = `${adjustPrefix}${adjustConsecutive}`;

      if (testSetAlreadyAcceptedByDian) {
        break;
      }

      const targetPayroll = acceptedPayrollsMeta.find((p) => p.index === i + 1);

      if (!targetPayroll) {
        adjustNotes.push({
          index: i + 1,
          number: adjustFullNumber,
          predecessorNumber: `${payrollPrefix}${basePayrollConsecutive + i}`,
          accepted: false,
          error: `No se pudo enviar la nota de ajuste porque la nómina #${i + 1} no fue aceptada o no generó CUNE`,
        });
        continue;
      }

      const adjustPayload = buildTestPayrollAdjustDeletePayload(
        adjustConsecutive,
        {
          predecessorNumber: targetPayroll.consecutive,
          predecessorCune: targetPayroll.cune,
          predecessorIssueDate: targetPayroll.issueDate,
        },
        targetPayroll.period,
        adjustPrefix,
      );

      let accepted = false;
      let cune: string | undefined;
      let zipKey: string | undefined;
      let errorMsg: string | undefined;

      try {
        this.logger.log(
          `[Habilitación Nómina] Enviando nota de ajuste (eliminación) ${i + 1}/4 (${adjustFullNumber}) sobre ${targetPayroll.fullNumber}`,
        );
        const sendResp = await this.postToApidian(
          `/payroll-adjust-note/${encodeURIComponent(cleanTestId)}`,
          adjustPayload,
          token,
        );

        const parsedSend = this.parsePayrollTestSetResponse(sendResp);
        cune = parsedSend.cune;
        zipKey = parsedSend.zipKey;

        if (parsedSend.testSetAlreadyAccepted) {
          testSetAlreadyAcceptedByDian = true;
          accepted = true;
          this.logger.log(
            `[Habilitación Nómina] La DIAN reporta que el TestSetId ${cleanTestId} ya alcanzó estado Aceptado durante las notas de ajuste.`,
          );
        } else if (parsedSend.error && !zipKey && !parsedSend.syncAccepted) {
          errorMsg = parsedSend.error;
        } else if (parsedSend.syncAccepted) {
          accepted = true;
        } else if (zipKey) {
          const zipStatus = await this.pollPayrollZipStatus(zipKey, cune, token);
          if (zipStatus.testSetAlreadyAccepted) {
            testSetAlreadyAcceptedByDian = true;
            accepted = true;
          } else {
            accepted = zipStatus.accepted;
            if (zipStatus.cune) {
              cune = zipStatus.cune;
            }
            if (!accepted) {
              errorMsg = zipStatus.error || 'Nota de ajuste rechazada en validación del set de pruebas DIAN';
            }
          }
        } else {
          errorMsg = parsedSend.error || 'No se recibió ZipKey de la DIAN al enviar la nota de ajuste';
        }
      } catch (err: any) {
        const extracted = this.extractExternalError(err, 'Error al enviar nota de ajuste de nómina');
        if (this.isTestSetAlreadyAcceptedMessage(extracted)) {
          testSetAlreadyAcceptedByDian = true;
          accepted = true;
        } else {
          errorMsg = extracted;
          this.logger.error(`[Habilitación Nómina] Error en ajuste ${adjustFullNumber}: ${errorMsg}`);
        }
      }

      adjustNotes.push({
        index: i + 1,
        number: adjustFullNumber,
        predecessorNumber: targetPayroll.fullNumber,
        accepted,
        cune,
        zipKey,
        error: errorMsg,
      });
    }

    const acceptedPayrolls = payrolls.filter((d) => d.accepted).length;
    const acceptedAdjustments = adjustNotes.filter((d) => d.accepted).length;
    const acceptedCount = acceptedPayrolls + acceptedAdjustments;
    const totalDocuments = 8;
    const allAccepted = acceptedCount === totalDocuments || testSetAlreadyAcceptedByDian;

    let switchedToProduction = false;
    let productionError: string | undefined;

    // 5. Si los 8 documentos fueron aceptados (o la DIAN ya declaró el Set de Pruebas como Aceptado), pasar Nómina a Producción automáticamente
    if (allAccepted) {
      try {
        this.logger.log(
          `[Habilitación Nómina] Set de pruebas aceptado en DIAN para NIT ${cleanNit}. Pasando nómina electrónica a Producción...`,
        );
        await this.updateEnvironmentUseCase.execute({
          token,
          type_environment_id: company.typeEnvironmentId || undefined,
          payroll_type_environment_id: 1,
          eqdocs_type_environment_id: company.eqdocsTypeEnvironmentId || 2,
        } as any);
        switchedToProduction = true;
      } catch (err: any) {
        productionError = this.extractExternalError(
          err,
          'El set de pruebas fue aceptado, pero ocurrió un error al cambiar el ambiente a producción',
        );
        this.logger.error(
          `[Habilitación Nómina] Error al pasar a producción NIT ${cleanNit}: ${productionError}`,
        );
      }
    }

    let message: string;
    if (testSetAlreadyAcceptedByDian && switchedToProduction) {
      message =
        'La DIAN confirmó que este Set de Pruebas (TestSetId) ya se encuentra Aceptado/Habilitado. Se pasó automáticamente Nómina Electrónica a Producción.';
    } else if (allAccepted && switchedToProduction) {
      message =
        'Habilitación completada con éxito: se aceptaron las 4 nóminas y las 4 notas de ajuste, y la Nómina Electrónica fue pasada a Producción automáticamente.';
    } else if (allAccepted && productionError) {
      message = `El set de pruebas fue aceptado por la DIAN, pero no se pudo cambiar automáticamente a Producción: ${productionError}`;
    } else {
      message = `Se aceptaron ${acceptedCount} de ${totalDocuments} documentos (${acceptedPayrolls}/4 nóminas y ${acceptedAdjustments}/4 ajustes). Revise el detalle de errores.`;
    }

    return {
      allAccepted,
      totalDocuments,
      acceptedCount: testSetAlreadyAcceptedByDian ? totalDocuments : acceptedCount,
      switchedToProduction,
      productionError,
      payrolls,
      adjustNotes,
      message,
    };
  }

  /**
   * Asegura que la empresa tenga payroll_type_environment_id = 2 (Habilitación)
   * y url_payroll apuntando a vpfe-hab.dian.gov.co antes de disparar pruebas con TestSetId.
   */
  private async ensurePayrollHabilitationEnvironment(
    company: any,
    token: string,
  ): Promise<void> {
    if (Number(company.payrollTypeEnvironmentId) === 1) {
      this.logger.log(
        `[Habilitación Nómina] La empresa ${company.identificationNumber} estaba en producción para nómina; cambiando temporalmente a Habilitación (2) para ejecutar el TestSetId...`,
      );
      await this.updateEnvironmentUseCase.execute({
        token,
        type_environment_id: company.typeEnvironmentId || undefined,
        payroll_type_environment_id: 2,
        eqdocs_type_environment_id: company.eqdocsTypeEnvironmentId || 2,
      } as any);
    }
  }

  /**
   * Detecta el mensaje oficial de la DIAN cuando un TestSetId ya cumplió los documentos requeridos
   * y se encuentra en estado "Aceptado" (ej: "Set de prueba con identificador ... se encuentra Aceptado").
   */
  private isTestSetAlreadyAcceptedMessage(text?: string): boolean {
    if (!text) return false;
    const normalized = text.toLowerCase();
    return (
      normalized.includes('set de prueba') &&
      normalized.includes('se encuentra aceptado')
    );
  }

  /**
   * Verifica que la empresa tenga resoluciones activas para Nómina Individual (9)
   * y Nota de Ajuste de Nómina (10). Si no existen, las crea con prefijos NI y NA.
   */
  private async ensurePayrollTestResolutions(
    companyId: number,
    nit: string,
    token: string,
  ): Promise<{ payrollPrefix: string; adjustPrefix: string }> {
    let payrollPrefix = 'NI';
    let adjustPrefix = 'NA';

    const existing = await this.resolutionService.getResolutionsByCompanyNit(nit);
    const resolutions = existing?.data ?? [];

    const payrollRes = resolutions.find((r) => Number(r.typeDocumentId) === 9);
    if (payrollRes?.prefix) {
      payrollPrefix = payrollRes.prefix;
    } else {
      this.logger.log(`[Habilitación Nómina] Creando resolución NI (type_document_id: 9) para empresa ${nit}`);
      await this.resolutionService.createResolution({
        company_id: companyId,
        type_document_id: 9,
        prefix: 'NI',
        resolution: '1',
        bearerToken: token,
      });
    }

    const adjustRes = resolutions.find((r) => Number(r.typeDocumentId) === 10);
    if (adjustRes?.prefix) {
      adjustPrefix = adjustRes.prefix;
    } else {
      this.logger.log(`[Habilitación Nómina] Creando resolución NA (type_document_id: 10) para empresa ${nit}`);
      await this.resolutionService.createResolution({
        company_id: companyId,
        type_document_id: 10,
        prefix: 'NA',
        resolution: '1',
        bearerToken: token,
      });
    }

    return { payrollPrefix, adjustPrefix };
  }

  /**
   * Consulta en apidian el siguiente consecutivo disponible para el tipo de documento de nómina.
   */
  private async getNextPayrollConsecutive(
    typeDocumentId: 9 | 10,
    prefix: string,
    token: string,
  ): Promise<number> {
    try {
      const response = await firstValueFrom(
        this.httpService.get<{ number?: number; success?: boolean }>(
          `${this.externalApiUrl}/payroll/current_number/${typeDocumentId}/true/${encodeURIComponent(prefix)}`,
          {
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${token}`,
            },
            timeout: 30000,
          },
        ),
      );
      const nextNum = Number(response.data?.number);
      if (Number.isFinite(nextNum) && nextNum > 0) {
        return nextNum;
      }
    } catch (err: any) {
      this.logger.warn(
        `No se pudo obtener current_number para tipo ${typeDocumentId} (${prefix}), usando consecutivo base por timestamp: ${err?.message}`,
      );
    }

    // Fallback seguro dentro del rango 1..999999999 para evitar colisión
    return Math.floor((Date.now() / 1000) % 90000000) + 1000;
  }

  /**
   * Envía un POST JSON hacia apidian con el Bearer token de la empresa.
   */
  private async postToApidian(path: string, body: any, token: string): Promise<any> {
    const response = await firstValueFrom(
      this.httpService.post(`${this.externalApiUrl}${path}`, body, {
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        timeout: 120000,
      }),
    );
    return response.data;
  }

  /**
   * Extrae ZipKey, CUNE o mensajes de error de la respuesta de testSetStore en apidian.
   */
  private parsePayrollTestSetResponse(rawData: any): {
    cune?: string;
    zipKey?: string;
    syncAccepted?: boolean;
    testSetAlreadyAccepted?: boolean;
    error?: string;
  } {
    if (!rawData) {
      return { error: 'Respuesta vacía del servicio apidian' };
    }

    if (typeof rawData === 'string') {
      if (this.isTestSetAlreadyAcceptedMessage(rawData)) {
        return { testSetAlreadyAccepted: true };
      }
      return { error: rawData };
    }

    if (rawData.success === false) {
      if (
        typeof rawData.message === 'string' &&
        rawData.message.includes('ya fue enviado anteriormente') &&
        rawData.cune
      ) {
        return { cune: rawData.cune, syncAccepted: true };
      }
      if (this.isTestSetAlreadyAcceptedMessage(rawData.message)) {
        return { cune: rawData.cune, testSetAlreadyAccepted: true };
      }
      return {
        cune: rawData.cune,
        error: rawData.message || 'Error reportado por apidian',
      };
    }

    const cune: string | undefined = rawData.cune;
    const body = rawData.ResponseDian?.Envelope?.Body;

    const asyncResult =
      body?.SendNominaAsyncResponse?.SendNominaAsyncResult ??
      body?.SendTestSetAsyncResponse?.SendTestSetAsyncResult;

    const syncResult = body?.SendNominaSyncResponse?.SendNominaSyncResult;

    if (syncResult) {
      if (syncResult.IsValid === 'true') {
        return { cune, syncAccepted: true };
      }
      const syncErr = this.extractDianRuleErrors(syncResult) || 'Documento no válido en DIAN';
      if (this.isTestSetAlreadyAcceptedMessage(syncErr)) {
        return { cune, testSetAlreadyAccepted: true };
      }
      return {
        cune,
        error: syncErr,
      };
    }

    const rawZipKey = asyncResult?.ZipKey;
    // En PHP/XML cuando ZipKey viene vacío con xsi:nil="true", puede llegar como objeto { _attributes: { nil: 'true' } }
    const zipKey =
      typeof rawZipKey === 'string' && rawZipKey.trim().length > 0
        ? rawZipKey.trim()
        : undefined;

    if (zipKey) {
      return { cune, zipKey };
    }

    const asyncError = this.extractDianRuleErrors(asyncResult);
    if (this.isTestSetAlreadyAcceptedMessage(asyncError)) {
      return { cune, testSetAlreadyAccepted: true };
    }

    return {
      cune,
      error: asyncError || rawData.message || 'La DIAN no retornó un ZipKey válido para el TestSetId proporcionado',
    };
  }

  /**
   * Consulta /status/zip/{zipKey} (y /status/document/{cune} como respaldo) en apidian
   * para verificar si el lote asíncrono de nómina fue aceptado.
   * En ambiente de habilitación la DIAN puede demorar entre 15 y 50 segundos en procesar un Batch.
   */
  private async pollPayrollZipStatus(
    zipKey: string,
    expectedCune: string | undefined,
    token: string,
  ): Promise<{
    accepted: boolean;
    cune?: string;
    testSetAlreadyAccepted?: boolean;
    error?: string;
  }> {
    const maxAttempts = 10;
    const delayMs = 3000;
    let lastError: string | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt === 1 ? 2500 : delayMs));

      try {
        const statusData = await this.postToApidian(
          `/status/zip/${encodeURIComponent(zipKey)}`,
          {
            is_payroll: true,
            sendmail: false,
            sendmailtome: false,
          },
          token,
        );

        // Caso especial en StateController@zip cuando lanza excepción tras obtener $respuestadian
        // (por ejemplo en notas de eliminación type_note: 2 o cuando el XML firmado aún no está en disco local):
        if (typeof statusData === 'string') {
          if (this.isTestSetAlreadyAcceptedMessage(statusData)) {
            return { accepted: true, testSetAlreadyAccepted: true, cune: expectedCune };
          }
          if (statusData.includes('"IsValid":"true"') || statusData.includes('"StatusCode":"00"')) {
            const keyMatch = statusData.match(/"XmlDocumentKey":"([^"]+)"/);
            return {
              accepted: true,
              cune: keyMatch?.[1] || expectedCune,
            };
          }
          if (statusData.toLowerCase().includes('proceso de validaci')) {
            lastError = 'Batch en proceso de validación.';
            continue;
          }
          lastError = statusData;
          continue;
        }

        if (statusData?.success === false) {
          if (this.isTestSetAlreadyAcceptedMessage(statusData.message)) {
            return { accepted: true, testSetAlreadyAccepted: true, cune: expectedCune };
          }
          lastError = statusData.message || 'Error consultando el estado del ZipKey en la DIAN';
          continue;
        }

        const zipResult =
          statusData?.ResponseDian?.Envelope?.Body?.GetStatusZipResponse?.GetStatusZipResult;
        const dianResponse = Array.isArray(zipResult?.DianResponse)
          ? zipResult.DianResponse[0]
          : zipResult?.DianResponse;

        if (!dianResponse) {
          lastError = statusData?.message || 'Respuesta sin DianResponse al consultar ZipKey';
          continue;
        }

        const statusCode = String(dianResponse.StatusCode ?? '').trim();
        const statusDesc = String(dianResponse.StatusDescription ?? '').trim();
        const statusMsg = String(dianResponse.StatusMessage ?? '').trim();
        const combinedText = this.extractDianRuleErrors(dianResponse) || statusDesc || statusMsg;

        if (this.isTestSetAlreadyAcceptedMessage(combinedText)) {
          return {
            accepted: true,
            testSetAlreadyAccepted: true,
            cune: expectedCune,
          };
        }

        const isValid =
          String(dianResponse.IsValid ?? '').toLowerCase() === 'true' ||
          statusCode === '00';

        if (isValid) {
          return {
            accepted: true,
            cune:
              (typeof dianResponse.XmlDocumentKey === 'string' && dianResponse.XmlDocumentKey) ||
              statusData?.cufecude ||
              expectedCune,
          };
        }

        // En la DIAN: StatusCode 66 o texto "Batch en proceso de validación." indica que la cola asíncrona aún no termina
        const lowerCombined = combinedText.toLowerCase();
        const stillProcessing =
          statusCode === '66' ||
          lowerCombined.includes('batch en proceso') ||
          lowerCombined.includes('en proceso de validaci') ||
          lowerCombined.includes('procesamiento') ||
          (!dianResponse.IsValid && !statusMsg && attempt < maxAttempts);

        if (stillProcessing) {
          lastError = combinedText || 'Batch en proceso de validación.';
          this.logger.debug(
            `[Habilitación Nómina] Intento ${attempt}/${maxAttempts}: ZipKey ${zipKey} sigue en validación DIAN...`,
          );

          // A partir del intento 2, consultar también directamente por CUNE (/status/document/{cune})
          // porque GetStatus suele actualizarse antes que el caché de GetStatusZip en habilitación DIAN.
          if (expectedCune && attempt >= 2) {
            const docCheck = await this.checkPayrollStatusByCune(expectedCune, token);
            if (docCheck.accepted) {
              return { accepted: true, cune: expectedCune };
            }
          }
          continue;
        }

        // Error definitivo de validación DIAN (ej. StatusCode 67 / reglas de rechazo)
        return {
          accepted: false,
          error: combinedText || `Rechazado por DIAN (StatusCode: ${statusCode || 'N/A'})`,
        };
      } catch (err: any) {
        lastError = this.extractExternalError(err, 'Error al consultar estado ZipKey');
      }
    }

    // Última verificación por CUNE si el ZipKey agotó el tiempo en "Batch en proceso de validación."
    if (expectedCune) {
      const finalDocCheck = await this.checkPayrollStatusByCune(expectedCune, token);
      if (finalDocCheck.accepted) {
        return { accepted: true, cune: expectedCune };
      }
    }

    return {
      accepted: false,
      error: lastError || 'Tiempo de espera agotado consultando el lote en la DIAN',
    };
  }

  /**
   * Consulta directamente el estado del documento en la DIAN por su CUNE (/status/document/{cune}).
   */
  private async checkPayrollStatusByCune(
    cune: string,
    token: string,
  ): Promise<{ accepted: boolean }> {
    try {
      const docResp = await this.postToApidian(
        `/status/document/${encodeURIComponent(cune)}`,
        {
          is_payroll: true,
          sendmail: false,
          sendmailtome: false,
        },
        token,
      );

      if (typeof docResp === 'string') {
        if (docResp.includes('"IsValid":"true"') || docResp.includes('"StatusCode":"00"')) {
          return { accepted: true };
        }
        return { accepted: false };
      }

      const statusResult =
        docResp?.ResponseDian?.Envelope?.Body?.GetStatusResponse?.GetStatusResult;
      const isValid =
        String(statusResult?.IsValid ?? '').toLowerCase() === 'true' ||
        String(statusResult?.StatusCode ?? '').trim() === '00';

      return { accepted: isValid };
    } catch {
      return { accepted: false };
    }
  }

  /**
   * Extrae mensajes legibles de ErrorMessage / StatusDescription en respuestas SOAP DIAN.
   */
  private extractDianRuleErrors(resultNode: any): string | undefined {
    if (!resultNode) return undefined;

    const parts: string[] = [];

    const errMsg = resultNode.ErrorMessage ?? resultNode.XmlParamsResponseTrackId;
    if (typeof errMsg === 'string' && errMsg.trim()) {
      parts.push(errMsg.trim());
    } else if (errMsg) {
      if (typeof errMsg.string === 'string' && errMsg.string.trim()) {
        parts.push(errMsg.string.trim());
      } else if (Array.isArray(errMsg.string)) {
        parts.push(...errMsg.string.filter((s: any) => typeof s === 'string'));
      }
      if (Array.isArray(errMsg.strings)) {
        parts.push(...errMsg.strings.filter((s: any) => typeof s === 'string'));
      }
      if (typeof errMsg.ProcessedMessage === 'string' && errMsg.ProcessedMessage.trim()) {
        parts.push(errMsg.ProcessedMessage.trim());
      }
      if (Array.isArray(errMsg.DianResponse)) {
        for (const dr of errMsg.DianResponse) {
          if (typeof dr?.ProcessedMessage === 'string' && dr.ProcessedMessage.trim()) {
            parts.push(dr.ProcessedMessage.trim());
          }
        }
      } else if (typeof errMsg.DianResponse?.ProcessedMessage === 'string') {
        parts.push(errMsg.DianResponse.ProcessedMessage.trim());
      }
    }

    if (Array.isArray(resultNode)) {
      for (const item of resultNode) {
        if (typeof item?.ProcessedMessage === 'string') {
          parts.push(item.ProcessedMessage);
        }
      }
    }

    if (typeof resultNode.StatusMessage === 'string' && resultNode.StatusMessage.trim()) {
      parts.push(resultNode.StatusMessage.trim());
    } else if (
      typeof resultNode.StatusDescription === 'string' &&
      resultNode.StatusDescription.trim()
    ) {
      parts.push(resultNode.StatusDescription.trim());
    }

    return parts.length > 0 ? parts.join(' | ') : undefined;
  }

  /**
   * Formatea errores HTTP provenientes de Axios / Nest HttpException.
   */
  private extractExternalError(err: any, fallback: string): string {
    const respData = err?.response?.data;
    if (respData) {
      if (typeof respData === 'string') return respData;
      if (respData.errors && typeof respData.errors === 'object') {
        const flatErrors = Object.entries(respData.errors)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`)
          .join('; ');
        return `${respData.message || fallback} (${flatErrors})`;
      }
      if (typeof respData.message === 'string') return respData.message;
      if (Array.isArray(respData.message)) return respData.message.join(', ');
    }
    return err?.message || fallback;
  }
}