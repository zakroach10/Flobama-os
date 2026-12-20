export type StaffNotification = {
  key: string;
  kind: "wall" | "schedule";
  title: string;
  summary: string;
  href: string;
};

export function notificationHref(kind: StaffNotification["kind"], eventId?: string) {
  return kind === "wall" ? "/screens" : eventId && /^[a-f\d-]{36}$/i.test(eventId) ? `/programming/${eventId}` : "/programming";
}

export function unreadStaffNotifications(items: readonly StaffNotification[], readKeys: readonly string[]) {
  const read = new Set(readKeys);
  return items.filter(item => !read.has(item.key)).length;
}

export function mergeStaffNotificationReadKeys(
  readKeys: readonly string[], items: readonly StaffNotification[],
) {
  return [...new Set([...readKeys,...items.map(item=>item.key)])].slice(-80);
}
