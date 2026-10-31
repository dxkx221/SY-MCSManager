import { $t } from "../../../i18n";
import { DefaultDocker } from "../../../service/docker_service";
import logger from "../../../service/log";
import { sleep } from "../../../tools/time";
import Instance from "../../instance/instance";
import InstanceCommand from "../base/command";

export function checkDockerName(name: string) {
  const asciiRegex = /^[\x00-\x7F]+$/;
  return asciiRegex.test(name);
}

export async function checkImage(name: string) {
  try {
    if (!checkDockerName(name)) {
      logger.warn(`Invalid Docker image name format: ${name}`);
      return false;
    }
    const docker = new DefaultDocker();
    const image = docker.getImage(name);
    const info = await image.inspect();
    return info.Size > 0 ? true : false;
  } catch (error: any) {
    // Image doesn't exist locally or Docker daemon error
    if (error?.statusCode === 404) {
      // Image not found - this is expected if image hasn't been pulled yet
      return false;
    }
    logger.debug(`Failed to check image ${name}:`, error?.message || error);
    return false;
  }
}

/**
 * 终端展示用占位符：实例终端对「协作成员 / 观察者」均可见，
 * 而镜像名本身就足以暴露服务类型、私有仓库地址与业务结构，
 * 所以终端里一律不输出真实镜像名，只在节点日志中保留原文供运维排查。
 */
const IMAGE_MASK = "***";

/** 把任意文本中出现的镜像名替换成占位符（覆盖带 tag、带 digest、只用仓库名等写法） */
export function redactImage(text: string, imageName: string): string {
  if (!text) return text;
  const variants = new Set<string>();
  const full = (imageName || "").trim();
  if (full) variants.add(full);
  const noDigest = full.split("@")[0];
  const noTag = noDigest.replace(/:[^/:]*$/, "");
  if (noTag) variants.add(noTag);
  const repoOnly = noTag.split("/").slice(1).join("/");
  if (repoOnly.includes("/")) variants.add(repoOnly);
  let out = text;
  for (const v of Array.from(variants).sort((a, b) => b.length - a.length)) {
    if (v.length >= 3) out = out.split(v).join(IMAGE_MASK);
  }
  return out;
}

export default class DockerPullCommand extends InstanceCommand {
  constructor(private imageName?: string) {
    super("DockerPullCommand");
  }

  private stopFlag = false;

  private stopped(instance: Instance) {
    this.stopFlag = true;
    instance.asynchronousTask = undefined;
  }

  private async awaitImageDone(instance: Instance, name: string) {
    let count = 0;
    const maxAttempts = 20 * 30; // 20 minutes total (30 attempts * 3 seconds)

    while (true) {
      count++;
      instance.println("CONTAINER", $t("TXT_CODE_977cb449"));

      if (await checkImage(name)) {
        logger.info(`Image ${name} successfully pulled and verified`);
        return true;
      }

      if (count >= maxAttempts) {
        const errorMsg = $t("TXT_CODE_4cc91afe");
        logger.error(
          `Timeout waiting for image ${name} to be available after ${maxAttempts} attempts`
        );
        instance.println("ERROR", errorMsg);
        throw new Error(errorMsg);
      }

      if (this.stopFlag) {
        const errorMsg = $t("TXT_CODE_361a79c6");
        logger.warn(`Image pull for ${name} was stopped by user`);
        instance.println("ERROR", errorMsg);
        throw new Error(errorMsg);
      }

      await sleep(3000);
    }
  }

  async exec(instance: Instance) {
    const imageName = this.imageName || instance.config.docker.image;
    if (!imageName) {
      const errorMsg = $t("TXT_CODE_17be5f70");
      logger.error(`Docker pull failed: ${errorMsg}`);
      throw new Error(errorMsg);
    }

    const cachedStartCount = instance.startCount;

    // Always re-pull to ensure latest image; remove existing image first to force fresh pull
    if (await checkImage(imageName)) {
      try {
        const docker = new DefaultDocker();
        const img = docker.getImage(imageName);
        await img.remove({ force: true });
        logger.info(`Removed existing image ${imageName} to force fresh pull`);
      } catch (e: any) {
        logger.warn(`Failed to remove existing image ${imageName}, will pull anyway:`, e?.message || e);
      }
    }

    try {
      const docker = new DefaultDocker();
      instance.println("CONTAINER", $t("TXT_CODE_2fa46b8c") + IMAGE_MASK);
      instance.asynchronousTask = this;

      logger.info(`Starting Docker pull for image: ${imageName}`);

      const stream = await docker.pull(imageName, {});

      let streamError: Error | null = null;
      let hasError = false;

      // wait for the stream to complete and handle errors
      await new Promise<void>((resolve, reject) => {
        stream.on("data", (data: Buffer | string) => {
          try {
            // Docker pull stream sends JSON objects as strings (one per line)
            const dataStr = data.toString();
            const lines = dataStr.split("\n").filter((line) => line.trim());

            for (const line of lines) {
              try {
                const jsonData = JSON.parse(line);

                // progress information
                if (jsonData.status) {
                  const progress = jsonData.progress
                    ? `${jsonData.status} ${jsonData.progress}`
                    : jsonData.status;
                  instance.println("CONTAINER", redactImage(progress, imageName));
                  logger.debug(`Docker pull progress: ${progress}`);
                }

                if (jsonData.error) {
                  hasError = true;
                  const errorMsg = jsonData.error;
                  const errorDetail = jsonData.errorDetail?.message || jsonData.error;

                  logger.error(`Docker pull stream error: ${errorMsg}`, errorDetail);

                  // handle specific error types
                  if (
                    errorMsg.includes("no matching manifest") ||
                    errorMsg.includes("manifest unknown") ||
                    errorDetail?.includes("no matching manifest")
                  ) {
                    // extract platform information if available
                    const platformMatch =
                      errorMsg.match(/linux\/(\w+)/) || errorDetail?.match(/linux\/(\w+)/);
                    const platform = platformMatch
                      ? platformMatch[0]
                      : $t("TXT_CODE_docker_pull_requested_platform");

                    streamError = new Error(
                      $t("TXT_CODE_docker_pull_platform_mismatch", {
                        platform,
                        imageName: IMAGE_MASK
                      })
                    );
                  } else if (
                    errorMsg.includes("404") ||
                    errorMsg.includes("not found") ||
                    errorMsg.includes("repository does not exist")
                  ) {
                    streamError = new Error(
                      $t("TXT_CODE_docker_pull_image_not_found", { imageName: IMAGE_MASK })
                    );
                  } else if (
                    errorMsg.includes("401") ||
                    errorMsg.includes("unauthorized") ||
                    errorMsg.includes("authentication required")
                  ) {
                    streamError = new Error($t("TXT_CODE_docker_pull_auth_failed", { imageName: IMAGE_MASK }));
                  } else if (errorMsg.includes("403") || errorMsg.includes("forbidden")) {
                    streamError = new Error(
                      $t("TXT_CODE_docker_pull_access_forbidden", { imageName: IMAGE_MASK })
                    );
                  } else {
                    const errorText = errorDetail
                      ? $t("TXT_CODE_docker_pull_generic_error_with_detail", {
                          errorMsg: redactImage(errorMsg, imageName),
                          errorDetail: redactImage(errorDetail, imageName)
                        })
                      : $t("TXT_CODE_docker_pull_generic_error", {
                          errorMsg: redactImage(errorMsg, imageName)
                        });
                    streamError = new Error(errorText);
                  }
                }
              } catch (parseError) {
                // not JSON, just log it as a string message
                logger.debug(`Docker pull non-JSON data: ${line}`);
              }
            }
          } catch (error: any) {
            logger.debug(`Error parsing Docker pull stream data:`, error);
          }
        });

        stream.on("error", (error: any) => {
          hasError = true;
          logger.error(`Docker pull stream error event:`, error);
          streamError = new Error(
            `Docker pull stream error: ${redactImage(
              error?.message || error?.toString() || String(error),
              imageName
            )}`
          );
        });

        stream.on("end", () => {
          logger.info(`Docker pull stream ended for image: ${imageName}`);
          if (streamError) {
            reject(streamError);
          } else {
            resolve();
          }
        });

        stream.on("close", () => {
          if (!hasError && !streamError) {
            logger.info(`Docker pull stream closed for image: ${imageName}`);
            resolve();
          }
        });
      });

      await this.awaitImageDone(instance, imageName);
      if (cachedStartCount !== instance.startCount) {
        logger.warn(`Instance ${instance.instanceUuid} start count changed during pull, aborting`);
        return;
      }
      instance.println("CONTAINER", $t("TXT_CODE_c68b0bef"));
      logger.info(`Successfully pulled Docker image: ${imageName}`);
    } catch (err: any) {
      if (cachedStartCount !== instance.startCount) {
        logger.warn(
          `Instance ${instance.instanceUuid} start count changed during pull, ignoring error`
        );
        return;
      }

      const errMsg = err?.message || err?.toString() || String(err);
      let errorMessage: string;

      // common docker pull errors
      if (
        errMsg.includes("404") ||
        errMsg.includes("not found") ||
        errMsg.includes("repository does not exist")
      ) {
        errorMessage = $t("TXT_CODE_docker_pull_image_not_found", { imageName: IMAGE_MASK });
        logger.error(`Docker pull failed - image not found: ${imageName}`);
        instance.println("ERROR", errorMessage);
      } else if (
        errMsg.includes("401") ||
        errMsg.includes("unauthorized") ||
        errMsg.includes("authentication required")
      ) {
        errorMessage = $t("TXT_CODE_docker_pull_auth_failed", { imageName: IMAGE_MASK });
        logger.error(`Docker pull failed - authentication error: ${imageName}`);
        instance.println("ERROR", errorMessage);
      } else if (errMsg.includes("403") || errMsg.includes("forbidden")) {
        errorMessage = $t("TXT_CODE_docker_pull_access_forbidden", { imageName: IMAGE_MASK });
        logger.error(`Docker pull failed - access forbidden: ${imageName}`);
        instance.println("ERROR", errorMessage);
      } else if (
        errMsg.includes("network") ||
        errMsg.includes("ECONNREFUSED") ||
        errMsg.includes("ENOTFOUND")
      ) {
        errorMessage = $t("TXT_CODE_docker_pull_network_error", { imageName: IMAGE_MASK });
        logger.error(`Docker pull failed - network error: ${imageName}`, err);
        instance.println("ERROR", errorMessage);
      } else if (errMsg.includes("no space left") || errMsg.includes("disk full")) {
        errorMessage = $t("TXT_CODE_docker_pull_disk_space_error", { imageName: IMAGE_MASK });
        logger.error(`Docker pull failed - disk space: ${imageName}`);
        instance.println("ERROR", errorMessage);
      } else if (
        errMsg.includes("no matching manifest") ||
        errMsg.includes("platform") ||
        errMsg.includes("architecture") ||
        errMsg.includes("os/arch") ||
        errMsg.includes("manifest unknown")
      ) {
        // extract platform info if available
        const platformMatch = errMsg.match(/linux\/(\w+)/);
        const platform = platformMatch
          ? platformMatch[0]
          : $t("TXT_CODE_docker_pull_requested_platform");
        errorMessage = $t("TXT_CODE_docker_pull_platform_mismatch", {
          platform,
          imageName: IMAGE_MASK
        });
        logger.error(`Docker pull failed - platform mismatch: ${imageName}`, errMsg);
        instance.println("ERROR", errorMessage);
      } else {
        // generic error with original message
        errorMessage = $t("TXT_CODE_docker_pull_generic_error_fallback", {
          errMsg: redactImage(errMsg, imageName)
        });
        logger.error(`Docker pull failed for ${imageName}:`, err);
        instance.println("ERROR", errorMessage);
      }

      throw new Error(errorMessage);
    } finally {
      this.stopped(instance);
    }
  }

  async stop(instance: Instance): Promise<void> {
    this.stopped(instance);
  }
}
