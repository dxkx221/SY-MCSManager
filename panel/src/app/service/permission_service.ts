import userSystem from "./user_service";
import { User } from "../entity/user";
import collaborationService from "./collaboration_service";

export function isHaveInstance(user: User, daemonId: string, instanceUuid: string) {
  if (isTopPermission(user)) return true;
  if (user && user.instances) {
    for (const v of user.instances) {
      if (daemonId === v.daemonId && instanceUuid === v.instanceUuid) return true;
    }
  }
  if (collaborationService.hasInstanceAccess(user.uuid, daemonId, instanceUuid)) return true;
  return false;
}

export function hasInstancePermissionByUuid(uuid: string, daemonId: string, instanceUuid: string, permission: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  if (isTopPermission(user)) return true;
  if (user.instances?.some((item) => item.daemonId === daemonId && item.instanceUuid === instanceUuid)) return true;
  return collaborationService.hasInstanceAccess(uuid, daemonId, instanceUuid, permission);
}

export function isTopPermission(user: User) {
  if (!user) return false;
  return user.permission >= 10;
}

export function isTopPermissionByUuid(uuid: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  return isTopPermission(user);
}

export function isHaveInstanceByUuid(uuid: string, daemonId: string, instanceUuid: string) {
  const user = userSystem.getInstance(uuid);
  if (!user) return false;
  return isHaveInstance(user, daemonId, instanceUuid);
}

export function getUserByUserName(userName: string) {
  return userSystem.getUserByUserName(userName);
}
