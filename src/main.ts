import { createApp } from "./server.js";

const app = await createApp();
app.server.listen(app.config.port, () => {
  app.logger.info("server listening", { port: app.config.port });
});

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.logger.info("received shutdown signal", { signal });
  let exitCode = 0;
  try {
    await app.close();
  } catch (error) {
    const detail = error instanceof Error ? error.stack ?? error.message : String(error);
    app.logger.error("shut down failed", { error: detail });
    exitCode = 1;
  }
  process.exit(exitCode);
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
