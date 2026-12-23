// Ім'я у звертанні («Маріє») й родовому відмінку («Софії»). Відмінюємо лише те, у чому впевнені:
// незнайоме ім'я лишається як є, а фраза будується інакше («Візит: Емілі»). Помилка в імені гірша за сухий підпис.
const WORD = /^[А-ЩЬЮЯЄІЇҐ][а-щьюяєіїґ]*(['’ʼ][а-щьюяєіїґ]+)?$/;

// Чоловічі імена на приголосний. Жіночі такого вигляду (Кармен, Ніколь) не відмінюємо, тому перелік закритий.
const HARD = new Set(('Адам Артем Артемій Арсен Арсеній Анатолій Андрій Антон Аркадій Богдан Борис Вадим Валентин Валерій Василь Віктор Віталій Владислав Влад '
  + 'Володимир Вʼячеслав В\'ячеслав Геннадій Георгій Герман Гліб Григорій Давид Дамір Дем\'ян Денис Дмитрій Едуард Євген Євгеній Захар Іван Ілларіон '
  + 'Кирил Костянтин Леонід Любомир Максим Максиміліан Марат Мар\'ян Матвій Микитій Мирон Мирослав Назар Назарій Нестор Олександр Олексій Остап Павел Платон Ростислав '
  + 'Роман Руслан Самуїл Святослав Семен Сергій Станіслав Степан Тарас Тимофій Тимур Федір Юліан Юрій Ярослав Яромир Арсеній Архип Демид Тихон').split(/\s+/));

// Те, що не йде за загальним правилом: [родовий, кличний]
const SPECIAL = {
  Ілля: ['Іллі', 'Ілле'], Ігор: ['Ігоря', 'Ігоре'], Лев: ['Лева', 'Леве'], Марк: ['Марка', 'Марку'], Яків: ['Якова', 'Якове'],
  Олег: ['Олега', 'Олеже'], Федір: ['Федора', 'Федоре'], Любов: ['Любові', 'Любове'], Гліб: ['Гліба', 'Глібе'],
  Ілья: null, Нікіта: null, Данила: null,
};
const VOWEL = /[аеєиіїоуюя]$/;
const HISSING = /[жчшщ]$/;

const isVowel = (s) => VOWEL.test(s.toLowerCase());

function forms(name) {
  if (Object.hasOwn(SPECIAL, name)) return SPECIAL[name];
  if (!WORD.test(name) || name.length < 3 || name.at(-2) === 'ь') return null; // «Дарья» — російський запис
  const stem = name.slice(0, -1);
  const last = name.at(-1);
  if (last === 'я') return isVowel(stem) ? [`${stem}ї`, `${stem}є`] : [`${stem}і`, `${stem}ю`]; // Марія, Зоя | Наталя
  if (last === 'а') return isVowel(stem) ? null : [stem + (HISSING.test(stem) ? 'і' : 'и'), `${stem}о`]; // Олена, Даша, Микита
  if (last === 'о') return isVowel(stem) ? null : [`${stem}а`, stem.endsWith('к') ? `${stem}у` : `${stem}е`]; // Марко | Дмитро
  if (!HARD.has(name)) return null;
  if (last === 'й') return [`${stem}я`, `${stem}ю`]; // Андрій
  if (last === 'ь') return [`${stem}я`, `${stem}ю`]; // Василь
  return [`${name}а`, `${name}е`]; // Іван
}

function inflect(first, index) {
  const word = String(first || '').trim().split(/\s+/)[0];
  const parts = word.split('-').map((p) => forms(p)?.[index]);
  return word && parts.every(Boolean) ? parts.join('-') : null;
}

export const genitive = (first) => inflect(first, 0);
export const vocative = (first) => inflect(first, 1);

export const greeting = (first) => { const v = vocative(first); return v ? `Добрий день, ${v}` : 'Добрий день'; };
export const visitOf = (first) => { const g = genitive(first); return g ? `Візит ${g}` : `Візит: ${first || 'родина'}`; };
export const visitsOf = (first) => { const g = genitive(first); return g ? `Візити ${g}` : `Візити: ${first || 'родина'}`; };
