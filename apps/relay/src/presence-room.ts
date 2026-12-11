import { Server, type Connection, type ConnectionContext } from "partyserver";

export const presenceIdentityHeader = "x-revia-presence-identity";
const PRESENCE_EXPIRY_MS = 90_000;

type Identity = { id: number; login: string };
type Session = Identity & { lastSeen: number };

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
    if (!previous || message !== "ping") return;

    const now = Date.now();
    const { id, login, lastSeen } = previous;
    connection.setState({ id, login, lastSeen: now });
    const snapshot = this.snapshot();
    if (now - lastSeen >= PRESENCE_EXPIRY_MS) this.broadcast(snapshot);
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
    const members = new Map<number, Identity>();
    for (const connection of this.getConnections<Session>()) {
      const session = connection.state;
      if (connection.id === excludedId || !session || session.lastSeen <= cutoff) continue;
      const { id, login } = session;
      members.set(id, { id, login });
    }
    return JSON.stringify([...members.values()]);
  }
}
