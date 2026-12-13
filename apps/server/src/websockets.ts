import { Application } from "express";
import { Server } from "http";
import { WsServer } from "./entities/websocket-server.js";
import { createSocketAuthenticator } from "./entities/auth-strategies.js";


export function setupWebSockets(app: Application, server: Server) {
  return new WsServer(
    'iEngineer-Events',
    server ,
    app.config,
    app.logger.createChildLogger('events'),
    createSocketAuthenticator(app.dao.users)
  );
}
