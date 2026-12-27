import type { IncomingMessage, ServerResponse } from "node:http";
import { bot, registerBotCommands } from "../src/bot.js";

let commandsSynced = false;

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse & { status: (code: number) => { json: (data: unknown) => void } }
) {
  if (req.method !== "POST") {
    res.status(200).json({ status: "Standalone Telegram Meta-Bot webhook active" });
    return;
  }

  try {
    if (!commandsSynced) {
      commandsSynced = true;
      await registerBotCommands();
    }
    await bot.handleUpdate(req.body as Parameters<typeof bot.handleUpdate>[0]);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Webhook update error:", err);
    res.status(200).json({ ok: false });
  }
}
