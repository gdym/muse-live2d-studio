import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n, type Locale } from '../i18n/translations';
import { GITHUB_REPO_URL } from './BrandLinkWithGuide';

type Copy = {
  title: string;
  hint: string;
  all: string;
  close: string;
};

const COPY: Record<Locale, Copy> = {
  'zh-CN': {
    title: '鸣谢',
    hint: '本 Studio 基于 Misakago 的开源项目 langcore-live2d-studio（AGPL-3.0）构建',
    all: '上游仓库',
    close: '收起',
  },
  'zh-TW': {
    title: '鳴謝',
    hint: '本 Studio 基於 Misakago 的開源專案 langcore-live2d-studio（AGPL-3.0）構建',
    all: '上游倉庫',
    close: '收起',
  },
  en: {
    title: 'Credits',
    hint: 'This studio is built on Misakago’s open-source langcore-live2d-studio (AGPL-3.0)',
    all: 'Upstream repository',
    close: 'Close',
  },
  ja: {
    title: 'クレジット',
    hint: 'この Studio は Misakago のオープンソース langcore-live2d-studio（AGPL-3.0）を基に構築されています',
    all: '上流リポジトリ',
    close: '閉じる',
  },
  ko: {
    title: '크레딧',
    hint: '이 스튜디오는 Misakago의 오픈소스 langcore-live2d-studio(AGPL-3.0)를 기반으로 제작되었습니다',
    all: '업스트림 저장소',
    close: '닫기',
  },
};

type Piece = {
  src: string;
  href: string;
  author: string;
  title: Record<Locale, string>;
};

const PIECES: Piece[] = [
  {
    src: './characters/muse/avatar.png',
    href: GITHUB_REPO_URL,
    author: 'Misakago / langcore-live2d-studio',
    title: {
      'zh-CN': '上游引擎与工作流',
      'zh-TW': '上游引擎與工作流',
      en: 'Upstream engine & workflow',
      ja: '上流エンジンとワークフロー',
      ko: '업스트림 엔진 및 워크플로',
    },
  },
];

interface WorkshopShelfProps {
  placement: 'desktop' | 'mobile';
  onOpenChange?: (open: boolean) => void;
}

export const WorkshopShelf: React.FC<WorkshopShelfProps> = ({ placement, onOpenChange }) => {
  const { locale } = useI18n();
  const copy = COPY[locale];
  const [open, setOpen] = useState(false);

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  const mobileBottom = 'calc(max(10px, env(safe-area-inset-bottom)) + 124px)';

  if (!open) {
    return (
      <div
        className={placement === 'desktop' ? 'fixed bottom-4 left-[292px] z-30' : 'fixed left-2.5 z-30'}
        style={placement === 'mobile' ? { bottom: mobileBottom } : undefined}
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          aria-label={`${copy.title}. ${copy.hint}`}
          className={`md3-interactive rounded-full flex items-center cursor-pointer max-w-[calc(100vw-20px)] ${
            placement === 'mobile' ? 'h-11 pl-1 pr-3.5 gap-2' : 'h-12 pl-1.5 pr-4 gap-2.5'
          }`}
          style={{
            background: 'var(--md-sys-color-primary)',
            color: 'var(--md-sys-color-on-primary)',
            boxShadow: '0 10px 28px color-mix(in srgb, var(--md-sys-color-primary) 42%, transparent)',
          }}
        >
          <span className="flex items-center shrink-0">
            {PIECES.map((piece, index) => (
              <img
                key={piece.href}
                src={piece.src}
                alt=""
                className={`rounded-full object-cover ${placement === 'mobile' ? 'w-7 h-7' : 'w-8 h-8'}`}
                style={{
                  marginLeft: index === 0 ? 0 : placement === 'mobile' ? -8 : -10,
                  boxShadow: '0 0 0 2px var(--md-sys-color-primary)',
                }}
                draggable={false}
              />
            ))}
          </span>
          <span className="text-left leading-tight min-w-0">
            <span className="block text-[13px] font-semibold tracking-[-0.01em] truncate">{copy.title}</span>
            {placement === 'desktop' && (
              <span className="block text-[10.5px] font-medium opacity-80 truncate">{copy.hint}</span>
            )}
          </span>
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label={copy.title}
      className={`fixed z-30 hig-material-elevated rounded-[20px] p-3 flex flex-col gap-2.5 ${
        placement === 'desktop'
          ? 'bottom-4 left-[292px] w-[min(560px,calc(100vw-640px))]'
          : 'left-2.5 right-2.5'
      }`}
      style={{
        ...(placement === 'mobile' ? { bottom: mobileBottom, maxHeight: '42dvh' } : {}),
        border: '1px solid var(--md-sys-color-primary)',
      }}
    >
      <div className="flex items-start justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold leading-tight" style={{ color: 'var(--md-sys-color-on-surface)' }}>
            {copy.title}
          </h2>
          <p className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
            {copy.hint}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={copy.close}
          className="md3-interactive w-7 h-7 rounded-full flex items-center justify-center cursor-pointer shrink-0 hover:bg-black/5 dark:hover:bg-white/10"
          style={{ color: 'var(--md-sys-color-on-surface-variant)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className={`grid gap-2 overflow-y-auto min-h-0 ${placement === 'desktop' ? 'grid-cols-4' : 'grid-cols-2'}`}>
        {PIECES.map((piece) => (
          <a
            key={piece.href}
            href={piece.href}
            target="_blank"
            rel="noopener noreferrer"
            className="md3-interactive group min-w-0 rounded-[12px] overflow-hidden"
            style={{ background: 'var(--md-sys-color-surface-container)' }}
          >
            <img
              src={piece.src}
              alt={piece.title[locale]}
              className="w-full aspect-[4/3] object-cover"
              draggable={false}
            />
            <span className="block px-1.5 py-1 min-w-0">
              <span className="block text-[11px] font-medium truncate" style={{ color: 'var(--md-sys-color-on-surface)' }}>
                {piece.title[locale]}
              </span>
              <span className="block text-[10px] truncate" style={{ color: 'var(--md-sys-color-primary)' }}>
                {piece.author}
              </span>
            </span>
          </a>
        ))}
      </div>

      <a
        href={GITHUB_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 text-[11.5px] font-medium underline-offset-2 hover:underline"
        style={{ color: 'var(--md-sys-color-primary)' }}
      >
        {copy.all}
      </a>
    </section>
  );
};
