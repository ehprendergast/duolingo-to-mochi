/**
 * Tests for the punctuation-independent source/translation separator
 * (src/utils/separateText.ts).
 *
 * Run with:  node scripts/test-separation.mjs
 *
 * The cases are built around the reported failure: the old separator
 * counted [.!?] marks, so a foreign sentence with NO punctuation, or
 * with MORE THAN TWO marks, broke the split. Every case here would
 * have failed under delimiter counting; none of them may consult
 * punctuation counts under the new one either.
 */
import assert from 'node:assert/strict';
import { splitSourceTranslation } from '../src/utils/separateText.ts';

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

function check(name, text, lang, expectedSource, expectedTranslation) {
  test(name, () => {
    const { sourceText, translationText } = splitSourceTranslation(text, lang);
    assert.equal(sourceText, expectedSource, `source mismatch: got "${sourceText}"`);
    assert.equal(translationText, expectedTranslation, `translation mismatch: got "${translationText}"`);
  });
}

/* ------------------------- Spanish (spaced) ------------------------- */

// (a) Foreign sentence with NO punctuation at all (old code: <2 delimiters → broken fallback)
check(
  'Spanish, no punctuation in the foreign sentence',
  'El zorro marrón salta sobre el perro\nThe brown fox jumps over the dog',
  'spa',
  'El zorro marrón salta sobre el perro',
  'The brown fox jumps over the dog'
);

// (b) Foreign sentence with FOUR punctuation marks (old code: the >=4 branch mis-sliced)
check(
  'Spanish, four punctuation marks in the foreign sentence',
  '¡Hola! ¿Cómo estás? Yo estoy muy bien, gracias.\nHello! How are you? I am very well, thanks.',
  'spa',
  '¡Hola! ¿Cómo estás? Yo estoy muy bien, gracias.',
  'Hello! How are you? I am very well, thanks.'
);

// (c) Foreign sentence wraps onto two lines, translation on one
check(
  'Spanish, foreign sentence wraps to two lines',
  'El zorro marrón rápido salta\nsobre el perro perezoso hoy\nThe quick brown fox jumps over the lazy dog today',
  'spa',
  'El zorro marrón rápido salta sobre el perro perezoso hoy',
  'The quick brown fox jumps over the lazy dog today'
);

// (d) Foreign sentence on one line, translation wraps onto two
check(
  'Spanish, translation wraps to two lines',
  'Mi hermana tiene un gato negro\nMy sister has a black cat\nthat sleeps all day',
  'spa',
  'Mi hermana tiene un gato negro',
  'My sister has a black cat that sleeps all day'
);

// (e) Everything merged into a single OCR line: word-level boundary search
check(
  'Spanish, single merged line',
  'El perro es grande y el gato es pequeño The dog is big and the cat is small',
  'spa',
  'El perro es grande y el gato es pequeño',
  'The dog is big and the cat is small'
);

// (f) No stopwords anywhere: two lines still split by line (only candidate)
check(
  'Spanish, no function words on either side',
  'Juan bebe agua\nJohn drinks water',
  'spa',
  'Juan bebe agua',
  'John drinks water'
);

/* -------------------------- French / German -------------------------- */

check(
  'French, punctuation-heavy foreign sentence',
  "Bonjour ! Comment allez-vous ? Je vais très bien, merci.\nHello! How are you? I am very well, thanks.",
  'fra',
  'Bonjour ! Comment allez-vous ? Je vais très bien, merci.',
  'Hello! How are you? I am very well, thanks.'
);

check(
  'German, no punctuation in the foreign sentence',
  'Der schnelle braune Fuchs springt über den faulen Hund\nThe quick brown fox jumps over the lazy dog',
  'deu',
  'Der schnelle braune Fuchs springt über den faulen Hund',
  'The quick brown fox jumps over the lazy dog'
);

check(
  'German, foreign sentence wraps to two lines',
  'Ich möchte ein Bier und\nmeine Schwester möchte einen Wein\nI would like a beer and my sister would like a wine',
  'deu',
  'Ich möchte ein Bier und meine Schwester möchte einen Wein',
  'I would like a beer and my sister would like a wine'
);

/* --------------------- Non-Latin spaced languages --------------------- */

check(
  'Korean, no punctuation in the foreign sentence',
  '나는 매일 아침 운동합니다\nI exercise every morning',
  'kor',
  '나는 매일 아침 운동합니다',
  'I exercise every morning'
);

check(
  'Korean, several punctuation marks in the foreign sentence',
  '안녕하세요! 오늘은 날씨가 좋네요. 산책할까요?\nHello! The weather is nice today. Shall we take a walk?',
  'kor',
  '안녕하세요! 오늘은 날씨가 좋네요. 산책할까요?',
  'Hello! The weather is nice today. Shall we take a walk?'
);

check(
  'Russian, no punctuation in the foreign sentence',
  'Моя сестра читает интересную книгу\nMy sister is reading an interesting book',
  'rus',
  'Моя сестра читает интересную книгу',
  'My sister is reading an interesting book'
);

/* --------------------------- Japanese --------------------------- */

check(
  'Japanese, no sentence punctuation at all',
  'わたしはまいにちにほんごをべんきょうします\nI study Japanese every day',
  'jpn',
  'わたしはまいにちにほんごをべんきょうします',
  'I study Japanese every day'
);

check(
  'Japanese, several sentence marks in the foreign sentence',
  'すしは好きですか？はい！とても好きです。\nDo you like sushi? Yes! I like it very much.',
  'jpn',
  'すしは好きですか？はい！とても好きです。',
  'Do you like sushi? Yes! I like it very much.'
);

check(
  'Japanese, Latin loanword inside the source sentence does not split early',
  'わたしはCDを聞きます\nI listen to CDs',
  'jpn',
  'わたしはCDを聞きます',
  'I listen to CDs'
);

/* ---------------------------- Chinese ---------------------------- */

check(
  'Chinese, no sentence punctuation at all',
  '我每天学习中文\nI study Chinese every day',
  'zho',
  '我每天学习中文',
  'I study Chinese every day'
);

/* ------------- Watermark + contraction evidence (Dec 3) ------------- */

// The reported card: "ya veremos / we'll see" came out as a single
// line "ya veremos we'll see duolingo ||" — the logo OCR'd into the
// text, "ya" was missing from the Spanish stopwords, and "we'll"
// matched no English stopword, so no boundary was supported.
check(
  'Spanish watermark line below the translation is dropped',
  'ya veremos\nwe\'ll see\nduolingo',
  'spa',
  'ya veremos',
  'we\'ll see'
);

check(
  'Spanish, everything merged into one line incl. watermark',
  'ya veremos we\'ll see duolingo',
  'spa',
  'ya veremos',
  'we\'ll see'
);

check(
  'Spanish, watermark line with copyright mark above the card',
  '© duolingo\nya veremos\nwe\'ll see',
  'spa',
  'ya veremos',
  'we\'ll see'
);

check(
  'Spanish single line split on a contraction-led translation',
  'No entiendo I don\'t understand',
  'spa',
  'No entiendo',
  'I don\'t understand'
);

check(
  'Japanese watermark line is dropped too',
  '私は学生です\nI am a student\nduolingo',
  'jpn',
  '私は学生です',
  'I am a student'
);

/* ------------- Layout-aware separation (Dec 3, second report) ------------- */

// The reported card: the split landed after the FIRST Spanish line,
// absorbing "ahora me siento mejor." into the translation. That line
// is lexically quiet — its only scored word, "me", is an English
// stopword — so word evidence alone preferred the wrong boundary.
// Stopword lists are not the fix; the card's structure is: the second
// Spanish line ends a sentence (block-final punctuation) and, with
// geometry, the type size drops and the gap widens at the real seam.
const GRACIAS_CARD =
  'Gracias a tu apoyo salí adelante y\nahora me siento mejor.\nThanks to your help, I got to a better\nplace, and now I feel better.';

check(
  'Spanish two-line block, quiet second line (text only)',
  GRACIAS_CARD,
  'spa',
  'Gracias a tu apoyo salí adelante y ahora me siento mejor.',
  'Thanks to your help, I got to a better place, and now I feel better.'
);

test('Spanish two-line block, quiet second line (with line geometry)', () => {
  const metrics = [
    { height: 46, y0: 100, y1: 146 },
    { height: 46, y0: 160, y1: 206 },
    { height: 34, y0: 240, y1: 274 },
    { height: 34, y0: 286, y1: 320 },
  ];
  const { sourceText, translationText } = splitSourceTranslation(GRACIAS_CARD, 'spa', metrics);
  assert.equal(sourceText, 'Gracias a tu apoyo salí adelante y ahora me siento mejor.');
  assert.equal(translationText, 'Thanks to your help, I got to a better place, and now I feel better.');
});

test('geometry rescues a split with no lexical evidence at all', () => {
  const metrics = [
    { height: 46, y0: 100, y1: 146 },
    { height: 34, y0: 180, y1: 214 },
  ];
  const { sourceText, translationText } = splitSourceTranslation(
    'Cosas raras pasan\nStrange things happen',
    'spa',
    metrics
  );
  assert.equal(sourceText, 'Cosas raras pasan');
  assert.equal(translationText, 'Strange things happen');
});

/* ------------- Script transition as evidence (Dec 3, third report) ------------- */

// A one-word Korean vocabulary card, 호수 / lake, came back unsplit
// ("호수 lake" as source, empty translation) when the OCR delivered
// it as a single line. Neither word appears in any stopword list and
// a lone word accumulates no sentence evidence — but the script
// transition is the seam, and it is structural, not lexical.
check('Korean vocabulary card on one line', '호수 lake', 'kor', '호수', 'lake');
check('Korean vocabulary card on two lines', '호수\nlake', 'kor', '호수', 'lake');
check(
  'Korean sentence merged onto one line',
  '저는 학생입니다 I am a student',
  'kor',
  '저는 학생입니다',
  'I am a student'
);
// A Latin loanword inside a Korean sentence is not the boundary:
// source script follows it, so the input stays whole.
check(
  'Korean source only, with a Latin loanword',
  '저는 computer를 좋아해요',
  'kor',
  '저는 computer를 좋아해요',
  ''
);

/* ---------------------------- Degenerate ---------------------------- */

test('empty text yields empty pair', () => {
  assert.deepEqual(splitSourceTranslation('', 'spa'), { sourceText: '', translationText: '' });
  assert.deepEqual(splitSourceTranslation('   \n  ', 'spa'), { sourceText: '', translationText: '' });
});

test('single foreign line only: everything is source', () => {
  const { sourceText, translationText } = splitSourceTranslation('El perro es grande', 'spa');
  assert.equal(sourceText, 'El perro es grande');
  assert.equal(translationText, '');
});

console.log(`\nAll ${passed} separation tests passed.`);
