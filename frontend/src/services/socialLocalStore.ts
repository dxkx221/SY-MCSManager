import type { SocialMessage } from "./apis/social";

const DATABASE_NAME = "mcsm-social-history";
const STORE_NAME = "messages";
const DATABASE_VERSION = 1;

interface LocalMessageRecord extends SocialMessage {
  key: string;
  ownerUuid: string;
  conversationKey: string;
}

function toStoredMessage(message: SocialMessage): SocialMessage {
  return {
    id: String(message.id || ""),
    kind: message.kind,
    conversationId: String(message.conversationId || ""),
    senderUuid: String(message.senderUuid || ""),
    senderName: String(message.senderName || ""),
    recipientUuid: String(message.recipientUuid || ""),
    recipientName: String(message.recipientName || ""),
    groupId: String(message.groupId || ""),
    content: String(message.content || ""),
    mediaUrls: Array.from(message.mediaUrls || [], (url) => String(url)),
    fileTransfer: message.fileTransfer
      ? {
          id: String(message.fileTransfer.id || ""),
          fileName: String(message.fileTransfer.fileName || ""),
          fileSize: Number(message.fileTransfer.fileSize || 0),
          mimeType: String(message.fileTransfer.mimeType || "application/octet-stream"),
          status: message.fileTransfer.status,
          updatedAt: Number(message.fileTransfer.updatedAt || 0),
          completedAt: Number(message.fileTransfer.completedAt || 0)
        }
      : null,
    createdAt: Number(message.createdAt || 0),
    updatedAt: Number(message.updatedAt || 0),
    expiresAt: Number(message.expiresAt || 0),
    recalledAt: Number(message.recalledAt || 0),
    recalledByUuid: String(message.recalledByUuid || "")
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.createObjectStore(STORE_NAME, { keyPath: "key" });
      store.createIndex("ownerUuid", "ownerUuid", { unique: false });
      store.createIndex("conversationKey", "conversationKey", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function saveSocialMessages(ownerUuid: string, messages: SocialMessage[]) {
  if (!ownerUuid || !messages.length) return;
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  for (const message of messages) {
    const storedMessage = toStoredMessage(message);
    store.put({
      ...storedMessage,
      key: `${ownerUuid}:${storedMessage.id}`,
      ownerUuid,
      conversationKey: storedMessage.conversationId
    } satisfies LocalMessageRecord);
  }
  await transactionDone(transaction);
  database.close();
}

export async function listLocalSocialMessages(ownerUuid: string, conversationKey: string) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  const request = transaction.objectStore(STORE_NAME).index("conversationKey").getAll(conversationKey);
  const records = await new Promise<LocalMessageRecord[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return records.filter((item) => item.ownerUuid === ownerUuid).sort((a, b) => a.createdAt - b.createdAt);
}

export async function listAllLocalSocialMessages(ownerUuid: string) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readonly");
  const request = transaction.objectStore(STORE_NAME).index("ownerUuid").getAll(ownerUuid);
  const records = await new Promise<LocalMessageRecord[]>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
  database.close();
  return records.sort((a, b) => a.createdAt - b.createdAt);
}

export async function clearLocalSocialMessages(ownerUuid: string, conversationKey?: string) {
  const records = await listAllLocalSocialMessages(ownerUuid);
  const database = await openDatabase();
  const transaction = database.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  records.filter((item) => !conversationKey || item.conversationKey === conversationKey).forEach((item) => store.delete(item.key));
  await transactionDone(transaction);
  database.close();
}

export async function exportLocalSocialMessages(ownerUuid: string) {
  const records = await listAllLocalSocialMessages(ownerUuid);
  return JSON.stringify({ exportedAt: new Date().toISOString(), ownerUuid, messages: records.map(({ key, ownerUuid: _, conversationKey: __, ...message }) => message) }, null, 2);
}
