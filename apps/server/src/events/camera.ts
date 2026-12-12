import { WebSocketRouter } from "../entities/websocket-server.js";

export const CameraEvents = new WebSocketRouter();

CameraEvents.use('current', async (req) => {

  return ({
    type: 'status'
  })
})

CameraEvents.use('set', async (req) => {


  return ({
    type: 'done'
  })
})