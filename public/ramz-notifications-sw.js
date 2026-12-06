const inbox = "/notifications";

self.addEventListener("push", (event) => {
  let content;
  try {
    content = event.data?.json();
  } catch {
    content = null;
  }
  event.waitUntil(self.registration.showNotification(content?.title || "RamzLIMS", {
    body: content?.body || "عندك إشعار جديد في البرنامج.",
    icon: "/ramz-notification-192.png",
    badge: "/ramz-notification-192.png",
    tag: content?.delivery ? `ramz-inbox-${content.delivery}` : "ramz-inbox",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(inbox, self.location.origin).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((windowClient) => windowClient.url === url);
    if (existing) {
      await existing.focus();
    } else {
      await self.clients.openWindow(url);
    }
  })());
});
