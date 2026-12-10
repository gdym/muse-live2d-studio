import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Sparkles, X } from 'lucide-react';
import { useI18n } from '../i18n/translations';

// Upstream credit: this studio is built on Misakago's langcore-live2d-studio (AGPL-3.0).
export const GITHUB_REPO_URL = 'https://github.com/Misakago/langcore-live2d-studio';

const GUIDE_DISMISSED_KEY = 'live2d-studio-brand-guide-dismissed';
const PRESENCE_ID_KEY = 'live2d-studio-presence-id';

function readGuideDismissed(): boolean {
  try {
    return window.localStorage.getItem(GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function useOnlineCount(): number | null {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    // crypto.randomUUID only exists in secure contexts; fall back to a
    // Math.random id so the app still renders on plain-http embeds.
    const newPresenceId = () =>
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    let id = '';
    try {
      id = window.sessionStorage.getItem(PRESENCE_ID_KEY) ?? '';
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) {
        id = newPresenceId();
        window.sessionStorage.setItem(PRESENCE_ID_KEY, id);
      }
    } catch {
      id = newPresenceId();
    }

    let cancelled = false;
    const beat = async () => {
      try {
        const res = await fetch('/api/presence', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as { count?: unknown };
        if (!cancelled && typeof data.count === 'number') setCount(data.count);
      } catch {
        // Leave the badge hidden when presence is unreachable.
      }
    };

    void beat();
    const timer = window.setInterval(() => void beat(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  return count;
}

const BRAND_ICON_CLASS = 'w-4 h-4 shrink-0';

const BrandIcon: React.FC<{ path: string; className?: string; color?: string }> = ({
  path,
  className = BRAND_ICON_CLASS,
  color,
}) => (
  <svg viewBox="0 0 24 24" fill={color ?? 'currentColor'} aria-hidden="true" className={className}>
    <path d={path} />
  </svg>
);

export const GitHubLogoIcon: React.FC<{ className?: string }> = ({ className }) => (
  <BrandIcon
    className={className}
    path="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
  />
);

interface BrandLinkWithGuideProps {
  suffix?: string;
  compact?: boolean;
}

export const BrandLinkWithGuide: React.FC<BrandLinkWithGuideProps> = React.memo(({ suffix, compact = false }) => {
  const { t } = useI18n();
  const [showGuide, setShowGuide] = useState(false);
  const guideTimerRef = useRef<number | undefined>(undefined);
  const targetUrl = GITHUB_REPO_URL;

  useEffect(() => {
    if (readGuideDismissed()) return;
    const timer = window.setTimeout(() => {
      guideTimerRef.current = undefined;
      setShowGuide(true);
    }, 850);
    guideTimerRef.current = timer;
    return () => window.clearTimeout(timer);
  }, []);

  const dismiss = () => {
    window.clearTimeout(guideTimerRef.current);
    setShowGuide(false);
  };

  const dontShowAgain = () => {
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
    } catch {
      // Ignore private-mode storage failures and still close this visit.
    }
    dismiss();
  };

  return (
    <div className="relative flex items-center gap-1.5 min-w-0">
      <a
        href={targetUrl}
        target="_blank"
        rel="noopener noreferrer"
        onClick={dismiss}
        className={`relative inline-flex items-center gap-0.5 font-bold tracking-[-0.015em] hover:underline shrink-0 rounded-full transition-shadow ${
          compact ? 'text-[13px] px-1 py-0.5 -ml-0.5' : 'text-[14px] px-1.5 py-0.5 -ml-1.5'
        }`}
        style={{
          color: 'var(--md-sys-color-primary)',
          boxShadow: showGuide ? '0 0 0 2px var(--md-sys-color-primary-container)' : 'none',
          background: showGuide ? 'var(--md-sys-color-primary-container)' : 'transparent',
        }}
        title={targetUrl}
      >
        <span>Muse</span>
        {!compact && <ArrowUpRight className="w-3.5 h-3.5 opacity-80" />}
      </a>

      {suffix && (
        <h1 className="text-[14px] font-semibold tracking-[-0.015em] truncate">{suffix}</h1>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-label={t.guideTitle}
          className="absolute left-0 top-full mt-3 z-50 w-[320px] p-3 rounded-[16px]"
          style={{
            background: 'var(--md-sys-color-surface-container-lowest)',
            boxShadow: 'var(--hig-shadow-lg)',
            border: '1px solid var(--md-sys-color-primary)',
          }}
        >
          {/* Upward pointer caret aligned directly under the brand link */}
          <div
            className="absolute -top-1.5 left-6 w-3 h-3 rotate-45"
            style={{
              background: 'var(--md-sys-color-surface-container-lowest)',
              borderTop: '1px solid var(--md-sys-color-primary)',
              borderLeft: '1px solid var(--md-sys-color-primary)',
            }}
          />

          <div className="relative flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles
                className="w-3.5 h-3.5 shrink-0"
                style={{ color: 'var(--md-sys-color-primary)' }}
              />
              <span className="text-[12.5px] font-semibold leading-tight truncate">{t.guideTitle}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <a
                href={targetUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={dismiss}
                className="md3-interactive inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11.5px] font-semibold"
                style={{
                  background: 'var(--md-sys-color-primary)',
                  color: 'var(--md-sys-color-on-primary)',
                }}
              >
                <span>{t.guideCta}</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </a>
              <button
                type="button"
                onClick={dismiss}
                aria-label={t.guideDismiss}
                className="w-5 h-5 rounded-full flex items-center justify-center cursor-pointer opacity-70 hover:opacity-100 shrink-0"
                style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-1 flex items-start justify-between gap-2">
            <p
              className="min-w-0 text-[11.5px] leading-snug"
              style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
            >
              {t.guideDesc}
            </p>
            <button
              type="button"
              onClick={dontShowAgain}
              className="shrink-0 text-[11px] font-medium underline underline-offset-2 cursor-pointer opacity-80 hover:opacity-100 whitespace-nowrap"
              style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
            >
              {t.guideDontShow}
            </button>
          </div>

        </div>
      )}
    </div>
  );
});
