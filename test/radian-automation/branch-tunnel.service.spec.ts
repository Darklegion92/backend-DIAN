import * as http from 'http';
import { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { BranchConnectionMode } from '@/radian-automation/domain/enums/radian-automation.enums';
import { BranchTunnelService } from '@/radian-automation/infrastructure/services/branch-tunnel.service';

describe('BranchTunnelService', () => {
  let server: http.Server;
  let port: number;
  let branchRepository: {
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let service: BranchTunnelService;
  const openSockets: WebSocket[] = [];

  beforeEach(async () => {
    branchRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    service = new BranchTunnelService(branchRepository as any);
    server = http.createServer();
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    port = (server.address() as AddressInfo).port;
    service.attachToHttpServer(server);
  });

  afterEach(async () => {
    for (const ws of openSockets) {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
    }
    openSockets.length = 0;
    service.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects upgrade with 401 when X-Tunnel-Token is missing or invalid', async () => {
    branchRepository.findOne.mockResolvedValue(null);

    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/radian-tunnel`, {
          headers: { 'X-Tunnel-Token': 'wrong-token' },
        });
        openSockets.push(ws);
        ws.on('open', () => reject(new Error('Should not open')));
        ws.on('unexpected-response', (_req, res) => {
          expect(res.statusCode).toBe(401);
          resolve();
        });
        ws.on('error', () => {
          // Handled via unexpected-response
        });
      }),
    ).resolves.toBeUndefined();
  });

  it('accepts valid tunnel token, tracks numeric branchId (even if bigint comes as string), and executes RPC health/documents', async () => {
    const validToken = 'super-secret-tunnel-token-123';
    const tokenHash = BranchTunnelService.hashToken(validToken);

    branchRepository.findOne.mockImplementation(async ({ where }: any) => {
      if (where?.tunnelTokenHash === tokenHash) {
        return {
          id: '42', // MySQL bigint returned as string by TypeORM
          name: 'Sucursal Norte',
          connectionMode: BranchConnectionMode.TUNNEL,
          isActive: true,
        };
      }
      return null;
    });

    const welcomePromise = new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/radian-tunnel`, {
        headers: {
          'X-Tunnel-Token': validToken,
          'X-Client-Version': '1.1.0',
        },
      });
      openSockets.push(ws);

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'welcome') {
          resolve({ ws, msg });
          return;
        }
        if (msg.type === 'request') {
          if (msg.action === 'health') {
            ws.send(
              JSON.stringify({
                type: 'response',
                requestId: msg.requestId,
                ok: true,
                statusCode: 200,
                data: {
                  success: true,
                  status: 'ok',
                  branchCode: 'NORTE',
                  branchName: 'Sucursal Norte',
                },
              }),
            );
          } else if (msg.action === 'documents') {
            ws.send(
              JSON.stringify({
                type: 'response',
                requestId: msg.requestId,
                ok: true,
                statusCode: 200,
                data: {
                  success: true,
                  branchCode: 'NORTE',
                  branchName: 'Sucursal Norte',
                  pagination: { page: 1, limit: 500, total: 1, totalPages: 1 },
                  data: [{ prefix: 'FE', number: '101', supplierDocument: '900123456', taxAmount: 190, totalAmount: 1190 }],
                },
              }),
            );
          }
        }
      });
      ws.on('error', reject);
    });

    const { msg: welcome } = await welcomePromise;
    expect(welcome.branchId).toBe(42);
    expect(service.isConnected(42)).toBe(true);
    expect(service.getConnectionInfo(42)).toEqual(
      expect.objectContaining({
        online: true,
        clientVersion: '1.1.0',
      }),
    );

    const health = await service.sendRequest(42, 'health', { companyCode: '002' }, 5000);
    expect(health).toEqual({
      success: true,
      status: 'ok',
      branchCode: 'NORTE',
      branchName: 'Sucursal Norte',
    });

    const docs = await service.sendRequest(
      42,
      'documents',
      { companyNit: '901429119', companyCode: '002', dateFrom: '2026-12-01', dateTo: '2026-12-14' },
      5000,
    );
    expect(docs.data).toHaveLength(1);
    expect(docs.data[0].number).toBe('101');

    service.disconnectBranch(42, 'Token rotado');
    expect(service.isConnected(42)).toBe(false);
  });

  it('replaces previous connection when same branch reconnects', async () => {
    const token = 'reconnect-token';
    branchRepository.findOne.mockResolvedValue({
      id: 7,
      name: 'Sucursal Sur',
      connectionMode: BranchConnectionMode.TUNNEL,
      isActive: true,
    });

    const connectClient = () =>
      new Promise<{ ws: WebSocket; closed: Promise<number> }>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/api/radian-tunnel`, {
          headers: { 'X-Tunnel-Token': token },
        });
        openSockets.push(ws);
        const closed = new Promise<number>((resClose) => {
          ws.on('close', (code) => resClose(code));
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString('utf8'));
          if (msg.type === 'welcome') {
            resolve({ ws, closed });
          }
        });
        ws.on('error', reject);
      });

    const first = await connectClient();
    const second = await connectClient();

    expect(await first.closed).toBe(4002);
    expect(service.isConnected(7)).toBe(true);
    second.ws.close();
  });

  it('rejects sendRequest immediately when branch is offline', async () => {
    await expect(service.sendRequest(999, 'health', {}, 2000)).rejects.toThrow(
      /no está conectada al túnel/i,
    );
  });
});
