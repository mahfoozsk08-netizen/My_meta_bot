import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { Telegraf, Markup } from "telegraf";
import { GoogleGenAI } from "@google/genai";

// Read credentials strictly from host environment variables (never hardcode keys in Git).
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  throw new Error("TELEGRAM_BOT_TOKEN is missing in environment variables.");
}

const geminiKey = process.env.GEMINI_API_KEY;
if (!geminiKey) {
  throw new Error("GEMINI_API_KEY is missing in environment variables.");
}

// Optional owner lock: set ADMIN_USER_ID to your numeric Telegram ID so only you can use this bot.
const adminUserId = process.env.ADMIN_USER_ID
  ? Number(process.env.ADMIN_USER_ID.trim())
  : null;

const ai = new GoogleGenAI({
  apiKey: geminiKey,
  httpOptions: { headers: { "User-Agent": "standalone-telegram-metabot" } },
});

export const bot = new Telegraf(token);

export const BOT_COMMANDS = [
  { command: "start", description: "Main menu aur inline buttons" },
  { command: "newbot", description: "Naya bot banayein (ZIP ke saath)" },
  { command: "mybots", description: "Saved bots dekhein & switch karein" },
  { command: "customize", description: "Active bot ko edit/update karein" },
  { command: "fixerror", description: "Error log paste karke auto-fix karein" },
  { command: "export", description: "Active bot ka ZIP file bhejein" },
  { command: "deploy", description: "Railway & Vercel deploy guide" },
  { command: "help", description: "Help aur commands list" },
];

interface GeneratedFile {
  path: string;
  content: string;
}

interface SavedProject {
  id: string;
  name: string;
  username: string;
  runtime: "node" | "python";
  deployTarget: "railway" | "vercel" | "both";
  summary: string;
  files: GeneratedFile[];
  updatedAt: string;
}

interface UserSession {
  mode: "idle" | "creating" | "customizing" | "fixing";
  activeBotId: string | null;
  projects: SavedProject[];
}

const DATA_FILE = path.resolve(process.cwd(), "data", "sessions.json");
const sessions = new Map<number, UserSession>();

function loadSessionsFromDisk() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")) as Record<string, UserSession>;
    for (const [key, value] of Object.entries(raw)) {
      sessions.set(Number(key), value);
    }
  } catch (err) {
    console.warn("Could not load sessions.json:", err);
  }
}

function saveSessionsToDisk() {
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const obj: Record<string, UserSession> = {};
    for (const [id, session] of sessions.entries()) {
      obj[String(id)] = session;
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch {
    // Vercel serverless filesystem is read-only; safely continue in memory.
  }
}

loadSessionsFromDisk();

function getSession(userId: number): UserSession {
  let s = sessions.get(userId);
  if (!s) {
    s = { mode: "idle", activeBotId: null, projects: [] };
    sessions.set(userId, s);
  }
  return s;
}

function getActiveProject(session: UserSession): SavedProject | null {
  if (!session.activeBotId) return session.projects[0] ?? null;
  return session.projects.find((p) => p.id === session.activeBotId) ?? session.projects[0] ?? null;
}

function parseJsonSafe<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

async function buildProjectZip(project: SavedProject): Promise<{ buffer: Buffer; filename: string }> {
  const zip = new JSZip();
  for (const file of project.files) {
    const cleanPath = file.path.replace(/^\/+/, "");
    if (!cleanPath || cleanPath.includes("..")) continue;
    zip.file(cleanPath, file.content);
  }
  const buffer = await zip.generateAsync({ type: "nodebuffer" });
  const safeName =
    project.username.toLowerCase().replace(/[^a-z0-9_-]/g, "") ||
    project.name.toLowerCase().replace(/[^a-z0-9_-]/g, "") ||
    "telegram-bot";
  return { buffer, filename: `${safeName}.zip` };
}

const mainMenu = Markup.inlineKeyboard([
  [
    Markup.button.callback("Create New Bot", "action_newbot"),
    Markup.button.callback("My Bots", "action_mybots"),
  ],
  [
    Markup.button.callback("Customize Bot", "action_customize"),
    Markup.button.callback("Fix an Error", "action_fix"),
  ],
  [
    Markup.button.callback("Export ZIP", "action_export"),
    Markup.button.callback("Deploy Guide", "action_deploy"),
  ],
]);

// Optional owner-only middleware (protects your GEMINI_API_KEY when ADMIN_USER_ID is set)
bot.use(async (ctx, next) => {
  if (adminUserId && ctx.from && ctx.from.id !== adminUserId) {
    await ctx.reply("Yeh private AI Meta-Bot hai. Access sirf owner ke liye enabled hai.");
    return;
  }
  await next();
});

// Automatically registers slash commands inside Telegram's native Menu button
export async function registerBotCommands() {
  try {
    await bot.telegram.setMyCommands(BOT_COMMANDS);
    console.log("Telegram menu commands registered.");
  } catch (err) {
    console.warn("Could not register Telegram commands:", err);
  }
}

// Global self-healing error handler
bot.catch(async (err, ctx) => {
  console.error("Telegram bot runtime error:", err);
  try {
    await ctx.reply(
      "Kuch error aaya tha — bot safe mode me aa gaya hai. /start dabayein ya /fixerror me error log bhejein."
    );
  } catch {
    // Ignore secondary reply failure
  }
});

async function generateBotProject(
  instruction: string,
  existing: SavedProject | null,
  preferredRuntime?: "node" | "python",
  preferredTarget?: "railway" | "vercel" | "both"
): Promise<SavedProject> {
  const runtime = preferredRuntime ?? existing?.runtime ?? "node";
  const deployTarget = preferredTarget ?? existing?.deployTarget ?? "both";

  const existingSummary = existing
    ? `Existing project to update (preserve useful features):
Name: ${existing.name}
Username: @${existing.username}
Runtime: ${existing.runtime}
Files: ${existing.files.map((f) => f.path).join(", ")}`
    : "Create a brand new standalone Telegram bot from scratch.";

  const systemInstruction = `You are an autonomous Telegram Bot Builder AI running directly inside Telegram.
Generate a COMPLETE, runnable, standalone Telegram bot project.
- Never hardcode real tokens or API keys. Read TELEGRAM_BOT_TOKEN and GEMINI_API_KEY from environment variables and put placeholders in .env.example.
- If the bot uses AI, use "@google/genai" with ai.interactions.create({ model: "gemini-helium", input, store: false }) and read interaction.output_text.
- Include railway.json, vercel.json, .env.example, README.md, polling entrypoint, and webhook handler.
- Automatically register slash commands with bot.telegram.setMyCommands(...) in Node.js (or set_my_commands in Python).
- Write "summary" in the user's language (Hinglish, Hindi, or English), concise and friendly (2-3 sentences).`;

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: systemInstruction,
    input: `Target Runtime: ${runtime}
Deploy Target: ${deployTarget}

${existingSummary}

User Request:
${instruction}`,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          name: { type: "string" },
          username: { type: "string" },
          runtime: { type: "string", enum: ["node", "python"] },
          deployTarget: { type: "string", enum: ["railway", "vercel", "both"] },
          summary: { type: "string" },
          files: {
            type: "array",
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                content: { type: "string" },
              },
              required: ["path", "content"],
            },
          },
        },
        required: ["name", "username", "runtime", "deployTarget", "summary", "files"],
      },
    },
  });

  const parsed = parseJsonSafe<Omit<SavedProject, "id" | "updatedAt">>(interaction.output_text);
  if (!parsed || !Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new Error("Generated project was empty. Please describe your bot in a bit more detail.");
  }

  return {
    id: existing ? existing.id : `bot-${Date.now()}`,
    name: parsed.name || "My Telegram Bot",
    username: (parsed.username || "MyTelegramBot").replace(/^@+/, ""),
    runtime: parsed.runtime === "python" ? "python" : "node",
    deployTarget:
      parsed.deployTarget === "railway" || parsed.deployTarget === "vercel"
        ? parsed.deployTarget
        : "both",
    summary: parsed.summary || "Bot code ready hai!",
    files: parsed.files,
    updatedAt: new Date().toISOString(),
  };
}

async function autoFixProject(errorLog: string, project: SavedProject | null) {
  const filesContext = project
    ? project.files
        .slice(0, 8)
        .map((f) => `=== ${f.path} ===\n${f.content.slice(0, 6000)}`)
        .join("\n\n")
    : "No active project selected.";

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction:
      "You are a self-healing Telegram Bot debugging engineer. Diagnose the root cause in the user's language (Hinglish/Hindi/English), explain the fix clearly, and return complete patched contents for any files that need updating. Never hardcode secrets.",
    input: `Error Log:\n${errorLog.slice(0, 5000)}\n\nProject Files:\n${filesContext}`,
    store: false,
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          diagnosis: { type: "string" },
          fixSummary: { type: "string" },
          updatedFiles: {
            type: "array",
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                content: { type: "string" },
              },
              required: ["path", "content"],
            },
          },
        },
        required: ["diagnosis", "fixSummary", "updatedFiles"],
      },
    },
  });

  const parsed = parseJsonSafe<{
    diagnosis: string;
    fixSummary: string;
    updatedFiles: GeneratedFile[];
  }>(interaction.output_text);

  if (!parsed) {
    throw new Error("Could not parse error diagnosis. Please try pasting the full error log.");
  }
  return parsed;
}

async function sendProjectSummaryAndZip(ctx: any, project: SavedProject, heading: string) {
  const { buffer, filename } = await buildProjectZip(project);
  const fileList = project.files.map((f) => `• ${f.path}`).join("\n");
  await ctx.reply(
    `${heading}\n\n` +
      `Bot: ${project.name} (@${project.username})\n` +
      `Stack: ${project.runtime === "python" ? "Python" : "Node.js"} | Target: ${project.deployTarget}\n\n` +
      `${project.summary}\n\nFiles (${project.files.length}):\n${fileList}`
  );
  await ctx.replyWithDocument(
    { source: buffer, filename },
    { caption: `${project.name} — ready for Railway / Vercel. Is ZIP me real secrets nahi hain; host Variables me token aur API key set karein.` }
  );
  await ctx.reply(
    "Aage kya karna hai?",
    Markup.inlineKeyboard([
      [
        Markup.button.callback(
          project.runtime === "node" ? "Switch to Python" : "Switch to Node.js",
          project.runtime === "node" ? "rt_python" : "rt_node"
        ),
        Markup.button.callback("Customize Bot", "action_customize"),
      ],
      [
        Markup.button.callback("Fix an Error", "action_fix"),
        Markup.button.callback("Deploy Guide", "action_deploy"),
      ],
    ])
  );
}

bot.start(async (ctx) => {
  const session = getSession(ctx.from.id);
  session.mode = "idle";
  await ctx.reply(
    "Namaste! Main aapka 100% standalone AI Meta-Bot hoon.\n\n" +
      "Is bot ko control karne ke liye kisi alag web app ki zarurat nahi hai. " +
      "Apni language (Hindi, Hinglish ya English) me batayein kaisa bot banana hai — " +
      "main code generate karke direct ZIP file yahi Telegram par bhej dunga.",
    mainMenu
  );
});

bot.command("help", async (ctx) => {
  const lines = BOT_COMMANDS.map((c) => `/${c.command} — ${c.description}`).join("\n");
  await ctx.reply(`Available Commands:\n\n${lines}\n\nAap seedha apni ID check karne ke liye /myid bhej sakte hain (ADMIN_USER_ID setup ke liye).`, mainMenu);
});

bot.command("myid", async (ctx) => {
  await ctx.reply(`Aapka Telegram User ID: ${ctx.from.id}\n\nIse host Variables me ADMIN_USER_ID ke roop me set karne se ye bot sirf aapke liye lock ho jayega.`);
});

bot.command("newbot", async (ctx) => {
  const session = getSession(ctx.from.id);
  session.mode = "creating";
  await ctx.reply(
    "Badhiya! Batayein kaisa Telegram bot banana hai?\n\n" +
      "Example: 'Ek shop order bot banao Hinglish me jisme product catalog, Add to Cart inline buttons aur admin alert ho.'"
  );
});

bot.command("customize", async (ctx) => {
  const session = getSession(ctx.from.id);
  const active = getActiveProject(session);
  if (!active) {
    session.mode = "creating";
    await ctx.reply("Abhi koi active bot nahi hai. Pehle batayein kaisa bot banana hai?");
    return;
  }
  session.mode = "customizing";
  await ctx.reply(
    `Active Bot: ${active.name}\nKya customize karna hai? Nayi command, inline button, language ya Railway/Vercel setting likhein.`
  );
});

bot.command("fixerror", async (ctx) => {
  const session = getSession(ctx.from.id);
  session.mode = "fixing";
  await ctx.reply(
    "Railway, Vercel ya Telegram ka error log yahan paste karein. Main root cause diagnose karke patched ZIP wapas bhejunga."
  );
});

bot.command("mybots", async (ctx) => {
  const session = getSession(ctx.from.id);
  if (session.projects.length === 0) {
    await ctx.reply("Abhi koi bot saved nahi hai. /newbot se apna pehla bot banayein!", mainMenu);
    return;
  }
  const rows = session.projects.slice(0, 8).map((p) => [
    Markup.button.callback(
      `${p.id === session.activeBotId ? "Active: " : ""}${p.name} (${p.runtime})`,
      `pick_${p.id}`
    ),
    Markup.button.callback("ZIP", `zip_${p.id}`),
  ]);
  await ctx.reply("Aapke saved bots:", Markup.inlineKeyboard(rows));
});

bot.command("export", async (ctx) => {
  const active = getActiveProject(getSession(ctx.from.id));
  if (!active) {
    await ctx.reply("Export karne ke liye pehle /newbot se ek bot banayein.");
    return;
  }
  await sendProjectSummaryAndZip(ctx, active, "Fresh ZIP Ready!");
});

bot.command("deploy", async (ctx) => {
  await ctx.reply(
    "Direct Deploy Guide (Standalone):\n\n" +
      "1. @BotFather me /newbot se Token banayein\n" +
      "2. ZIP ko GitHub repo par push karein\n" +
      "3. Railway (24/7 polling) ya Vercel (webhook) par import karein\n" +
      "4. Host Variables me TELEGRAM_BOT_TOKEN aur GEMINI_API_KEY add karein",
    Markup.inlineKeyboard([
      [
        Markup.button.callback("Railway Steps", "deploy_railway"),
        Markup.button.callback("Vercel Steps", "deploy_vercel"),
      ],
    ])
  );
});

// Inline button actions
bot.action("action_newbot", async (ctx) => {
  await ctx.answerCbQuery();
  getSession(ctx.from.id).mode = "creating";
  await ctx.reply("Batayein kaisa bot banana hai? Hindi, Hinglish ya English me likhein.");
});

bot.action("action_mybots", async (ctx) => {
  await ctx.answerCbQuery();
  const session = getSession(ctx.from.id);
  if (session.projects.length === 0) {
    await ctx.reply("Abhi koi saved bot nahi hai. /newbot se shuru karein.");
    return;
  }
  const rows = session.projects.slice(0, 8).map((p) => [
    Markup.button.callback(`${p.id === session.activeBotId ? "Active: " : ""}${p.name}`, `pick_${p.id}`),
    Markup.button.callback("ZIP", `zip_${p.id}`),
  ]);
  await ctx.reply("Bot select karein:", Markup.inlineKeyboard(rows));
});

bot.action("action_customize", async (ctx) => {
  await ctx.answerCbQuery();
  const session = getSession(ctx.from.id);
  const active = getActiveProject(session);
  if (!active) {
    session.mode = "creating";
    await ctx.reply("Pehle ek bot banayein! Batayein kya chahiye.");
    return;
  }
  session.mode = "customizing";
  await ctx.reply(`Active Bot: ${active.name}. Kya change ya naya feature add karna hai?`);
});

bot.action("action_fix", async (ctx) => {
  await ctx.answerCbQuery();
  getSession(ctx.from.id).mode = "fixing";
  await ctx.reply("Error log ya stack trace paste karein — main automatic patch aur ZIP dunga.");
});

bot.action("action_export", async (ctx) => {
  await ctx.answerCbQuery();
  const active = getActiveProject(getSession(ctx.from.id));
  if (!active) {
    await ctx.reply("Pehle /newbot se ek bot banayein.");
    return;
  }
  await sendProjectSummaryAndZip(ctx, active, "Exported Project ZIP");
});

bot.action("action_deploy", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    "Hosting platform chunein:",
    Markup.inlineKeyboard([
      [Markup.button.callback("Railway (Recommended)", "deploy_railway")],
      [Markup.button.callback("Vercel (Webhook)", "deploy_vercel")],
    ])
  );
});

bot.action("deploy_railway", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    "Railway Deploy Steps:\n" +
      "1. ZIP ko extract karke GitHub repo me push karein\n" +
      "2. railway.app > New Project > Deploy from GitHub Repo\n" +
      "3. Variables me TELEGRAM_BOT_TOKEN, GEMINI_API_KEY, aur optional ADMIN_USER_ID add karein\n" +
      "4. WEBHOOK_URL khali chhod dein — bot 24/7 polling par live ho jayega!"
  );
});

bot.action("deploy_vercel", async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply(
    "Vercel Deploy Steps:\n" +
      "1. GitHub repo Vercel par import karein\n" +
      "2. Environment Variables me TELEGRAM_BOT_TOKEN aur GEMINI_API_KEY add karein\n" +
      "3. Deploy ke baad browser me ek baar webhook register karein:\n" +
      "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<YOUR-APP>.vercel.app/api/webhook"
  );
});

bot.action(/^pick_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const session = getSession(ctx.from.id);
  const picked = session.projects.find((p) => p.id === ctx.match[1]);
  if (!picked) {
    await ctx.reply("Bot nahi mila.");
    return;
  }
  session.activeBotId = picked.id;
  saveSessionsToDisk();
  await ctx.reply(`Active Bot set: ${picked.name} (@${picked.username}).`, mainMenu);
});

bot.action(/^zip_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const session = getSession(ctx.from.id);
  const picked = session.projects.find((p) => p.id === ctx.match[1]);
  if (!picked) {
    await ctx.reply("Bot nahi mila.");
    return;
  }
  await sendProjectSummaryAndZip(ctx, picked, "ZIP Export");
});

bot.action(/^rt_(node|python)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const session = getSession(ctx.from.id);
  const active = getActiveProject(session);
  if (!active) return;
  const targetRuntime = ctx.match[1] as "node" | "python";
  await ctx.sendChatAction("typing");
  await ctx.reply(`Converting ${active.name} to ${targetRuntime === "python" ? "Python" : "Node.js"}...`);
  const updated = await generateBotProject(
    `Convert this bot to ${targetRuntime} keeping all features and deploy configs.`,
    active,
    targetRuntime
  );
  session.projects = session.projects.map((p) => (p.id === updated.id ? updated : p));
  session.activeBotId = updated.id;
  saveSessionsToDisk();
  await sendProjectSummaryAndZip(ctx, updated, "Runtime Converted!");
});

bot.on("text", async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith("/")) return;

  const session = getSession(ctx.from.id);
  await ctx.sendChatAction("typi
