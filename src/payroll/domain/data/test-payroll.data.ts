export interface TestPayrollPeriodPayload {
  admision_date: string;
  settlement_start_date: string;
  settlement_end_date: string;
  worked_time: number;
  issue_date: string;
}

/**
 * Formatea una fecha a YYYY-MM-DD usando hora local de Colombia (UTC-5).
 */
export function getColombiaDateParts(referenceDate: Date = new Date()) {
  const colombiaOffsetMs = -5 * 60 * 60 * 1000;
  const colombiaDate = new Date(
    referenceDate.getTime() +
      referenceDate.getTimezoneOffset() * 60 * 1000 +
      colombiaOffsetMs,
  );

  const year = colombiaDate.getFullYear();
  const monthIndex = colombiaDate.getMonth(); // 0..11
  const day = colombiaDate.getDate();

  const pad = (n: number) => String(n).padStart(2, '0');
  const issueDate = `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
  const issueYearMonth = `${year}-${pad(monthIndex + 1)}`;

  // Periodo liquidado: mes anterior completo (igual que en la plantilla de referencia)
  const prevMonthStart = new Date(year, monthIndex - 1, 1);
  const prevMonthEnd = new Date(year, monthIndex, 0);
  const prevYear = prevMonthStart.getFullYear();
  const prevMonth = pad(prevMonthStart.getMonth() + 1);
  const prevLastDay = pad(prevMonthEnd.getDate());

  const settlementStartDate = `${prevYear}-${prevMonth}-01`;
  const settlementEndDate = `${prevYear}-${prevMonth}-${prevLastDay}`;

  // Fecha de ingreso al inicio del año del periodo liquidado (o año anterior si liquidamos enero)
  const admisionYear = prevMonthStart.getMonth() === 0 ? prevYear - 1 : prevYear;
  const admisionDate = `${admisionYear}-01-01`;

  const paymentMidDate = `${prevYear}-${prevMonth}-15`;
  const paymentEndDate = settlementEndDate;

  return {
    issueDate,
    issueYearMonth,
    admisionDate,
    settlementStartDate,
    settlementEndDate,
    paymentMidDate,
    paymentEndDate,
  };
}

/**
 * Construye el payload de Nómina Individual (type_document_id: 9) usando la plantilla oficial
 * aprobada para habilitación DIAN, modificando únicamente consecutivo y fechas dinámicas.
 */
export function buildTestPayrollPayload(
  consecutive: number,
  referenceDate: Date = new Date(),
  prefix: string = 'NI',
) {
  const {
    issueDate,
    issueYearMonth,
    admisionDate,
    settlementStartDate,
    settlementEndDate,
    paymentMidDate,
    paymentEndDate,
  } = getColombiaDateParts(referenceDate);

  const period: TestPayrollPeriodPayload = {
    admision_date: admisionDate,
    settlement_start_date: settlementStartDate,
    settlement_end_date: settlementEndDate,
    worked_time: 1735,
    issue_date: issueDate,
  };

  return {
    type_document_id: 9,
    sendmail: false,
    sendmailtome: false,
    establishment_name: 'TORRE SOFTWARE',
    establishment_address: 'CLL 11 NRO 21-73 BRR LA CABAÑA',
    establishment_phone: '3226563672',
    establishment_municipality: 600,
    establishment_email: 'alternate_email@alternate.com',
    head_note:
      'PRUEBA DE TEXTO LIBRE QUE DEBE POSICIONARSE EN EL ENCABEZADO DE PAGINA DE LA REPRESENTACION GRAFICA DE LA FACTURA ELECTRONICA VALIDACION PREVIA DIAN',
    foot_note:
      'PRUEBA DE TEXTO LIBRE QUE DEBE POSICIONARSE EN EL PIE DE PAGINA DE LA REPRESENTACION GRAFICA DE LA FACTURA ELECTRONICA VALIDACION PREVIA DIAN',
    novelty: {
      novelty: false,
      uuidnov: '',
    },
    period,
    worker_code: '41946692',
    prefix,
    consecutive,
    payroll_period_id: 4,
    notes: 'PRUEBA DE ENVIO DE NOMINA ELECTRONICA',
    worker: {
      type_worker_id: 1,
      sub_type_worker_id: 1,
      payroll_type_document_identification_id: 1,
      municipality_id: 822,
      type_contract_id: 1,
      high_risk_pension: false,
      identification_number: 41946692,
      surname: 'CARDONA',
      second_surname: 'VILLADA',
      first_name: 'ELIZABETH',
      address: 'BRR LIMONAR MZ 6 CS 3 ET 1',
      integral_salarary: false,
      salary: '1500000.00',
    },
    payment: {
      payment_method_id: 10,
      bank_name: 'BANCO DAVIVIENDA',
      account_type: 'AHORROS',
      account_number: '126070603280',
    },
    payment_dates: [
      {
        payment_date: paymentMidDate,
      },
      {
        payment_date: paymentEndDate,
      },
    ],
    accrued: {
      worked_days: 30,
      salary: '750000.00',
      transportation_allowance: '109000.00',
      HEDs: [
        {
          start_time: `${issueYearMonth}-01T18:00:00`,
          end_time: `${issueYearMonth}-01T19:00:00`,
          quantity: 1,
          percentage: 1,
          payment: '7812.50',
        },
        {
          start_time: `${issueYearMonth}-02T18:00:00`,
          end_time: `${issueYearMonth}-02T19:00:00`,
          quantity: 1,
          percentage: 1,
          payment: '7812.50',
        },
      ],
      HENs: [
        {
          start_time: `${issueYearMonth}-01T21:00:00`,
          end_time: `${issueYearMonth}-01T22:00:00`,
          quantity: 1,
          percentage: 2,
          payment: '10937.50',
        },
      ],
      HRNs: [
        {
          start_time: `${issueYearMonth}-01T21:00:00`,
          end_time: `${issueYearMonth}-01T22:00:00`,
          quantity: 1,
          percentage: 3,
          payment: '8437.50',
        },
        {
          start_time: `${issueYearMonth}-02T21:00:00`,
          end_time: `${issueYearMonth}-02T22:00:00`,
          quantity: 1,
          percentage: 3,
          payment: '8437.50',
        },
      ],
      HEDDFs: [
        {
          start_time: `${issueYearMonth}-01T21:00:00`,
          end_time: `${issueYearMonth}-01T22:00:00`,
          quantity: 1,
          percentage: 4,
          payment: '12500.00',
        },
      ],
      HRDDFs: [
        {
          start_time: `${issueYearMonth}-01T16:00:00`,
          end_time: `${issueYearMonth}-01T17:00:00`,
          quantity: 1,
          percentage: 5,
          payment: '10937.50',
        },
        {
          start_time: `${issueYearMonth}-02T16:00:00`,
          end_time: `${issueYearMonth}-02T17:00:00`,
          quantity: 1,
          percentage: 5,
          payment: '10937.50',
        },
      ],
      HENDFs: [
        {
          start_time: `${issueYearMonth}-01T21:00:00`,
          end_time: `${issueYearMonth}-01T22:00:00`,
          quantity: 1,
          percentage: 6,
          payment: '15625.00',
        },
      ],
      HRNDFs: [
        {
          start_time: `${issueYearMonth}-01T21:00:00`,
          end_time: `${issueYearMonth}-01T22:00:00`,
          quantity: 1,
          percentage: 7,
          payment: '13125.00',
        },
      ],
      common_vacation: [
        {
          start_date: `${issueYearMonth}-01`,
          end_date: `${issueYearMonth}-10`,
          quantity: 10,
          payment: '500000.00',
        },
      ],
      paid_vacation: [
        {
          quantity: 5,
          payment: '250000.00',
        },
      ],
      service_bonus: [
        {
          quantity: 365,
          payment: '1500000.00',
          paymentNS: '250000.00',
        },
      ],
      severance: [
        {
          payment: '1500000.00',
          percentage: '12',
          interest_payment: '180000.00',
        },
      ],
      work_disabilities: [
        {
          start_date: `${issueYearMonth}-05`,
          end_date: `${issueYearMonth}-10`,
          type: 3,
          quantity: 5,
          payment: '250000.00',
        },
        {
          start_date: `${issueYearMonth}-11`,
          end_date: `${issueYearMonth}-15`,
          type: 3,
          quantity: 5,
          payment: '250000.00',
        },
      ],
      maternity_leave: [
        {
          start_date: `${issueYearMonth}-11`,
          end_date: `${issueYearMonth}-15`,
          quantity: 5,
          payment: '250000.00',
        },
      ],
      paid_leave: [
        {
          start_date: `${issueYearMonth}-11`,
          end_date: `${issueYearMonth}-15`,
          quantity: 5,
          payment: '250000.00',
        },
      ],
      non_paid_leave: [
        {
          start_date: `${issueYearMonth}-11`,
          end_date: `${issueYearMonth}-15`,
          quantity: 5,
        },
      ],
      bonuses: [
        {
          salary_bonus: '100000.00',
        },
        {
          salary_bonus: '95000.00',
          non_salary_bonus: '50000.00',
        },
      ],
      aid: [
        {
          salary_assistance: '95000.00',
          non_salary_assistance: '50000.00',
        },
      ],
      legal_strike: [
        {
          start_date: `${issueYearMonth}-01`,
          end_date: `${issueYearMonth}-10`,
          quantity: 10,
        },
      ],
      other_concepts: [
        {
          salary_concept: '35000',
          non_salary_concept: '50000',
          description_concept: 'INGRESO POR OTROS CONCEPTOS',
        },
      ],
      compensations: [
        {
          ordinary_compensation: '135000',
          extraordinary_compensation: '250000',
        },
      ],
      epctv_bonuses: [
        {
          paymentS: '135000',
          paymentNS: '250000',
          salary_food_payment: '135000',
          non_salary_food_payment: '250000',
        },
      ],
      commissions: [
        {
          commission: '135000',
        },
        {
          commission: '155000',
        },
      ],
      third_party_payments: [
        {
          third_party_payment: '155000',
        },
      ],
      advances: [
        {
          advance: '135000',
        },
        {
          advance: '50000',
        },
      ],
      endowment: '250000.00',
      sustenance_support: '1350000.00',
      telecommuting: '250000.00',
      withdrawal_bonus: '250000.00',
      compensation: '135000.00',
      accrued_total: '5145562.50',
    },
    deductions: {
      eps_type_law_deductions_id: 1,
      eps_deduction: '60000.00',
      pension_type_law_deductions_id: 5,
      pension_deduction: '60000.00',
      fondossp_type_law_deductions_id: 9,
      fondosp_deduction_SP: '100000.00',
      fondossp_sub_type_law_deductions_id: 9,
      fondosp_deduction_sub: '50000.00',
      labor_union: [
        {
          percentage: '2.00',
          deduction: '30000.00',
        },
      ],
      sanctions: [
        {
          public_sanction: '300000.00',
          private_sanction: '130000.00',
        },
      ],
      orders: [
        {
          description: 'LIBRANZA POR PEDIDO NRO 34256 GRUPO EXITO',
          deduction: '13000.00',
        },
      ],
      third_party_payments: [
        {
          third_party_payment: '155000',
        },
        {
          third_party_payment: '59000',
        },
      ],
      advances: [
        {
          advance: '255000',
        },
        {
          advance: '79000',
        },
      ],
      other_deductions: [
        {
          other_deduction: '133000',
        },
      ],
      voluntary_pension: '158000.00',
      withholding_at_source: '65000.00',
      afc: '33500.00',
      cooperative: '25000.00',
      tax_liens: '38500.00',
      supplementary_plan: '65000.00',
      education: '59000.00',
      refund: '47000.00',
      debt: '39000',
      deductions_total: '120000.00',
    },
  };
}

/**
 * Construye el payload de Nota de Ajuste de Nómina de Eliminación (type_document_id: 10, type_note: 2)
 * referenciando una nómina individual previamente aceptada.
 */
export function buildTestPayrollAdjustDeletePayload(
  consecutive: number,
  predecessor: {
    predecessorNumber: number;
    predecessorCune: string;
    predecessorIssueDate: string;
  },
  period: TestPayrollPeriodPayload,
  prefix: string = 'NA',
) {
  return {
    type_document_id: 10,
    sendmail: false,
    sendmailtome: false,
    establishment_name: 'TORRE SOFTWARE',
    establishment_address: 'CLL 11 NRO 21-73 BRR LA CABAÑA',
    establishment_phone: '3226563672',
    establishment_municipality: 600,
    establishment_email: 'alternate_email@alternate.com',
    head_note:
      'PRUEBA DE TEXTO LIBRE QUE DEBE POSICIONARSE EN EL ENCABEZADO DE PAGINA DE LA REPRESENTACION GRAFICA DE LA FACTURA ELECTRONICA VALIDACION PREVIA DIAN',
    foot_note:
      'PRUEBA DE TEXTO LIBRE QUE DEBE POSICIONARSE EN EL PIE DE PAGINA DE LA REPRESENTACION GRAFICA DE LA FACTURA ELECTRONICA VALIDACION PREVIA DIAN',
    type_note: 2,
    predecessor: {
      predecessor_number: predecessor.predecessorNumber,
      predecessor_cune: predecessor.predecessorCune,
      predecessor_issue_date: predecessor.predecessorIssueDate,
    },
    period,
    prefix,
    consecutive,
    payroll_period_id: 4,
    notes: 'PRUEBA DE ENVIO DE NOMINA DE AJUSTE ELECTRONICA - ELIMINAR',
  };
}
