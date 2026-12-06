import React from 'react';
import { FolderOpen, Save, Trash2 } from 'lucide-react';
import { KaraokeProjectMeta } from '../types';
import { formatTime } from '../utils/lyrics';

interface LibraryPanelProps {
  projects: KaraokeProjectMeta[];
  currentProjectId: string;
  isSaving: boolean;
  onSaveCurrent: () => void;
  onLoadProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
}

export const LibraryPanel: React.FC<LibraryPanelProps> = ({
  projects,
  currentProjectId,
  isSaving,
  onSaveCurrent,
  onLoadProject,
  onDeleteProject,
}) => {
  const formatDate = (ts: number) => {
    try {
      return new Intl.DateTimeFormat('it-IT', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return '';
    }
  };

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-hidden divide-y divide-white/[0.08]">
      <section className="p-4 sm:p-5 space-y-3 shrink-0">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Libreria Progetti
          </h2>
          <p className="text-xs text-[#8D92A3] mt-0.5">
            Salva brano, testo sincronizzato e stile in locale sul dispositivo.
          </p>
        </div>

        <button
          type="button"
          onClick={onSaveCurrent}
          disabled={isSaving}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#FF3B5C] hover:bg-[#E53251] disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {isSaving ? 'Salvataggio...' : 'Salva progetto corrente'}
        </button>
      </section>

      <section className="flex-1 overflow-y-auto p-4 space-y-2">
        {projects.length === 0 ? (
          <div className="py-14 px-4 text-center space-y-2">
            <p className="text-sm font-medium text-[#D1D4DF]">
              Nessun karaoke salvato
            </p>
            <p className="text-xs text-[#8D92A3] leading-relaxed">
              Premi &ldquo;Salva progetto corrente&rdquo; per conservare audio,
              sincronizzazione e impostazioni grafiche e riaprirli quando vuoi.
            </p>
          </div>
        ) : (
          projects.map((proj) => {
            const isCurrent = proj.id === currentProjectId;
            return (
              <div
                key={proj.id}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isCurrent
                    ? 'bg-[#171922] border-[#FF3B5C]/45'
                    : 'bg-[#13151B] border-white/[0.08] hover:border-white/[0.18]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white truncate">
                      {proj.title || 'Senza titolo'}
                    </h3>
                    <p className="text-xs text-[#8D92A3] truncate mt-0.5">
                      {proj.artist || 'Artista'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onLoadProject(proj.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Apri
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      title="Elimina progetto"
                      className="p-1.5 rounded-lg text-[#757A8C] hover:text-[#FF3B5C] hover:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Clean unboxed metadata with typographic separators */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#757A8C] mt-2.5 tabular-nums">
                  <span>{formatTime(proj.duration)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{proj.lyrics.length} righe</span>
                  <span aria-hidden="true">·</span>
                  <span>{proj.style.aspectRatio}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDate(proj.updatedAt)}</span>
                </div>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
};
