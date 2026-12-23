/**
 * Vendored dependency: discord_rpc v0.3.2
 *
 * Copyright (c) littledivy & Harmony Land
 * SPDX-License-Identifier: MIT
 *
 * Upstream: https://github.com/harmonyland/discord_rpc
 *
 * This copy contains local modifications.
 */

import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { once } from "node:events";
import type { Duplex } from "node:stream";

export const ActivityType = { Playing: 0, Streaming: 1, Listening: 2, Custom: 4, Competing: 5 } as const;
type ActivityType = typeof ActivityType[keyof typeof ActivityType];

export interface Activity {
  /** Activity type, e.g. `ActivityType.Listening` for "Listening to X" */
  type?: ActivityType;
  /** https://github.com/discord/discord-api-docs/pull/7674 */
  status_display_type?: number;
  /** https://github.com/discord/discord-api-docs/pull/7674 */
  details_url?: string;
  /** https://github.com/discord/discord-api-docs/pull/7674 */
  state_url?: string;
  details?: string;
  state?: string;
  assets?: {
    large_image?: string;
    large_text?: string;
    /** https://github.com/discord/discord-api-docs/pull/7674 */
    large_url?: string;
    small_image?: string;
    small_text?: string;
    small_url?: string;
  };
  party?: {
    id?: string;
    size?: number;
  };
  timestamps?: {
    start?: number;
    end?: number;
  };
  secrets?: {
    match?: string;
    join?: string;
    spectate?: string;
  };
  buttons?: {
    label?: string;
    url?: string;
  }[];
}

const OpCode = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 } as const;
type OpCode = typeof OpCode[keyof typeof OpCode];

interface ClientOptions {
  id: string;
}

interface PromiseController {
  resolve: CallableFunction;
  reject: CallableFunction;
}

function encode(op: number, payloadString: string) {
  const payload = new TextEncoder().encode(payloadString);
  const data = new Uint8Array(4 + 4 + payload.byteLength);
  const view = new DataView(data.buffer);
  view.setInt32(0, op, true);
  view.setInt32(4, payload.byteLength, true);
  data.set(payload, 8);
  return data;
}

function getIPCPath(id: number) {
  const directory = process.env.XDG_RUNTIME_DIR ?? process.env.TMPDIR ??
    process.env.TMP ?? process.env.TEMP ?? "/tmp";
  return join(directory, "discord-ipc-" + id);
}

async function findIPC(): Promise<Socket> {
  for (let id = 0; id <= 9; id++) {
    const socket = connect(getIPCPath(id));
    // Keep an error listener between connect and the stream iterator.
    socket.on("error", () => {});
    try {
      await once(socket, "connect");
      return socket;
    } catch {
      socket.destroy();
    }
  }
  throw new Error("No Discord IPC socket found");
}

export class NodeConnection {
  #stream: Duplex;
  #chunks: AsyncIterator<Buffer>;
  #pending = Buffer.alloc(0);

  constructor(stream: Duplex) {
    this.#stream = stream;
    this.#chunks = stream[Symbol.asyncIterator]();
  }

  async read(target: Uint8Array): Promise<number | null> {
    if (!this.#pending.length) {
      const chunk = await this.#chunks.next();
      if (chunk.done) return null;
      this.#pending = chunk.value;
    }
    const size = Math.min(target.length, this.#pending.length);
    target.set(this.#pending.subarray(0, size));
    this.#pending = this.#pending.subarray(size);
    return size;
  }

  async write(data: Uint8Array): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#stream.write(data, (err) => err ? reject(err) : resolve());
    });
  }

  close() {
    this.#stream.destroy();
  }
}

class DiscordIPC {
  #ipcHandle: NodeConnection;
  #_eventLoop!: Promise<void>;
  #breakEventLoop?: boolean;
  #header = new Uint8Array(8);
  #headerView = new DataView(this.#header.buffer);
  #commandQueue = new Map<
    string,
    PromiseController
  >();
  #readyHandle?: PromiseController;

  constructor(conn: NodeConnection) {
    this.#ipcHandle = conn;
    this.#startEventLoop();
  }

  static async connect() {
    const conn = await findIPC();
    return new DiscordIPC(new NodeConnection(conn));
  }

  #startEventLoop() {
    this.#_eventLoop = (async () => {
      try {
        while (true) {
          if (this.#breakEventLoop === true) break;
          await this.#read();
        }
      } catch (error) {
        this.#breakEventLoop = true;
        this.#readyHandle?.reject(error);
        this.#readyHandle = undefined;
        for (const handle of this.#commandQueue.values()) handle.reject(error);
        this.#commandQueue.clear();
      }
    })();
  }

  /**
   * Send a packet to Discord IPC. Returns nonce.
   *
   * Nonce is generated if the payload does not have a `nonce` property
   * and is added to payload object too.
   *
   * If payload object does contain a nonce, then it is returned instead.
   */
  async send<T extends Record<string, unknown>>(op: OpCode, payload: T) {
    if (typeof payload !== "object" || payload === null) {
      throw new TypeError("Payload must be an object");
    }

    let nonce: string;
    if (typeof payload.nonce === "undefined") {
      nonce = randomUUID();
      Object.defineProperty(payload, "nonce", {
        value: nonce,
      });
    } else {
      nonce = payload.nonce as string;
    }

    const data = encode(op, JSON.stringify(payload));
    await this.#ipcHandle.write(data);
    return nonce;
  }

  /**
   * Sends a Managed Command to Discord IPC.
   *
   * Managed means it resolves when Discord sends back some response,
   * or rejects when an ERROR event is DISPATCHed instead.
   *
   * @param cmd Command name
   * @param args Arguments object
   * @returns Command response
   */
  sendCommand<
    T = unknown,
    T2 extends Record<string, unknown> = Record<string, unknown>,
  >(
    cmd: string,
    args: T2,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const nonce = randomUUID();
      this.#commandQueue.set(nonce, { resolve, reject });
      this.send(OpCode.FRAME, {
        cmd,
        args,
        nonce,
      }).catch(reject);
    });
  }

  /**
   * Performs initial handshake.
   *
   * @param clientID Application ID from Developer Portal
   */
  login(clientID: string) {
    return new Promise<unknown>((resolve, reject) => {
      this.#readyHandle = { resolve, reject };
      this.send(OpCode.HANDSHAKE, { v: "1", client_id: clientID }).catch(
        reject,
      );
    });
  }

  /**
   * Closes the connection to Discord IPC Socket.
   */
  close() {
    this.#breakEventLoop = true;
    this.#ipcHandle.close();
  }

  async #read() {
    let headerRead = 0;
    while (headerRead < 8) {
      const read = await this.#ipcHandle.read(
        this.#header.subarray(headerRead),
      );
      if (read === null) throw new Error("Connection closed");
      headerRead += read;
    }

    const op = this.#headerView.getInt32(0, true) as OpCode;
    const payloadLength = this.#headerView.getInt32(4, true);

    if (payloadLength < 0 || payloadLength > 1_048_576) throw new Error("Invalid Discord IPC frame length");
    const data = new Uint8Array(payloadLength);
    let bodyRead = 0;
    while (bodyRead < payloadLength) {
      const read = await this.#ipcHandle.read(data.subarray(bodyRead));
      if (read === null) throw new Error("Connection closed");
      bodyRead += read;
    }

    if (op === OpCode.PING) {
      const pong = this.#header.slice();
      new DataView(pong.buffer).setInt32(0, OpCode.PONG, true);
      const frame = new Uint8Array(pong.length + data.length);
      frame.set(pong);
      frame.set(data, pong.length);
      await this.#ipcHandle.write(frame);
      return;
    }
    const payload = JSON.parse(new TextDecoder().decode(data));

    const handle = this.#commandQueue.get(payload.nonce);
    if (handle) {
      if (payload.evt === "ERROR") {
        handle.reject(
          new Error(`(${payload.data.code}) ${payload.data.message}`),
        );
      } else {
        handle.resolve(payload.data);
      }
      this.#commandQueue.delete(payload.nonce);
    } else if (payload.cmd === "DISPATCH" && payload.evt === "READY") {
      this.#readyHandle?.resolve(payload.data);
      this.#readyHandle = undefined;
    } else if (op === OpCode.CLOSE && payload.code === 4000) {
      this.#readyHandle?.reject(
        new Error(`Connection closed (${payload.code}): ${payload.message}`),
      );
      this.#readyHandle = undefined;
    }
  }
}

export class Client {
  ipc?: DiscordIPC;

  options: ClientOptions;
  constructor(options: ClientOptions) { this.options = options; }

  async connect() {
    this.ipc = await DiscordIPC.connect();
    await this.ipc.login(this.options.id);
    return this;
  }

  /**
   * Set Presence Activity
   */
  setActivity(activity?: Activity) {
    return this.ipc!.sendCommand<
      Activity & { application_id: string; type: number }
    >(
      "SET_ACTIVITY",
      {
        pid: process.pid,
        activity,
      },
    );
  }

  /**
   * Clears the currently set activity, if any.
   * This will hide the "Playing X" message displayed below the user's name.
   */
  clearActivity() {
    return this.setActivity();
  }

  close() {
    this.ipc?.close();
    this.ipc = undefined;
  }
}
