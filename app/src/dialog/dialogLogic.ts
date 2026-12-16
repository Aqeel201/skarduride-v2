// Pure part of the themed dialog (unit tested in test/dialog.test.ts). Same shape as React Native's Alert.alert.
export type DialogButton = { text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
export type DialogOptions = { cancelable?: boolean; icon?: string; tone?: 'danger' | 'info' | 'success' };
export type DialogSpec = { id: number; title: string; message?: string; buttons: DialogButton[]; tone: 'danger' | 'info' | 'success'; icon: string; cancelable: boolean };

let seq = 0;
/** Normalise Alert.alert arguments: an OK button when none is given, cancel first (shown as the secondary button), tone + icon. */
export function buildDialog(title: string, message?: string, buttons?: DialogButton[], opts: DialogOptions = {}, okText = 'OK'): DialogSpec {
  const list = buttons && buttons.length ? buttons : [{ text: okText }];
  const cancel = list.filter(b => b.style === 'cancel');
  const rest = list.filter(b => b.style !== 'cancel');
  const danger = rest.some(b => b.style === 'destructive');
  const tone = opts.tone ?? (danger ? 'danger' : 'info');
  const icon = opts.icon ?? (tone === 'danger' ? '⚠️' : tone === 'success' ? '✅' : list.length > 1 ? '❔' : 'ℹ️');
  return { id: ++seq, title, message, buttons: [...rest, ...cancel], tone, icon, cancelable: opts.cancelable ?? true };
}

/** Backdrop tap / back button: runs the cancel button's handler if there is one (as Android does). */
export function dismissAction(spec: DialogSpec): (() => void) | undefined {
  return spec.buttons.find(b => b.style === 'cancel')?.onPress;
}

/** Simple FIFO so dialogs that open while one is showing are not lost (Alert.alert behaves the same). */
export class DialogQueue {
  items: DialogSpec[] = [];
  push(d: DialogSpec) { this.items.push(d); return this.items[0]; }
  shift() { this.items.shift(); return this.items[0] ?? null; }
  get current() { return this.items[0] ?? null; }
}
