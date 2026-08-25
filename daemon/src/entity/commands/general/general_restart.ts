import { $t } from "../../../i18n";
import { sleep } from "../../../tools/time";
import Instance from "../../instance/instance";
import InstanceCommand from "../base/command";

export default class GeneralRestartCommand extends InstanceCommand {
  constructor() {
    super("GeneralRestartCommand");
  }

  async exec(instance: Instance) {
    let restartLockHeld = false;
    try {
      instance.ignoreEventTaskOnce();
      instance.println("INFO", $t("TXT_CODE_restart.start"));
      instance.setLock(true);
      restartLockHeld = true;
      try {
        await instance.execPreset("stop");
      } catch (error) {
        // ignore error
      }
      const startCount = instance.startCount;
      while (true) {
        await sleep(1000);
        if (startCount !== instance.startCount) {
          throw new Error($t("TXT_CODE_restart.error1"));
        }
        if (
          instance.status() !== Instance.STATUS_STOPPING &&
          instance.status() !== Instance.STATUS_STOP
        ) {
          throw new Error($t("TXT_CODE_restart.error2"));
        }
        if (instance.status() === Instance.STATUS_STOP) {
          instance.println("INFO", $t("TXT_CODE_restart.restarting"));
          instance.setLock(false);
          restartLockHeld = false;
          return await instance.execPreset("start");
        }
      }
    } catch (error: any) {
      if (restartLockHeld) instance.setLock(false);
      return instance.failure(error);
    }
  }
}
