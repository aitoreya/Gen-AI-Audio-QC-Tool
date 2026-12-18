import type { WordDiffToken } from '../types/qc';

/**
 * Strips ElevenLabs-style non-verbal stage/audio tags like [sigh], [cough], (laughs)
 * when aligning spoken words against the audio transcript, while preserving spoken text.
 */
export function stripNonVerbalTags(script: string): string {
  return script
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeWord(token: string): string {
  return token
    .toLowerCase()
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '')
    .replace(/'/g, '');
}

function tokenizeWords(text: string): string[] {
  return text
    .trim()
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => normalizeWord(w).length > 0);
}

/**
 * Computes an LCS word-level diff between the reference script (spoken words)
 * and the transcribed audio words.
 */
export function computeWordDiff(referenceScript: string, transcribedText: string): {
  diffTokens: WordDiffToken[];
  missingWords: string[];
  addedWords: string[];
  wordAccuracyPct: number;
} {
  const cleanRef = stripNonVerbalTags(referenceScript);
  const refWords = tokenizeWords(cleanRef);
  const hypWords = tokenizeWords(transcribedText);

  const m = refWords.length;
  const n = hypWords.length;

  if (m === 0 && n === 0) {
    return { diffTokens: [], missingWords: [], addedWords: [], wordAccuracyPct: 100 };
  }
  if (m === 0) {
    return {
      diffTokens: hypWords.map((word) => ({ word, type: 'added' })),
      missingWords: [],
      addedWords: hypWords,
      wordAccuracyPct: 0,
    };
  }
  if (n === 0) {
    return {
      diffTokens: refWords.map((word) => ({ word, type: 'missing' })),
      missingWords: refWords,
      addedWords: [],
      wordAccuracyPct: 0,
    };
  }

  // LCS DP table
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    const rw = normalizeWord(refWords[i - 1]);
    for (let j = 1; j <= n; j++) {
      if (rw === normalizeWord(hypWords[j - 1])) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to build aligned tokens
  const reversed: WordDiffToken[] = [];
  const missingWords: string[] = [];
  const addedWords: string[] = [];
  let matches = 0;

  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && normalizeWord(refWords[i - 1]) === normalizeWord(hypWords[j - 1])) {
      reversed.push({ word: refWords[i - 1], type: 'match' });
      matches++;
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      reversed.push({ word: hypWords[j - 1], type: 'added' });
      addedWords.unshift(hypWords[j - 1]);
      j--;
    } else {
      reversed.push({ word: refWords[i - 1], type: 'missing' });
      missingWords.unshift(refWords[i - 1]);
      i--;
    }
  }

  const diffTokens = reversed.reverse();
  const werDenom = Math.max(m, 1);
  const errors = missingWords.length + addedWords.length;
  const wordAccuracyPct = Math.max(0, Math.min(100, Math.round(((werDenom - errors) / werDenom) * 1000) / 10));

  return {
    diffTokens,
    missingWords,
    addedWords,
    wordAccuracyPct: matches === 0 && m > 0 ? 0 : wordAccuracyPct,
  };
}
