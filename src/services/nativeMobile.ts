import { Capacitor } from '@capacitor/core';
import { Geolocation, Position } from '@capacitor/geolocation';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';

export const isNativePlatform = Capacitor.isNativePlatform();
export const currentPlatform = Capacitor.getPlatform(); // 'ios', 'android', or 'web'

/**
 * Initialize native device settings (Status Bar, Hardware Back Button, Notification Channels)
 */
export async function initNativeDevice(onBackButton?: () => void): Promise<void> {
  if (!isNativePlatform) return;

  try {
    // 1. Configure native Status Bar
    if (Capacitor.isPluginAvailable('StatusBar')) {
      await StatusBar.setStyle({ style: Style.Dark });
      if (currentPlatform === 'android') {
        await StatusBar.setBackgroundColor({ color: '#ffffff' });
        await StatusBar.setOverlaysWebView({ overlay: false });
      }
    }

    // 2. Android Hardware Back Button listener
    if (Capacitor.isPluginAvailable('App') && onBackButton) {
      App.addListener('backButton', () => {
        onBackButton();
      });
    }

    // 3. Register Native Notification Channel for Android
    if (Capacitor.isPluginAvailable('LocalNotifications') && currentPlatform === 'android') {
      await LocalNotifications.createChannel({
        id: 'handymap_digest',
        name: 'Daily Job Alerts & Route Reminders',
        description: 'Morning digest and urgent customer leads',
        importance: 5,
        visibility: 1,
        vibration: true
      });
    }
  } catch (err) {
    console.warn('Native device init error:', err);
  }
}

export type GpsErrorReason = 'permission_denied' | 'timeout' | 'unavailable' | 'unsupported';

export interface GpsPositionResult {
  coords: [number, number] | null;
  errorReason?: GpsErrorReason;
}

export function formatGpsErrorMessage(reason?: GpsErrorReason): string {
  if (reason === 'permission_denied') {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isIOS = /iPad|iPhone|iPod/.test(ua);
    if (isIOS) {
      return 'Location access is blocked.\n\nOn iPhone:\n1. Open Settings → Privacy & Security → Location Services → Safari Websites → choose "While Using the App".\n2. In Safari, tap "aA" (or page icon) in the address bar → Website Settings → Location → Allow.';
    }
    return 'Location access is blocked.\n\nTap the Lock / Tune icon next to the website address at the top of your browser → Permissions → Location → Allow, then try again.';
  }
  if (reason === 'timeout') {
    return 'GPS signal timed out. Please ensure Location Services are turned ON on your phone and try again.';
  }
  if (reason === 'unsupported') {
    return 'Location services are not supported on this browser or connection.';
  }
  return 'Could not detect your current GPS position. Please check that Location Services are enabled on your device.';
}

/**
 * Two-stage resilient GPS positioning:
 * 1. Attempts high-accuracy hardware satellite lock (accepting a fresh 15s fix).
 * 2. Automatically falls back to fast Wi-Fi / cellular positioning if indoors or satellite lock times out.
 */
export async function getDetailedCurrentPosition(): Promise<GpsPositionResult> {
  if (isNativePlatform && Capacitor.isPluginAvailable('Geolocation')) {
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        const req = await Geolocation.requestPermissions();
        if (req.location !== 'granted' && req.coarseLocation !== 'granted') {
          return { coords: null, errorReason: 'permission_denied' };
        }
      }
      try {
        const position = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 7000,
          maximumAge: 15000
        });
        return { coords: [position.coords.latitude, position.coords.longitude] };
      } catch {
        const fallbackPos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 300000
        });
        return { coords: [fallbackPos.coords.latitude, fallbackPos.coords.longitude] };
      }
    } catch (err: any) {
      console.warn('Native GPS error, falling back to browser:', err);
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('denied') || msg.includes('permission')) {
        return { coords: null, errorReason: 'permission_denied' };
      }
    }
  }

  // Browser / PWA Geolocation with 2-stage fallback
  if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
    const requestBrowserPosition = (options: PositionOptions): Promise<GeolocationPosition> =>
      new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, options);
      });

    try {
      // Stage 1: High-accuracy GPS
      const pos = await requestBrowserPosition({
        enableHighAccuracy: true,
        timeout: 7000,
        maximumAge: 15000
      });
      return { coords: [pos.coords.latitude, pos.coords.longitude] };
    } catch (err: any) {
      // Code 1 === PERMISSION_DENIED — do not retry, return immediately
      if (err && err.code === 1) {
        return { coords: null, errorReason: 'permission_denied' };
      }

      // Stage 2: Fast network / Wi-Fi / cell-tower fallback
      try {
        const fallbackPos = await requestBrowserPosition({
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 300000
        });
        return { coords: [fallbackPos.coords.latitude, fallbackPos.coords.longitude] };
      } catch (err2: any) {
        if (err2 && err2.code === 1) {
          return { coords: null, errorReason: 'permission_denied' };
        }
        if (err2 && err2.code === 3) {
          return { coords: null, errorReason: 'timeout' };
        }
        return { coords: null, errorReason: 'unavailable' };
      }
    }
  }

  return { coords: null, errorReason: 'unsupported' };
}

/**
 * High-accuracy device GPS tracking using native hardware GPS on iOS/Android
 */
export async function getNativeCurrentPosition(): Promise<[number, number] | null> {
  const res = await getDetailedCurrentPosition();
  return res.coords;
}

/**
 * Tactile Haptic Vibration feedback (Light, Medium, Heavy, Success, Warning)
 */
export async function triggerHapticFeedback(type: 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error' = 'light'): Promise<void> {
  if (!isNativePlatform || !Capacitor.isPluginAvailable('Haptics')) return;

  try {
    switch (type) {
      case 'light':
        await Haptics.impact({ style: ImpactStyle.Light });
        break;
      case 'medium':
        await Haptics.impact({ style: ImpactStyle.Medium });
        break;
      case 'heavy':
        await Haptics.impact({ style: ImpactStyle.Heavy });
        break;
      case 'success':
        await Haptics.notification({ type: NotificationType.Success });
        break;
      case 'warning':
        await Haptics.notification({ type: NotificationType.Warning });
        break;
      case 'error':
        await Haptics.notification({ type: NotificationType.Error });
        break;
    }
  } catch (err) {
    console.warn('Haptic trigger error:', err);
  }
}

/**
 * Native push / local notification dispatch for Morning Daily Digest & Urgent Reminders
 */
export async function scheduleNativeNotification(
  title: string,
  body: string,
  id: number = Math.floor(Math.random() * 100000),
  atDate?: Date
): Promise<boolean> {
  if (isNativePlatform && Capacitor.isPluginAvailable('LocalNotifications')) {
    try {
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') {
        const req = await LocalNotifications.requestPermissions();
        if (req.display !== 'granted') return false;
      }

      await LocalNotifications.schedule({
        notifications: [
          {
            id,
            title,
            body,
            schedule: atDate ? { at: atDate } : undefined,
            channelId: 'handymap_digest',
            smallIcon: 'ic_stat_notification',
            iconColor: '#2563eb'
          }
        ]
      });
      return true;
    } catch (err) {
      console.warn('Native LocalNotification error:', err);
    }
  }

  // Fallback to Web Notification API
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, { body, icon: '/favicon.ico' });
    return true;
  }

  return false;
}

/**
 * Native OS Share sheet (e.g. AirDrop, WhatsApp, Mail, Messages)
 */
export async function nativeShare(title: string, text: string, url?: string): Promise<boolean> {
  if (isNativePlatform && Capacitor.isPluginAvailable('Share')) {
    try {
      await Share.share({
        title,
        text,
        url,
        dialogTitle: 'Share with Client / Contractor'
      });
      return true;
    } catch (err) {
      console.warn('Native share error:', err);
    }
  }

  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return true;
    } catch {
      // User cancelled
    }
  }

  return false;
}
