import type { WebSocket } from 'ws';
import type { ServerMessage } from '@homesentinel/shared';

export class WsManager {
  private agentSockets = new Map<string, WebSocket>();
  private parentSockets = new Set<WebSocket>();

  registerAgent(deviceId: string, ws: WebSocket) {
    const existing = this.agentSockets.get(deviceId);
    if (existing && existing !== ws) {
      try {
        existing.close(1000, 'Replaced by new connection');
      } catch {
        // ignore
      }
    }
    this.agentSockets.set(deviceId, ws);
  }

  unregisterAgent(deviceId: string, ws: WebSocket) {
    if (this.agentSockets.get(deviceId) === ws) {
      this.agentSockets.delete(deviceId);
    }
  }

  isAgentConnected(deviceId: string): boolean {
    const ws = this.agentSockets.get(deviceId);
    return !!ws && ws.readyState === 1;
  }

  getConnectedAgentCount(): number {
    let count = 0;
    for (const ws of this.agentSockets.values()) {
      if (ws.readyState === 1) count++;
    }
    return count;
  }

  sendToAgent(deviceId: string, message: ServerMessage): boolean {
    const ws = this.agentSockets.get(deviceId);
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(message));
    return true;
  }

  registerParent(ws: WebSocket) {
    this.parentSockets.add(ws);
  }

  unregisterParent(ws: WebSocket) {
    this.parentSockets.delete(ws);
  }

  broadcastToParents(event: Record<string, unknown>) {
    const data = JSON.stringify(event);
    for (const ws of this.parentSockets) {
      if (ws.readyState === 1) {
        ws.send(data);
      }
    }
  }
}
