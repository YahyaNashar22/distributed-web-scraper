import type { Express } from "express";
import type { Server } from "node:http";

export class HttpServer {
  private _server: Server | null = null;

  constructor(
    private readonly _app: Express,
    private readonly _port: number,
  ) {}

  public async start(): Promise<void> {
    if (this._server) {
      throw new Error("HTTP server already started");
    }

    const server = this._app.listen(this._port);

    try {
      await new Promise<void>((resolve, reject) => {
        if (server.listening) {
          resolve();
          return;
        }

        server.once("listening", resolve);
        server.once("error", reject);
      });

      this._server = server;

      console.log(`HTTP server listening on port ${this._port}`);
    } catch (error) {
      server.close();
      throw error;
    }
  }

  public async stop(): Promise<void> {
    if (!this._server) {
      return;
    }

    const server = this._server;

    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    this._server = null;
  }
}
