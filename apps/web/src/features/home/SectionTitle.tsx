/** The centred heading of a homepage section. */
export function SectionTitle({ children }: { children: string }) {
  return (
    <h2 className="text-center text-[26px] leading-[1.25] font-extrabold tracking-[-0.03em] md:text-[36px]">
      {children}
    </h2>
  );
}
