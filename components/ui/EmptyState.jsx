export default function EmptyState({ image = 'extra', title, children, as: Heading = 'h2' }) {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-8 text-center">
      <img src={`/images/categories/${image}.webp`} alt="" width="480" height="420" className="h-auto w-40" />
      <Heading className="heading-2">{title}</Heading>
      {children}
    </div>
  );
}
