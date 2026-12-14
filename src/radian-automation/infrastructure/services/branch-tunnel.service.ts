import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'crypto';
import * as http from 'http';
import { Socket } from 'net';
import { Repository } from 'typeorm';
import { RawData, WebSocket, WebSocketServer } from 'ws';
import { CompanyBranch } from '../../domain/entities/company-branch.entity';
import { BranchConnectionMode } from '../../domain/enums/radian-automation.enums';

export type TunnelRpcAction = 'health' | 'documents';

interface PendingRpcRequest {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
  action: TunnelRpcAction;
}

interface ActiveTunnelSession {
  branchId: number;
  branchName: string;
  ws: WebSocket;
  connectedAt: Date;
  clientVersion: string | null;
  clientInstanceId: string | null;
  remoteAddress: string | null;
  missedPongs: number;
  pending: Map<string, PendingRpcRequest>;
}

export interface TunnelConnectionInfo {
  online: boolean;
  connectedAt: Date | null;
  clientVersion: string | null;
  remoteAddress: string | null;
}

interface TunnelResponseEnvelope {
  type: string;
  requestId?: string;
  ok?: boolean;
  statusCode?: number;
  data?: any;
  error?: string;
}

@Injectable()
export class BranchTunnelService implements OnApplicationBootstrap, OnApplicationShutdown {
  static readonly TUNNEL_PATH = '/api/radian-tunnel';
  static readonly DEFAULT_PROD_WS_URL =
    'wss://new-api.tecnologiaydesarrollo.net/api/radian-tunnel';
  static readonly HEARTBEAT_INTERVAL_MS = 25_000;
  static readonly MAX_PAYLOAD_BYTES = 25 * 1024 * 1024;

  private readonly logger = new Logger(BranchTunnelService.name);
  private readonly sessions = new Map<number, ActiveTunnelSession>();

  private wss: WebSocketServer | null = null;
  private attachedServer: http.Server | null = null;
  private upgradeHandler:
    | ((req: http.IncomingMessage, socket: Socket, head: Buffer) => void)
    | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(CompanyBranch)
    private readonly branchRepository: Repository<CompanyBranch>,
    @Optional()
    private readonly httpAdapterHost?: HttpAdapterHost,
  ) {}

  static hashToken(token: string): string {
    return createHash('sha256').update(token.trim()).digest('hex');
  }

  static resolveTunnelWsUrl(requestHost?: string | null): string {
    const explicitWs = process.env.PUBLIC_WS_URL?.trim();
    if (explicitWs) {
      return explicitWs;
    }

    const explicitBackend = process.env.PUBLIC_BACKEND_URL?.trim();
    if (explicitBackend) {
      const normalized = explicitBackend.replace(/\/+$/, '');
      const wsBase = normalized.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
      return `${wsBase}${BranchTunnelService.TUNNEL_PATH}`;
    }

    const host = (requestHost || '').trim();
    if (host && (/^localhost(:\d+)?$/i.test(host) || /^127\.0\.0\.1(:\d+)?$/i.test(host))) {
      return `ws://${host}${BranchTunnelService.TUNNEL_PATH}`;
    }

    return BranchTunnelService.DEFAULT_PROD_WS_URL;
  }

  onApplicationBootstrap(): void {
    const httpServer = this.httpAdapterHost?.httpAdapter?.getHttpServer?.();
    if (httpServer) {
      this.attachToHttpServer(httpServer);
    }
  }

  onApplicationShutdown(): void {
    this.shutdown();
  }

  attachToHttpServer(httpServer: http.Server): void {
    if (this.attachedServer === httpServer && this.wss) {
      return;
    }

    this.shutdown();

    const wss = new WebSocketServer({
      noServer: true,
      maxPayload: BranchTunnelService.MAX_PAYLOAD_BYTES,
    });

    const onUpgrade = (req: http.IncomingMessage, socket: Socket, head: Buffer) => {
      let pathname = '/';
      try {
        pathname = new URL(req.url || '/', 'http://localhost').pathname;
      } catch {
        return;
      }

      if (pathname !== BranchTunnelService.TUNNEL_PATH) {
        return;
      }

      void this.handleUpgrade(wss, req, socket, head);
    };

    httpServer.on('upgrade', onUpgrade);
    this.wss = wss;
    this.attachedServer = httpServer;
    this.upgradeHandler = onUpgrade;

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, BranchTunnelService.HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();

    this.logger.log(
      `Servidor WebSocket de túneles escuchando en ${BranchTunnelService.TUNNEL_PATH}`,
    );
  }

  shutdown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.attachedServer && this.upgradeHandler) {
      this.attachedServer.removeListener('upgrade', this.upgradeHandler);
    }
    this.attachedServer = null;
    this.upgradeHandler = null;

    for (const branchId of Array.from(this.sessions.keys())) {
      this.disconnectBranch(branchId, 'Servidor detenido', 1001);
    }

    if (this.wss) {
      try {
        this.wss.close();
      } catch {
        // Ignorar errores al cerrar WebSocketServer
      }
      this.wss = null;
    }
  }

  isConnected(branchId: number): boolean {
    const session = this.sessions.get(Number(branchId));
    return Boolean(session && session.ws.readyState === WebSocket.OPEN);
  }

  getConnectionInfo(branchId: number): TunnelConnectionInfo {
    const session = this.sessions.get(Number(branchId));
    if (!session || session.ws.readyState !== WebSocket.OPEN) {
      return {
        online: false,
        connectedAt: null,
        clientVersion: null,
        remoteAddress: null,
      };
    }

    return {
      online: true,
      connectedAt: session.connectedAt,
      clientVersion: session.clientVersion,
      remoteAddress: session.remoteAddress,
    };
  }

  disconnectBranch(branchId: number, reason = 'Desconectado por el servidor', code = 4001): void {
    const id = Number(branchId);
    const session = this.sessions.get(id);
    if (!session) {
      return;
    }

    this.sessions.delete(id);
    this.rejectAllPending(session, reason);

    try {
      if (
        session.ws.readyState === WebSocket.OPEN ||
        session.ws.readyState === WebSocket.CONNECTING
      ) {
        session.ws.close(code, reason.slice(0, 120));
      }
    } catch {
      try {
        session.ws.terminate();
      } catch {
        // Ignorar
      }
    }
  }

  async sendRequest<T = any>(
    branchId: number,
    action: TunnelRpcAction,
    params: Record<string, any> = {},
    timeoutMs = 60_000,
  ): Promise<T> {
    const id = Number(branchId);
    const session = this.sessions.get(id);
    if (!session || session.ws.readyState !== WebSocket.OPEN) {
      throw new Error(
        'La sucursal no está conectada al túnel (verifique que InvoicesClient esté en ejecución y conectado)',
      );
    }

    const requestId = randomUUID();
    const payload = JSON.stringify({
      type: 'request',
      requestId,
      action,
      params,
    });

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.pending.delete(requestId);
        reject(
          new Error(
            `Tiempo de espera agotado (${timeoutMs} ms) consultando sucursal ${session.branchName} vía túnel`,
          ),
        );
      }, timeoutMs);
      timer.unref?.();

      session.pending.set(requestId, {
        resolve,
        reject,
        timer,
        action,
      });

      session.ws.send(payload, (err) => {
        if (err) {
          const entry = session.pending.get(requestId);
          if (entry) {
            clearTimeout(entry.timer);
            session.pending.delete(requestId);
          }
          reject(new Error(`Error enviando petición al túnel de ${session.branchName}: ${err.message}`));
        }
      });
    });
  }

  private extractToken(req: http.IncomingMessage): string | null {
    const headerToken = req.headers['x-tunnel-token'];
    if (typeof headerToken === 'string' && headerToken.trim()) {
      return headerToken.trim();
    }
    if (Array.isArray(headerToken) && headerToken[0]?.trim()) {
      return headerToken[0].trim();
    }

    const authHeader = req.headers['authorization'];
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (bearer) {
        return bearer;
      }
    }

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const queryToken = url.searchParams.get('token');
      if (queryToken?.trim()) {
        return queryToken.trim();
      }
    } catch {
      // Ignorar URL malformada
    }

    return null;
  }

  private rejectUpgrade(socket: Socket, statusCode: number, reason: string): void {
    try {
      if (!socket.destroyed) {
        socket.write(
          `HTTP/1.1 ${statusCode} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(reason)}\r\n\r\n${reason}`,
        );
      }
    } catch {
      // Ignorar errores escribiendo en socket cerrado
    } finally {
      try {
        socket.destroy();
      } catch {
        // Ignorar
      }
    }
  }

  private async handleUpgrade(
    wss: WebSocketServer,
    req: http.IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): Promise<void> {
    const token = this.extractToken(req);
    if (!token) {
      this.logger.warn('Intento de conexión al túnel rechazado: falta X-Tunnel-Token');
      this.rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    let branch: CompanyBranch | null = null;
    try {
      const tokenHash = BranchTunnelService.hashToken(token);
      branch = await this.branchRepository.findOne({
        where: {
          tunnelTokenHash: tokenHash,
          connectionMode: BranchConnectionMode.TUNNEL,
          isActive: true,
        },
      });
    } catch (error: any) {
      this.logger.error(
        `Error validando token de túnel en DB: ${error?.message || String(error)}`,
      );
      this.rejectUpgrade(socket, 500, 'Internal Server Error');
      return;
    }

    if (!branch) {
      this.logger.warn('Intento de conexión al túnel rechazado: token inválido o sucursal inactiva');
      this.rejectUpgrade(socket, 401, 'Unauthorized');
      return;
    }

    if (socket.destroyed) {
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      this.registerSession(branch!, ws, req);
    });
  }

  private registerSession(
    branch: CompanyBranch,
    ws: WebSocket,
    req: http.IncomingMessage,
  ): void {
    const clientVersionHeader = req.headers['x-client-version'];
    const clientVersion =
      typeof clientVersionHeader === 'string' && clientVersionHeader.trim()
        ? clientVersionHeader.trim()
        : null;
    const clientInstanceHeader = req.headers['x-client-instance'];
    const clientInstanceId =
      typeof clientInstanceHeader === 'string' && clientInstanceHeader.trim()
        ? clientInstanceHeader.trim().slice(0, 64)
        : null;
    const forwardedFor = req.headers['x-forwarded-for'];
    const remoteAddress =
      (typeof forwardedFor === 'string' && forwardedFor.split(',')[0]?.trim()) ||
      req.socket?.remoteAddress ||
      null;

    const branchId = Number(branch.id);
    const previous = this.sessions.get(branchId);
    if (previous) {
      const prevActive =
        previous.ws.readyState === WebSocket.OPEN ||
        previous.ws.readyState === WebSocket.CONNECTING;
      if (prevActive) {
        this.logger.warn(
          `Sucursal "${branch.name}" (id=${branchId}) reconectó desde ip=${remoteAddress || '-'} inst=${clientInstanceId || '-'}; cerrando sesión anterior ip=${previous.remoteAddress || '-'} inst=${previous.clientInstanceId || '-'}`,
        );
      }
      this.disconnectBranch(branchId, 'Reemplazada por una nueva conexión', 4002);
    }

    const session: ActiveTunnelSession = {
      branchId,
      branchName: branch.name,
      ws,
      connectedAt: new Date(),
      clientVersion,
      clientInstanceId,
      remoteAddress,
      missedPongs: 0,
      pending: new Map(),
    };

    this.sessions.set(branchId, session);

    this.branchRepository
      .update({ id: branchId }, { tunnelConnectedAt: session.connectedAt })
      .catch((err) => {
        this.logger.debug(
          `No se pudo actualizar tunnel_connected_at para sucursal ${branchId}: ${err?.message}`,
        );
      });

    this.logger.log(
      `Túnel conectado: sucursal "${branch.name}" (id=${branchId}, ip=${remoteAddress || '-'}, inst=${clientInstanceId || '-'}, version=${clientVersion || '-'})`,
    );

    ws.on('pong', () => {
      session.missedPongs = 0;
    });

    ws.on('message', (raw) => {
      this.handleMessage(session, raw);
    });

    const cleanup = (eventReason: string) => {
      if (this.sessions.get(branchId) === session) {
        this.sessions.delete(branchId);
        this.logger.warn(
          `Túnel desconectado: sucursal "${session.branchName}" (id=${branchId}): ${eventReason}`,
        );
      }
      this.rejectAllPending(
        session,
        `La sucursal ${session.branchName} se desconectó del túnel durante la consulta`,
      );
    };

    ws.on('close', (code, reasonBuf) => {
      const reason = reasonBuf?.toString('utf8') || '';
      cleanup(`code=${code}${reason ? ` reason=${reason}` : ''}`);
    });

    ws.on('error', (err) => {
      cleanup(`ws_error=${err?.message || 'unknown'}`);
    });

    try {
      ws.send(
        JSON.stringify({
          type: 'welcome',
          branchId,
          branchName: branch.name,
          serverTime: new Date().toISOString(),
        }),
      );
    } catch {
      // Se manejará en eventos close/error
    }
  }

  private handleMessage(session: ActiveTunnelSession, raw: RawData): void {
    let msg: TunnelResponseEnvelope;
    try {
      const text =
        typeof raw === 'string'
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString('utf8')
            : Buffer.concat(Array.isArray(raw) ? raw : [Buffer.from(raw as ArrayBuffer)]).toString(
                'utf8',
              );
      msg = JSON.parse(text);
    } catch (error: any) {
      this.logger.warn(
        `Mensaje JSON inválido recibido de sucursal "${session.branchName}": ${error?.message}`,
      );
      return;
    }

    if (!msg || msg.type !== 'response' || !msg.requestId) {
      return;
    }

    const pending = session.pending.get(msg.requestId);
    if (!pending) {
      return;
    }

    clearTimeout(pending.timer);
    session.pending.delete(msg.requestId);

    if (msg.ok) {
      pending.resolve(msg.data);
    } else {
      pending.reject(
        new Error(msg.error || `Error ejecutando ${pending.action} en ${session.branchName}`),
      );
    }
  }

  private rejectAllPending(session: ActiveTunnelSession, message: string): void {
    for (const [reqId, pending] of session.pending.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
      session.pending.delete(reqId);
    }
  }

  private runHeartbeat(): void {
    for (const [branchId, session] of this.sessions.entries()) {
      if (session.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (session.missedPongs >= 2) {
        this.logger.warn(
          `Túnel sin respuesta a ping (missedPongs=${session.missedPongs}) para "${session.branchName}" (id=${branchId}); terminando socket`,
        );
        this.sessions.delete(branchId);
        this.rejectAllPending(session, 'Túnel cerrado por timeout de heartbeat');
        try {
          session.ws.terminate();
        } catch {
          // Ignorar
        }
        continue;
      }

      session.missedPongs += 1;
      try {
        session.ws.ping();
      } catch {
        // Ignorar
      }
    }
  }
}
