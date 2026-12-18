import React, { useRef, useState } from 'react';
import { BookOpen, Play, Plus, Square, Trash2, Upload } from 'lucide-react';
import type { TargetWordAudioVariation, TargetWordReferenceEntry } from '../types/qc';

interface PronunciationReferenceEditorProps {
  entries: TargetWordReferenceEntry[];
  onChange: React.Dispatch<React.SetStateAction<TargetWordReferenceEntry[]>>;
  inferAudioMimeType: (file: File) => string;
}

const IPA_QUICK_SYMBOLS = [
  'ˈ', 'ˌ', 'ː', 'ə', 'ɛ', 'ɪ', 'ʊ', 'ʌ', 'æ', 'ɑ', 'ɔ', 'ʃ', 'ʒ', 'θ', 'ð', 'ŋ', 'ɹ', 'tʃ', 'dʒ',
];

function parseBulkImportText(raw: string): Array<{ word: string; ipa: string }> {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // Try JSON first
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.targetWords)
          ? parsed.targetWords
          : Array.isArray(parsed?.entries)
            ? parsed.entries
            : [];
      return arr
        .map((item: any) => ({
          word: String(item?.word ?? item?.targetWord ?? item?.term ?? '').trim(),
          ipa: String(item?.ipa ?? item?.phonetic ?? '').trim(),
        }))
        .filter((x: { word: string; ipa: string }) => x.word.length > 0);
    } catch {
      // Fall through to CSV parser
    }
  }

  // Parse CSV / TSV lines
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const results: Array<{ word: string; ipa: string }> = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const parts: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (ch === '"') {
        if (inQuotes && line[c + 1] === '"') {
          current += '"';
          c++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if ((ch === ',' || ch === '\t') && !inQuotes) {
        parts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    parts.push(current.trim());

    const word = (parts[0] || '').trim();
    const ipa = (parts[1] || '').trim();

    if (
      i === 0 &&
      /^(word|target[\s_]*word|term)$/i.test(word) &&
      /^(ipa|phonetic|pronunciation)$/i.test(ipa)
    ) {
      continue;
    }

    if (word) {
      results.push({ word, ipa });
    }
  }

  return results;
}

export const PronunciationReferenceEditor: React.FC<PronunciationReferenceEditorProps> = ({
  entries,
  onChange,
  inferAudioMimeType,
}) => {
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [activeIpaRowId, setActiveIpaRowId] = useState<string | null>(null);
  const [playingVarId, setPlayingVarId] = useState<string | null>(null);

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);

  const addEmptyRow = () => {
    const id = `tw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    onChange((prev) => [...prev, { id, word: '', ipa: '', variations: [] }]);
  };

  const updateRowField = (id: string, field: 'word' | 'ipa', value: string) => {
    onChange((prev) =>
      prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    );
  };

  const appendIpaSymbol = (id: string, symbol: string) => {
    onChange((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ipa: `${row.ipa}${symbol}` } : row)),
    );
  };

  const removeRow = (id: string) => {
    onChange((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) {
        target.variations.forEach((v) => URL.revokeObjectURL(v.objectUrl));
      }
      return prev.filter((r) => r.id !== id);
    });
  };

  const addVariationsToRow = (id: string, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const newVars: TargetWordAudioVariation[] = files.map((file) => ({
      id: `var-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      name: file.name,
      sizeBytes: file.size,
      mimeType: inferAudioMimeType(file),
      objectUrl: URL.createObjectURL(file),
    }));

    onChange((prev) =>
      prev.map((row) =>
        row.id === id ? { ...row, variations: [...row.variations, ...newVars] } : row,
      ),
    );
  };

  const removeVariation = (rowId: string, varId: string) => {
    if (playingVarId === varId && audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      setPlayingVarId(null);
    }
    onChange((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const target = row.variations.find((v) => v.id === varId);
        if (target) URL.revokeObjectURL(target.objectUrl);
        return {
          ...row,
          variations: row.variations.filter((v) => v.id !== varId),
        };
      }),
    );
  };

  const togglePlayVariation = (variation: TargetWordAudioVariation) => {
    const audio = audioPreviewRef.current;
    if (!audio) return;

    if (playingVarId === variation.id) {
      audio.pause();
      setPlayingVarId(null);
      return;
    }

    audio.src = variation.objectUrl;
    audio.play().then(() => setPlayingVarId(variation.id)).catch(() => setPlayingVarId(null));
  };

  const applyImportedItems = (items: Array<{ word: string; ipa: string }>, mode: 'merge' | 'replace') => {
    if (items.length === 0) {
      setImportFeedback('No valid Target Word rows found. Use CSV ("Xavier,/ˈzeɪviər/") or JSON array.');
      return;
    }

    onChange((prev) => {
      if (mode === 'replace') {
        prev.forEach((r) => r.variations.forEach((v) => URL.revokeObjectURL(v.objectUrl)));
        return items.map((item) => ({
          id: `tw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          word: item.word,
          ipa: item.ipa,
          variations: [],
        }));
      }

      const next = [...prev];
      for (const item of items) {
        const existingIdx = next.findIndex(
          (r) => r.word.trim().toLowerCase() === item.word.toLowerCase(),
        );
        if (existingIdx >= 0) {
          next[existingIdx] = {
            ...next[existingIdx],
            ipa: item.ipa || next[existingIdx].ipa,
          };
        } else {
          next.push({
            id: `tw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            word: item.word,
            ipa: item.ipa,
            variations: [],
          });
        }
      }
      return next;
    });

    setImportFeedback(`Imported ${items.length} Target Word${items.length === 1 ? '' : 's'}.`);
    setImportText('');
    setShowImportDrawer(false);
  };

  const handleImportFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const text = await fileList[0].text();
    const parsed = parseBulkImportText(text);
    applyImportedItems(parsed, 'merge');
  };

  const exportLexiconJson = () => {
    const clean = entries
      .filter((e) => e.word.trim())
      .map((e) => ({ word: e.word.trim(), ipa: e.ipa.trim() }));
    const blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pronunciation-reference-lexicon.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4">
      <audio ref={audioPreviewRef} onEnded={() => setPlayingVarId(null)} />

      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <BookOpen className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            4. Pronunciation Reference
          </h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowImportDrawer((s) => !s);
              setImportFeedback(null);
            }}
            className="text-xs text-blue-600 dark:text-cyan-400 hover:underline whitespace-nowrap"
          >
            {showImportDrawer ? 'Close Import' : 'Import CSV/JSON'}
          </button>
          {entries.length > 0 && (
            <button
              type="button"
              onClick={exportLexiconJson}
              className="text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
            >
              Export
            </button>
          )}
        </div>
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
        Define proper nouns, abbreviations, or numbers with IPA spellings and reference pronunciation clips. Words &amp; IPA auto-save locally.
      </p>

      <input
        ref={importFileRef}
        type="file"
        accept=".csv,.tsv,.json,.txt"
        className="hidden"
        onChange={(e) => {
          handleImportFile(e.target.files);
          e.target.value = '';
        }}
      />

      {showImportDrawer && (
        <div className="mb-3 p-3 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              Bulk Import Target Words
            </span>
            <button
              type="button"
              onClick={() => importFileRef.current?.click()}
              className="text-blue-600 dark:text-cyan-400 hover:underline font-medium"
            >
              Upload .csv / .json file
            </button>
          </div>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={4}
            placeholder={'Xavier,/ˈzeɪviər/\nSihael,/siˈheɪl/\nSUV,/ˌɛs.juːˈviː/'}
            className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 font-mono text-[11px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          {importFeedback && (
            <div className="text-[11px] text-amber-700 dark:text-amber-400">{importFeedback}</div>
          )}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => applyImportedItems(parseBulkImportText(importText), 'replace')}
              className="px-2.5 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Replace List
            </button>
            <button
              type="button"
              onClick={() => applyImportedItems(parseBulkImportText(importText), 'merge')}
              className="px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-700 text-white"
            >
              Merge Rows
            </button>
          </div>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-md p-4 text-center bg-slate-50/60 dark:bg-slate-950/30">
          <div className="text-xs text-slate-600 dark:text-slate-400 mb-2">
            No Target Words configured. General Pronunciation (A) still runs automatically.
          </div>
          <button
            type="button"
            onClick={addEmptyRow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Target Word
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry, idx) => {
            const missingWord = !entry.word.trim();
            const missingIpa = !entry.ipa.trim();
            const missingAudio = entry.variations.length === 0;

            return (
              <div
                key={entry.id}
                className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono">
                    Word #{idx + 1}
                    {missingWord
                      ? ' · Enter word'
                      : missingIpa && missingAudio
                        ? ' · Needs IPA & audio'
                        : missingIpa
                          ? ' · Needs IPA'
                          : missingAudio
                            ? ' · Attach reference audio'
                            : ' · Ready'}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeRow(entry.id)}
                    className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 p-0.5"
                    aria-label={`Delete target word ${entry.word || idx + 1}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Target Word
                    </label>
                    <input
                      type="text"
                      value={entry.word}
                      onChange={(e) => updateRowField(entry.id, 'word', e.target.value)}
                      placeholder="e.g. Xavier"
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-slate-500 dark:text-slate-400">
                        IPA Spelling
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveIpaRowId((cur) => (cur === entry.id ? null : entry.id))
                        }
                        className="text-[10px] text-blue-600 dark:text-cyan-400 hover:underline"
                      >
                        {activeIpaRowId === entry.id ? 'Hide IPA' : 'IPA Keys'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={entry.ipa}
                      onChange={(e) => updateRowField(entry.id, 'ipa', e.target.value)}
                      placeholder="e.g. /ˈzeɪviər/"
                      className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                </div>

                {activeIpaRowId === entry.id && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {IPA_QUICK_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => appendIpaSymbol(entry.id, sym)}
                        className="px-1.5 py-0.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                )}

                {/* Reference Audio Variations for this Target Word */}
                <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Reference Audio Variations ({entry.variations.length})
                    </span>
                    <label className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-cyan-400 hover:underline cursor-pointer">
                      <Upload className="w-3 h-3" />
                      <span>Upload Audio(s)</span>
                      <input
                        type="file"
                        multiple
                        accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.webm"
                        className="hidden"
                        onChange={(e) => {
                          addVariationsToRow(entry.id, e.target.files);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>

                  {entry.variations.length > 0 && (
                    <div className="space-y-1">
                      {entry.variations.map((v, vIdx) => (
                        <div
                          key={v.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px]"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => togglePlayVariation(v)}
                              className="h-5 w-5 shrink-0 inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              aria-label={playingVarId === v.id ? 'Stop variation' : 'Play variation'}
                            >
                              {playingVarId === v.id ? (
                                <Square className="w-2.5 h-2.5" />
                              ) : (
                                <Play className="w-2.5 h-2.5" />
                              )}
                            </button>
                            <span className="font-mono text-slate-400 shrink-0">#{vIdx + 1}</span>
                            <span className="truncate text-slate-700 dark:text-slate-200">
                              {v.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeVariation(entry.id, v.id)}
                            className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                            aria-label={`Remove ${v.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={addEmptyRow}
            className="w-full py-2 px-3 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Another Target Word
          </button>
        </div>
      )}
    </section>
  );
};
