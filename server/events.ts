import type { Response } from 'express';

interface Client {
  id: string;
  res: Response;
}

const clients = new Map<string, Client>();

export function registerSseClient(id: string, res: Response) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  clients.set(id, { id, res });
  res.write(`event: connected\ndata: ${JSON.stringify({ clientId: id })}\n\n`);

  const keepAlive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25000);

  res.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(id);
  });
}

export function broadcastEvent(eventName: string, payload: unknown) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients.values()) {
    try {
      client.res.write(data);
    } catch {
      clients.delete(client.id);
    }
  }
}
