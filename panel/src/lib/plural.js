// plural(2, 'розмова', 'розмови', 'розмов') → «2 розмови»
export function plural(n, one, few, many) {
  const d10 = n % 10;
  const d100 = n % 100;
  const word = d10 === 1 && d100 !== 11 ? one : d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14) ? few : many;
  return `${n}\u00A0${word}`;
}
