# Standalone AI Meta-Bot (Zero Web App Needed)

This bot runs **100% independently inside Telegram**. Once deployed, you do **not** need BotCraft or any browser dashboard — everything happens inside your Telegram chat.

## What It Does Directly Inside Telegram
- Auto-registers all slash commands in Telegram's native **Menu** button (`setMyCommands`)
- Uses its own `GEMINI_API_KEY` and `TELEGRAM_BOT_TOKEN` from host environment variables
- Optional `ADMIN_USER_ID` lock so only your Telegram account can run it (send `/myid` inside the bot to get your ID)
- Generates full Node.js or Python bot projects and sends downloadable **.zip** bundles directly in Telegram chat
- Manages multiple bots with `/mybots`, customizes with `/customize`, auto-fixes errors with `/fixerror`

## Deploy on Railway (Recommended 24/7)
1. Create a bot token via **@BotFather** (`/newbot`).
2. Push this folder to GitHub (never commit a real `.env` file).
3. On **railway.app**: New Project > Deploy from GitHub Repo.
4. Set Variables:
   - `TELEGRAM_BOT_TOKEN`
   - `GEMINI_API_KEY`
   - `ADMIN_USER_ID` (optional, recommended)
5. Leave `WEBHOOK_URL` empty so long-polling starts automatically.

## Deploy on Vercel (Webhook)
1. Import the GitHub repo on **vercel.com**.
2. Set `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, and optional `ADMIN_USER_ID` in Environment Variables.
3. After deploy, call once:
   `curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<YOUR-APP>.vercel.app/api/webhook"`
