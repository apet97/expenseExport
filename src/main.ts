import { createAddonHttpServer, createApp } from "./server.js";

const app = await createApp();
createAddonHttpServer(app.addon, {
  onError: () => app.logger.error("HTTP adapter failed"),
}).listen(app.config.port, () => {
  app.logger.info("server listening", { port: app.config.port });
});
