import { WebSocketRouter } from "../entities/websocket-server.js";
import { CameraEvents } from "./camera.js";

export const EventsRouter = new WebSocketRouter();

EventsRouter.use('camera', CameraEvents);