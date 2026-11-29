import { GLOBAL_INSTANCE_NAME } from "@/config/const";
import { useCommandHistory } from "@/hooks/useCommandHistory";
import { t } from "@/lang/i18n";
import { setUpTerminalStreamChannel } from "@/services/apis/instance";
import { useAppConfigStore } from "@/stores/useAppConfigStore";
import { toCopy } from "@/tools/copy";
import { mapDaemonAddress, parseForwardAddress } from "@/tools/protocol";
import type { InstanceDetail } from "@/types";
import { INSTANCE_STATUS_CODE } from "@/types/const";
import type { DefaultEventsMap } from "@socket.io/component-emitter";
import { CanvasAddon } from "@xterm/addon-canvas";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { Terminal } from "@xterm/xterm";
import EventEmitter from "eventemitter3";
import type { Socket } from "socket.io-client";
import { computed, onMounted, onUnmounted, ref, unref } from "vue";
import { makeSocketIo } from "./useSocketIo";
import { TYPE_WEB_SHELL } from "./useInstance";
import { createTerminalHistoryReplayGate } from "./terminalHistoryReplayGate";

export const TERM_COLOR = {
  TERM_RESET: "\x1B[0m",
  TERM_TEXT_BLACK: "\x1B[0;30m", // Black §0
  TERM_TEXT_DARK_BLUE: "\x1B[0;34m", // Dark Blue §1
  TERM_TEXT_DARK_GREEN: "\x1B[0;32m", // Dark Green §2
  TERM_TEXT_DARK_AQUA: "\x1B[0;36m", // Dark Aqua §3
  TERM_TEXT_DARK_RED: "\x1B[0;31m", // Dark Red §4
  TERM_TEXT_DARK_PURPLE: "\x1B[0;35m", // Dark Purple §5
  TERM_TEXT_GOLD: "\x1B[0;33m", // Gold §6
  TERM_TEXT_GRAY: "\x1B[0;37m", // Gray §7
  TERM_TEXT_DARK_GRAY: "\x1B[0;30;1m", // Dark Gray §8
  TERM_TEXT_BLUE: "\x1B[0;34;1m", // Blue §9
  TERM_TEXT_GREEN: "\x1B[0;32;1m", // Green §a
  TERM_TEXT_AQUA: "\x1B[0;36;1m", // Aqua §b
  TERM_TEXT_RED: "\x1B[0;31;1m", // Red §c
  TERM_TEXT_LIGHT_PURPLE: "\x1B[0;35;1m", // Light Purple §d
  TERM_TEXT_YELLOW: "\x1B[0;33;1m", // Yellow §e
  TERM_TEXT_WHITE: "\x1B[0;37;1m", // White §f
  TERM_TEXT_OBFUSCATED: "\x1B[5m", // Obfuscated §k
  TERM_TEXT_BOLD: "\x1B[21m", // Bold §l
  TERM_TEXT_STRIKETHROUGH: "\x1B[9m", // Strikethrough §m
  TERM_TEXT_UNDERLINE: "\x1B[4m", // Underline §n
  TERM_TEXT_ITALIC: "\x1B[3m", // Italic §o
  TERM_TEXT_B: "\x1B[1m"
};

export interface UseTerminalParams {
  instanceId: string;
  daemonId: string;
}

export interface StdoutData {
  instanceUuid: string;
  text: string;
}

const { setHistory } = useCommandHistory();

export type UseTerminalHook = ReturnType<typeof useTerminal>;

export function useTerminal() {
  const { hasBgImage } = useAppConfigStore();

  const events = new EventEmitter();
  let socket: Socket<DefaultEventsMap, DefaultEventsMap> | undefined;
  const state = ref<InstanceDetail>();
  const isReady = ref<boolean>(false);
  const terminal = ref<Terminal>();
  const isConnect = ref<boolean>(false);
  const socketAddress = ref("");
  let isManualDisconnect = false;
  const historyReplayGate = createTerminalHistoryReplayGate();

  const isGlobalTerminal = computed(() => {
    return state.value?.config.nickname === GLOBAL_INSTANCE_NAME;
  });

  const isDockerMode = computed(() => {
    return state.value?.config.processType === "docker";
  });

  let fitAddonTask: ReturnType<typeof setInterval> | undefined;
  let fitAddon: FitAddon | undefined;
  let fitFrame = 0;
  let terminalRootElement: HTMLElement | undefined;
  const deferredFitTasks: ReturnType<typeof setTimeout>[] = [];
  let cachedSize = {
    w: 160,
    h: 40
  };

  const execute = async (config: UseTerminalParams) => {
    isReady.value = false;
    isManualDisconnect = false;

    if (socket) {
      return socket;
    }

    const res = await setUpTerminalStreamChannel().execute({
      params: {
        daemonId: config.daemonId,
        uuid: config.instanceId
      }
    });
    const remoteInfo = unref(res.value);
    if (!remoteInfo) throw new Error(t("TXT_CODE_181f2f08"));

    let addr = remoteInfo.addr,
      prefix = remoteInfo.prefix;
    if (remoteInfo.remoteMappings) {
      const mapped = mapDaemonAddress(remoteInfo.remoteMappings);
      if (mapped) {
        addr = mapped.addr;
        prefix = mapped.prefix;
      }
    }
    socketAddress.value = parseForwardAddress(addr, "ws");
    const password = remoteInfo.password;

    socket = makeSocketIo(addr, prefix);

    socket.on("connect", () => {
      console.log("[Socket.io] connect:", addr);
      socket?.emit("stream/auth", {
        data: { password }
      });
      isConnect.value = true;
    });

    socket.on("connect_error", (error) => {
      console.error("[Socket.io] Connect error: ", addr, error);
      isConnect.value = false;
      events.emit("error", error);
    });

    socket.on("instance/stopped", () => {
      events.emit("stopped");
    });

    socket.on("instance/opened", () => {
      events.emit("opened");
    });

    socket.on("stream/auth", (packet) => {
      const data = packet.data;
      if (data === true) {
        socket?.emit("stream/detail", {});
        events.emit("connect");
        isReady.value = true;
      } else {
        events.emit("error", new Error("Stream/auth error!"));
      }
    });

    socket.on("reconnect", () => {
      console.warn("[Socket.io] reconnect:", addr);
      isConnect.value = true;
      socket?.emit("stream/auth", {
        data: { password }
      });
    });

    socket.on("disconnect", () => {
      if (!isManualDisconnect) {
        console.warn("[Socket.io] disconnect:", addr);
      }
      isConnect.value = false;
      events.emit("disconnect");
    });

    socket.on("instance/stdout", (packet) => events.emit("stdout", packet?.data));
    socket.on("stream/detail", (packet) => {
      const v = packet?.data as InstanceDetail | undefined;
      state.value = v;
      events.emit("detail", v);
    });

    socket.connect();
    return socket;
  };

  const refreshWindowSize = (w: number, h: number) => {
    cachedSize = {
      w,
      h
    };
    socket?.emit("stream/resize", {
      data: cachedSize
    });
  };

  const fitTerminal = () => {
    const term = terminal.value;
    if (!term || !fitAddon) return;
    if (terminalRootElement) {
      const { clientWidth, clientHeight } = terminalRootElement;
      if (clientWidth <= 0 || clientHeight <= 0) return;
    }
    if (fitFrame) return;
    fitFrame = window.requestAnimationFrame(() => {
      fitFrame = 0;
      try {
        fitAddon?.fit();
        refreshWindowSize(Math.max(1, term.cols - 1), Math.max(1, term.rows - 1));
      } catch (error) {
        console.warn("[Terminal] fit failed:", error);
      }
    });
  };

  const fitTerminalWhenStable = () => {
    [0, 80, 180, 360, 720].forEach((delay) => {
      deferredFitTasks.push(setTimeout(fitTerminal, delay));
    });
  };

  // ---- 手机端触摸：滑动滚动 + 长按选择 ----
  //
  // 原实现在 touchstart 里无条件 preventDefault()，等于把整个手势的默认行为
  // 取消掉了；而 .xterm-viewport 本身是 overflow-y:scroll 的，滚动能力是被
  // 这里拦掉的 —— 所以手机上根本滑不动终端历史。
  //
  // 改成按手势类型分流：
  //   · 上下滑动 —— 完全不拦截，交给浏览器原生滚动终端回滚区
  //   · 轻点     —— 模拟一次点击，让 xterm 聚焦并唤起软键盘
  //   · 长按后拖 —— 才进入选择模式，此时拦截并模拟鼠标拖选
  const dispatchTouchMouse = (target: EventTarget | null, type: string, touch: Touch) => {
    if (!target) return;
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window,
        detail: 1,
        screenX: touch.screenX,
        screenY: touch.screenY,
        clientX: touch.clientX,
        clientY: touch.clientY,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        button: 0,
        relatedTarget: null
      })
    );
  };

  const LONG_PRESS_MS = 350;
  const MOVE_TOLERANCE = 6;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchMoved = false;
  let touchSelecting = false;
  let longPressTimer: ReturnType<typeof setTimeout> | undefined;

  const clearLongPress = () => {
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = undefined;
  };

  const touchHandler = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    if (!touch) return;
    const target = touch.target;

    switch (event.type) {
      case "touchstart": {
        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
        touchMoved = false;
        touchSelecting = false;
        clearLongPress();
        // 长按期间没有明显位移才进入选择模式。
        // 这里绝不能 preventDefault，否则浏览器判定手势被消费，滚动直接失效。
        longPressTimer = setTimeout(() => {
          longPressTimer = undefined;
          if (touchMoved) return;
          touchSelecting = true;
          dispatchTouchMouse(target, "mousedown", touch);
        }, LONG_PRESS_MS);
        break;
      }
      case "touchmove": {
        const dx = Math.abs(touch.clientX - touchStartX);
        const dy = Math.abs(touch.clientY - touchStartY);
        if (!touchSelecting) {
          if (dx > MOVE_TOLERANCE || dy > MOVE_TOLERANCE) {
            touchMoved = true;
            clearLongPress();
          }
          // 交还给浏览器做原生滚动
          return;
        }
        if (event.cancelable) event.preventDefault();
        dispatchTouchMouse(target, "mousemove", touch);
        break;
      }
      case "touchend":
      case "touchcancel": {
        clearLongPress();
        if (touchSelecting) {
          dispatchTouchMouse(target, "mouseup", touch);
          touchSelecting = false;
        } else if (!touchMoved && event.type === "touchend") {
          // 轻点：补一次完整点击，xterm 才会聚焦并唤起软键盘
          dispatchTouchMouse(target, "mousedown", touch);
          dispatchTouchMouse(target, "mouseup", touch);
          dispatchTouchMouse(target, "click", touch);
        }
        break;
      }
      default:
        break;
    }
  };

  const initTerminalWindow = (element: HTMLElement) => {
    if (terminal.value) {
      throw new Error("Terminal already initialized, Please refresh the page!");
    }
    terminalRootElement = element;

    // init touch handler
    // touchstart 用 passive 提高滚动流畅度（这一层不再 preventDefault）；
    // touchmove 必须 passive:false，选择模式下要能拦住页面滚动。
    element.addEventListener("touchstart", touchHandler, { capture: true, passive: true });
    element.addEventListener("touchmove", touchHandler, { capture: true, passive: false });
    element.addEventListener("touchend", touchHandler, { capture: true, passive: true });
    element.addEventListener("touchcancel", touchHandler, { capture: true, passive: true });

    // Keep the runtime console readable under business/light themes.
    // The previous transparent background inherited the page's pale background,
    // making terminal output look like a white screen.
    const term = new Terminal({
      convertEol: true,
      disableStdin: false,
      cursorStyle: "underline",
      cursorBlink: true,
      fontSize: 14,
      theme: {
        background: "#000000",
        foreground: "#f2f2f2",
        cursor: "#f2f2f2",
        selectionBackground: "#4a4a4a"
      },
      allowProposedApi: true,
      allowTransparency: false,
      // Alt/Option + 点击会让 xterm 通过发送方向键把光标挪到点击处。
      // 在手机上是"滑动/点一下终端"就会触发，游戏服务端不认方向键，
      // 这些序列会被 PTY 原样回显成 ^[[A / ^[[B 之类的乱码，直接关掉。
      altClickMovesCursor: false
    });
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);

    const unicode11Addon = new Unicode11Addon();
    term.loadAddon(unicode11Addon);
    term.unicode.activeVersion = "11";

    terminal.value = term;

    // Open the terminal before activating a renderer. Canvas is intentionally
    // preferred over WebGL here: it is more reliable across remote browsers,
    // GPU blacklists and restored tabs, while still preserving ANSI colors.
    term.open(element);
    try {
      term.loadAddon(new CanvasAddon());
    } catch (error) {
      console.warn("Canvas terminal renderer unavailable; using xterm default renderer.", error);
    }

    // If text is selected, copy it. Otherwise, fallback to default behavior.
    term.attachCustomKeyEventHandler((arg) => {
      // 方向键 / PageUp / PageDown 不再发给进程（游戏服务端不消费，
      // PTY 会原样回显成 ^[[A 这类乱码），改为滚动控制台输出，
      // 让按键至少有可见反馈。明确是交互式 shell 的实例保留原行为。
      const isInteractiveShell =
        state.value?.config?.type === TYPE_WEB_SHELL;
      const isPlainKey = !arg.ctrlKey && !arg.altKey && !arg.metaKey;
      if (arg.type === "keydown" && isPlainKey && !isInteractiveShell) {
        switch (arg.key) {
          case "ArrowUp":
            arg.preventDefault();
            term.scrollLines(-1);
            return false;
          case "ArrowDown":
            arg.preventDefault();
            term.scrollLines(1);
            return false;
          case "PageUp":
            arg.preventDefault();
            term.scrollPages(-1);
            return false;
          case "PageDown":
            arg.preventDefault();
            term.scrollPages(1);
            return false;
          default:
            break;
        }
      }

      if (arg.type === "keydown" && arg.ctrlKey && arg.code === "KeyC") {
        const selection = term.getSelection();
        if (selection) {
          arg.preventDefault();
          toCopy(selection);
          term.clearSelection();
          return false;
        }
      }

      return true;
    });

    // Auto resize pty win size
    fitTerminalWhenStable();
    term.refresh(0, Math.max(0, term.rows - 1));

    let lastCtrlCTime = 0;
    const ctrlCTimeThreshold = 500;

    function sendInput(data: string) {
      socket?.emit("stream/write", {
        data: { input: data }
      });
    }

    term.onData((data) => {
      // Ignore input events fired while replaying historical backlog —
      // these are xterm.js's own synthesized escape-sequence replies
      // (e.g. cursor position reports), not real keystrokes.
      if (historyReplayGate.isReplaying()) {
        return;
      }

      // If the PTY terminal is disabled, no input is sent.
      if (
        state.value?.config.terminalOption?.pty === false ||
        state.value?.status === INSTANCE_STATUS_CODE.STOPPED
      ) {
        return;
      }

      // ---- 过滤纯转义序列，避免控制台里冒出 ^[[A 这类"神秘符号" ----
      //
      // 背景：终端是直接往真实伪终端（PTY）写字节的，PTY 默认开启 ECHO，
      // 写进去的控制字符会被内核原样回显，方向键就成了 ^[[A / ^[[B。
      // 游戏服务端（Minecraft / Steam 等）的控制台并不是行编辑器，
      // 根本不会消费这些序列，结果就是屏幕上多出一堆乱码。
      //
      // 判定：整段数据只是一个 CSI/SS3 转义序列（方向键、Home/End、
      // PgUp/PgDn、F1–F12、鼠标上报、焦点上报、设备属性应答等）就直接丢弃。
      //
      // 只有明确是交互式 shell 的实例（universal/web_shell）保留方向键，
      // 其它一律过滤：线上的通用（universal）实例跑的其实是 NapCat、游戏
      // 服务端这类程序，没有一个是行编辑器，方向键只会被回显成乱码。
      // 注意：Alt+字母 是 "\x1b" + 普通字符、Esc 单键是单个 "\x1b"，
      // 都不匹配下面的模式，不会被误伤；括号粘贴标记单独保留。
      const isInteractiveShell = state.value?.config?.type === TYPE_WEB_SHELL;
      if (!isInteractiveShell) {
        const isPureEscape = /^\x1b(?:\[[0-9;?<>]*[A-Za-z~]|O[0-9A-Za-z])$/.test(data);
        const isPasteMarker = data === "\x1b[200~" || data === "\x1b[201~";
        if (isPureEscape && !isPasteMarker) {
          return;
        }
      }

      if (data !== "\x03") {
        lastCtrlCTime = 0;
        return sendInput(data);
      }
      const now = Date.now();
      if (now - lastCtrlCTime < ctrlCTimeThreshold) {
        term.write("\r\n" + t("TXT_CODE_3725b37b") + "\r\n");
        sendInput(data);
        lastCtrlCTime = 0;
      } else {
        lastCtrlCTime = now;
        term.write("\r\n" + t("TXT_CODE_3fd222b0"));
      }
    });

    return term;
  };

  function writeHistoryLog(text: string): Promise<void> {
    return new Promise((resolve) => {
      const term = terminal.value;
      if (!term) {
        resolve();
        return;
      }
      historyReplayGate.begin();
      try {
        term.write(text, () => {
          historyReplayGate.end();
          resolve();
        });
      } catch (error) {
        historyReplayGate.end();
        resolve();
      }
    });
  }

  const clearTerminal = () => {
    terminal.value?.clear();
  };

  events.on("stdout", (v: StdoutData) => {
    if (state.value?.config?.terminalOption?.haveColor) {
      terminal.value?.write(encodeConsoleColor(v.text));
    } else {
      terminal.value?.write(v.text);
    }
  });

  const sendCommand = (command: string) => {
    setHistory(command);
    if (!socket?.connected) throw new Error(t("TXT_CODE_74443c8f"));
    socket.emit("stream/input", {
      data: {
        command
      }
    });
  };

  let statusQueryTask: ReturnType<typeof setInterval> | undefined;
  onMounted(() => {
    statusQueryTask = setInterval(() => {
      if (socket?.connected) socket?.emit("stream/detail", {});
    }, 1000);
  });

  onUnmounted(() => {
    if (fitAddonTask) clearInterval(fitAddonTask);
    if (fitFrame) window.cancelAnimationFrame(fitFrame);
    deferredFitTasks.forEach((task) => clearTimeout(task));
    if (statusQueryTask) clearInterval(statusQueryTask);
    events.removeAllListeners();
    isManualDisconnect = true;
    socket?.disconnect();
    socket?.removeAllListeners();
  });

  const isStopped = computed(() => state?.value?.status === INSTANCE_STATUS_CODE.STOPPED);
  const isRunning = computed(() => state?.value?.status === INSTANCE_STATUS_CODE.RUNNING);
  const isBuys = computed(() => state?.value?.status === INSTANCE_STATUS_CODE.BUSY);

  return {
    events,
    state,
    isRunning,
    isBuys,
    isStopped,
    terminal,
    socketAddress,
    isConnect,
    isGlobalTerminal,
    isDockerMode,
    execute,
    initTerminalWindow,
    sendCommand,
    clearTerminal,
    writeHistoryLog,
    fitTerminal
  };
}

export function encodeConsoleColor(text: string) {
  text = text.replace(/(\x1B[^m]*m)/gm, "$1;");
  text = text.replace(/ \[([A-Za-z0-9 _\-\\.]+)]/gim, " [§3$1§r]");
  text = text.replace(/^\[([A-Za-z0-9 _\-\\.]+)]/gim, "[§3$1§r]");
  text = text.replace(/((["'])(.*?)\1)/gm, "§e$1§r");
  text = text.replace(/([0-9]{1,2}:[0-9]{1,2}:[0-9]{1,2})/gim, "§6$1§r");
  text = text.replace(/([0-9]{2,4}[\/\-][0-9]{2,4}[\/\-][0-9]{2,4})/gim, "§6$1§r");
  text = text.replace(/(\x1B[^m]*m);/gm, "$1");
  // ["](.*?)["];
  text = text.replace(/§0/gim, TERM_COLOR.TERM_TEXT_BLACK);
  text = text.replace(/§1/gim, TERM_COLOR.TERM_TEXT_DARK_BLUE);
  text = text.replace(/§2/gim, TERM_COLOR.TERM_TEXT_DARK_GREEN);
  text = text.replace(/§3/gim, TERM_COLOR.TERM_TEXT_DARK_AQUA);
  text = text.replace(/§4/gim, TERM_COLOR.TERM_TEXT_DARK_RED);
  text = text.replace(/§5/gim, TERM_COLOR.TERM_TEXT_DARK_PURPLE);
  text = text.replace(/§6/gim, TERM_COLOR.TERM_TEXT_GOLD);
  text = text.replace(/§7/gim, TERM_COLOR.TERM_TEXT_GRAY);
  text = text.replace(/§8/gim, TERM_COLOR.TERM_TEXT_DARK_GRAY);
  text = text.replace(/§9/gim, TERM_COLOR.TERM_TEXT_BLUE);
  text = text.replace(/§a/gim, TERM_COLOR.TERM_TEXT_GREEN);
  text = text.replace(/§b/gim, TERM_COLOR.TERM_TEXT_AQUA);
  text = text.replace(/§c/gim, TERM_COLOR.TERM_TEXT_RED);
  text = text.replace(/§d/gim, TERM_COLOR.TERM_TEXT_LIGHT_PURPLE);
  text = text.replace(/§e/gim, TERM_COLOR.TERM_TEXT_YELLOW);
  text = text.replace(/§f/gim, TERM_COLOR.TERM_TEXT_WHITE);
  text = text.replace(/§k/gim, TERM_COLOR.TERM_TEXT_OBFUSCATED);
  text = text.replace(/§l/gim, TERM_COLOR.TERM_TEXT_BOLD);
  text = text.replace(/§m/gim, TERM_COLOR.TERM_TEXT_STRIKETHROUGH);
  text = text.replace(/§n/gim, TERM_COLOR.TERM_TEXT_UNDERLINE);
  text = text.replace(/§o/gim, TERM_COLOR.TERM_TEXT_ITALIC);
  text = text.replace(/§r/gim, TERM_COLOR.TERM_RESET);

  text = text.replace(/&0/gim, TERM_COLOR.TERM_TEXT_BLACK);
  text = text.replace(/&1/gim, TERM_COLOR.TERM_TEXT_DARK_BLUE);
  text = text.replace(/&2/gim, TERM_COLOR.TERM_TEXT_DARK_GREEN);
  text = text.replace(/&3/gim, TERM_COLOR.TERM_TEXT_DARK_AQUA);
  text = text.replace(/&4/gim, TERM_COLOR.TERM_TEXT_DARK_RED);
  text = text.replace(/&5/gim, TERM_COLOR.TERM_TEXT_DARK_PURPLE);
  text = text.replace(/&6/gim, TERM_COLOR.TERM_TEXT_GOLD);
  text = text.replace(/&7/gim, TERM_COLOR.TERM_TEXT_GRAY);
  text = text.replace(/&8/gim, TERM_COLOR.TERM_TEXT_DARK_GRAY);
  text = text.replace(/&9/gim, TERM_COLOR.TERM_TEXT_BLUE);
  text = text.replace(/&a/gim, TERM_COLOR.TERM_TEXT_GREEN);
  text = text.replace(/&b/gim, TERM_COLOR.TERM_TEXT_AQUA);
  text = text.replace(/&c/gim, TERM_COLOR.TERM_TEXT_RED);
  text = text.replace(/&d/gim, TERM_COLOR.TERM_TEXT_LIGHT_PURPLE);
  text = text.replace(/&e/gim, TERM_COLOR.TERM_TEXT_YELLOW);
  text = text.replace(/&f/gim, TERM_COLOR.TERM_TEXT_WHITE);
  text = text.replace(/&k/gim, TERM_COLOR.TERM_TEXT_OBFUSCATED);
  text = text.replace(/&l/gim, TERM_COLOR.TERM_TEXT_BOLD);
  text = text.replace(/&m/gim, TERM_COLOR.TERM_TEXT_STRIKETHROUGH);
  text = text.replace(/&n/gim, TERM_COLOR.TERM_TEXT_UNDERLINE);
  text = text.replace(/&o/gim, TERM_COLOR.TERM_TEXT_ITALIC);
  text = text.replace(/&r/gim, TERM_COLOR.TERM_RESET);

  const RegExpStringArr = [
    //blue
    ["\\d{1,3}%", "true", "false"],
    //green
    ["information", "info", "\\(", "\\)", "\\{", "\\}", '\\"', "&lt;", "&gt;", "-->", "->", ">>>"],
    //red
    ["Error", "Caused by", "panic"],
    //yellow
    ["WARNING", "Warn"]
  ];
  for (const k in RegExpStringArr) {
    for (const y in RegExpStringArr[k]) {
      const reg = new RegExp("(" + RegExpStringArr[k][y].replace(/ /gim, "&nbsp;") + ")", "igm");
      if (k === "0")
        //blue
        text = text.replace(reg, TERM_COLOR.TERM_TEXT_BLUE + "$1" + TERM_COLOR.TERM_RESET);
      if (k === "1")
        //green
        text = text.replace(reg, TERM_COLOR.TERM_TEXT_DARK_GREEN + "$1" + TERM_COLOR.TERM_RESET);
      if (k === "2")
        //red
        text = text.replace(reg, TERM_COLOR.TERM_TEXT_RED + "$1" + TERM_COLOR.TERM_RESET);
      if (k === "3")
        //yellow
        text = text.replace(reg, TERM_COLOR.TERM_TEXT_GOLD + "$1" + TERM_COLOR.TERM_RESET);
    }
  }
  // line ending symbol substitution
  text = text.replace(/\r\n/gm, TERM_COLOR.TERM_RESET + "\r\n");
  return text;
}
