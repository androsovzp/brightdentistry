// Маскот на рожевому блоці. Світле коло обов'язкове: у PNG маскотів є напівпрозорі місця, крізь які видно фон.
export default function Mascot({ name, className = '' }) {
  return (
    <span className={`flex aspect-square shrink-0 items-center justify-center rounded-full bg-pink-50 p-4 ${className}`}>
      <img src={`/images/categories/${name}.webp`} alt="" width="480" height="420" className="h-full w-full object-contain" />
    </span>
  );
}
