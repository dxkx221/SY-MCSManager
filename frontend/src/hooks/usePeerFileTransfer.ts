import { t } from "@/lang/i18n";
import {
  listSocialTransferSignals,
  sendSocialMessage,
  sendSocialTransferSignal,
  updateSocialFileTransferStatus,
  type SocialFileTransferStatus,
  type SocialMessage,
  type SocialMessageKind,
  type SocialTransferSignal
} from "@/services/apis/social";
import { reportErrorMsg } from "@/tools/validator";
import { message } from "ant-design-vue";
import { onBeforeUnmount, onMounted, reactive, ref, type Ref } from "vue";

const CHUNK_SIZE = 64 * 1024;
const MAX_BUFFERED_BYTES = 4 * 1024 * 1024;
const SIGNAL_POLL_INTERVAL = 1000;
const CONNECTION_TIMEOUT = 2 * 60 * 1000;
const ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

export type PeerTransferRuntimeStatus =
  | "waiting"
  | "connecting"
  | "transferring"
  | "declined"
  | "cancelled"
  | "completed"
  | "failed";

export interface PeerTransferState {
  transferId: string;
  direction: "send" | "receive";
  status: PeerTransferRuntimeStatus;
  transferredBytes: number;
  totalBytes: number;
  speed: number;
  error: string;
  downloadUrl: string;
  fileName: string;
  peerUuid: string;
}

interface PeerFileTransferOptions {
  ownerUuid: Ref<string>;
  activeKind: Ref<SocialMessageKind>;
  activeTarget: Ref<string>;
  maxFileSize: Ref<number>;
  isBlocked: () => boolean;
  onMessage: (item: SocialMessage) => Promise<void>;
  refreshMessages: () => Promise<void>;
}

interface ReceiverBuffer {
  message: SocialMessage;
  chunks: BlobPart[];
  receivedBytes: number;
  startedAt: number;
}

export function formatPeerFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, index);
  return `${value >= 100 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function usePeerFileTransfer(options: PeerFileTransferOptions) {
  const fileInput = ref<HTMLInputElement>();
  const states = reactive<Record<string, PeerTransferState>>({});
  const files = new Map<string, File>();
  const peers = new Map<string, RTCPeerConnection>();
  const channels = new Map<string, RTCDataChannel>();
  const receivers = new Map<string, ReceiverBuffer>();
  const pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  const connectionTimers = new Map<string, number>();
  let signalTimer: number | undefined;
  let pollingSignals = false;

  function stateFor(item: SocialMessage, direction: "send" | "receive") {
    const transfer = item.fileTransfer!;
    if (!states[transfer.id]) {
      states[transfer.id] = {
        transferId: transfer.id,
        direction,
        status: transfer.status === "completed" ? "completed" : transfer.status === "declined" ? "declined" : transfer.status === "cancelled" ? "cancelled" : transfer.status === "failed" ? "failed" : transfer.status === "accepted" ? "connecting" : "waiting",
        transferredBytes: transfer.status === "completed" ? transfer.fileSize : 0,
        totalBytes: transfer.fileSize,
        speed: 0,
        error: "",
        downloadUrl: "",
        fileName: transfer.fileName,
        peerUuid: direction === "send" ? item.recipientUuid : item.senderUuid
      };
    }
    return states[transfer.id];
  }

  function clearConnectionTimer(transferId: string) {
    const timer = connectionTimers.get(transferId);
    if (timer) window.clearTimeout(timer);
    connectionTimers.delete(transferId);
  }

  function armConnectionTimer(transferId: string) {
    clearConnectionTimer(transferId);
    connectionTimers.set(transferId, window.setTimeout(() => void failTransfer(transferId, t("SOCIAL_P2P_CONNECTION_TIMEOUT")), CONNECTION_TIMEOUT));
  }

  function closeTransfer(transferId: string) {
    clearConnectionTimer(transferId);
    channels.get(transferId)?.close();
    peers.get(transferId)?.close();
    channels.delete(transferId);
    peers.delete(transferId);
    receivers.delete(transferId);
    pendingCandidates.delete(transferId);
    files.delete(transferId);
  }

  async function sendSignal(transferId: string, recipientUuid: string, type: SocialTransferSignal["type"], payload: unknown = null) {
    await sendSocialTransferSignal().execute({ data: { transferId, recipientUuid, type, payload } });
  }

  async function updateStatus(transferId: string, status: SocialFileTransferStatus) {
    const result = await updateSocialFileTransferStatus(transferId)().execute({ data: { status } });
    if (result.value) await options.onMessage(result.value);
  }

  async function failTransfer(transferId: string, reason: string, notifyPeer = true) {
    const state = states[transferId];
    if (!state || ["completed", "cancelled", "declined", "failed"].includes(state.status)) return;
    state.status = "failed";
    state.error = reason;
    const receiverUuid = receiverUuidFor(transferId);
    if (notifyPeer && receiverUuid) await sendSignal(transferId, receiverUuid, "error", { reason }).catch(() => undefined);
    await updateStatus(transferId, "failed").catch(() => undefined);
    closeTransfer(transferId);
  }

  function receiverUuidFor(transferId: string) {
    return states[transferId]?.peerUuid || "";
  }

  function openFilePicker() {
    if (options.isBlocked()) return;
    if (options.activeKind.value !== "private" || !options.activeTarget.value) {
      message.warning(t("SOCIAL_P2P_PRIVATE_ONLY"));
      return;
    }
    if (!window.RTCPeerConnection) {
      message.warning(t("SOCIAL_P2P_UNSUPPORTED"));
      return;
    }
    fileInput.value?.click();
  }

  async function chooseFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file || options.isBlocked()) return;
    if (options.activeKind.value !== "private" || !options.activeTarget.value) return message.warning(t("SOCIAL_P2P_PRIVATE_ONLY"));
    if (file.size <= 0 || file.size > options.maxFileSize.value) {
      message.warning(t("SOCIAL_P2P_SIZE_LIMIT", { size: formatPeerFileSize(options.maxFileSize.value) }));
      return;
    }
    try {
      const result = await sendSocialMessage().execute({
        data: {
          kind: "private",
          target: options.activeTarget.value,
          content: "",
          mediaUrls: [],
          fileTransfer: { fileName: file.name, fileSize: file.size, mimeType: file.type || "application/octet-stream" }
        }
      });
      if (!result.value?.fileTransfer) return;
      files.set(result.value.fileTransfer.id, file);
      stateFor(result.value, "send");
      await options.onMessage(result.value);
      await options.refreshMessages();
      message.success(t("SOCIAL_P2P_OFFER_SENT"));
    } catch (error: any) {
      reportErrorMsg(error);
    }
  }

  async function acceptTransfer(item: SocialMessage) {
    const transfer = item.fileTransfer;
    if (!transfer || item.recipientUuid !== options.ownerUuid.value || transfer.status !== "offered") return;
    if (!window.RTCPeerConnection) return message.warning(t("SOCIAL_P2P_UNSUPPORTED"));
    const state = stateFor(item, "receive");
    state.status = "connecting";
    receivers.set(transfer.id, { message: item, chunks: [], receivedBytes: 0, startedAt: Date.now() });
    try {
      await updateStatus(transfer.id, "accepted");
      await sendSignal(transfer.id, item.senderUuid, "accept");
      armConnectionTimer(transfer.id);
      await options.refreshMessages();
    } catch (error: any) {
      state.status = "failed";
      reportErrorMsg(error);
    }
  }

  async function declineTransfer(item: SocialMessage) {
    const transfer = item.fileTransfer;
    if (!transfer || item.recipientUuid !== options.ownerUuid.value || transfer.status !== "offered") return;
    try {
      await updateStatus(transfer.id, "declined");
      await sendSignal(transfer.id, item.senderUuid, "decline");
      stateFor(item, "receive").status = "declined";
      await options.refreshMessages();
    } catch (error: any) {
      reportErrorMsg(error);
    }
  }

  async function cancelTransfer(item: SocialMessage) {
    const transfer = item.fileTransfer;
    if (!transfer || item.senderUuid !== options.ownerUuid.value || !["offered", "accepted"].includes(transfer.status)) return;
    try {
      await updateStatus(transfer.id, "cancelled");
      await sendSignal(transfer.id, item.recipientUuid, "cancel");
      stateFor(item, "send").status = "cancelled";
      closeTransfer(transfer.id);
      await options.refreshMessages();
    } catch (error: any) {
      reportErrorMsg(error);
    }
  }

  function createPeer(transferId: string, recipientUuid: string) {
    peers.get(transferId)?.close();
    const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peers.set(transferId, peer);
    peer.onicecandidate = (event) => {
      if (event.candidate) void sendSignal(transferId, recipientUuid, "ice", event.candidate.toJSON()).catch(() => undefined);
    };
    peer.onconnectionstatechange = () => {
      if (["failed", "closed"].includes(peer.connectionState)) void failTransfer(transferId, t("SOCIAL_P2P_CONNECTION_FAILED"));
    };
    return peer;
  }

  async function flushCandidates(transferId: string) {
    const peer = peers.get(transferId);
    if (!peer?.remoteDescription) return;
    const candidates = pendingCandidates.get(transferId) || [];
    pendingCandidates.delete(transferId);
    for (const candidate of candidates) await peer.addIceCandidate(candidate);
  }

  async function waitForBuffer(channel: RTCDataChannel) {
    if (channel.bufferedAmount <= MAX_BUFFERED_BYTES) return;
    channel.bufferedAmountLowThreshold = MAX_BUFFERED_BYTES / 2;
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error(t("SOCIAL_P2P_CONNECTION_TIMEOUT"))), 30000);
      channel.onbufferedamountlow = () => {
        window.clearTimeout(timeout);
        channel.onbufferedamountlow = null;
        resolve();
      };
    });
  }

  async function sendFileBytes(transferId: string, channel: RTCDataChannel) {
    const file = files.get(transferId);
    const state = states[transferId];
    if (!file || !state) throw new Error(t("SOCIAL_P2P_FILE_REFERENCE_LOST"));
    clearConnectionTimer(transferId);
    state.status = "transferring";
    const startedAt = Date.now();
    channel.send(JSON.stringify({ type: "metadata", transferId, fileName: file.name, fileSize: file.size, mimeType: file.type || "application/octet-stream" }));
    for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
      if (channel.readyState !== "open") throw new Error(t("SOCIAL_P2P_CONNECTION_FAILED"));
      await waitForBuffer(channel);
      const chunk = await file.slice(offset, Math.min(offset + CHUNK_SIZE, file.size)).arrayBuffer();
      channel.send(chunk);
      state.transferredBytes = Math.min(offset + chunk.byteLength, file.size);
      state.speed = state.transferredBytes / Math.max(1, (Date.now() - startedAt) / 1000);
    }
    await waitForBuffer(channel);
    channel.send(JSON.stringify({ type: "complete", transferId }));
  }

  async function startSender(transferId: string, recipientUuid: string) {
    const state = states[transferId];
    if (!state || !files.has(transferId)) {
      await sendSignal(transferId, recipientUuid, "error", { reason: t("SOCIAL_P2P_FILE_REFERENCE_LOST") });
      return;
    }
    state.status = "connecting";
    const peer = createPeer(transferId, recipientUuid);
    const channel = peer.createDataChannel("mcsm-file", { ordered: true });
    channels.set(transferId, channel);
    channel.binaryType = "arraybuffer";
    channel.onopen = () => void sendFileBytes(transferId, channel).catch((error) => void failTransfer(transferId, String(error?.message || error)));
    channel.onerror = () => void failTransfer(transferId, t("SOCIAL_P2P_CONNECTION_FAILED"));
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sendSignal(transferId, recipientUuid, "offer", offer);
    armConnectionTimer(transferId);
  }

  function setupReceiverChannel(transferId: string, channel: RTCDataChannel) {
    channels.set(transferId, channel);
    channel.binaryType = "arraybuffer";
    channel.onmessage = (event) => void receiveData(transferId, event.data);
    channel.onerror = () => void failTransfer(transferId, t("SOCIAL_P2P_CONNECTION_FAILED"));
  }

  async function receiveData(transferId: string, data: string | ArrayBuffer | Blob) {
    const receiver = receivers.get(transferId);
    const state = states[transferId];
    if (!receiver || !state) return;
    if (typeof data === "string") {
      let packet: any;
      try {
        packet = JSON.parse(data);
      } catch {
        await failTransfer(transferId, t("SOCIAL_P2P_METADATA_MISMATCH"));
        return;
      }
      if (packet.type === "metadata") {
        const transfer = receiver.message.fileTransfer!;
        if (packet.transferId !== transferId || packet.fileName !== transfer.fileName || Number(packet.fileSize) !== transfer.fileSize) {
          await failTransfer(transferId, t("SOCIAL_P2P_METADATA_MISMATCH"));
          return;
        }
        clearConnectionTimer(transferId);
        state.status = "transferring";
        receiver.startedAt = Date.now();
      } else if (packet.type === "complete") {
        if (receiver.receivedBytes !== receiver.message.fileTransfer!.fileSize) {
          await failTransfer(transferId, t("SOCIAL_P2P_INCOMPLETE_FILE"));
          return;
        }
        const blob = new Blob(receiver.chunks, { type: receiver.message.fileTransfer!.mimeType || "application/octet-stream" });
        state.downloadUrl = URL.createObjectURL(blob);
        state.status = "completed";
        state.transferredBytes = receiver.receivedBytes;
        await updateStatus(transferId, "completed").catch(() => undefined);
        await sendSignal(transferId, receiver.message.senderUuid, "complete").catch(() => undefined);
        closeTransfer(transferId);
        await options.refreshMessages();
      }
      return;
    }
    const chunk = data instanceof Blob ? await data.arrayBuffer() : data;
    if (receiver.receivedBytes + chunk.byteLength > receiver.message.fileTransfer!.fileSize) {
      await failTransfer(transferId, t("SOCIAL_P2P_METADATA_MISMATCH"));
      return;
    }
    receiver.chunks.push(chunk);
    receiver.receivedBytes += chunk.byteLength;
    state.transferredBytes = receiver.receivedBytes;
    state.speed = receiver.receivedBytes / Math.max(1, (Date.now() - receiver.startedAt) / 1000);
  }

  async function startReceiver(signal: SocialTransferSignal) {
    const receiver = receivers.get(signal.transferId);
    if (!receiver) {
      await sendSignal(signal.transferId, signal.senderUuid, "error", { reason: t("SOCIAL_P2P_RECEIVER_NOT_READY") });
      return;
    }
    const peer = createPeer(signal.transferId, signal.senderUuid);
    peer.ondatachannel = (event) => setupReceiverChannel(signal.transferId, event.channel);
    await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
    await flushCandidates(signal.transferId);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await sendSignal(signal.transferId, signal.senderUuid, "answer", answer);
    armConnectionTimer(signal.transferId);
  }

  async function handleSignal(signal: SocialTransferSignal) {
    if (signal.type === "accept") return startSender(signal.transferId, signal.senderUuid);
    if (signal.type === "offer") return startReceiver(signal);
    if (signal.type === "answer") {
      const peer = peers.get(signal.transferId);
      if (peer) {
        await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
        await flushCandidates(signal.transferId);
      }
      return;
    }
    if (signal.type === "ice") {
      const peer = peers.get(signal.transferId);
      if (peer?.remoteDescription) await peer.addIceCandidate(signal.payload as RTCIceCandidateInit);
      else pendingCandidates.set(signal.transferId, [...(pendingCandidates.get(signal.transferId) || []), signal.payload as RTCIceCandidateInit]);
      return;
    }
    const state = states[signal.transferId];
    if (!state) return;
    if (signal.type === "decline") state.status = "declined";
    if (signal.type === "cancel") state.status = "cancelled";
    if (signal.type === "complete") {
      state.status = "completed";
      state.transferredBytes = state.totalBytes;
    }
    if (signal.type === "error") {
      state.status = "failed";
      state.error = String(signal.payload?.reason || t("SOCIAL_P2P_CONNECTION_FAILED"));
    }
    closeTransfer(signal.transferId);
    await options.refreshMessages();
  }

  async function pollSignals() {
    if (!options.ownerUuid.value || pollingSignals) return;
    pollingSignals = true;
    try {
      const result = await listSocialTransferSignals().execute({ forceRequest: true });
      for (const signal of result.value || []) {
        try {
          await handleSignal(signal);
        } catch (error: any) {
          await failTransfer(signal.transferId, String(error?.message || error));
        }
      }
    } catch (error: any) {
      // Regular chat polling reports session failures; keep transfer polling quiet during navigation.
    } finally {
      pollingSignals = false;
    }
  }

  function downloadTransfer(item: SocialMessage) {
    const transfer = item.fileTransfer;
    const state = transfer ? states[transfer.id] : undefined;
    if (!transfer || !state?.downloadUrl) return;
    const link = document.createElement("a");
    link.href = state.downloadUrl;
    link.download = transfer.fileName;
    link.click();
  }

  function runtimeState(item: SocialMessage) {
    const transfer = item.fileTransfer;
    if (!transfer) return undefined;
    const state = states[transfer.id] || stateFor(item, item.senderUuid === options.ownerUuid.value ? "send" : "receive");
    if (["declined", "cancelled", "completed", "failed"].includes(transfer.status) && state.status !== "transferring") {
      state.status = transfer.status as PeerTransferRuntimeStatus;
      if (transfer.status === "completed") state.transferredBytes = transfer.fileSize;
    }
    return state;
  }

  function hasLocalFile(transferId: string) {
    return files.has(transferId);
  }

  onMounted(() => {
    signalTimer = window.setInterval(() => void pollSignals(), SIGNAL_POLL_INTERVAL);
    void pollSignals();
  });

  onBeforeUnmount(() => {
    if (signalTimer) window.clearInterval(signalTimer);
    for (const transferId of Array.from(peers.keys())) closeTransfer(transferId);
    Object.values(states).forEach((state) => state.downloadUrl && URL.revokeObjectURL(state.downloadUrl));
  });

  return {
    fileInput,
    states,
    openFilePicker,
    chooseFile,
    acceptTransfer,
    declineTransfer,
    cancelTransfer,
    downloadTransfer,
    runtimeState,
    hasLocalFile
  };
}
