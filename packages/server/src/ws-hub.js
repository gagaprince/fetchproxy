import { WebSocketServer } from 'ws';

export class EventHub {
  constructor() {
    this.wss = null;
  }

  attach(server) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (socket) => {
      socket.isAlive = true;
      socket.on('pong', () => {
        socket.isAlive = true;
      });
    });
    this.timer = setInterval(() => {
      for (const socket of this.wss.clients) {
        if (!socket.isAlive) {
          socket.terminate();
          continue;
        }
        socket.isAlive = false;
        socket.ping();
      }
    }, 30000);
  }

  broadcast(type, payload) {
    if (!this.wss) return;
    const message = JSON.stringify({ type, payload });
    for (const socket of this.wss.clients) {
      if (socket.readyState === socket.OPEN) socket.send(message);
    }
  }

  close() {
    clearInterval(this.timer);
    if (this.wss) {
      for (const socket of this.wss.clients) socket.terminate();
    }
    this.wss?.close();
  }
}
