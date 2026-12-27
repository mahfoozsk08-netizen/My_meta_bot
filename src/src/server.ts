import "dotenv/config";
import express from "express";
import { bot, registerBotCommands } from "./bot.js";

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    standalone: true,
    mode: process.env.WEBHOOK_URL ? "webhook" : "polling",
  });
});

async function bootstrap() {
  // Automatically sync /commands directly with Telegram Menu button
  await registerBotCommands();

  const webhookUrl = process.env.WEBHOOK_URL;
  if (webhookUrl) {
    const webhookPath = "/api/webhook";
    app.post(webhookPath, bot.webhookCallback(webhookPath));
    await bot.telegram.setWebhook(`${webhookUrl.replace(/\/$/, "")}${webhookPath}`);
    console.log("Standalone Meta-Bot running in webhook mode");
  } else {
    // Clear any stale webhook before polling to prevent 409 Conflict
    await bot.telegram.deleteWebhook({ drop_pending_updates: true });
    bot.launch();
    console.log("Standalone Meta-Bot running in 24/7 polling mode (Railway ready)");
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`HTTP server listening on port ${port}`);
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start standalone Meta-Bot:", err);
  process.exit(1);
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
