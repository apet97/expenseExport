// pm2 process definitions for the developer-workspace deployment. See README "Deployment".
const path = require("node:path");

module.exports = {
  apps: [
    {
      name: "expense-export",
      cwd: __dirname,
      script: path.join(__dirname, "dist/main.js"),
      interpreter: "/opt/homebrew/opt/node@22/bin/node",
      env: {
        NODE_ENV: "production",
        PORT: "8790",
        PUBLIC_BASE_URL: "https://expense-export.wrongendpoint.com",
        CLOCKIFY_PARENT_ORIGIN: "https://developer.clockify.me",
        ...(process.env.TOKEN_ENCRYPTION_KEY_HEX
          ? { TOKEN_ENCRYPTION_KEY_HEX: process.env.TOKEN_ENCRYPTION_KEY_HEX }
          : {}),
      },
    },
    {
      name: "expense-export-tunnel",
      script: "/opt/homebrew/bin/cloudflared",
      args: "tunnel --config /Users/15x/.cloudflared/expense-export.yml run expense-export",
      interpreter: "none",
    },
  ],
};
