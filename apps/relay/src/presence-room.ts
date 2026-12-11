import { Server, type Connection, type ConnectionContext } from "partyserver";

export const presenceIdentityHeader = "x-revia-presence-identity";
const PRESENCE_EXPIRY_MS = 90_000;

type Identity = { id: number; login: string };
type Session = Identity & { lastSeen: number; cardId?: string | null };
type OnlineMember = Identity & { cardIds: string[] };

export class PresenceRoom extends Server<Env> {
  static options = { hibernate: true };

  onConnect(connection: Connection<Session>, { request }: ConnectionContext) {
    const identity = request.headers.get(presenceIdentityHeader);
    if (!identity) {
      connection.close(1008, "Missing identity");
      return;
    }
    // Connection state is a WebSocket attachment, so a room wakeup keeps the roster.
    connection.setState({ ...(JSON.parse(identity) as Identity), lastSeen: Date.now() });
    this.broadcast(this.snapshot());
  }

  onMessage(connection: Connection<Session>, message: string | ArrayBuffer) {
    const previous = connection.state;
    if (!previous || typeof message !== "string" || message.length > 512) return;

    const oldCardId = previous.cardId ?? null;
    let cardId = oldCardId;
    if (message !== "ping") {
      let payload: { cardId?: unknown } | null;
      try {
        payload = JSON.parse(message);
      } catch {
        return;
      }
      const nextCardId = payload?.cardId;
      if (nextCardId !== null && (typeof nextCardId !== "string" || !nextCardId || nextCardId.length > 128)) return;
      cardId = nextCardId;
    }

    const now = Date.now();
    const { id, login, lastSeen } = previous;
    connection.setState({ id, login, lastSeen: now, cardId });
    const snapshot = this.snapshot();
    if (cardId !== oldCardId || now - lastSeen >= PRESENCE_EXPIRY_MS) this.broadcast(snapshot);
    else connection.send(snapshot);
  }

  onClose(connection: Connection<Session>) {
    this.broadcast(this.snapshot(connection.id), [connection.id]);
  }

  onError(connection: Connection<Session>) {
    connection.close(1011, "Connection error");
  }

  private snapshot(excludedId?: string): string {
    const cutoff = Date.now() - PRESENCE_EXPIRY_MS;
    const members = new Map<number, OnlineMember>();
    for (const connection of this.getConnections<Session>()) {
      const session = connection.state;
      if (connection.id === excludedId || !session || session.lastSeen <= cutoff) continue;
      const { id, login, cardId } = session;
      const member = members.get(id) ?? { id, login, cardIds: [] };
      if (cardId && !member.cardIds.includes(cardId)) member.cardIds.push(cardId);
      members.set(id, member);
    }
    return JSON.stringify([...members.values()]);
  }
}
