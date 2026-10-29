import { useAppStateStore } from "@/stores/useAppStateStore";
import { computed, type MaybeRefOrGetter, toValue } from "vue";

export function useInstancePermission(
  daemonId: MaybeRefOrGetter<string | undefined>,
  instanceId: MaybeRefOrGetter<string | undefined>
) {
  const { isAdmin, state } = useAppStateStore();
  const instance = computed(() =>
    state.userInfo?.instances?.find(
      (item) =>
        item.daemonId === toValue(daemonId) && item.instanceUuid === toValue(instanceId)
    )
  );
  // collaborationOwnerUuid 有值说明这个实例是别人共享给我的
  const isShared = computed(() => Boolean(instance.value?.collaborationOwnerUuid));
  const permissions = computed(() => new Set(instance.value?.collaborationPermissions || []));

  /**
   * 判定依据只有三条：
   * 1. 平台管理员
   * 2. 自己名下的实例（未被共享出去的）
   * 3. 协作成员被授予的具体权限
   */
  const can = (permission: string) =>
    computed(
      () =>
        isAdmin.value ||
        (!isShared.value && Boolean(instance.value)) ||
        permissions.value.has("*") ||
        permissions.value.has(permission)
    );

  return { instance, isShared, can };
}
