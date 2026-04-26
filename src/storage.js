const fs = require("fs");
const path = require("path");

const dataDir = path.join(__dirname, "..", "data");
const dataFile = path.join(dataDir, "bot-data.json");

const defaultChatState = {
  settings: {
    antiLink: false,
    badWordFilter: false,
    welcomeEnabled: true,
    verificationEnabled: true,
    warnThreshold: 3,
    verifyTimeoutMinutes: 5
  },
  warnings: {},
  whitelist: [],
  bannedWords: [],
  pendingVerifications: {}
};

const defaultState = {
  chats: {}
};

function ensureStorage() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(dataFile)) {
    fs.writeFileSync(dataFile, JSON.stringify(defaultState, null, 2), "utf8");
  }
}

function loadState() {
  ensureStorage();

  try {
    const raw = fs.readFileSync(dataFile, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...defaultState,
      ...parsed,
      chats: parsed.chats || {}
    };
  } catch (error) {
    return { ...defaultState };
  }
}

function saveState(state) {
  ensureStorage();
  fs.writeFileSync(dataFile, JSON.stringify(state, null, 2), "utf8");
}

function normalizeChatState(chatState) {
  return {
    ...defaultChatState,
    ...chatState,
    settings: {
      ...defaultChatState.settings,
      ...(chatState.settings || {})
    },
    warnings: chatState.warnings || {},
    whitelist: Array.isArray(chatState.whitelist) ? chatState.whitelist : [],
    bannedWords: Array.isArray(chatState.bannedWords) ? chatState.bannedWords : [],
    pendingVerifications: chatState.pendingVerifications || {}
  };
}

function getChat(state, chatId) {
  const key = String(chatId);

  if (!state.chats[key]) {
    state.chats[key] = normalizeChatState({});
  } else {
    state.chats[key] = normalizeChatState(state.chats[key]);
  }

  return state.chats[key];
}

function getWarnings(chatState, userId) {
  const key = String(userId);

  if (!chatState.warnings[key]) {
    chatState.warnings[key] = 0;
  }

  return chatState.warnings[key];
}

function setWarnings(chatState, userId, count) {
  chatState.warnings[String(userId)] = Math.max(0, count);
}

function isWhitelisted(chatState, userId) {
  return chatState.whitelist.includes(Number(userId));
}

function addWhitelistUser(chatState, userId) {
  const normalizedUserId = Number(userId);

  if (!chatState.whitelist.includes(normalizedUserId)) {
    chatState.whitelist.push(normalizedUserId);
  }
}

function removeWhitelistUser(chatState, userId) {
  const normalizedUserId = Number(userId);
  chatState.whitelist = chatState.whitelist.filter((item) => item !== normalizedUserId);
}

function addBannedWord(chatState, word) {
  const normalizedWord = String(word).trim().toLowerCase();

  if (normalizedWord && !chatState.bannedWords.includes(normalizedWord)) {
    chatState.bannedWords.push(normalizedWord);
  }
}

function removeBannedWord(chatState, word) {
  const normalizedWord = String(word).trim().toLowerCase();
  chatState.bannedWords = chatState.bannedWords.filter((item) => item !== normalizedWord);
}

function setPendingVerification(chatState, userId, verification) {
  chatState.pendingVerifications[String(userId)] = verification;
}

function getPendingVerification(chatState, userId) {
  return chatState.pendingVerifications[String(userId)] || null;
}

function removePendingVerification(chatState, userId) {
  delete chatState.pendingVerifications[String(userId)];
}

module.exports = {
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
};
