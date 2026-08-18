import { schnorr } from "@noble/curves/secp256k1";
import { sha256 } from "@noble/hashes/sha256";
import { bech32 } from "@scure/base";

export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface PublishCtx {
  relayUrl: string;
  privateKey: string;
  authTag: string[] | null;
  channelId: string;
  /** Injectable WebSocket factory so tests can stub the network boundary. */
  connect?: (url: string) => NostrSocket;
}

export interface NostrSocket {
  send: (data: string) => void;
  close: () => void;
  addEventListener: (type: "open" | "message" | "error" | "close", handler: (ev: unknown) => void) => void;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function serialize(ev: Omit<NostrEvent, "id" | "sig">): string {
  return JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]);
}

/** X-only public key (32-byte, hex) from a hex or nsec private key. */
export function botPubkey(privateKey: string): string {
  return toHex(schnorr.getPublicKey(privateKeyToBytes(privateKey)));
}

export function nsecToBytes(nsec: `nsec1${string}`): Uint8Array {
  const { words } = bech32.decode(nsec, 2000);
  return Uint8Array.from(bech32.fromWords(words));
}

function privateKeyToBytes(privateKey: string): Uint8Array {
  return privateKey.startsWith("nsec1") ? nsecToBytes(privateKey as `nsec1${string}`) : fromHex(privateKey);
}

function buildEvent(pubkey: string, kind: number, tags: string[][], content: string, created_at: number) {
  const base = { pubkey, created_at, kind, tags, content };
  const id = toHex(sha256(new TextEncoder().encode(serialize(base))));
  return { ...base, id };
}

function sign(event: Omit<NostrEvent, "sig">, privateKey: string): string {
  const digest = sha256(new TextEncoder().encode(serialize(event)));
  return toHex(schnorr.sign(digest, privateKeyToBytes(privateKey)));
}

function signAndClose(ctx: PublishCtx, ev: Omit<NostrEvent, "id" | "sig">): NostrEvent {
  const id = toHex(sha256(new TextEncoder().encode(serialize(ev))));
  const sig = sign({ ...ev, id }, ctx.privateKey);
  return { ...ev, id, sig };
}

export interface PublishResult {
  ok: boolean;
  /** Reason when not ok: "auth-required" | "restricted" | "rejected" | "network" | "not-found". */
  reason?: string;
  /** Published event id when ok. */
  eventId?: string;
}

function defaultConnect(url: string): NostrSocket {
  const ws = new WebSocket(url);
  return ws as unknown as NostrSocket;
}

/**
 * Publish a kind:9 channel message to the Buzz relay. Mirrors the verified relay
 * contract: connect, answer the NIP-42 AUTH challenge with a kind:22242 event
 * that carries the owner `auth` tag, then send the signed EVENT (also carrying
 * the auth tag). Resolves when the relay returns OK (true/false) or on a hard
 * network error. Rejects (throws) on any transport-level failure so callers can
 * treat it as "not sent, retry later".
 */
export async function publishChannelMessage(ctx: PublishCtx, content: string, mentions: string[]): Promise<PublishResult> {
  const connect = ctx.connect ?? defaultConnect;

  const tags: string[][] = [["h", ctx.channelId]];
  if (ctx.authTag) tags.push(ctx.authTag);
  for (const pk of mentions) tags.push(["p", pk]);

  const pubkey = botPubkey(ctx.privateKey);
  const ev = buildEvent(pubkey, 9, tags, content, Math.floor(Date.now() / 1000));

  return new Promise<PublishResult>((resolve) => {
    let settled = false;
    let authed = false;
    let socket: NostrSocket;

    const done = (res: PublishResult) => {
      if (settled) return;
      settled = true;
      try { socket?.close(); } catch { /* ignore */ }
      resolve(res);
    };

    try {
      socket = connect(ctx.relayUrl);
    } catch (err) {
      resolve({ ok: false, reason: "network" });
      return;
    }

    const fail = (reason: string) => done({ ok: false, reason });

    // Reply to the relay's NIP-42 AUTH challenge: a kind:22242 event carrying
    // the owner `auth` tag (the relay's RBAC anchor), then (re)send the message.
    const doAuth = (challenge: string) => {
      if (authed) return;
      authed = true;
      const authTags: string[][] = [["relay", ctx.relayUrl], ["challenge", challenge]];
      if (ctx.authTag) authTags.push(ctx.authTag);
      const authEv = signAndClose(ctx, buildEvent(pubkey, 22242, authTags, "", Math.floor(Date.now() / 1000)));
      socket.send(JSON.stringify(["AUTH", authEv]));
      socket.send(JSON.stringify(["EVENT", signAndClose(ctx, ev)]));
    };

    socket.addEventListener("open", () => {
      // Send EVENT immediately. Some relays accept without auth; those that
      // require it reply OK(false, "auth-required"), which triggers the AUTH
      // handshake below — after which the event is re-sent and accepted.
      socket.send(JSON.stringify(["EVENT", signAndClose(ctx, ev)]));
    });

    socket.addEventListener("message", (raw) => {
      let msg: unknown[];
      try { msg = JSON.parse(String((raw as { data: string }).data)); } catch { return; }
      const [type, ...rest] = msg;
      if (type === "AUTH") {
        // Relay proactively asked us to authenticate.
        doAuth(String(rest[0]));
        return;
      }
      if (type === "OK") {
        const [eventId, accepted, message] = rest;
        if (eventId !== ev.id) return;
        if (accepted === true) return done({ ok: true, eventId: String(ev.id) });
        const reason = String(message ?? "").toLowerCase();
        if (reason.includes("auth-required")) {
          // First attempt was rejected pre-auth. The relay follows up with a
          // real NIP-42 AUTH challenge (handled above); wait for it and re-send
          // rather than failing here. If no challenge ever arrives we fall
          // through to the socket close handler.
          return;
        }
        return fail(reason.includes("restricted") ? "restricted" : "rejected");
      }
      if (type === "NOTICE") {
        // NOTICE is advisory; not a failure on its own.
        return;
      }
    });

    socket.addEventListener("error", () => fail("network"));
    socket.addEventListener("close", () => {
      if (!settled) fail("network");
    });
  });
}
