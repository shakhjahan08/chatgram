import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  inMemoryPersistence
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  collection,
  query,
  where,
  orderBy,
  addDoc,
  onSnapshot,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import {
  getStorage,
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-storage.js";

const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_TEXT_LENGTH = 4000;
const MAX_DISPLAY_NAME_LENGTH = 60;
const MAX_QUOTE_TEXT_LENGTH = 300;
const PRESENCE_HEARTBEAT_MS = 30 * 1000;
const ONLINE_THRESHOLD_MS = 60 * 1000;
const TYPING_IDLE_MS = 2500;
const TYPING_STALE_MS = 4000;

const firebaseConfig = {
  apiKey: "AIzaSyACE8ZFkdvaJLiIeNnuV2xcDgVg65IX50Y",
  authDomain: "chatgram-17f0b.firebaseapp.com",
  projectId: "chatgram-17f0b",
  storageBucket: "chatgram-17f0b.firebasestorage.app",
  messagingSenderId: "21726078577",
  appId: "1:21726078577:web:62910b365979b7a1a79dd0",
  measurementId: "G-D0Q7XT5WSB"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

setPersistence(auth, browserLocalPersistence).catch(() => {
  setPersistence(auth, inMemoryPersistence).catch(() => {});
});

// Элементы DOM
const authScreen = document.getElementById("auth-screen");
const chatScreen = document.getElementById("chat-screen");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const resetPasswordBtn = document.getElementById("reset-password-btn");
const authError = document.getElementById("auth-error");
const authStatus = document.getElementById("auth-status");

const meEmailEl = document.getElementById("me-email");
const editNameBtn = document.getElementById("edit-name-btn");
const profileNameForm = document.getElementById("profile-name-form");
const displayNameInput = document.getElementById("display-name-input");
const fullscreenBtn = document.getElementById("fullscreen-btn");
const notifyBtn = document.getElementById("notify-btn");
const contactFilterInput = document.getElementById("contact-filter-input");
const unreadFilterBtn = document.getElementById("unread-filter-btn");
const contactsListEl = document.getElementById("contacts-list");
const findEmailForm = document.getElementById("find-email-form");
const searchEmailInput = document.getElementById("search-email-input");
const searchStatusEl = document.getElementById("search-status");

const mobileBackBtn = document.getElementById("mobile-back-btn");
const activeChatEmailEl = document.getElementById("active-chat-email");
const activeChatHintEl = document.getElementById("active-chat-hint");
const jumpUnreadBtn = document.getElementById("jump-unread-btn");
const messagesEl = document.getElementById("messages");
const msgForm = document.getElementById("msg-form");
const msgTextInput = document.getElementById("msg-text");
const videoFileInput = document.getElementById("video-file");
const selectedFileNameEl = document.getElementById("selected-file-name");
const sendBtn = document.getElementById("send-btn");

const videoPreviewBox = document.getElementById("video-preview-box");
const videoPreviewPlayer = document.getElementById("video-preview-player");
const videoPreviewTitle = document.getElementById("video-preview-title");
const clearVideoBtn = document.getElementById("clear-video-btn");

const replyPreviewBox = document.getElementById("reply-preview-box");
const replyPreviewAuthor = document.getElementById("reply-preview-author");
const replyPreviewText = document.getElementById("reply-preview-text");
const cancelReplyBtn = document.getElementById("cancel-reply-btn");

const forwardModal = document.getElementById("forward-modal");
const closeForwardModalBtn = document.getElementById("close-forward-modal-btn");
const forwardSourcePreview = document.getElementById("forward-source-preview");
const forwardContactsList = document.getElementById("forward-contacts-list");

const uploadProgressBox = document.getElementById("upload-progress-box");
const uploadStatusText = document.getElementById("upload-status-text");
const uploadPercentText = document.getElementById("upload-percent-text");
const uploadProgressBar = document.getElementById("upload-progress-bar");
const cancelUploadBtn = document.getElementById("cancel-upload-btn");

let currentUser = null;
let currentDisplayName = "";
let selectedPeer = null;
let activeReplyTo = null;
let pendingForwardMessage = null;
let unsubscribeUsers = null;
let unsubscribeUserChats = null;
let unsubscribeMessages = null;
let activeUploadTask = null;
let previewObjectUrl = null;
let userChatsInitialized = false;
let unreadOnlyFilter = false;
let heartbeatTimer = null;
let presenceRefreshTimer = null;
let typingIdleTimer = null;
let isCurrentlyTyping = false;
let firstUnreadMessageId = null;
let unreadIncomingCount = 0;
let highlightTimeout = null;

const usersDirectory = new Map();
const contactsState = new Map();
const peerTypingListeners = new Map();
const typingPeers = new Set();
const verifiedChatDocs = new Set();

function buildPrivateChatId(uid1, uid2) {
  return [uid1, uid2].sort().join("_");
}

function getFallbackName(email) {
  if (!email) return "Пользователь";
  return email.split("@")[0] || email;
}

function getEffectiveName(displayName, email) {
  const clean = (displayName || "").trim();
  return clean || getFallbackName(email);
}

function formatNameWithEmail(displayName, email) {
  const name = getEffectiveName(displayName, email);
  return email ? `${name} (${email})` : name;
}

function timestampToMs(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts === "number") return ts;
  return 0;
}

function formatMessageTime(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== "function") return "";
  const date = timestamp.toDate();
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatLastSeenStatus(lastSeenMs) {
  if (!lastSeenMs) {
    return { text: "статус неизвестен", isOnline: false };
  }

  const diffMs = Math.max(0, Date.now() - lastSeenMs);
  if (diffMs <= ONLINE_THRESHOLD_MS) {
    return { text: "в сети", isOnline: true };
  }

  const date = new Date(lastSeenMs);
  const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return { text: `был(а) в сети в ${timeStr}`, isOnline: false };
  }

  const dayStr = date.toLocaleDateString([], { day: "2-digit", month: "2-digit" });
  return { text: `был(а) в сети ${dayStr} в ${timeStr}`, isOnline: false };
}

// Гарантирует существование документа /chats/{chatId} с массивом members до записи в messages/typing/userChats
async function ensurePrivateChatDocument(chatId, uidA, uidB) {
  if (!currentUser || !uidA || !uidB || uidA === uidB) {
    throw new Error("Некорректные участники чата");
  }
  if (verifiedChatDocs.has(chatId)) {
    return chatId;
  }

  const chatRef = doc(db, "chats", chatId);
  const snap = await getDoc(chatRef);
  const members = [uidA, uidB];

  if (!snap.exists()) {
    await setDoc(chatRef, {
      members,
      type: "direct",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } else {
    const existingMembers = Array.isArray(snap.data()?.members) ? snap.data().members : [];
    if (!existingMembers.includes(uidA) || !existingMembers.includes(uidB)) {
      const mergedMembers = Array.from(new Set([...existingMembers, uidA, uidB]));
      await updateDoc(chatRef, {
        members: mergedMembers,
        updatedAt: serverTimestamp()
      });
    }
  }

  verifiedChatDocs.add(chatId);
  return chatId;
}

// --- Переход к первому непрочитанному сообщению ---
function updateJumpUnreadButton() {
  if (!jumpUnreadBtn) return;
  if (!firstUnreadMessageId || unreadIncomingCount <= 0) {
    jumpUnreadBtn.classList.add("hidden");
    jumpUnreadBtn.textContent = "↓ Непрочитанные";
    return;
  }
  jumpUnreadBtn.textContent = `↓ Непрочитанные (${unreadIncomingCount})`;
  jumpUnreadBtn.classList.remove("hidden");
}

function clearJumpUnreadState() {
  firstUnreadMessageId = null;
  unreadIncomingCount = 0;
  if (highlightTimeout) {
    clearTimeout(highlightTimeout);
    highlightTimeout = null;
  }
  updateJumpUnreadButton();
}

function inspectUnreadIncomingMessages(snapshot) {
  if (!currentUser || !snapshot) {
    return { firstId: null, count: 0 };
  }
  let firstId = null;
  let count = 0;

  snapshot.forEach((docSnap) => {
    const msg = docSnap.data();
    if (msg.senderId !== currentUser.uid && msg.read !== true) {
      if (!firstId) {
        firstId = docSnap.id;
      }
      count += 1;
    }
  });

  return { firstId, count };
}

function scrollToMessageById(messageId) {
  if (!messageId || !messagesEl) return false;
  const targetEl = messagesEl.querySelector(`.msg[data-msg-id="${CSS.escape(messageId)}"]`);
  if (!targetEl) return false;

  targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
  targetEl.classList.add("unread-target");

  if (highlightTimeout) {
    clearTimeout(highlightTimeout);
  }
  highlightTimeout = setTimeout(() => {
    targetEl.classList.remove("unread-target");
  }, 1800);

  return true;
}

if (jumpUnreadBtn) {
  jumpUnreadBtn.addEventListener("click", () => {
    const targetId = firstUnreadMessageId;
    clearJumpUnreadState();
    if (!targetId) return;

    const scrolled = scrollToMessageById(targetId);
    if (!scrolled && messagesEl) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  });
}

// --- Индикатор «печатает...» ---
function clearTypingIdleTimer() {
  if (typingIdleTimer) {
    clearTimeout(typingIdleTimer);
    typingIdleTimer = null;
  }
}

function clearPeerTypingTimer(peerUid) {
  const entry = peerTypingListeners.get(peerUid);
  if (entry?.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

function removePeerTypingListener(peerUid) {
  const entry = peerTypingListeners.get(peerUid);
  if (!entry) return;
  if (entry.timer) clearTimeout(entry.timer);
  if (typeof entry.unsub === "function") entry.unsub();
  peerTypingListeners.delete(peerUid);
  typingPeers.delete(peerUid);
}

function clearAllPeerTypingListeners() {
  Array.from(peerTypingListeners.keys()).forEach((uid) => removePeerTypingListener(uid));
  typingPeers.clear();
}

function applyPeerTypingState(peerUid, activeNow, ageMs = 0) {
  clearPeerTypingTimer(peerUid);

  if (activeNow) {
    typingPeers.add(peerUid);
    const remainingMs = Math.max(200, TYPING_STALE_MS - ageMs + 100);
    const listenerEntry = peerTypingListeners.get(peerUid);
    if (listenerEntry) {
      listenerEntry.timer = setTimeout(() => {
        typingPeers.delete(peerUid);
        renderContactsList();
        if (selectedPeer?.uid === peerUid) {
          renderActiveChatHeader();
        }
      }, remainingMs);
    }
  } else {
    typingPeers.delete(peerUid);
  }

  renderContactsList();
  if (selectedPeer?.uid === peerUid) {
    renderActiveChatHeader();
  }
}

function attachPeerTypingListener(peerUid) {
  if (!currentUser || !peerUid || peerUid === currentUser.uid) return;
  if (peerTypingListeners.has(peerUid)) return;

  const chatId = buildPrivateChatId(currentUser.uid, peerUid);
  const peerTypingRef = doc(db, "chats", chatId, "typing", peerUid);

  const listenerEntry = { unsub: null, timer: null };
  listenerEntry.unsub = onSnapshot(
    peerTypingRef,
    (snap) => {
      if (!snap.exists()) {
        applyPeerTypingState(peerUid, false);
        return;
      }
      const data = snap.data();
      const updatedMs = timestampToMs(data.updatedAt);
      const ageMs = updatedMs > 0 ? Math.max(0, Date.now() - updatedMs) : 0;
      const activeNow = data.isTyping === true && ageMs <= TYPING_STALE_MS;
      applyPeerTypingState(peerUid, activeNow, ageMs);
    },
    (err) => {
      if (err?.code !== "permission-denied") {
        console.warn("Ошибка подписки на typing:", err);
      }
    }
  );

  peerTypingListeners.set(peerUid, listenerEntry);
}

function syncPeerTypingListeners() {
  if (!currentUser) {
    clearAllPeerTypingListeners();
    return;
  }

  const targetUids = new Set();
  contactsState.forEach((_, uid) => {
    if (uid !== currentUser.uid) targetUids.add(uid);
  });
  if (selectedPeer?.uid && selectedPeer.uid !== currentUser.uid) {
    targetUids.add(selectedPeer.uid);
  }

  Array.from(peerTypingListeners.keys()).forEach((uid) => {
    if (!targetUids.has(uid)) removePeerTypingListener(uid);
  });

  targetUids.forEach((uid) => attachPeerTypingListener(uid));
}

async function setTypingState(isTyping, targetChatId = null, targetUserId = null, peerUidOverride = null) {
  const uid = targetUserId || currentUser?.uid;
  const peerUid = peerUidOverride || selectedPeer?.uid || null;
  const chatId = targetChatId || (uid && peerUid ? buildPrivateChatId(uid, peerUid) : null);

  if (!isTyping) {
    clearTypingIdleTimer();
  }

  if (!uid || !chatId) {
    isCurrentlyTyping = false;
    return;
  }

  if (!isTyping && !isCurrentlyTyping) {
    return;
  }

  isCurrentlyTyping = Boolean(isTyping);

  try {
    if (isTyping && peerUid) {
      await ensurePrivateChatDocument(chatId, uid, peerUid);
    }

    if (isTyping) {
      await setDoc(
        doc(db, "chats", chatId, "typing", uid),
        {
          uid,
          isTyping: true,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    } else {
      await deleteDoc(doc(db, "chats", chatId, "typing", uid));
    }
  } catch (err) {
    if (err?.code !== "permission-denied") {
      console.warn("Не удалось обновить статус набора текста:", err);
    }
  }
}

function scheduleTypingStop() {
  clearTypingIdleTimer();
  typingIdleTimer = setTimeout(() => {
    setTypingState(false);
  }, TYPING_IDLE_MS);
}

async function touchLastSeen() {
  if (!currentUser) return;
  try {
    await setDoc(
      doc(db, "users", currentUser.uid),
      {
        uid: currentUser.uid,
        email: (currentUser.email || "").toLowerCase(),
        displayName: currentDisplayName || getFallbackName(currentUser.email),
        lastSeen: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Не удалось обновить lastSeen:", err);
  }
}

function startPresenceTimers() {
  stopPresenceTimers();
  touchLastSeen();

  heartbeatTimer = setInterval(() => {
    if (document.visibilityState === "visible") {
      touchLastSeen();
    }
  }, PRESENCE_HEARTBEAT_MS);

  presenceRefreshTimer = setInterval(() => {
    if (selectedPeer) {
      renderActiveChatHeader();
    }
  }, PRESENCE_HEARTBEAT_MS);
}

function stopPresenceTimers() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  if (presenceRefreshTimer) {
    clearInterval(presenceRefreshTimer);
    presenceRefreshTimer = null;
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && currentUser) {
    touchLastSeen();
    if (selectedPeer) {
      renderActiveChatHeader();
    }
  } else if (document.visibilityState !== "visible" && isCurrentlyTyping) {
    setTypingState(false);
  }
});

function renderMyProfileHeader() {
  if (!currentUser) return;
  meEmailEl.textContent = formatNameWithEmail(currentDisplayName, currentUser.email);
}

function renderActiveChatHeader() {
  if (!selectedPeer) {
    activeChatEmailEl.textContent = "Выберите собеседника";
    activeChatHintEl.className = "muted";
    activeChatHintEl.textContent = "Выберите диалог слева или найдите пользователя по e-mail";
    return;
  }
  const dirEntry = usersDirectory.get(selectedPeer.uid);
  const chatEntry = contactsState.get(selectedPeer.uid);
  const name = chatEntry?.displayName ?? dirEntry?.displayName ?? selectedPeer.displayName;
  const email = chatEntry?.email ?? dirEntry?.email ?? selectedPeer.email;

  activeChatEmailEl.textContent = getEffectiveName(name, email);

  if (typingPeers.has(selectedPeer.uid)) {
    activeChatHintEl.className = "presence-typing";
    activeChatHintEl.textContent = "печатает...";
    return;
  }

  const statusInfo = formatLastSeenStatus(dirEntry?.lastSeenMs || 0);
  activeChatHintEl.className = statusInfo.isOnline ? "presence-online" : "muted";
  activeChatHintEl.textContent = email ? `${statusInfo.text} • ${email}` : statusInfo.text;
}

function buildMessagePreview(text, videoUrl, isMine) {
  const prefix = isMine ? "Вы: " : "";
  if (text && videoUrl) return `${prefix}🎬 ${text}`;
  if (videoUrl) return `${prefix}🎬 Видео`;
  return `${prefix}${text || ""}`;
}

async function syncUserChatsAfterSend({
  chatId,
  senderId,
  senderEmail,
  senderDisplayName,
  recipientId,
  recipientEmail,
  recipientDisplayName,
  messageId,
  text,
  videoUrl
}) {
  await ensurePrivateChatDocument(chatId, senderId, recipientId);

  const senderChatRef = doc(db, "userChats", senderId, "chats", chatId);
  const recipientChatRef = doc(db, "userChats", recipientId, "chats", chatId);

  const senderPreview = buildMessagePreview(text, videoUrl, true);
  const recipientPreview = buildMessagePreview(text, videoUrl, false);

  await Promise.all([
    setDoc(
      senderChatRef,
      {
        chatId,
        peerUid: recipientId,
        peerEmail: recipientEmail || "",
        peerDisplayName: recipientDisplayName || "",
        lastMessageId: messageId,
        lastSenderId: senderId,
        lastMessage: senderPreview,
        lastMessagePreview: senderPreview,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        unreadCount: 0
      },
      { merge: true }
    ),
    setDoc(
      recipientChatRef,
      {
        chatId,
        peerUid: senderId,
        peerEmail: senderEmail || "",
        peerDisplayName: senderDisplayName || "",
        lastMessageId: messageId,
        lastSenderId: senderId,
        lastMessage: recipientPreview,
        lastMessagePreview: recipientPreview,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        unreadCount: increment(1)
      },
      { merge: true }
    )
  ]);
}

async function resetPeerUnreadCount(peerUid) {
  if (!currentUser || !peerUid) return;
  const entry = contactsState.get(peerUid);
  if (!entry || entry.unreadCount === 0) return;

  const chatId = entry.chatId || buildPrivateChatId(currentUser.uid, peerUid);

  try {
    await setDoc(
      doc(db, "userChats", currentUser.uid, "chats", chatId),
      {
        unreadCount: 0,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Не удалось сбросить счётчик непрочитанных:", err);
  }
}

async function deletePeerConversation(peer, buttonEl) {
  if (!currentUser || !peer?.uid) return;
  const label = formatNameWithEmail(peer.displayName, peer.email);
  if (!confirm(`Удалить диалог с ${label} из списка? История сообщений сохранится.`)) {
    return;
  }

  if (buttonEl) buttonEl.disabled = true;
  const chatId = peer.chatId || buildPrivateChatId(currentUser.uid, peer.uid);

  try {
    await deleteDoc(doc(db, "userChats", currentUser.uid, "chats", chatId));
    contactsState.delete(peer.uid);

    if (selectedPeer?.uid === peer.uid) {
      closePrivateChat();
    } else {
      syncPeerTypingListeners();
      renderContactsList();
    }
  } catch (err) {
    alert(`Не удалось удалить диалог: ${err.message || err}`);
    if (buttonEl) buttonEl.disabled = false;
  }
}

// --- Пересылка сообщения ---
function closeForwardModal() {
  pendingForwardMessage = null;
  if (forwardModal) forwardModal.classList.add("hidden");
  if (forwardContactsList) forwardContactsList.innerHTML = "";
}

async function forwardMessageToPeer(targetPeer, rowBtn) {
  if (!currentUser || !pendingForwardMessage || !targetPeer?.uid) return;
  if (rowBtn) rowBtn.disabled = true;

  try {
    const source = pendingForwardMessage;
    const chatId = buildPrivateChatId(currentUser.uid, targetPeer.uid);
    await ensurePrivateChatDocument(chatId, currentUser.uid, targetPeer.uid);

    const originalSenderName =
      source.forwardedFrom?.senderDisplayName ||
      source.senderDisplayName ||
      getFallbackName(source.senderEmail || "");
    const originalSenderEmail = source.forwardedFrom?.senderEmail || source.senderEmail || "";

    const createdDoc = await addDoc(collection(db, "chats", chatId, "messages"), {
      senderId: currentUser.uid,
      senderEmail: currentUser.email,
      senderDisplayName: currentDisplayName,
      recipientId: targetPeer.uid,
      recipientEmail: targetPeer.email,
      text: source.text || "",
      videoUrl: source.videoUrl || null,
      videoStoragePath: source.videoStoragePath || null,
      replyTo: null,
      forwardedFrom: {
        senderEmail: originalSenderEmail,
        senderDisplayName: originalSenderName.slice(0, MAX_DISPLAY_NAME_LENGTH)
      },
      read: false,
      readAt: null,
      edited: false,
      editedAt: null,
      createdAt: serverTimestamp()
    });

    await syncUserChatsAfterSend({
      chatId,
      senderId: currentUser.uid,
      senderEmail: currentUser.email,
      senderDisplayName: currentDisplayName,
      recipientId: targetPeer.uid,
      recipientEmail: targetPeer.email,
      recipientDisplayName: targetPeer.displayName || "",
      messageId: createdDoc.id,
      text: source.text || "",
      videoUrl: source.videoUrl || null
    });

    closeForwardModal();

    if (selectedPeer?.uid !== targetPeer.uid) {
      openPrivateChat({
        uid: targetPeer.uid,
        email: targetPeer.email,
        displayName: targetPeer.displayName || ""
      });
    }
  } catch (err) {
    alert(`Не удалось переслать сообщение: ${err.message || err}`);
    if (rowBtn) rowBtn.disabled = false;
  }
}

function openForwardModal(msgData) {
  if (!currentUser || !forwardModal || !forwardContactsList) return;

  pendingForwardMessage = msgData;
  const snippet = buildQuoteSnippet(msgData);
  if (forwardSourcePreview) {
    forwardSourcePreview.textContent = `Содержимое: ${snippet}`;
  }

  forwardContactsList.innerHTML = "";
  const peers = buildMergedContactsList().sort((a, b) => {
    const nameA = getEffectiveName(a.displayName, a.email);
    const nameB = getEffectiveName(b.displayName, b.email);
    return nameA.localeCompare(nameB, "ru");
  });

  if (peers.length === 0) {
    forwardContactsList.innerHTML = `<div class="muted" style="padding: 12px 14px;">Нет открытых диалогов для пересылки</div>`;
  } else {
    peers.forEach((peer) => {
      const rowBtn = document.createElement("button");
      rowBtn.type = "button";
      rowBtn.className = "forward-contact-row";
      rowBtn.textContent = formatNameWithEmail(peer.displayName, peer.email);
      rowBtn.addEventListener("click", () => forwardMessageToPeer(peer, rowBtn));
      forwardContactsList.appendChild(rowBtn);
    });
  }

  forwardModal.classList.remove("hidden");
}

if (closeForwardModalBtn) {
  closeForwardModalBtn.addEventListener("click", closeForwardModal);
}
if (forwardModal) {
  forwardModal.addEventListener("click", (e) => {
    if (e.target === forwardModal) closeForwardModal();
  });
}

// --- Ответ на сообщение ---
function buildQuoteSnippet(msgData) {
  const raw = (msgData.text || "").trim();
  if (raw) return raw.slice(0, MAX_QUOTE_TEXT_LENGTH);
  if (msgData.videoUrl) return "🎬 Видео";
  return "Сообщение";
}

function clearReplyTarget() {
  activeReplyTo = null;
  if (replyPreviewAuthor) replyPreviewAuthor.textContent = "";
  if (replyPreviewText) replyPreviewText.textContent = "";
  if (replyPreviewBox) replyPreviewBox.classList.add("hidden");
}

function setReplyTarget(messageId, msgData) {
  const authorLabel = formatNameWithEmail(msgData.senderDisplayName || "", msgData.senderEmail || "");
  const quoteText = buildQuoteSnippet(msgData);

  activeReplyTo = {
    id: messageId,
    senderEmail: authorLabel,
    text: quoteText
  };

  if (replyPreviewAuthor) replyPreviewAuthor.textContent = `Ответ: ${authorLabel}`;
  if (replyPreviewText) replyPreviewText.textContent = quoteText;
  if (replyPreviewBox) replyPreviewBox.classList.remove("hidden");
  if (msgTextInput && !msgTextInput.disabled) msgTextInput.focus();
}

if (cancelReplyBtn) {
  cancelReplyBtn.addEventListener("click", clearReplyTarget);
}

// --- Предпросмотр видео ---
function clearSelectedVideo() {
  videoFileInput.value = "";
  selectedFileNameEl.textContent = "";

  if (videoPreviewPlayer) {
    videoPreviewPlayer.pause();
    videoPreviewPlayer.removeAttribute("src");
    videoPreviewPlayer.load();
  }

  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
  }

  if (videoPreviewTitle) videoPreviewTitle.textContent = "";
  if (videoPreviewBox) videoPreviewBox.classList.add("hidden");
}

function showVideoPreview(file) {
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = null;
  }

  selectedFileNameEl.textContent = file.name;

  if (videoPreviewBox && videoPreviewPlayer && videoPreviewTitle) {
    previewObjectUrl = URL.createObjectURL(file);
    videoPreviewPlayer.src = previewObjectUrl;
    videoPreviewTitle.textContent = file.name;
    videoPreviewBox.classList.remove("hidden");
  }
}

if (clearVideoBtn) {
  clearVideoBtn.addEventListener("click", clearSelectedVideo);
}

// --- Telegram WebApp SDK ---
const tg = window.Telegram?.WebApp || null;

function applyTelegramTheme() {
  if (!tg) return;
  const isLight = tg.colorScheme === "light";
  const tp = tg.themeParams || {};
  const root = document.documentElement.style;

  const bgColor = tp.bg_color || (isLight ? "#ffffff" : "#0b141a");
  const secondaryBg = tp.secondary_bg_color || (isLight ? "#f0f2f5" : "#202c33");
  const textColor = tp.text_color || (isLight ? "#111b21" : "#e9edef");
  const hintColor = tp.hint_color || (isLight ? "#667781" : "#8696a0");
  const buttonColor = tp.button_color || "#00a884";
  const buttonTextColor = tp.button_text_color || (isLight ? "#ffffff" : "#111b21");

  root.setProperty("--bg-color", bgColor);
  root.setProperty("--secondary-bg-color", secondaryBg);
  root.setProperty("--sidebar-bg-color", isLight ? "#f7f8fa" : "#111b21");
  root.setProperty("--surface-hover", isLight ? "#e4e6eb" : "#2a3942");
  root.setProperty("--border-color", isLight ? "#d9dde2" : "#222e35");
  root.setProperty("--text-color", textColor);
  root.setProperty("--hint-color", hintColor);
  root.setProperty("--button-color", buttonColor);
  root.setProperty("--button-text-color", buttonTextColor);
  root.setProperty("--mine-msg-bg", isLight ? "#d9fdd3" : "#005c4b");

  document.body.dataset.tgTheme = tg.colorScheme || "dark";

  try {
    if (typeof tg.setHeaderColor === "function") tg.setHeaderColor(secondaryBg);
    if (typeof tg.setBackgroundColor === "function") tg.setBackgroundColor(bgColor);
  } catch (_) {}
}

function requestExpandMiniApp() {
  if (!tg) return;
  try {
    if (typeof tg.expand === "function") tg.expand();
    if (typeof tg.requestFullscreen === "function") tg.requestFullscreen();
  } catch (_) {}
}

function syncMobileViewAndBackButton() {
  const isChatOpen = Boolean(currentUser && selectedPeer);
  chatScreen.classList.toggle("mobile-view-chat", isChatOpen);
  chatScreen.classList.toggle("mobile-view-contacts", !isChatOpen);

  if (mobileBackBtn) {
    mobileBackBtn.classList.toggle("hidden", !isChatOpen);
  }

  if (tg?.BackButton) {
    try {
      if (isChatOpen) tg.BackButton.show();
      else tg.BackButton.hide();
    } catch (_) {}
  }
}

function closePrivateChat() {
  const prevChatId =
    currentUser && selectedPeer ? buildPrivateChatId(currentUser.uid, selectedPeer.uid) : null;
  const prevUid = currentUser?.uid || null;
  const prevPeerUid = selectedPeer?.uid || null;

  if (prevChatId && prevUid && isCurrentlyTyping) {
    setTypingState(false, prevChatId, prevUid, prevPeerUid);
  } else {
    clearTypingIdleTimer();
    isCurrentlyTyping = false;
  }

  clearJumpUnreadState();

  if (unsubscribeMessages) {
    unsubscribeMessages();
    unsubscribeMessages = null;
  }

  clearSelectedVideo();
  clearReplyTarget();
  selectedPeer = null;
  setComposerEnabled(false);
  syncPeerTypingListeners();
  renderActiveChatHeader();
  messagesEl.innerHTML = `<div class="empty-state">Выберите диалог слева или найдите пользователя по e-mail, чтобы начать переписку.</div>`;

  renderContactsList();
  syncMobileViewAndBackButton();
}

function initTelegramWebApp() {
  if (!tg) return;
  tg.ready();
  applyTelegramTheme();
  requestExpandMiniApp();
  syncMobileViewAndBackButton();

  if (fullscreenBtn) {
    fullscreenBtn.classList.remove("hidden");
    fullscreenBtn.addEventListener("click", requestExpandMiniApp);
  }

  if (tg.BackButton && typeof tg.BackButton.onClick === "function") {
    tg.BackButton.onClick(() => {
      if (selectedPeer) closePrivateChat();
    });
  }

  if (typeof tg.onEvent === "function") {
    tg.onEvent("themeChanged", applyTelegramTheme);
  }
}

if (mobileBackBtn) {
  mobileBackBtn.addEventListener("click", closePrivateChat);
}

window.addEventListener("resize", syncMobileViewAndBackButton);
initTelegramWebApp();

function formatMessageTimeFromTimestamp(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== "function") return "";
  const date = timestamp.toDate();
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

// --- Редактирование имени ---
if (editNameBtn && profileNameForm && displayNameInput) {
  editNameBtn.addEventListener("click", () => {
    if (!currentUser) return;
    profileNameForm.classList.toggle("hidden");
    if (!profileNameForm.classList.contains("hidden")) {
      displayNameInput.value = currentDisplayName;
      displayNameInput.focus();
    }
  });

  profileNameForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;

    const cleanName = displayNameInput.value.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
    const submitBtn = profileNameForm.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    try {
      await setDoc(
        doc(db, "users", currentUser.uid),
        {
          uid: currentUser.uid,
          email: (currentUser.email || "").toLowerCase(),
          displayName: cleanName,
          lastSeen: serverTimestamp(),
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
      currentDisplayName = cleanName;
      renderMyProfileHeader();
      profileNameForm.classList.add("hidden");
    } catch (err) {
      alert(`Не удалось сохранить имя: ${err.message || err}`);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

// --- Уведомления ---
function updateNotifyButtonState() {
  if (!("Notification" in window)) {
    notifyBtn.textContent = "Уведомления недоступны";
    notifyBtn.disabled = true;
    return;
  }

  notifyBtn.disabled = false;
  if (Notification.permission === "granted") {
    notifyBtn.textContent = "Уведомления вкл.";
    notifyBtn.classList.add("notify-active");
    notifyBtn.classList.remove("secondary");
  } else if (Notification.permission === "denied") {
    notifyBtn.textContent = "Уведомления заблок.";
    notifyBtn.classList.remove("notify-active");
    notifyBtn.classList.add("secondary");
  } else {
    notifyBtn.textContent = "Уведомления";
    notifyBtn.classList.remove("notify-active");
    notifyBtn.classList.add("secondary");
  }
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") {
    try {
      await Notification.requestPermission();
    } catch (err) {
      console.warn("Не удалось запросить разрешение на уведомления:", err);
    }
  }
  updateNotifyButtonState();
}

notifyBtn.addEventListener("click", async () => {
  if (!("Notification" in window)) return;
  if (Notification.permission === "denied") {
    alert("Уведомления заблокированы в настройках браузера. Разрешите их для этого сайта.");
    return;
  }
  await requestNotificationPermission();
});

function playNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(740, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.19);
  } catch (_) {}
}

function triggerIncomingPeerNotification(peerEntry) {
  if (!peerEntry || peerEntry.lastSenderId === currentUser?.uid) return;

  const isChatCurrentlyOpenWithSender =
    selectedPeer?.uid === peerEntry.uid &&
    document.visibilityState === "visible" &&
    document.hasFocus();

  if (isChatCurrentlyOpenWithSender) {
    resetPeerUnreadCount(peerEntry.uid);
    return;
  }

  playNotificationSound();

  if ("Notification" in window && Notification.permission === "granted") {
    const peerLabel = formatNameWithEmail(peerEntry.displayName, peerEntry.email);
    const notif = new Notification(`Chatgram — ${peerLabel}`, {
      body: peerEntry.lastMessagePreview || "Новое сообщение",
      tag: `chatgram-${peerEntry.uid}`
    });

    notif.onclick = () => {
      window.focus();
      openPrivateChat({
        uid: peerEntry.uid,
        email: peerEntry.email || "",
        displayName: peerEntry.displayName || ""
      });
      notif.close();
    };
  }
}

// --- Прогресс загрузки видео ---
function showUploadProgress(fileName) {
  uploadProgressBox.classList.remove("hidden");
  uploadStatusText.textContent = `Загрузка: ${fileName}`;
  uploadPercentText.textContent = "0%";
  uploadProgressBar.style.width = "0%";
}

function updateUploadProgress(percent) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  uploadPercentText.textContent = `${clamped}%`;
  uploadProgressBar.style.width = `${clamped}%`;
}

function hideUploadProgress() {
  uploadProgressBox.classList.add("hidden");
  uploadProgressBar.style.width = "0%";
  uploadPercentText.textContent = "0%";
  activeUploadTask = null;
}

cancelUploadBtn.addEventListener("click", () => {
  if (activeUploadTask) activeUploadTask.cancel();
});

// --- Авторизация ---
function clearAuthMessages() {
  authError.textContent = "";
  authStatus.textContent = "";
}

document.getElementById("register-btn").addEventListener("click", async () => {
  clearAuthMessages();
  const email = emailInput.value.trim().toLowerCase();
  const password = passwordInput.value;

  if (!email || !password) {
    authError.textContent = "Введите e-mail и пароль (минимум 6 символов).";
    return;
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await saveUserProfile(cred.user);
  } catch (err) {
    authError.textContent = err.message;
  }
});

document.getElementById("login-btn").addEventListener("click", async () => {
  clearAuthMessages();
  const email = emailInput.value.trim().toLowerCase();
  const password = passwordInput.value;

  if (!email || !password) {
    authError.textContent = "Введите e-mail и пароль.";
    return;
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    await saveUserProfile(cred.user);
  } catch (err) {
    authError.textContent = err.message;
  }
});

resetPasswordBtn.addEventListener("click", async () => {
  clearAuthMessages();
  const email = emailInput.value.trim().toLowerCase();

  if (!email) {
    authError.textContent = "Введите e-mail, чтобы отправить ссылку для сброса пароля.";
    return;
  }

  resetPasswordBtn.disabled = true;
  try {
    await sendPasswordResetEmail(auth, email);
    authStatus.textContent = `Письмо для сброса пароля отправлено на ${email}. Проверьте входящие и папку «Спам».`;
  } catch (err) {
    authError.textContent = err.message;
  } finally {
    resetPasswordBtn.disabled = false;
  }
});

document.getElementById("logout-btn").addEventListener("click", () => signOut(auth));

async function saveUserProfile(user) {
  const userRef = doc(db, "users", user.uid);
  const existingSnap = await getDoc(userRef);
  const existingData = existingSnap.exists() ? existingSnap.data() : {};
  const resolvedName =
    typeof existingData.displayName === "string" && existingData.displayName.trim()
      ? existingData.displayName.trim().slice(0, MAX_DISPLAY_NAME_LENGTH)
      : getFallbackName(user.email);

  currentDisplayName = resolvedName;

  await setDoc(
    userRef,
    {
      uid: user.uid,
      email: (user.email || "").toLowerCase(),
      displayName: resolvedName,
      lastSeen: serverTimestamp(),
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

function updateUnreadFilterButton() {
  if (!unreadFilterBtn) return;
  unreadFilterBtn.classList.toggle("active", unreadOnlyFilter);
  unreadFilterBtn.setAttribute("aria-pressed", String(unreadOnlyFilter));
}

function clearContactSubscriptions() {
  if (unsubscribeUsers) {
    unsubscribeUsers();
    unsubscribeUsers = null;
  }
  if (unsubscribeUserChats) {
    unsubscribeUserChats();
    unsubscribeUserChats = null;
  }
  clearAllPeerTypingListeners();
  usersDirectory.clear();
  contactsState.clear();
  verifiedChatDocs.clear();
  userChatsInitialized = false;
}

onAuthStateChanged(auth, async (user) => {
  updateNotifyButtonState();
  updateUnreadFilterButton();

  if (user) {
    currentUser = user;
    await saveUserProfile(user);

    authScreen.classList.add("hidden");
    chatScreen.classList.remove("hidden");
    renderMyProfileHeader();

    requestExpandMiniApp();
    syncMobileViewAndBackButton();
    startPresenceTimers();
    await requestNotificationPermission();
    subscribeToContacts();
  } else {
    stopPresenceTimers();
    clearTypingIdleTimer();
    isCurrentlyTyping = false;
    clearAllPeerTypingListeners();
    clearJumpUnreadState();

    if (activeUploadTask) activeUploadTask.cancel();
    hideUploadProgress();
    clearSelectedVideo();
    clearReplyTarget();
    closeForwardModal();
    clearContactSubscriptions();
    unreadOnlyFilter = false;
    updateUnreadFilterButton();
    if (contactFilterInput) contactFilterInput.value = "";

    currentUser = null;
    currentDisplayName = "";
    selectedPeer = null;

    if (profileNameForm) profileNameForm.classList.add("hidden");

    if (unsubscribeMessages) {
      unsubscribeMessages();
      unsubscribeMessages = null;
    }

    chatScreen.classList.add("hidden");
    authScreen.classList.remove("hidden");
    setComposerEnabled(false);
    renderActiveChatHeader();
    messagesEl.innerHTML = `<div class="empty-state">Выберите диалог слева или найдите пользователя по e-mail, чтобы начать переписку.</div>`;
    syncMobileViewAndBackButton();
  }
});

// --- Фильтр контактов ---
if (contactFilterInput) {
  contactFilterInput.addEventListener("input", renderContactsList);
}

if (unreadFilterBtn) {
  unreadFilterBtn.addEventListener("click", () => {
    unreadOnlyFilter = !unreadOnlyFilter;
    updateUnreadFilterButton();
    if (currentUser) subscribeToUserChats();
  });
}

function buildMergedContactsList() {
  const result = [];
  contactsState.forEach((c, uid) => {
    if (uid === currentUser?.uid) return;
    const dir = usersDirectory.get(uid);

    result.push({
      uid,
      chatId: c.chatId,
      email: dir?.email || c.email || "",
      displayName: dir?.displayName || c.displayName || "",
      lastSeenMs: dir?.lastSeenMs || 0,
      hasSavedPeerDoc: true,
      unreadCount: c.unreadCount,
      lastMessageMs: c.lastMessageMs,
      lastMessagePreview: c.lastMessagePreview,
      lastMessageTimeStr: c.lastMessageTimeStr,
      lastMessageId: c.lastMessageId,
      lastSenderId: c.lastSenderId
    });
  });
  return result;
}

function renderContactsList() {
  const filterQuery = (contactFilterInput?.value || "").trim().toLowerCase();
  const allPeers = buildMergedContactsList();

  const peers = filterQuery
    ? allPeers.filter((peer) => {
        const displayName = (peer.displayName || "").toLowerCase();
        const effectiveName = getEffectiveName(peer.displayName, peer.email).toLowerCase();
        const email = (peer.email || "").toLowerCase();
        return (
          displayName.includes(filterQuery) ||
          effectiveName.includes(filterQuery) ||
          email.includes(filterQuery)
        );
      })
    : allPeers;

  if (peers.length === 0) {
    let emptyMsg = "Список диалогов пуст. Найдите пользователя по e-mail ниже.";
    if (filterQuery) emptyMsg = "Совпадений среди диалогов не найдено";
    else if (unreadOnlyFilter) emptyMsg = "Нет диалогов с непрочитанными сообщениями";
    contactsListEl.innerHTML = `<div class="muted" style="padding: 12px 16px;">${emptyMsg}</div>`;
    return;
  }

  contactsListEl.innerHTML = "";

  peers.forEach((peer) => {
    const effectiveName = getEffectiveName(peer.displayName, peer.email);
    const isPeerTypingNow = typingPeers.has(peer.uid);
    const item = document.createElement("div");
    item.className = `contact-item ${selectedPeer?.uid === peer.uid ? "active" : ""}`;
    item.dataset.uid = peer.uid;

    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = (effectiveName || "?")[0];

    const info = document.createElement("div");
    info.className = "contact-info";

    const topRow = document.createElement("div");
    topRow.className = "contact-top-row";

    const label = document.createElement("div");
    label.className = "contact-email";
    label.textContent = effectiveName;
    topRow.appendChild(label);

    if (peer.lastMessageTimeStr) {
      const timeEl = document.createElement("span");
      timeEl.className = "contact-time";
      timeEl.textContent = peer.lastMessageTimeStr;
      topRow.appendChild(timeEl);
    }

    if (peer.hasSavedPeerDoc) {
      const delPeerBtn = document.createElement("button");
      delPeerBtn.type = "button";
      delPeerBtn.className = "contact-delete-btn";
      delPeerBtn.textContent = "Удалить";
      delPeerBtn.title = "Удалить диалог из списка (история сохранится)";
      delPeerBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deletePeerConversation(peer, delPeerBtn);
      });
      topRow.appendChild(delPeerBtn);
    }

    const subEmailEl = document.createElement("div");
    subEmailEl.className = "contact-sub-email";
    subEmailEl.textContent = peer.email || "";

    const bottomRow = document.createElement("div");
    bottomRow.className = "contact-bottom-row";

    const previewEl = document.createElement("span");
    previewEl.className = isPeerTypingNow
      ? "contact-preview contact-preview-typing"
      : "contact-preview";
    previewEl.textContent = isPeerTypingNow
      ? "печатает..."
      : peer.lastMessagePreview || "Нет сообщений";

    bottomRow.appendChild(previewEl);

    if (peer.unreadCount > 0) {
      const badge = document.createElement("span");
      badge.className = "unread-badge";
      badge.textContent = peer.unreadCount > 99 ? "99+" : String(peer.unreadCount);
      bottomRow.appendChild(badge);
    }

    info.appendChild(topRow);
    if (peer.email) info.appendChild(subEmailEl);
    info.appendChild(bottomRow);

    item.appendChild(avatar);
    item.appendChild(info);

    item.addEventListener("click", () =>
      openPrivateChat({ uid: peer.uid, email: peer.email, displayName: peer.displayName })
    );
    contactsListEl.appendChild(item);
  });
}

function buildUserChatsQuery(uid) {
  const userChatsRef = collection(db, "userChats", uid, "chats");
  if (unreadOnlyFilter) {
    return query(
      userChatsRef,
      where("unreadCount", ">", 0),
      orderBy("unreadCount", "asc"),
      orderBy("lastMessageAt", "desc")
    );
  }
  return query(userChatsRef, orderBy("lastMessageAt", "desc"));
}

function subscribeToUserChats() {
  if (unsubscribeUserChats) {
    unsubscribeUserChats();
    unsubscribeUserChats = null;
  }
  if (!currentUser) return;

  const q = buildUserChatsQuery(currentUser.uid);
  unsubscribeUserChats = onSnapshot(
    q,
    (snapshot) => {
      const prevMap = new Map(contactsState);
      contactsState.clear();

      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        const chatId = data.chatId || docSnap.id;
        let peerUid = data.peerUid || "";
        if (!peerUid && Array.isArray(data.members)) {
          peerUid = data.members.find((m) => m !== currentUser.uid) || "";
        }
        if (!peerUid && chatId.includes("_")) {
          const parts = chatId.split("_");
          peerUid = parts[0] === currentUser.uid ? parts[1] : parts[0];
        }
        if (!peerUid || peerUid === currentUser.uid) return;

        const ts = data.lastMessageAt;
        const entry = {
          uid: peerUid,
          chatId,
          email: data.peerEmail || "",
          displayName: data.peerDisplayName || "",
          unreadCount: typeof data.unreadCount === "number" ? data.unreadCount : 0,
          lastMessageMs: timestampToMs(ts),
          lastMessagePreview: data.lastMessagePreview || data.lastMessage || "Нет сообщений",
          lastMessageTimeStr: formatMessageTimeFromTimestamp(ts),
          lastMessageId: data.lastMessageId || "",
          lastSenderId: data.lastSenderId || ""
        };

        contactsState.set(peerUid, entry);

        const prev = prevMap.get(peerUid);
        if (
          userChatsInitialized &&
          entry.unreadCount > 0 &&
          entry.lastMessageId &&
          entry.lastMessageId !== prev?.lastMessageId
        ) {
          triggerIncomingPeerNotification(entry);
        }
      });

      userChatsInitialized = true;
      syncPeerTypingListeners();
      renderContactsList();
      if (selectedPeer) renderActiveChatHeader();
    },
    (err) => {
      console.error("Ошибка запроса userChats:", err);
      if (err?.code === "failed-precondition") {
        contactsListEl.innerHTML = `<div class="muted" style="padding: 12px 16px;">Создайте составной индекс Firestore по ссылке в консоли или через firestore.indexes.json.</div>`;
      }
    }
  );
}

function subscribeToContacts() {
  clearContactSubscriptions();
  if (!currentUser) return;

  const usersQ = query(collection(db, "users"), orderBy("email", "asc"));
  unsubscribeUsers = onSnapshot(usersQ, (snapshot) => {
    usersDirectory.clear();

    snapshot.forEach((docSnap) => {
      const u = docSnap.data();
      if (!u.uid) return;

      if (u.uid === currentUser.uid) {
        if (typeof u.displayName === "string") {
          currentDisplayName = u.displayName.trim();
          renderMyProfileHeader();
        }
        return;
      }

      usersDirectory.set(u.uid, {
        uid: u.uid,
        email: u.email || "",
        displayName: u.displayName || "",
        lastSeenMs: timestampToMs(u.lastSeen)
      });
    });

    renderContactsList();
    if (selectedPeer) renderActiveChatHeader();
  });

  subscribeToUserChats();
}

// --- Поиск пользователя ---
findEmailForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  searchStatusEl.textContent = "";
  const targetEmail = searchEmailInput.value.trim().toLowerCase();
  if (!targetEmail || !currentUser) return;

  if (targetEmail === (currentUser.email || "").toLowerCase()) {
    searchStatusEl.textContent = "Это ваш собственный e-mail.";
    return;
  }

  const q = query(collection(db, "users"), where("email", "==", targetEmail));
  const snap = await getDocs(q);

  if (snap.empty) {
    searchStatusEl.textContent = "Пользователь с таким e-mail не найден.";
    return;
  }

  const peerData = snap.docs[0].data();
  searchEmailInput.value = "";
  openPrivateChat({
    uid: peerData.uid,
    email: peerData.email,
    displayName: peerData.displayName || ""
  });
});

async function editOwnMessage(chatId, messageId, msgData, buttonEl) {
  if (!currentUser || msgData.senderId !== currentUser.uid) return;

  const currentText = msgData.text || "";
  const nextRaw = prompt("Редактировать сообщение:", currentText);
  if (nextRaw === null) return;

  const nextText = nextRaw.trim();
  if (!nextText && !msgData.videoUrl) {
    alert("Сообщение не может быть пустым.");
    return;
  }

  if (nextText.length > MAX_TEXT_LENGTH) {
    alert(`Текст сообщения не должен превышать ${MAX_TEXT_LENGTH} символов.`);
    return;
  }

  if (nextText === currentText) return;

  buttonEl.disabled = true;

  try {
    await updateDoc(doc(db, "chats", chatId, "messages", messageId), {
      text: nextText,
      edited: true,
      editedAt: serverTimestamp()
    });
  } catch (err) {
    alert(`Ошибка при редактировании сообщения: ${err.message || err}`);
    buttonEl.disabled = false;
  }
}

async function deleteOwnMessage(chatId, messageId, msgData, buttonEl) {
  if (!currentUser || msgData.senderId !== currentUser.uid) return;
  if (!confirm("Удалить это сообщение?")) return;

  buttonEl.disabled = true;

  try {
    if (msgData.videoStoragePath) {
      try {
        const fileRef = ref(storage, msgData.videoStoragePath);
        await deleteObject(fileRef);
      } catch (storageErr) {
        console.warn("Не удалось удалить видео из Storage:", storageErr);
      }
    }

    if (activeReplyTo?.id === messageId) {
      clearReplyTarget();
    }

    await deleteDoc(doc(db, "chats", chatId, "messages", messageId));
  } catch (err) {
    alert(`Ошибка при удалении сообщения: ${err.message || err}`);
    buttonEl.disabled = false;
  }
}

async function markIncomingMessagesAsRead(chatId, snapshot) {
  if (!currentUser) return;
  const updates = [];

  snapshot.forEach((docSnap) => {
    const msg = docSnap.data();
    const isForMe = msg.recipientId === currentUser.uid || msg.senderId !== currentUser.uid;
    if (isForMe && msg.read !== true) {
      updates.push(
        updateDoc(doc(db, "chats", chatId, "messages", docSnap.id), {
          read: true,
          readAt: serverTimestamp()
        }).catch((err) => {
          if (err?.code !== "permission-denied") {
            console.warn("Не удалось обновить статус прочтения:", err);
          }
        })
      );
    }
  });

  if (updates.length > 0) {
    await Promise.all(updates);
  }
}

function getSenderLabelForMessage(msg, isMine) {
  if (isMine) {
    return formatNameWithEmail(currentDisplayName, currentUser.email);
  }
  const peerEntry = contactsState.get(msg.senderId) || usersDirectory.get(msg.senderId);
  const displayName = peerEntry?.displayName || msg.senderDisplayName || "";
  const email = peerEntry?.email || msg.senderEmail || selectedPeer?.email || "";
  return formatNameWithEmail(displayName, email);
}

function openPrivateChat(peer) {
  if (!currentUser || !peer?.uid) return;

  const prevChatId = selectedPeer ? buildPrivateChatId(currentUser.uid, selectedPeer.uid) : null;
  const prevUid = currentUser.uid;
  const prevPeerUid = selectedPeer?.uid || null;

  if (selectedPeer && selectedPeer.uid !== peer.uid && prevChatId && isCurrentlyTyping) {
    setTypingState(false, prevChatId, prevUid, prevPeerUid);
  }

  if (selectedPeer?.uid !== peer.uid) {
    clearReplyTarget();
    clearJumpUnreadState();
  }

  selectedPeer = peer;
  searchStatusEl.textContent = "";

  resetPeerUnreadCount(peer.uid);
  syncPeerTypingListeners();
  renderContactsList();
  syncMobileViewAndBackButton();
  renderActiveChatHeader();
  setComposerEnabled(true);

  if (unsubscribeMessages) unsubscribeMessages();

  const chatId = buildPrivateChatId(currentUser.uid, peer.uid);
  const messagesRef = collection(db, "chats", chatId, "messages");
  const q = query(messagesRef, orderBy("createdAt", "asc"));

  unsubscribeMessages = onSnapshot(
    q,
    async (snapshot) => {
      const { firstId, count } = inspectUnreadIncomingMessages(snapshot);
      if (firstId && count > 0) {
        firstUnreadMessageId = firstId;
        unreadIncomingCount = count;
        updateJumpUnreadButton();
      }

      await markIncomingMessagesAsRead(chatId, snapshot);
      await resetPeerUnreadCount(peer.uid);

      messagesEl.innerHTML = "";

      if (snapshot.empty) {
        messagesEl.innerHTML = `<div class="empty-state">Сообщений пока нет. Напишите первым!</div>`;
        return;
      }

      snapshot.forEach((docSnap) => {
        const msg = docSnap.data();
        const isMine = msg.senderId === currentUser.uid;

        const div = document.createElement("div");
        div.className = `msg ${isMine ? "mine" : ""}`;
        div.dataset.msgId = docSnap.id;

        const topBar = document.createElement("div");
        topBar.className = "msg-top";

        const authorEl = document.createElement("span");
        authorEl.className = "msg-author";
        authorEl.textContent = getSenderLabelForMessage(msg, isMine);
        topBar.appendChild(authorEl);

        const actions = document.createElement("div");
        actions.className = "msg-actions";

        const replyBtn = document.createElement("button");
        replyBtn.type = "button";
        replyBtn.className = "msg-reply-btn";
        replyBtn.textContent = "Ответить";
        replyBtn.addEventListener("click", () => setReplyTarget(docSnap.id, msg));
        actions.appendChild(replyBtn);

        const forwardBtn = document.createElement("button");
        forwardBtn.type = "button";
        forwardBtn.className = "msg-forward-btn";
        forwardBtn.textContent = "Переслать";
        forwardBtn.addEventListener("click", () => openForwardModal(msg));
        actions.appendChild(forwardBtn);

        if (isMine) {
          const editBtn = document.createElement("button");
          editBtn.type = "button";
          editBtn.className = "msg-edit-btn";
          editBtn.textContent = "Изменить";
          editBtn.addEventListener("click", () => editOwnMessage(chatId, docSnap.id, msg, editBtn));

          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "msg-delete-btn";
          delBtn.textContent = "Удалить";
          delBtn.addEventListener("click", () => deleteOwnMessage(chatId, docSnap.id, msg, delBtn));

          actions.appendChild(editBtn);
          actions.appendChild(delBtn);
        }

        topBar.appendChild(actions);
        div.appendChild(topBar);

        if (msg.forwardedFrom && (msg.forwardedFrom.senderDisplayName || msg.forwardedFrom.senderEmail)) {
          const fwdEl = document.createElement("div");
          fwdEl.className = "msg-forwarded";
          fwdEl.textContent = `Переслано от ${formatNameWithEmail(
            msg.forwardedFrom.senderDisplayName || "",
            msg.forwardedFrom.senderEmail || ""
          )}`;
          div.appendChild(fwdEl);
        }

        if (msg.replyTo && (msg.replyTo.senderEmail || msg.replyTo.text)) {
          const quoteDiv = document.createElement("div");
          quoteDiv.className = "msg-quote";

          if (msg.replyTo.senderEmail) {
            const quoteAuthor = document.createElement("div");
            quoteAuthor.className = "msg-quote-author";
            quoteAuthor.textContent = msg.replyTo.senderEmail;
            quoteDiv.appendChild(quoteAuthor);
          }

          if (msg.replyTo.text) {
            const quoteText = document.createElement("div");
            quoteText.className = "msg-quote-text";
            quoteText.textContent = msg.replyTo.text;
            quoteDiv.appendChild(quoteText);
          }

          div.appendChild(quoteDiv);
        }

        if (msg.text) {
          const textDiv = document.createElement("div");
          textDiv.className = "msg-text";
          textDiv.textContent = msg.text;
          div.appendChild(textDiv);
        }

        if (msg.videoUrl) {
          const video = document.createElement("video");
          video.src = msg.videoUrl;
          video.controls = true;
          div.appendChild(video);
        }

        if (isMine) {
          const footer = document.createElement("div");
          footer.className = "msg-footer";

          if (msg.edited === true) {
            const editedSpan = document.createElement("span");
            editedSpan.className = "msg-edited";
            editedSpan.textContent = "изменено";
            footer.appendChild(editedSpan);
          }

          const statusSpan = document.createElement("span");
          const isRead = msg.read === true;
          statusSpan.className = `msg-status ${isRead ? "read" : "sent"}`;
          statusSpan.textContent = isRead ? "✓✓ Прочитано" : "✓ Отправлено";

          footer.appendChild(statusSpan);
          div.appendChild(footer);
        } else if (msg.edited === true) {
          const footer = document.createElement("div");
          footer.className = "msg-footer";

          const editedSpan = document.createElement("span");
          editedSpan.className = "msg-edited";
          editedSpan.textContent = "изменено";
          footer.appendChild(editedSpan);
          div.appendChild(footer);
        }

        messagesEl.appendChild(div);
      });

      messagesEl.scrollTop = messagesEl.scrollHeight;
    },
    (err) => {
      if (err?.code === "permission-denied") {
        messagesEl.innerHTML = `<div class="empty-state">Нет прав для чтения сообщений этого чата. Проверьте правила Firestore.</div>`;
      } else {
        console.error("Ошибка загрузки сообщений:", err);
      }
    }
  );
}

function setComposerEnabled(enabled) {
  msgForm.classList.toggle("disabled", !enabled);
  msgTextInput.disabled = !enabled;
  videoFileInput.disabled = !enabled;
  sendBtn.disabled = !enabled;
  if (clearVideoBtn) clearVideoBtn.disabled = !enabled;
  if (cancelReplyBtn) cancelReplyBtn.disabled = !enabled;
}

msgTextInput.addEventListener("input", () => {
  if (!currentUser || !selectedPeer) return;
  const hasContent = msgTextInput.value.trim().length > 0;
  if (hasContent) {
    setTypingState(true);
    scheduleTypingStop();
  } else {
    setTypingState(false);
  }
});

msgTextInput.addEventListener("blur", () => {
  if (isCurrentlyTyping) setTypingState(false);
});

videoFileInput.addEventListener("change", () => {
  const file = videoFileInput.files[0];
  if (!file) {
    clearSelectedVideo();
    return;
  }
  if (!file.type.startsWith("video/")) {
    alert("Выберите видеофайл.");
    clearSelectedVideo();
    return;
  }
  if (file.size > MAX_VIDEO_BYTES) {
    alert("Размер видео не должен превышать 100 МБ.");
    clearSelectedVideo();
    return;
  }
  showVideoPreview(file);
});

function uploadVideoWithProgress(chatId, file) {
  return new Promise((resolve, reject) => {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const storagePath = `private_videos/${chatId}/${Date.now()}_${safeName}`;
    const storageRef = ref(storage, storagePath);
    const uploadTask = uploadBytesResumable(storageRef, file, {
      contentType: file.type
    });

    activeUploadTask = uploadTask;
    showUploadProgress(file.name);

    uploadTask.on(
      "state_changed",
      (snapshot) => {
        const percent = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
        updateUploadProgress(percent);
      },
      (error) => {
        hideUploadProgress();
        reject(error);
      },
      async () => {
        try {
          const url = await getDownloadURL(uploadTask.snapshot.ref);
          hideUploadProgress();
          resolve({ videoUrl: url, videoStoragePath: storagePath });
        } catch (err) {
          hideUploadProgress();
          reject(err);
        }
      }
    );
  });
}

msgForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || !selectedPeer) return;

  const text = msgTextInput.value.trim();
  const file = videoFileInput.files[0];
  if (!text && !file) return;

  if (text.length > MAX_TEXT_LENGTH) {
    alert(`Текст сообщения не должен превышать ${MAX_TEXT_LENGTH} символов.`);
    return;
  }

  setComposerEnabled(false);

  try {
    const chatId = buildPrivateChatId(currentUser.uid, selectedPeer.uid);
    await ensurePrivateChatDocument(chatId, currentUser.uid, selectedPeer.uid);
    await setTypingState(false, chatId, currentUser.uid, selectedPeer.uid);

    let videoUrl = null;
    let videoStoragePath = null;

    if (file) {
      const uploaded = await uploadVideoWithProgress(chatId, file);
      videoUrl = uploaded.videoUrl;
      videoStoragePath = uploaded.videoStoragePath;
    }

    const replyPayload = activeReplyTo
      ? {
          id: activeReplyTo.id,
          senderEmail: activeReplyTo.senderEmail,
          text: activeReplyTo.text.slice(0, MAX_QUOTE_TEXT_LENGTH)
        }
      : null;

    const createdDoc = await addDoc(collection(db, "chats", chatId, "messages"), {
      senderId: currentUser.uid,
      senderEmail: currentUser.email,
      senderDisplayName: currentDisplayName,
      recipientId: selectedPeer.uid,
      recipientEmail: selectedPeer.email,
      text,
      videoUrl,
      videoStoragePath,
      replyTo: replyPayload,
      forwardedFrom: null,
      read: false,
      readAt: null,
      edited: false,
      editedAt: null,
      createdAt: serverTimestamp()
    });

    await syncUserChatsAfterSend({
      chatId,
      senderId: currentUser.uid,
      senderEmail: currentUser.email,
      senderDisplayName: currentDisplayName,
      recipientId: selectedPeer.uid,
      recipientEmail: selectedPeer.email,
      recipientDisplayName: selectedPeer.displayName || "",
      messageId: createdDoc.id,
      text,
      videoUrl
    });

    msgTextInput.value = "";
    clearSelectedVideo();
    clearReplyTarget();
  } catch (err) {
    if (err?.code === "storage/canceled") {
      console.log("Загрузка видео отменена пользователем.");
    } else {
      alert(`Ошибка отправки: ${err.message || err}`);
    }
  } finally {
    if (currentUser && selectedPeer) {
      setComposerEnabled(true);
    }
  }
});
