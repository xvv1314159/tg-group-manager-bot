require("dotenv").config();

const { Markup, Telegraf } = require("telegraf");
const {
  loadState,
  saveState,
  getChat,
  getWarnings,
  setWarnings,
  isWhitelisted,
  addWhitelistUser,
  removeWhitelistUser,
  addBannedWord,
  removeBannedWord,
  setPendingVerification,
  getPendingVerification,
  removePendingVerification
} = require("./storage");

const token = process.env.BOT_TOKEN;

if (!token) {
  throw new Error("缺少 BOT_TOKEN，请先在 .env 中配置机器人 Token");
}

const DEFAULT_WARN_THRESHOLD = Number(process.env.WARN_THRESHOLD || 3);
const DEFAULT_VERIFY_TIMEOUT_MINUTES = Number(process.env.VERIFY_TIMEOUT_MINUTES || 5);
const SUPER_ADMINS = new Set(
  String(process.env.SUPERADMINS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item))
);

const bot = new Telegraf(token);
const state = loadState();

function isGroupChat(ctx) {
  const chatType = ctx.chat?.type;
  return chatType === "group" || chatType === "supergroup";
}

function getChatState(chatId) {
  const chatState = getChat(state, chatId);

  if (!Number.isInteger(chatState.settings.warnThreshold) || chatState.settings.warnThreshold < 1) {
    chatState.settings.warnThreshold = DEFAULT_WARN_THRESHOLD;
  }

  if (
    !Number.isInteger(chatState.settings.verifyTimeoutMinutes) ||
    chatState.settings.verifyTimeoutMinutes < 1
  ) {
    chatState.settings.verifyTimeoutMinutes = DEFAULT_VERIFY_TIMEOUT_MINUTES;
  }

  return chatState;
}

function isSuperAdmin(userId) {
  return SUPER_ADMINS.has(Number(userId));
}

async function isTelegramAdmin(ctx, userId) {
  try {
    const member = await ctx.telegram.getChatMember(ctx.chat.id, userId);
    return ["creator", "administrator"].includes(member.status);
  } catch (error) {
    return false;
  }
}

async function isManager(ctx, userId) {
  if (isSuperAdmin(userId)) {
    return true;
  }

  if (await isTelegramAdmin(ctx, userId)) {
    return true;
  }

  const chatState = getChatState(ctx.chat.id);
  return isWhitelisted(chatState, userId);
}

async function isProtectedUser(ctx, userId) {
  return isManager(ctx, userId);
}

async function requireGroup(ctx) {
  if (isGroupChat(ctx)) {
    return true;
  }

  await ctx.reply("这个命令只能在群组中使用。");
  return false;
}

async function requireManager(ctx) {
  if (!(await requireGroup(ctx))) {
    return false;
  }

  if (await isManager(ctx, ctx.from.id)) {
    return true;
  }

  await ctx.reply("只有群管理员、白名单管理员或超级管理员可以使用这个命令。");
  return false;
}

function getTargetUser(ctx) {
  return ctx.message?.reply_to_message?.from || null;
}

function getMessageText(ctx) {
  return ctx.message?.text || ctx.message?.caption || "";
}

function extractCommandArgs(ctx) {
  const text = ctx.message?.text || "";
  const parts = text.trim().split(/\s+/);
  return parts.slice(1);
}

function parseDuration(input) {
  if (!input) {
    return null;
  }

  const match = String(input).trim().match(/^(\d+)([mhd])$/i);
  if (!match) {
    return null;
  }

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const secondsPerUnit = {
    m: 60,
    h: 60 * 60,
    d: 24 * 60 * 60
  };

  return value * secondsPerUnit[unit];
}

function formatUser(user) {
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ");
  return fullName || user.username || String(user.id);
}

function parseUserId(input) {
  if (!input) {
    return null;
  }

  const normalized = String(input).replace(/^@/, "");
  if (/^-?\d+$/.test(normalized)) {
    return Number(normalized);
  }

  return null;
}

function getTargetUserIdFromReplyOrArgs(ctx) {
  const target = getTargetUser(ctx);
  if (target) {
    return target.id;
  }

  const [userIdArg] = extractCommandArgs(ctx);
  return parseUserId(userIdArg);
}

function containsLink(text) {
  if (!text) {
    return false;
  }

  return /(https?:\/\/|t\.me\/|telegram\.me\/|www\.)/i.test(text);
}

function findMatchedBannedWord(chatState, text) {
  const normalizedText = String(text || "").toLowerCase();
  return chatState.bannedWords.find((word) => normalizedText.includes(word)) || null;
}

function getRestrictedPermissions() {
  return {
    can_send_messages: false,
    can_send_audios: false,
    can_send_documents: false,
    can_send_photos: false,
    can_send_videos: false,
    can_send_video_notes: false,
    can_send_voice_notes: false,
    can_send_polls: false,
    can_send_other_messages: false,
    can_add_web_page_previews: false,
    can_change_info: false,
    can_invite_users: false,
    can_pin_messages: false,
    can_manage_topics: false
  };
}

function getDefaultMemberPermissions() {
  return {
    can_send_messages: true,
    can_send_audios: true,
    can_send_documents: true,
    can_send_photos: true,
    can_send_videos: true,
    can_send_video_notes: true,
    can_send_voice_notes: true,
    can_send_polls: true,
    can_send_other_messages: true,
    can_add_web_page_previews: true,
    can_change_info: false,
    can_invite_users: true,
    can_pin_messages: false,
    can_manage_topics: true
  };
}

async function safeDeleteMessage(ctx, messageId) {
  try {
    await ctx.deleteMessage(messageId);
  } catch (error) {
    // 机器人没有删除权限时静默失败
  }
}

async function kickUser(chatId, userId) {
  await bot.telegram.banChatMember(chatId, userId);
  await bot.telegram.unbanChatMember(chatId, userId, { only_if_banned: true });
}

async function applyWarning(ctx, user, reason) {
  const chatState = getChatState(ctx.chat.id);
  const warnings = getWarnings(chatState, user.id) + 1;
  setWarnings(chatState, user.id, warnings);
  saveState(state);

  const threshold = chatState.settings.warnThreshold;
  if (warnings > threshold) {
    await kickUser(ctx.chat.id, user.id);
    setWarnings(chatState, user.id, 0);
    removePendingVerification(chatState, user.id);
    saveState(state);

    await ctx.reply(
      `${formatUser(user)} 因${reason}累计警告超过 ${threshold} 次，已自动踢出群聊。`
    );
    return;
  }

  await ctx.reply(
    `${formatUser(user)} 因${reason}收到警告，当前警告次数：${warnings}，超过 ${threshold} 次将自动踢出。`
  );
}

async function restrictForVerification(chatId, userId) {
  await bot.telegram.restrictChatMember(chatId, userId, {
    permissions: getRestrictedPermissions()
  });
}

async function approveVerification(chatId, userId) {
  await bot.telegram.restrictChatMember(chatId, userId, {
    permissions: getDefaultMemberPermissions()
  });
}

async function sendWelcomeAndVerification(ctx, member) {
  const chatState = getChatState(ctx.chat.id);
  const welcomeParts = [`欢迎 ${formatUser(member)} 加入群聊。`];

  if (!chatState.settings.verificationEnabled) {
    await ctx.reply(welcomeParts.join("\n"));
    return;
  }

  const expiresAt = Date.now() + chatState.settings.verifyTimeoutMinutes * 60 * 1000;
  const verifyMessage = await ctx.reply(
    [
      ...welcomeParts,
      `请在 ${chatState.settings.verifyTimeoutMinutes} 分钟内点击下方按钮完成验证。`,
      "验证前将无法发言，超时会被自动移出群聊。"
    ].join("\n"),
    Markup.inlineKeyboard([
      Markup.button.callback("我已阅读群规，点击验证", `verify:${ctx.chat.id}:${member.id}`)
    ])
  );

  setPendingVerification(chatState, member.id, {
    expiresAt,
    messageId: verifyMessage.message_id
  });
  saveState(state);

  await restrictForVerification(ctx.chat.id, member.id);
}

async function handleVerificationCleanup() {
  const now = Date.now();
  const chatIds = Object.keys(state.chats);

  for (const chatId of chatIds) {
    const chatState = getChatState(chatId);
    const pendingEntries = Object.entries(chatState.pendingVerifications);

    for (const [userId, verification] of pendingEntries) {
      if (!verification || verification.expiresAt > now) {
        continue;
      }

      try {
        await kickUser(chatId, Number(userId));
        removePendingVerification(chatState, userId);
        saveState(state);

        await bot.telegram.sendMessage(
          chatId,
          `用户 ${userId} 验证超时，已自动移出群聊。`
        );
      } catch (error) {
        console.error("Verification cleanup error:", error);
      }
    }
  }
}

bot.start(async (ctx) => {
  await ctx.reply(
    [
      "TG 群管理机器人已启动。",
      "",
      "常用命令：",
      "/help - 查看帮助",
      "/id - 查看当前聊天或回复对象 ID",
      "/warn - 回复某条消息警告成员",
      "/unwarn - 回复某条消息减少 1 次警告",
      "/warnings - 回复某条消息查看警告次数",
      "/mute 10m - 回复某条消息禁言",
      "/unmute - 回复某条消息解除禁言",
      "/ban - 回复某条消息封禁",
      "/unban 用户ID - 解除封禁",
      "/pin - 回复某条消息置顶",
      "/unpin - 取消置顶",
      "/antilink on|off - 开关防链接",
      "/banword add 词语 - 管理违禁词",
      "/filter on|off - 开关违禁词过滤",
      "/welcome on|off - 开关欢迎",
      "/verify on|off - 开关入群验证",
      "/whitelist add - 管理白名单"
    ].join("\n")
  );
});

bot.command("help", async (ctx) => {
  await ctx.reply(
    [
      "群管理命令说明：",
      "",
      "/warn",
      "回复成员消息使用，累积警告；超过阈值自动踢出。",
      "",
      "/unwarn",
      "回复成员消息使用，减少 1 次警告。",
      "",
      "/warnings",
      "回复成员消息使用，查看警告次数。",
      "",
      "/mute 10m",
      "回复成员消息使用，支持 m/h/d。",
      "",
      "/unmute",
      "回复成员消息使用，解除禁言。",
      "",
      "/ban",
      "回复成员消息使用，直接封禁成员。",
      "",
      "/unban 123456789",
      "按用户 ID 解封成员。",
      "",
      "/pin /unpin",
      "置顶或取消置顶消息。",
      "",
      "/antilink on|off",
      "开启后，普通成员发链接会删消息并警告。",
      "",
      "/filter on|off",
      "开启或关闭违禁词过滤。",
      "",
      "/banword add 词语",
      "/banword remove 词语",
      "/banword list",
      "管理违禁词列表。",
      "",
      "/welcome on|off",
      "开关入群欢迎消息。",
      "",
      "/verify on|off",
      "/verify timeout 10",
      "开关入群验证，或修改验证超时时间。",
      "",
      "/setwarn 3",
      "设置自动踢出的警告阈值，超过该值自动踢出。",
      "",
      "/whitelist add",
      "/whitelist remove",
      "/whitelist list",
      "管理本群白名单管理员。",
      "",
      "超级管理员：通过 .env 中 SUPERADMINS 配置，按用户 ID 逗号分隔。"
    ].join("\n")
  );
});

bot.command("id", async (ctx) => {
  const target = getTargetUser(ctx);

  if (target) {
    await ctx.reply(
      `用户：${formatUser(target)}\n用户ID：${target.id}\n群ID：${ctx.chat.id}`
    );
    return;
  }

  await ctx.reply(`当前群ID：${ctx.chat.id}`);
});

bot.command("warn", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const target = getTargetUser(ctx);
  if (!target) {
    await ctx.reply("请回复要警告的成员消息后再使用 /warn。");
    return;
  }

  if (await isProtectedUser(ctx, target.id)) {
    await ctx.reply("不能对群管理员、白名单管理员或超级管理员执行此操作。");
    return;
  }

  await applyWarning(ctx, target, "违规行为");
});

bot.command("unwarn", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const target = getTargetUser(ctx);
  if (!target) {
    await ctx.reply("请回复要操作的成员消息后再使用 /unwarn。");
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  const warnings = Math.max(0, getWarnings(chatState, target.id) - 1);
  setWarnings(chatState, target.id, warnings);
  saveState(state);

  await ctx.reply(`已更新 ${formatUser(target)} 的警告次数：${warnings}`);
});

bot.command("warnings", async (ctx) => {
  if (!(await requireGroup(ctx))) {
    return;
  }

  const target = getTargetUser(ctx) || ctx.from;
  const chatState = getChatState(ctx.chat.id);
  const warnings = getWarnings(chatState, target.id);

  await ctx.reply(`${formatUser(target)} 当前警告次数：${warnings}`);
});

bot.command("mute", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const target = getTargetUser(ctx);
  if (!target) {
    await ctx.reply("请回复要禁言的成员消息后再使用 /mute 10m。");
    return;
  }

  if (await isProtectedUser(ctx, target.id)) {
    await ctx.reply("不能对群管理员、白名单管理员或超级管理员执行此操作。");
    return;
  }

  const [durationArg] = extractCommandArgs(ctx);
  const durationSeconds = parseDuration(durationArg);

  if (!durationSeconds) {
    await ctx.reply("禁言时长格式不正确，请使用 /mute 10m、/mute 2h 或 /mute 1d。");
    return;
  }

  const untilDate = Math.floor(Date.now() / 1000) + durationSeconds;

  await ctx.telegram.restrictChatMember(ctx.chat.id, target.id, {
    permissions: getRestrictedPermissions(),
    until_date: untilDate
  });

  await ctx.reply(`已禁言 ${formatUser(target)}，时长：${durationArg}`);
});

bot.command("unmute", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const target = getTargetUser(ctx);
  if (!target) {
    await ctx.reply("请回复要解除禁言的成员消息后再使用 /unmute。");
    return;
  }

  await ctx.telegram.restrictChatMember(ctx.chat.id, target.id, {
    permissions: getDefaultMemberPermissions()
  });

  await ctx.reply(`已解除 ${formatUser(target)} 的禁言。`);
});

bot.command("ban", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const target = getTargetUser(ctx);
  if (!target) {
    await ctx.reply("请回复要封禁的成员消息后再使用 /ban。");
    return;
  }

  if (await isProtectedUser(ctx, target.id)) {
    await ctx.reply("不能对群管理员、白名单管理员或超级管理员执行此操作。");
    return;
  }

  await ctx.telegram.banChatMember(ctx.chat.id, target.id);
  await ctx.reply(`已封禁 ${formatUser(target)}。`);
});

bot.command("unban", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [userIdArg] = extractCommandArgs(ctx);
  const userId = parseUserId(userIdArg);

  if (!userId) {
    await ctx.reply("请提供用户 ID，例如 /unban 123456789。");
    return;
  }

  await ctx.telegram.unbanChatMember(ctx.chat.id, userId, {
    only_if_banned: true
  });

  await ctx.reply(`已尝试解除封禁，用户ID：${userId}`);
});

bot.command("pin", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const repliedMessage = ctx.message?.reply_to_message;
  if (!repliedMessage) {
    await ctx.reply("请回复要置顶的消息后再使用 /pin。");
    return;
  }

  await ctx.telegram.pinChatMessage(ctx.chat.id, repliedMessage.message_id, {
    disable_notification: true
  });

  await ctx.reply("消息已置顶。");
});

bot.command("unpin", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  await ctx.telegram.unpinAllChatMessages(ctx.chat.id);
  await ctx.reply("已取消当前群置顶消息。");
});

bot.command("antilink", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [mode] = extractCommandArgs(ctx);
  if (!["on", "off"].includes((mode || "").toLowerCase())) {
    await ctx.reply("请使用 /antilink on 或 /antilink off。");
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  chatState.settings.antiLink = mode.toLowerCase() === "on";
  saveState(state);

  await ctx.reply(`防链接已${chatState.settings.antiLink ? "开启" : "关闭"}。`);
});

bot.command("filter", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [mode] = extractCommandArgs(ctx);
  if (!["on", "off"].includes((mode || "").toLowerCase())) {
    await ctx.reply("请使用 /filter on 或 /filter off。");
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  chatState.settings.badWordFilter = mode.toLowerCase() === "on";
  saveState(state);

  await ctx.reply(`违禁词过滤已${chatState.settings.badWordFilter ? "开启" : "关闭"}。`);
});

bot.command("banword", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [action, ...rest] = extractCommandArgs(ctx);
  const keyword = rest.join(" ").trim().toLowerCase();
  const chatState = getChatState(ctx.chat.id);

  if (action === "list") {
    if (chatState.bannedWords.length === 0) {
      await ctx.reply("当前没有配置违禁词。");
      return;
    }

    await ctx.reply(`当前违禁词：\n${chatState.bannedWords.map((item) => `- ${item}`).join("\n")}`);
    return;
  }

  if (!keyword) {
    await ctx.reply("请使用 /banword add 词语 或 /banword remove 词语。");
    return;
  }

  if (action === "add") {
    addBannedWord(chatState, keyword);
    saveState(state);
    await ctx.reply(`已添加违禁词：${keyword}`);
    return;
  }

  if (action === "remove") {
    removeBannedWord(chatState, keyword);
    saveState(state);
    await ctx.reply(`已移除违禁词：${keyword}`);
    return;
  }

  await ctx.reply("请使用 /banword add 词语、/banword remove 词语 或 /banword list。");
});

bot.command("welcome", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [mode] = extractCommandArgs(ctx);
  if (!["on", "off"].includes((mode || "").toLowerCase())) {
    await ctx.reply("请使用 /welcome on 或 /welcome off。");
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  chatState.settings.welcomeEnabled = mode.toLowerCase() === "on";
  saveState(state);

  await ctx.reply(`入群欢迎已${chatState.settings.welcomeEnabled ? "开启" : "关闭"}。`);
});

bot.command("verify", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [action, value] = extractCommandArgs(ctx);
  const chatState = getChatState(ctx.chat.id);

  if (["on", "off"].includes((action || "").toLowerCase())) {
    chatState.settings.verificationEnabled = action.toLowerCase() === "on";
    saveState(state);
    await ctx.reply(`入群验证已${chatState.settings.verificationEnabled ? "开启" : "关闭"}。`);
    return;
  }

  if (action === "timeout") {
    const minutes = Number(value);

    if (!Number.isInteger(minutes) || minutes < 1) {
      await ctx.reply("请使用 /verify timeout 5，分钟数必须大于等于 1。");
      return;
    }

    chatState.settings.verifyTimeoutMinutes = minutes;
    saveState(state);
    await ctx.reply(`入群验证超时时间已设置为 ${minutes} 分钟。`);
    return;
  }

  await ctx.reply("请使用 /verify on、/verify off 或 /verify timeout 5。");
});

bot.command("setwarn", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [value] = extractCommandArgs(ctx);
  const threshold = Number(value);

  if (!Number.isInteger(threshold) || threshold < 1) {
    await ctx.reply("请使用 /setwarn 3，阈值必须大于等于 1。");
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  chatState.settings.warnThreshold = threshold;
  saveState(state);

  await ctx.reply(`自动踢出阈值已设置为超过 ${threshold} 次警告。`);
});

bot.command("whitelist", async (ctx) => {
  if (!(await requireManager(ctx))) {
    return;
  }

  const [action] = extractCommandArgs(ctx);
  const chatState = getChatState(ctx.chat.id);

  if (action === "list") {
    if (chatState.whitelist.length === 0) {
      await ctx.reply("当前白名单为空。");
      return;
    }

    await ctx.reply(`当前白名单用户ID：\n${chatState.whitelist.map((item) => `- ${item}`).join("\n")}`);
    return;
  }

  const userId = getTargetUserIdFromReplyOrArgs(ctx);
  if (!userId) {
    await ctx.reply("请回复某个成员消息，或使用 /whitelist add 123456789。");
    return;
  }

  if (action === "add") {
    addWhitelistUser(chatState, userId);
    saveState(state);
    await ctx.reply(`已加入白名单：${userId}`);
    return;
  }

  if (action === "remove") {
    removeWhitelistUser(chatState, userId);
    saveState(state);
    await ctx.reply(`已移出白名单：${userId}`);
    return;
  }

  await ctx.reply("请使用 /whitelist add、/whitelist remove 或 /whitelist list。");
});

bot.on("new_chat_members", async (ctx) => {
  if (!isGroupChat(ctx)) {
    return;
  }

  const chatState = getChatState(ctx.chat.id);
  const members = ctx.message?.new_chat_members || [];

  for (const member of members) {
    if (member.is_bot) {
      continue;
    }

    if (await isProtectedUser(ctx, member.id)) {
      if (chatState.settings.welcomeEnabled) {
        await ctx.reply(`欢迎 ${formatUser(member)} 加入群聊。`);
      }
      continue;
    }

    if (!chatState.settings.welcomeEnabled && !chatState.settings.verificationEnabled) {
      continue;
    }

    await sendWelcomeAndVerification(ctx, member);
  }
});

bot.action(/verify:(-?\d+):(\d+)/, async (ctx) => {
  const [, chatId, userId] = ctx.match;

  if (String(ctx.chat?.id) !== String(chatId)) {
    await ctx.answerCbQuery("验证消息不匹配。", { show_alert: true });
    return;
  }

  if (String(ctx.from.id) !== String(userId)) {
    await ctx.answerCbQuery("只能由对应的新成员本人完成验证。", { show_alert: true });
    return;
  }

  const chatState = getChatState(chatId);
  const verification = getPendingVerification(chatState, userId);

  if (!verification) {
    await ctx.answerCbQuery("验证已失效或已完成。", { show_alert: true });
    return;
  }

  await approveVerification(chatId, Number(userId));
  removePendingVerification(chatState, userId);
  saveState(state);

  await ctx.answerCbQuery("验证成功，可以发言了。");
  await ctx.editMessageText(`${formatUser(ctx.from)} 验证成功，已解除发言限制。`);
});

bot.on("message", async (ctx, next) => {
  if (!isGroupChat(ctx)) {
    return next();
  }

  const text = getMessageText(ctx);
  if (!text) {
    return next();
  }

  if (text.startsWith("/")) {
    return next();
  }

  if (await isProtectedUser(ctx, ctx.from.id)) {
    return next();
  }

  const chatState = getChatState(ctx.chat.id);
  const pendingVerification = getPendingVerification(chatState, ctx.from.id);

  if (pendingVerification) {
    await safeDeleteMessage(ctx, ctx.message.message_id);
    return;
  }

  if (chatState.settings.antiLink && containsLink(text)) {
    await safeDeleteMessage(ctx, ctx.message.message_id);
    await applyWarning(ctx, ctx.from, "发送链接");
    return;
  }

  if (chatState.settings.badWordFilter) {
    const matchedWord = findMatchedBannedWord(chatState, text);

    if (matchedWord) {
      await safeDeleteMessage(ctx, ctx.message.message_id);
      await applyWarning(ctx, ctx.from, `发送违禁词「${matchedWord}」`);
      return;
    }
  }

  return next();
});

bot.catch(async (error, ctx) => {
  console.error("Bot error:", error);

  if (ctx?.chat?.id) {
    try {
      await ctx.reply("执行命令时发生错误，请确认机器人拥有管理员权限，且相关成员操作符合 Telegram 权限规则。");
    } catch (replyError) {
      console.error("Reply error:", replyError);
    }
  }
});

setInterval(() => {
  handleVerificationCleanup().catch((error) => {
    console.error("Verification cleanup timer error:", error);
  });
}, 30 * 1000);

bot.launch().then(() => {
  console.log("TG 群管理机器人已启动");
});

process.once("SIGINT", () => bot.stop("SIGINT"));
process.once("SIGTERM", () => bot.stop("SIGTERM"));
