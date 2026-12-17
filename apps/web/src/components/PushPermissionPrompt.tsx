import { BellRing } from 'lucide-react';
import { useState } from 'react';
import { apiRequest, getAccessToken } from '../api';
import { Banner, Button } from '../ui';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function isIosNonStandalone(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

export function PushPermissionPrompt() {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);

  if (typeof window === 'undefined' || !getAccessToken()) {
    return null;
  }

  if (isIosNonStandalone()) {
    return (
      <Banner tone="info" title="Live bus & reminder alerts on iPhone/iPad">
        Tap Share then <em>Add to Home Screen</em>, open the installed app, and tap Enable Alerts.
        (iOS Web Push requires an installed Home Screen PWA.)
      </Banner>
    );
  }

  if (typeof Notification === 'undefined') {
    return null;
  }

  if (Notification.permission === 'denied') {
    return (
      <div className="ui-muted" style={{ marginTop: 'var(--space-3)' }}>
        Browser push alerts are blocked in site settings; SMS confirmations will still be sent.
      </div>
    );
  }

  async function enablePush() {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setErrorMsg('Push notification permission was not granted.');
        return;
      }

      const vapidRes = await apiRequest<{ publicKey: string | null }>(
        '/notifications/vapid-public-key',
      );
      let subscriptionJson: Record<string, unknown> | null = null;
      let token = `web-perm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      if ('serviceWorker' in navigator && 'PushManager' in window && vapidRes.publicKey) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(
            vapidRes.publicKey,
          ) as unknown as BufferSource,
        });
        const serialized = sub.toJSON() as Record<string, unknown>;
        subscriptionJson = serialized;
        if (typeof serialized.endpoint === 'string') {
          token = serialized.endpoint;
        }
      }

      await apiRequest('/devices', {
        method: 'POST',
        body: JSON.stringify({
          token,
          platform: 'web',
          subscriptionJson,
        }),
      });
      setEnabled(true);
      setStatusMsg('Bus departure & delay alerts enabled on this device.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not enable push alerts');
    }
  }

  return (
    <div style={{ marginTop: 'var(--space-3)' }}>
      {errorMsg && <Banner tone="danger">{errorMsg}</Banner>}
      {statusMsg && <Banner tone="success">{statusMsg}</Banner>}
      {!enabled && (
        <Button variant="secondary" onClick={() => void enablePush()}>
          <BellRing size={16} aria-hidden="true" />
          <span>Enable Trip &amp; Bus Arrival Alerts</span>
        </Button>
      )}
    </div>
  );
}
