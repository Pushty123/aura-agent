import { useEffect, useState } from 'react';

interface ToastMessage {
  text: string;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

/** Small message at the bottom of the screen. Send one with: window.dispatchEvent(new CustomEvent('aura-toast', { detail: 'text' })) */
export function Toast() {
  const [message, setMessage] = useState<ToastMessage | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      const detail = (e as CustomEvent<string | ToastMessage>).detail;
      setMessage(typeof detail === 'string' ? { text: detail } : detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 4500);
    };
    window.addEventListener('aura-toast', on);
    return () => {
      window.removeEventListener('aura-toast', on);
      clearTimeout(timer);
    };
  }, []);
  if (!message) return null;
  const action = message.onAction;
  return (
    <div className="toast" role="status" aria-live="polite">
      <span>{message.text}</span>
      {message.actionLabel && action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            setMessage(null);
            void Promise.resolve(action()).catch((error: unknown) => {
              toast(`Could not complete the toast action: ${error instanceof Error ? error.message : 'unknown error'}`);
            });
          }}
        >
          {message.actionLabel}
        </button>
      )}
    </div>
  );
}

export const toast = (text: string) => window.dispatchEvent(new CustomEvent('aura-toast', { detail: text }));

export const toastWithAction = (text: string, actionLabel: string, onAction: () => void | Promise<void>) =>
  window.dispatchEvent(new CustomEvent<ToastMessage>('aura-toast', {
    detail: { text, actionLabel, onAction },
  }));
