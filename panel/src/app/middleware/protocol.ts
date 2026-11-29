import Koa from "koa";
import { Stream } from "stream";
import { scrubBackendAddress } from "../utils/scrub_address";
import { logger } from "../service/log";
import VisualDataSubsystem from "../service/visual_data";
import { systemConfig } from "../setting";
import { getVersion } from "../version";

// Define standard response data format middleware
export async function middleware(
  ctx: Koa.ParameterizedContext<Koa.DefaultState, Koa.DefaultContext, any>,
  next: Function
): Promise<void> {
  // Increase the number of interface requests
  if (ctx.url.startsWith("/api/")) {
    VisualDataSubsystem.addRequestCount();
  }

  // Compatible with version 9.X API parameters
  if (ctx.query?.remote_uuid) ctx.query.daemonId = ctx.query.remote_uuid;
  if (ctx.query?.daemon_id) ctx.query.daemonId = ctx.query.daemon_id;

  // Pass the next middleware, any errors and return data will be processed according to the response protocol
  try {
    await next();
  } catch (error: any) {
    // 以前这里只把 error 塞进 ctx.body，不写任何日志，导致 5xx 在面板日志里
    // 完全不留痕迹（排查只能靠 nginx 状态码反推）。这里统一落一条 warn，
    // 带上请求方法/路径与错误原文，方便直接定位是哪个 handler 抛的。
    logger.warn(
      `[API ERROR] ${ctx.method} ${ctx.originalUrl || ctx.url} -> ${error?.message || String(error)}`
    );
    if (error?.stack) logger.warn(`[API ERROR STACK] ${error.stack}`);
    // 被 throw 出来的字符串也可能夹带节点地址，这里直接打码；
    // Error 对象交给下面的 Error 分支统一处理。
    ctx.body = typeof error === "string" ? scrubBackendAddress(error) : error;
  }

  // Third-party supply endpoints must answer with their own documented schema
  // (e.g. {"secrets": [...]}). They opt out of the {status, data, time} envelope
  // by setting ctx.state.rawResponse = true, otherwise the consuming platform
  // cannot find the payload it was promised.
  if (ctx.state?.rawResponse) {
    // Still surface unexpected failures as a clean 5xx JSON body instead of
    // letting an Error object (or a null body) reach the HTTP layer.
    if (ctx.body instanceof Error) {
      ctx.status = 500;
      ctx.body = JSON.stringify({
        error: scrubBackendAddress(ctx.body.message || "Internal Server Error")
      });
    } else if (ctx.status >= 500 || (ctx.status !== 401 && ctx.status !== 400 && (ctx.body === null || ctx.body === undefined))) {
      ctx.status = ctx.status >= 500 ? ctx.status : 500;
      ctx.body = JSON.stringify({ error: "Internal Server Error" });
    }
    return;
  }

  if (systemConfig?.crossDomain) {
    ctx.response.set("Access-Control-Allow-Origin", "*");
    ctx.response.set("Access-Control-Allow-Methods", "PUT, POST, GET, DELETE, OPTIONS");
    ctx.response.set(
      "Access-Control-Allow-Headers",
      "Content-Type, Content-Length, Authorization, Accept, X-Requested-With"
    );
  }
  ctx.response.set("X-Powered-By", "MCSManager");
  ctx.response.set("X-Version", getVersion());

  // Serialize and display when sending Error class
  if (ctx.body instanceof Error) {
    const error = ctx.body as Error;
    ctx.status = 500;
    ctx.body = JSON.stringify({
      status: ctx.status,
      // 节点地址不外泄：daemon 的原始错误常带 IP:端口
      data: scrubBackendAddress(error.message),
      time: new Date().getTime()
    });
    return;
  }

  // release all data streams
  if (ctx.body instanceof Stream) {
    return;
  }

  // 404 error code
  if (ctx.status == 404) {
    ctx.status = 404;
    ctx.body = JSON.stringify({
      status: ctx.status,
      data: "[404] Not Found",
      time: new Date().getTime()
    });
    return;
  }

  // When the response text is a string, use normal formatting
  if (typeof ctx.body == "string") {
    const status = ctx.status;
    // 只对错误响应打码：4xx/5xx 的字符串体才是错误文本。
    //
    // 2xx 的字符串体是正常业务数据，最典型的是控制台历史输出
    // （/api/protected_instance/outputlog）与布局配置。控制台里常常带着
    // 服务器公告、QQ 群、商店/第三方平台链接，甚至实例自己的公网地址 ——
    // 这些是用户自己要展示给玩家的内容，一律打码会把它们整段抹成
    // [地址已隐藏]，属于误伤。真实地址的防护由错误分支负责。
    const data = status >= 400 ? scrubBackendAddress(ctx.body) : ctx.body;
    ctx.body = JSON.stringify({
      status,
      data,
      time: new Date().getTime()
    });
    return;
  }

  // When the return result is empty, display processing failed
  if (ctx.body === null || ctx.body === false || ctx.body === undefined) {
    ctx.status = 500;
    ctx.body = JSON.stringify({
      status: 500,
      data: ctx.body || null,
      time: new Date().getTime()
    });
    return;
  }

  // normal data
  if (ctx.status == 200) {
    ctx.body = JSON.stringify({
      status: ctx.status,
      data: ctx.body,
      time: new Date().getTime()
    });
    return;
  }
}
