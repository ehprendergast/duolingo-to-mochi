/**
 * Punctuation-independent separation of a Duolingo card's OCR text into
 * the foreign (source) sentence and its English translation.
 *
 * The previous implementation counted [.!?] characters and assumed the
 * foreign sentence contained one or two of them. That breaks whenever
 * the foreign sentence has no terminal punctuation, or has three or
 * more marks (¡Hola! ¿Cómo estás? …). This module never looks at
 * sentence punctuation. It uses signals that actually distinguish the
 * two blocks on the card:
 *
 *  - Layout: OCR returns one entry per visual line, top to bottom, and
 *    the foreign block always sits above the English block, so the
 *    boundary is a line boundary whenever lines are available.
 *  - Script: for languages with a non-Latin script (Korean, Russian,
 *    Arabic, …) a word written in that script is source evidence.
 *  - Vocabulary: function words are scored against an English stopword
 *    list and a per-language stopword list. A word on both lists (e.g.
 *    German "in", Dutch "we") scores for both sides and cancels out.
 *  - Diacritics: accented letters and ¿ ¡ are source evidence, since
 *    the English translation is plain ASCII in practice.
 *
 * The winning boundary maximises (source evidence above the boundary +
 * English evidence below it). With no lexical signal at all — two
 * content-word-only lines — the fallback is the most length-balanced
 * line boundary, still with no reference to punctuation.
 *
 * Japanese/Chinese (unspaced) take a separate path: the source is the
 * leading run of Japanese/Chinese script and the translation starts at
 * the first Latin letter whose remainder contains no more source
 * script (so a Latin loanword inside the Japanese sentence, like "CD"
 * in 私はCDを聞きます, does not trigger an early split).
 */

import { getLanguageScriptPattern, isUnspacedLanguage } from '../services/languageRegistry.ts';

export interface SeparatedText {
  sourceText: string;
  translationText: string;
}

/**
 * Geometry of one OCR line, when the OCR provider supplies it:
 * the line's height and vertical extent in image pixels. Layout is
 * the card's ground-truth structure — the foreign block is set in a
 * larger, bolder type than the translation block, and the gap
 * between the blocks is wider than the leading inside a block — so
 * when metrics exist they outrank word lists, which can only ever
 * cover the words someone thought to enumerate.
 */
export interface LineMetric {
  height: number;
  y0: number;
  y1: number;
}

function isWatermarkLine(line: string): boolean {
  return line.toLowerCase().replace(/[^\p{L}]/gu, '') === 'duolingo';
}

const ENGLISH_STOPWORDS = new Set([
  'the', 'a', 'an', 'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
  'my', 'your', 'his', 'its', 'our', 'their', 'mine', 'yours', 'hers', 'ours', 'theirs',
  'this', 'that', 'these', 'those', 'and', 'or', 'but', 'if', 'then', 'so',
  'in', 'on', 'at', 'to', 'of', 'for', 'with', 'by', 'from', 'about', 'into', 'over', 'under',
  'do', 'does', 'did', 'have', 'has', 'had', 'having',
  'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must',
  'not', 'no', 'yes', 'what', 'where', 'when', 'why', 'how', 'who', 'whom', 'which',
  'there', 'here', 'very', 'just', 'also', 'too', 'as', 'than',
]);

/**
 * English contractions. OCR text is scored word by word, and a bare
 * stopword list never matches "we'll" or "don't" — yet a contraction
 * is one of the strongest signals that a block is the English side.
 * (Spanish "ya veremos / we'll see" scored zero on both sides before
 * this set existed, so the card came out as one unsplit line.)
 */
const ENGLISH_CONTRACTIONS = new Set([
  "i'm", "you're", "he's", "she's", "it's", "we're", "they're",
  "i've", "you've", "we've", "they've",
  "i'll", "you'll", "he'll", "she'll", "we'll", "they'll",
  "i'd", "you'd", "he'd", "she'd", "we'd", "they'd",
  "don't", "doesn't", "didn't", "can't", "won't", "wouldn't", "couldn't", "shouldn't",
  "isn't", "aren't", "wasn't", "weren't", "haven't", "hasn't", "hadn't",
  "that's", "what's", "there's", "here's", "let's", "ain't",
]);

/** Function words per Latin-script (or partially Latin) source language. */
const SOURCE_STOPWORDS: Record<string, Set<string>> = {
  spa: new Set([
    'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'es', 'son', 'soy', 'eres',
    'está', 'están', 'estoy', 'yo', 'tú', 'él', 'ella', 'nosotros', 'nosotras',
    'mi', 'mis', 'tu', 'tus', 'su', 'sus', 'y', 'o', 'pero', 'que', 'qué', 'de', 'del',
    'en', 'a', 'al', 'con', 'por', 'para', 'sin', 'sobre', 'cómo', 'dónde', 'cuándo',
    'quién', 'no', 'sí', 'ya', 'muy', 'más', 'también', 'este', 'esta', 'esto', 'estos', 'estas',
    'ese', 'esa', 'eso', 'tiene', 'tienen', 'tengo', 'hay', 'estamos', 'estás',
  ]),
  fra: new Set([
    'le', 'la', 'les', 'des', 'du', 'un', 'une', 'est', 'sont', 'je', 'tu', 'il', 'elle',
    'nous', 'vous', 'ils', 'elles', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa',
    'ses', 'et', 'ou', 'mais', 'de', 'à', 'au', 'aux', 'en', 'dans', 'sur', 'pour',
    'avec', 'pas', 'ne', 'que', 'qui', 'quoi', 'où', 'quand', 'comment', 'pourquoi',
    'très', 'aussi', 'ce', 'cette', 'ces', 'oui', 'non', 'suis', 'es', 'sommes', 'êtes',
    'ont', 'ai', 'as', 'a', 'avons', 'avez', 'être', 'chez',
  ]),
  deu: new Set([
    'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer',
    'und', 'oder', 'aber', 'ist', 'sind', 'war', 'waren', 'ich', 'du', 'er', 'sie', 'es',
    'wir', 'ihr', 'mein', 'meine', 'dein', 'seine', 'nicht', 'kein', 'keine', 'zu', 'von',
    'mit', 'für', 'auf', 'an', 'am', 'in', 'im', 'aus', 'bei', 'nach', 'wie', 'wo', 'was',
    'wer', 'wenn', 'auch', 'noch', 'schon', 'sehr', 'ja', 'nein', 'habe', 'hast', 'hat',
    'haben', 'wird', 'werden', 'kann', 'muss', 'will', 'möchte', 'möchten',
  ]),
  ita: new Set([
    'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'è', 'sono', 'io', 'tu',
    'lui', 'lei', 'noi', 'voi', 'loro', 'mio', 'mia', 'miei', 'tuo', 'tua', 'suo', 'sua',
    'e', 'o', 'ma', 'di', 'a', 'da', 'in', 'con', 'su', 'per', 'tra', 'fra', 'che', 'chi',
    'cosa', 'dove', 'quando', 'come', 'perché', 'non', 'sì', 'molto', 'anche', 'questo',
    'questa', 'questi', 'queste', 'quello', 'quella', 'ho', 'hai', 'ha', 'abbiamo',
    'avete', 'hanno', 'sto', 'sta', 'stanno',
  ]),
  por: new Set([
    'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'é', 'são', 'sou', 'eu', 'você',
    'ele', 'ela', 'nós', 'meu', 'minha', 'seu', 'sua', 'e', 'ou', 'mas', 'de', 'do', 'da',
    'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'por', 'pelo', 'pela', 'para', 'com',
    'sem', 'que', 'quem', 'onde', 'quando', 'como', 'porque', 'não', 'sim', 'muito',
    'também', 'este', 'esta', 'isso', 'esse', 'essa', 'tem', 'tenho', 'está', 'estão',
    'ao', 'aos', 'à', 'às',
  ]),
  nld: new Set([
    'de', 'het', 'een', 'is', 'zijn', 'was', 'waren', 'ik', 'jij', 'hij', 'zij', 'wij',
    'we', 'u', 'mijn', 'jouw', 'haar', 'ons', 'hun', 'en', 'of', 'maar', 'van', 'in',
    'op', 'aan', 'tot', 'met', 'voor', 'bij', 'naar', 'uit', 'over', 'dat', 'die', 'dit',
    'deze', 'wat', 'wie', 'waar', 'wanneer', 'hoe', 'waarom', 'niet', 'geen', 'ja',
    'nee', 'heel', 'ook', 'nog', 'al', 'er', 'te', 'om', 'door', 'als', 'dan', 'toen',
    'nu', 'hier', 'daar',
  ]),
  swe: new Set([
    'det', 'den', 'ett', 'en', 'är', 'var', 'jag', 'du', 'han', 'hon', 'vi', 'ni', 'de',
    'min', 'mitt', 'din', 'ditt', 'hans', 'hennes', 'vår', 'er', 'och', 'eller', 'men',
    'av', 'i', 'på', 'till', 'med', 'för', 'om', 'att', 'som', 'inte', 'ja', 'nej',
    'mycket', 'också', 'vad', 'när', 'hur', 'vem', 'varför', 'detta', 'denna',
    'har', 'hade', 'ska', 'skall', 'kan', 'vill', 'från', 'efter', 'under', 'mellan',
    'här', 'där', 'då', 'nu', 'sig', 'man',
  ]),
  pol: new Set([
    'nie', 'się', 'jest', 'są', 'był', 'była', 'ja', 'ty', 'on', 'ona', 'ono', 'my',
    'wy', 'oni', 'one', 'mój', 'moja', 'twój', 'jego', 'jej', 'nasz', 'wasz', 'ich',
    'i', 'a', 'ale', 'lub', 'czy', 'że', 'to', 'ten', 'ta', 'te', 'tego', 'tej', 'temu',
    'w', 'na', 'z', 'ze', 'do', 'od', 'dla', 'przez', 'przy', 'po', 'za', 'nad', 'pod',
    'jak', 'co', 'kto', 'gdzie', 'kiedy', 'dlaczego', 'bardzo', 'też', 'także', 'już',
    'jeszcze', 'tak', 'pan', 'pani',
  ]),
  tur: new Set([
    'bir', 've', 'veya', 'ama', 'bu', 'şu', 'o', 'ben', 'sen', 'biz', 'siz', 'onlar',
    'benim', 'senin', 'bizim', 'sizin', 'ne', 'nerede', 'nasıl', 'neden', 'kim',
    'hangi', 'çok', 'da', 'de', 'için', 'gibi', 'kadar', 'sonra', 'önce', 'ile',
    'mi', 'mı', 'mu', 'mü', 'evet', 'hayır', 'değil', 'var', 'yok', 'bugün',
  ]),
  vi: new Set([
    'là', 'tôi', 'bạn', 'anh', 'chị', 'em', 'chúng', 'của', 'và', 'hoặc', 'nhưng',
    'ở', 'trong', 'trên', 'dưới', 'với', 'cho', 'từ', 'đến', 'này', 'đó', 'kia',
    'gì', 'đâu', 'ai', 'không', 'có', 'rất', 'cũng', 'đã', 'đang', 'sẽ', 'một',
    'cái', 'người',
  ]),
  id: new Set([
    'saya', 'aku', 'kamu', 'dia', 'kami', 'kita', 'mereka', 'adalah', 'ialah', 'dan',
    'atau', 'tetapi', 'di', 'ke', 'dari', 'pada', 'dalam', 'dengan', 'untuk', 'oleh',
    'ini', 'itu', 'apa', 'siapa', 'mana', 'kapan', 'bagaimana', 'mengapa', 'tidak',
    'bukan', 'ya', 'sangat', 'juga', 'sudah', 'akan', 'sedang', 'ada', 'punya', 'bisa',
    'harus',
  ]),
};

function normalizeWord(word: string): string {
  return word
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{N}'’]+$/gu, '');
}

/**
 * Language evidence for one word, kept as two separate tallies: how
 * source-like and how English-like it looks. A word can score on both
 * sides (an ambiguous function word like German 'in'); the net score
 * below is src − eng, so such words cancel out.
 */
function wordEvidence(
  rawWord: string,
  sourceStopwords: Set<string> | undefined,
  scriptPattern: RegExp | undefined
): { src: number; eng: number } {
  let src = 0;
  let eng = 0;
  const norm = normalizeWord(rawWord);
  if (norm) {
    if (sourceStopwords?.has(norm)) src += 2;
    if (ENGLISH_STOPWORDS.has(norm)) eng += 2;
    if (ENGLISH_CONTRACTIONS.has(norm)) eng += 2;
    // A contraction not in the set still betrays its head word:
    // "we'll" -> "we", "i'm" -> "i".
    const apostrophe = norm.search(/['’]/);
    if (apostrophe > 0) {
      const head = norm.slice(0, apostrophe);
      if (sourceStopwords?.has(head)) src += 2;
      if (ENGLISH_STOPWORDS.has(head)) eng += 2;
    }
  }
  if (scriptPattern && scriptPattern.test(rawWord)) src += 3;
  if (/[¿¡]/.test(rawWord)) src += 2;
  else if (/[À-ɏḀ-ỿ]/.test(rawWord)) src += 1; // Latin Extended letters: diacritics
  return { src, eng };
}

function splitSpaced(
  text: string,
  sourceLanguage: string,
  lineMetrics?: (LineMetric | undefined)[]
): SeparatedText {
  const cleaned = text.replace(/\| /g, 'I '); // Common Tesseract error, as before
  // Keep each line paired with its geometry through every filter, so
  // the metrics stay aligned with the lines they describe.
  let pairs = cleaned
    .split('\n')
    .map((l, i) => ({ text: l.trim(), metric: lineMetrics?.[i] }))
    .filter((p) => p.text.length > 0)
    .filter((p) => !isWatermarkLine(p.text));
  if (pairs.length > 0) {
    const last = pairs[pairs.length - 1];
    last.text = last.text.replace(/\s*duolingo[.\s]*$/i, '').trimEnd();
    if (last.text.length === 0) pairs = pairs.slice(0, -1);
  }
  const lines = pairs.map((p) => p.text);
  const metrics = pairs.map((p) => p.metric);

  if (lines.length === 0) return { sourceText: '', translationText: '' };

  const sourceStopwords = SOURCE_STOPWORDS[sourceLanguage];
  const scriptPattern = getLanguageScriptPattern(sourceLanguage);

  const rawWords: string[] = [];
  const srcEvidence: number[] = [];
  const engEvidence: number[] = [];
  const wordHasScript: boolean[] = [];
  const lineWordCounts: number[] = [];
  for (const line of lines) {
    const words = line.split(/\s+/).filter(Boolean);
    lineWordCounts.push(words.length);
    for (const w of words) {
      rawWords.push(w);
      const ev = wordEvidence(w, sourceStopwords, scriptPattern);
      srcEvidence.push(ev.src);
      engEvidence.push(ev.eng);
      wordHasScript.push(scriptPattern ? scriptPattern.test(w) : false);
    }
  }

  if (rawWords.length < 2) {
    return { sourceText: lines.join(' '), translationText: '' };
  }

  // Candidate boundaries, as word counts. With several OCR lines the
  // boundary must fall between lines (a visual line never mixes the two
  // blocks); with a single line, any word boundary is a candidate.
  const candidates: number[] = [];
  if (lines.length >= 2) {
    let count = 0;
    for (let k = 0; k < lines.length - 1; k++) {
      count += lineWordCounts[k];
      candidates.push(count);
    }
  } else {
    for (let k = 1; k < rawWords.length; k++) candidates.push(k);
  }

  // Prefix sums of both tallies. A boundary is *supported* when the
  // text above it carries real source evidence AND the text below it
  // carries real English evidence — that requirement is what stops a
  // source-only input (translation missing from the OCR) from being
  // sawn in half just because its first words look foreign.
  const prefixSrc: number[] = [0];
  const prefixEng: number[] = [0];
  for (let i = 0; i < rawWords.length; i++) {
    prefixSrc.push(prefixSrc[i] + srcEvidence[i]);
    prefixEng.push(prefixEng[i] + engEvidence[i]);
  }
  const totalSrc = prefixSrc[prefixSrc.length - 1];
  const totalEng = prefixEng[prefixEng.length - 1];
  // Net score of boundary b: (src above + eng below) − (eng above + src below).
  const netScore = (b: number) =>
    prefixSrc[b] - prefixEng[b] + (totalEng - prefixEng[b]) - (totalSrc - prefixSrc[b]);
  const isSupported = (b: number) => prefixSrc[b] >= 2 && totalEng - prefixEng[b] >= 2;

  // A script transition is structural evidence too, and for a
  // non-Latin-script language it needs no word list at all: a
  // boundary is script-supported when every word above it is in the
  // source script, no word below it is, and the text below contains
  // Latin letters. A Latin loanword inside the source sentence fails
  // the test (source script follows it), so source-only input stays
  // protected. This is what splits a one-word vocabulary card —
  // 호수 / lake — when the OCR delivers it as a single line: neither
  // word is in any stopword list, and there is no sentence whose
  // evidence could accumulate. (Latin-script languages have no
  // script pattern, so this never fires for them.)
  const prefixScript: number[] = [0];
  for (let i = 0; i < rawWords.length; i++) {
    prefixScript.push(prefixScript[i] + (wordHasScript[i] ? 1 : 0));
  }
  const totalScript = prefixScript[prefixScript.length - 1];
  const isScriptSupported = (b: number) =>
    !!scriptPattern &&
    b >= 1 &&
    prefixScript[b] === b &&
    totalScript - prefixScript[b] === 0 &&
    /[A-Za-z]/.test(rawWords.slice(b).join(' '));

  // Layout evidence for the boundary after line k — structural facts
  // about the card, none of them a word list:
  //  - a block-final line ends a sentence, so it carries terminal
  //    punctuation; a wrapped line mid-block does not. (A bonus only:
  //    a block with no terminal punctuation simply scores zero here.
  //    This is punctuation as layout, not the old punctuation counting,
  //    which assumed how many marks each side contains.)
  //  - the source block is set larger than the translation block, so
  //    line height drops across the boundary;
  //  - the vertical gap between blocks exceeds the leading within a
  //    block.
  const candidateLine = new Map<number, number>();
  if (lines.length >= 2) {
    let count = 0;
    for (let k = 0; k < lines.length - 1; k++) {
      count += lineWordCounts[k];
      candidateLine.set(count, k);
    }
  }
  const heights = metrics.map((m) => (m && m.height > 0 ? m.height : undefined));
  const gaps: number[] = [];
  for (let k = 0; k + 1 < metrics.length; k++) {
    const a = metrics[k];
    const b = metrics[k + 1];
    if (a && b) gaps.push(Math.max(0, b.y0 - a.y1));
  }
  const median = (xs: number[]) => {
    if (xs.length === 0) return 0;
    const s = [...xs].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  };
  const medianGap = median(gaps);
  const medianHeight = median(heights.filter((h): h is number => h !== undefined));
  const heightDrop = (k: number) => {
    const above = heights[k];
    const below = heights[k + 1];
    if (!above || !below) return 0;
    return Math.max(0, (above - below) / Math.max(above, below));
  };
  const layoutScore = (b: number) => {
    const k = candidateLine.get(b);
    if (k === undefined) return 0;
    let score = 0;
    if (/[.!?…]["'”’)\]]*$/.test(lines[k])) score += 4;
    const drop = heightDrop(k);
    if (drop > 0.08) score += drop * 20;
    const a = metrics[k];
    const bb = metrics[k + 1];
    if (a && bb && medianHeight > 0) {
      const gap = Math.max(0, bb.y0 - a.y1);
      score += Math.min(1, Math.max(0, (gap - medianGap) / medianHeight)) * 4;
    }
    return score;
  };

  const charsBefore = (b: number) => rawWords.slice(0, b).join(' ').length;
  const totalChars = rawWords.join(' ').length;
  const balance = (b: number) => Math.abs(charsBefore(b) - (totalChars - charsBefore(b)));

  let best = -1;
  let bestScore = -Infinity;
  let bestBalance = Infinity;
  for (const b of candidates) {
    if (!isSupported(b) && !isScriptSupported(b)) continue;
    const score = netScore(b) + layoutScore(b);
    if (score > bestScore || (score === bestScore && balance(b) < bestBalance)) {
      best = b;
      bestScore = score;
      bestBalance = balance(b);
    }
  }

  if (best < 0) {
    if (lines.length < 2) {
      // One line and no supported boundary: cannot split responsibly.
      return { sourceText: lines.join(' '), translationText: '' };
    }
    // No lexically supported boundary. If the layout speaks clearly —
    // a marked type-size drop at some boundary — trust it over
    // silence: a content-word-only block is invisible to word lists
    // but not to the card's typography.
    let layoutBest = -1;
    let layoutBestScore = -Infinity;
    for (const b of candidates) {
      const k = candidateLine.get(b);
      if (k === undefined || heightDrop(k) < 0.2) continue;
      const s = layoutScore(b);
      if (s > layoutBestScore) {
        layoutBestScore = s;
        layoutBest = b;
      }
    }
    if (layoutBest >= 0) best = layoutBest;
  }

  if (best < 0) {
    // Multi-line but no lexical support anywhere (e.g. both sentences
    // are content words only): fall back to the most length-balanced
    // line split — the card's two blocks are of comparable length.
    let bestBalanced = candidates[0];
    let minBalance = Infinity;
    for (const b of candidates) {
      if (balance(b) < minBalance) {
        minBalance = balance(b);
        bestBalanced = b;
      }
    }
    best = bestBalanced;
  }

  return {
    sourceText: rawWords.slice(0, best).join(' ').trim(),
    translationText: rawWords.slice(best).join(' ').trim(),
  };
}

function splitUnspaced(text: string, sourceLanguage: string): SeparatedText {
  const scriptPattern =
    getLanguageScriptPattern(sourceLanguage) ?? /[぀-ヿ一-鿿]/;

  let normalized = text.trim();
  // Remove a leading UI-noise line sitting above a blank line, as before.
  normalized = normalized.replace(/^[^\n]*\n\n/, '');
  normalized = normalized.replace(/【/g, '').replace(/】/g, '');

  const flat = normalized.replace(/\s+/g, ' ').trim();
  if (!flat) return { sourceText: '', translationText: '' };

  // The translation starts at the first Latin letter such that no more
  // source script appears after it. A Latin run followed by more source
  // script is a loanword inside the source sentence, not the boundary.
  let cut = -1;
  for (let i = 1; i < flat.length; i++) {
    if (!/[A-Za-z]/.test(flat[i])) continue;
    if (!scriptPattern.test(flat.slice(0, i))) continue;
    if (scriptPattern.test(flat.slice(i))) continue;
    cut = i;
    break;
  }

  let sourceRaw = flat;
  let translationRaw = '';
  if (cut >= 0) {
    sourceRaw = flat.slice(0, cut);
    translationRaw = flat.slice(cut);
  }

  const sourceText = sourceRaw
    .replace(/\s+/g, '')
    .replace(/!/g, '！')
    .replace(/\?/g, '？')
    .replace(/^([ぁ-ん])?@/, '')
    .replace(/^([ぁ-ん])?」/, '')
    .trim();

  // Only the leading-character OCR fixes are kept (a sentence-initial
  // capital I misread as l or 1). The old /^I s/ -> 'Is' style rewrites
  // are gone: they corrupted any translation starting with 'I' + a word
  // beginning with s/m/n ('I study' -> 'Istudy'). Contraction repair
  // lives in formatting.ts, with word boundaries.
  const translationText = translationRaw
    .replace(/^l(?=\s)/, 'I')
    .replace(/^1(?=\s)/, 'I')
    .trim();

  return { sourceText, translationText };
}

/**
 * The Duolingo logo in the corner of every card screenshot OCRs as the
 * word "duolingo". The Tesseract path filters an exact-match line, but
 * the cloud OCR path does not, and variants like "© duolingo" slip past
 * both — the word then lands in the translation ("we'll see duolingo")
 * or, merged into a single line, blocks the split entirely. Strip it
 * here, where every OCR path converges: drop any line that is only the
 * watermark, and drop a trailing standalone watermark token.
 */
function stripDuolingoWatermark(text: string): string {
  const kept = text.split('\n').filter((line) => !isWatermarkLine(line));
  return kept
    .join('\n')
    .replace(/(^|\s)duolingo[.\s]*$/i, '$1')
    .trimEnd();
}

/**
 * Split OCR text from a Duolingo card into the foreign sentence and its
 * English translation. `lineMetrics`, when given, is parallel to
 * `text.split('\n')` — one entry per raw line, undefined where the
 * provider gave no geometry for that line.
 */
export function splitSourceTranslation(
  text: string,
  sourceLanguage: string,
  lineMetrics?: (LineMetric | undefined)[]
): SeparatedText {
  if (!text || !text.trim()) return { sourceText: '', translationText: '' };
  if (isUnspacedLanguage(sourceLanguage)) {
    const cleanedText = stripDuolingoWatermark(text);
    if (!cleanedText.trim()) return { sourceText: '', translationText: '' };
    return splitUnspaced(cleanedText, sourceLanguage);
  }
  // The spaced path drops watermark lines itself, keeping each line's
  // metrics attached to it; pre-stripping here would shift the indices.
  return splitSpaced(text, sourceLanguage, lineMetrics);
}
