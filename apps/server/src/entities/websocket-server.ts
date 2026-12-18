import { IncomingMessage, Server } from 'http';
import { RawData, WebSocket, WebSocketServer } from 'ws';
import { WebSocketEventMessageSchema, WebsocketEvent } from '../types/websockets.js';
import { BaseError } from '@tkottke90/js-errors';
import { treeifyError } from 'zod';
import { ConfigManager } from '@tkottke90/config-manager';
import { NamespacedLogger } from '@tkottke90/logger';
import { randomUUID } from 'crypto';
import { WebsocketGroup } from './websocket-group.js';
import { toBaseError } from '../utils/error.utils.js';
import type { UserDTO } from '../dto/users.dto.js';

export type WSHandlerResult = Partial<WebsocketEvent> | void;

/** Resolves the user who opened the socket, or undefined for an anonymous one. */
export type SocketUser = () => Promise<UserDTO | undefined>;

export type SocketAuthenticator = (req: IncomingMessage) => Promise<UserDTO | undefined>;

const anonymous: SocketUser = () => Promise.resolve(undefined);

export interface WSRequest {
  reqId: string;
  payload: WebsocketEvent;
  isBinary: boolean;
  config: ConfigManager;
  logger: NamespacedLogger;
  event: string;
  user: SocketUser;
}

/**
 * Return an event to reply to the sender; return nothing to send no reply.
 * A reply without a `type` is sent as `<event>:reply`.
 */
export type WSHandlerFn = (
  this: WebSocket,
  req: WSRequest,
) => WSHandlerResult | Promise<WSHandlerResult>;

export class WebSocketRouter {
  private nestedHandlers = new Map<string, WebSocketRouter>();
  private events = new Map<string, WSHandlerFn>();

  /**
   * Gets all events registered with the router
   * @returns A new JS Map with all the events in a single flag registry
   */
  getEvents(): Map<string, WSHandlerFn> {
    return new Map(this.collectEvents());
  }

  register(
    ws: WebSocket,
    config: ConfigManager,
    logger: NamespacedLogger,
    user: SocketUser = anonymous,
  ) {
    ws.on('message', (payload, isBinary) => {
      void this.handleMessage(ws, payload, isBinary, config, logger, user);
    });
  }

  use(router: WebSocketRouter): void;
  /** Mount a router so its events become `<prefix>:<event>`. */
  use(prefix: string, router: WebSocketRouter): void;
  /** Register a handler for an event. */
  use(event: string, handler: WSHandlerFn): void;
  use(eventOrRouter: string | WebSocketRouter, handler?: WebSocketRouter | WSHandlerFn) {
    if (eventOrRouter instanceof WebSocketRouter) {
      eventOrRouter.collectEvents().forEach(([name, handler]) => {
        this.events.set(name, handler);
      });

      return;
    }

    // The overloads already require a handler; this guards untyped callers
    if (!handler) {
      throw new BaseError('Invalid Configuration - You must provide an event router or handler', {
        event: eventOrRouter,
      });
    }

    if (handler instanceof WebSocketRouter) {
      this.nestedHandlers.set(eventOrRouter, handler);
    } else {
      this.events.set(eventOrRouter, handler);
    }

    return this;
  }

  protected constructReqObject(
    payload: WebsocketEvent,
    isBinary: boolean,
    config: ConfigManager,
    logger: NamespacedLogger,
    user: SocketUser = anonymous,
  ): WSRequest {
    return {
      payload,
      isBinary,
      reqId: randomUUID(),
      event: payload.type,
      config: config,
      logger: logger,
      user,
    };
  }

  /**
   * Standardizes the response format for events
   * @param type The event that triggered the handler
   * @param responseEvent The optional event the handler is sending back or undefined
   * @returns A reply type from the handler or fallback format
   */
  private buildReplyType(type: string, responseEvent?: string) {
    if (!responseEvent) {
      return `${type}:reply`;
    }

    return responseEvent;
  }

  /**
   * Helper for collecting all the routes across all the routers registered
   * events
   * @returns A Tuple of events and normalized labels
   */
  private collectEvents(): [string, WSHandlerFn][] {
    const nestedEventList = Array.from(this.nestedHandlers.entries()).flatMap(
      ([groupName, router]) =>
        router
          .collectEvents()
          .map(([routeName, handler]): [string, WSHandlerFn] => [
            groupName ? `${groupName}:${routeName}` : routeName,
            handler,
          ]),
    );

    return [...this.events.entries(), ...nestedEventList];
  }

  private getEvent(name: string) {
    const allEvents = this.getEvents();
    const handler = allEvents.get(name);

    if (handler) {
      return handler;
    }

    return (): WSHandlerResult => ({
      type: 'system:error:not-found',
      message: 'This is not a registered event: ' + name,
    });
  }

  private async handleMessage(
    ws: WebSocket,
    payload: RawData,
    isBinary: boolean,
    config: ConfigManager,
    logger: NamespacedLogger,
    user: SocketUser,
  ) {
    // Ensure the event is correctly shaped
    const { success, data, error } = WebSocketEventMessageSchema.safeParse(payload.toString());

    if (!success) {
      // If the event has the wrong shape, reject it
      this.send(ws, {
        type: 'system:error:invalid-message',
        message: 'Validation failed',
        details: treeifyError(error),
      });
    } else {
      try {
        // Find and execute the handler function
        const result = await this.getEvent(data.type).call(
          ws,
          this.constructReqObject(data, isBinary, config, logger, user),
        );

        if (result) {
          // If a result is passed, reply back to the caller - no result simply skips responding
          // Inside the try so an invalid reply is reported as the handler's error
          this.send(ws, { ...result, type: this.buildReplyType(data.type, result.type) });
        }
      } catch (err) {
        const parsedErr = toBaseError(err);

        this.send(ws, {
          type: 'system:error:invocation-error',
          message: parsedErr.message,
        });
      }
    }
  }

  /**
   * Utility for sending an event to a specific web socket
   * @param ws
   * @param event
   */
  private send(ws: WebSocket, event: WebsocketEvent) {
    ws.send(WebSocketEventMessageSchema.encode(event));
  }
}

export class WsServer extends WebSocketRouter {
  private wss: WebSocketServer;
  private room: WebsocketGroup;
  private heartbeat: NodeJS.Timeout;

  constructor(
    readonly name: string,
    server: Server,
    readonly config: ConfigManager,
    readonly logger: NamespacedLogger,
    private readonly authenticate?: SocketAuthenticator,
  ) {
    super();

    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.room = new WebsocketGroup(name, logger.createChildLogger(name));

    this.heartbeat = setInterval(
      () => this.room.heartbeat(),
      config.getNumber('heartbeat_interval', 30_000),
    );

    this.wss.on('connection', this.connect());

    // 'close' fires once the server has closed. Calling wss.close() here again would emit 'close' again, forever.
    this.wss.on('close', () => {
      clearInterval(this.heartbeat);
      this.logger.debug('Websocket Server Closed');
    });
  }

  /** Stops accepting connections and drops the open ones. */
  close(): Promise<void> {
    clearInterval(this.heartbeat);
    this.wss.clients.forEach((client) => client.terminate());

    return new Promise((resolve) => this.wss.close(() => resolve()));
  }

  /** Closes every socket the user has open, with 4001 so a client can tell signing out from a dropped network. */
  disconnectUser(sub: string) {
    this.room.close(sub, 4001, 'Logged out');
  }

  /**
   * Looks the user up on first use and remembers the answer for the life of the socket. A failed lookup is logged
   * and treated as anonymous, so it only denies what needs a user.
   */
  private socketUser(req: IncomingMessage): SocketUser {
    const authenticate = this.authenticate;
    if (!authenticate) return anonymous;

    let lookup: Promise<UserDTO | undefined> | undefined;

    return () => {
      lookup ??= authenticate(req).catch((err: unknown) => {
        this.logger.error('Socket authentication failed', { error: toBaseError(err).message });
        return undefined;
      });

      return lookup;
    };
  }

  /**
   * Adds the socket to the room under its user's sub, so one user's tabs share an entry and can be closed together,
   * or under a fresh anonymous id. A socket that closed while its user was being looked up is left out.
   */
  private join(ws: WebSocket, user: UserDTO | undefined) {
    if (ws.readyState !== WebSocket.OPEN) return;

    const id = user?.sub ?? `anon:${randomUUID()}`;
    this.room.add(id, ws);
    ws.on('pong', () => this.room.markAlive(ws));

    this.logger.debug('New socket setup', { id });
  }

  private connect() {
    return (ws: WebSocket, req: IncomingMessage) => {
      this.logger.debug('New connection received');

      try {
        const user = this.socketUser(req);
        // Messages are handled at once; the socket joins the room once its user is known.
        this.register(ws, this.config, this.logger, user);
        void user().then((found) => this.join(ws, found));
      } catch (error) {
        const parsedErr = toBaseError(error);

        this.logger.error(parsedErr);
      }
    };
  }
}
