import { of } from 'rxjs';
import { ProcessPayrollService } from '@/payroll/application/services/process-payroll.service';
import { Role } from '@/auth/domain/enums/role.enum';
import { User } from '@/auth/domain/entities/user.entity';

describe('ProcessPayrollService - generateTestPayroll', () => {
  let service: ProcessPayrollService;
  let httpServiceMock: { get: jest.Mock; post: jest.Mock };
  let companyServiceMock: { getCompanyByNit: jest.Mock };
  let resolutionServiceMock: {
    getResolutionsByCompanyNit: jest.Mock;
    createResolution: jest.Mock;
  };
  let updateEnvironmentUseCaseMock: { execute: jest.Mock };

  const adminUser = {
    id: 'user-admin-1',
    username: 'admin',
    role: Role.ADMIN,
  } as User;

  beforeEach(() => {
    httpServiceMock = {
      get: jest.fn(),
      post: jest.fn(),
    };

    companyServiceMock = {
      getCompanyByNit: jest.fn().mockResolvedValue({
        id: 15,
        identificationNumber: '900123456',
        dv: '7',
        tokenDian: 'dian-bearer-token-123',
        certificateId: 5,
        typeEnvironmentId: 1,
        payrollTypeEnvironmentId: 2,
        eqdocsTypeEnvironmentId: 2,
      }),
    };

    resolutionServiceMock = {
      getResolutionsByCompanyNit: jest.fn().mockResolvedValue({ data: [] }),
      createResolution: jest.fn().mockResolvedValue({ success: true }),
    };

    updateEnvironmentUseCaseMock = {
      execute: jest.fn().mockResolvedValue({ message: 'Ambiente actualizado con éxito' }),
    };

    const configServiceMock = {
      get: jest.fn().mockReturnValue('http://localhost:8080/api/ubl2.1'),
    };

    service = new ProcessPayrollService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      httpServiceMock as any,
      configServiceMock as any,
      companyServiceMock as any,
      resolutionServiceMock as any,
      updateEnvironmentUseCaseMock as any,
    );

    // Acelerar timers de polling durante el test unitario
    jest.spyOn(global, 'setTimeout').mockImplementation((cb: any) => {
      cb();
      return 0 as any;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('envía 4 nóminas individuales + 4 notas de eliminación (type_note: 2) y pasa a producción cuando las 8 son aceptadas', async () => {
    // Consecutivos iniciales NI=12, NA=20
    httpServiceMock.get
      .mockReturnValueOnce(of({ data: { number: 12, success: true } }))
      .mockReturnValueOnce(of({ data: { number: 20, success: true } }));

    let docCounter = 0;
    httpServiceMock.post.mockImplementation((url: string, body: any) => {
      if (url.includes('/payroll/test-set-uuid')) {
        docCounter++;
        return of({
          data: {
            cune: `cune-payroll-${docCounter}`,
            ResponseDian: {
              Envelope: {
                Body: {
                  SendNominaAsyncResponse: {
                    SendNominaAsyncResult: {
                      ZipKey: `zip-payroll-${docCounter}`,
                    },
                  },
                },
              },
            },
          },
        });
      }

      if (url.includes('/payroll-adjust-note/test-set-uuid')) {
        docCounter++;
        // Validar que todas las notas sean de eliminación type_note: 2
        expect(body.type_note).toBe(2);
        expect(body.type_document_id).toBe(10);
        expect(body.predecessor.predecessor_cune).toMatch(/^cune-payroll-/);
        return of({
          data: {
            cune: `cune-adjust-${docCounter}`,
            ResponseDian: {
              Envelope: {
                Body: {
                  SendNominaAsyncResponse: {
                    SendNominaAsyncResult: {
                      ZipKey: `zip-adjust-${docCounter}`,
                    },
                  },
                },
              },
            },
          },
        });
      }

      if (url.includes('/status/zip/zip-adjust-')) {
        // Simula la respuesta real de apidian StateController@zip cuando type_note=2 (string con IsValid:true)
        return of({
          data: 'No query results for model [App\\Employee]. {"Envelope":{"Body":{"GetStatusZipResponse":{"GetStatusZipResult":{"DianResponse":{"IsValid":"true","StatusCode":"00","XmlDocumentKey":"cune-adjust-confirmed"}}}}}}',
        });
      }

      if (url.includes('/status/zip/zip-payroll-')) {
        return of({
          data: {
            ResponseDian: {
              Envelope: {
                Body: {
                  GetStatusZipResponse: {
                    GetStatusZipResult: {
                      DianResponse: {
                        IsValid: 'true',
                        StatusCode: '00',
                      },
                    },
                  },
                },
              },
            },
          },
        });
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    const result = await service.generateTestPayroll('900123456', 'test-set-uuid', adminUser);

    expect(resolutionServiceMock.createResolution).toHaveBeenCalledTimes(2);
    expect(result.allAccepted).toBe(true);
    expect(result.totalDocuments).toBe(8);
    expect(result.acceptedCount).toBe(8);
    expect(result.payrolls).toHaveLength(4);
    expect(result.adjustNotes).toHaveLength(4);
    expect(result.payrolls.map((p) => p.number)).toEqual(['NI12', 'NI13', 'NI14', 'NI15']);
    expect(result.adjustNotes.map((a) => a.number)).toEqual(['NA20', 'NA21', 'NA22', 'NA23']);
    expect(result.switchedToProduction).toBe(true);
    expect(updateEnvironmentUseCaseMock.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        token: 'dian-bearer-token-123',
        payroll_type_environment_id: 1,
      }),
    );
  });

  it('resuelve Batch en proceso de validación usando consulta por CUNE y detecta cuando DIAN reporta Set de prueba Aceptado', async () => {
    httpServiceMock.get
      .mockReturnValueOnce(of({ data: { number: 9, success: true } }))
      .mockReturnValueOnce(of({ data: { number: 1, success: true } }));

    let niCall = 0;
    httpServiceMock.post.mockImplementation((url: string) => {
      if (url.includes('/payroll/e7464592')) {
        niCall++;
        if (niCall === 1) {
          return of({
            data: {
              cune: 'cune-ni9',
              ResponseDian: {
                Envelope: {
                  Body: {
                    SendNominaAsyncResponse: {
                      SendNominaAsyncResult: {
                        ZipKey: 'zip-ni9',
                      },
                    },
                  },
                },
              },
            },
          });
        }

        // Segunda nómina: la DIAN informa que el Set de Prueba ya se encuentra Aceptado
        return of({
          data: {
            cune: 'cune-ni10',
            ResponseDian: {
              Envelope: {
                Body: {
                  SendNominaAsyncResponse: {
                    SendNominaAsyncResult: {
                      ZipKey: { _attributes: { nil: 'true' } },
                      ErrorMessage: {
                        DianResponse: {
                          ProcessedMessage:
                            'Set de prueba con identificador e7464592-816a-4569-8b38-15484d51ba8f se encuentra Aceptado.',
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        });
      }

      if (url.includes('/status/zip/zip-ni9')) {
        return of({
          data: {
            ResponseDian: {
              Envelope: {
                Body: {
                  GetStatusZipResponse: {
                    GetStatusZipResult: {
                      DianResponse: {
                        StatusCode: '66',
                        StatusDescription: 'Batch en proceso de validación.',
                      },
                    },
                  },
                },
              },
            },
          },
        });
      }

      if (url.includes('/status/document/cune-ni9')) {
        return of({
          data: {
            ResponseDian: {
              Envelope: {
                Body: {
                  GetStatusResponse: {
                    GetStatusResult: {
                      IsValid: 'true',
                      StatusCode: '00',
                    },
                  },
                },
              },
            },
          },
        });
      }

      throw new Error(`Unexpected URL ${url}`);
    });

    const result = await service.generateTestPayroll(
      '900123456',
      'e7464592-816a-4569-8b38-15484d51ba8f',
      adminUser,
    );

    expect(result.allAccepted).toBe(true);
    expect(result.switchedToProduction).toBe(true);
    expect(result.payrolls[0].accepted).toBe(true);
    expect(updateEnvironmentUseCaseMock.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        payroll_type_environment_id: 1,
      }),
    );
  });
});
