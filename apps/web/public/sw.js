// PWA service worker for offline shell readiness and Web Push notifications (Phase 6)
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = { title: 'Bus Booking Update', body: 'Check your ticket for details.' };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed.title === 'string') {
        payload = {
          title: parsed.title,
          body: typeof parsed.body === 'string' ? parsed.body : payload.body,
        };
      }
    } catch {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: 'bus-booking-alert',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/my-bookings'));
});
