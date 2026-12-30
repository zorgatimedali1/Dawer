import { initialsOf, readableInk } from '../format';

type BrandMarkProps = {
  name: string;
  logo: string | null;
  primary: string;
  size?: 'sm' | 'md' | 'lg';
};

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-10 w-10 rounded-xl text-sm',
  md: 'h-12 w-12 rounded-2xl text-base',
  lg: 'h-20 w-20 rounded-3xl text-2xl',
};

export function BrandMark({ name, logo, primary, size = 'md' }: BrandMarkProps) {
  const sizeClasses = SIZE_CLASSES[size];
  if (logo) {
    return (
      <div
        className={`${sizeClasses} shrink-0 overflow-hidden bg-white shadow-sm ring-1 ring-black/5`}
      >
        <img src={logo} alt={name} className="h-full w-full object-contain p-1" loading="lazy" />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClasses} flex shrink-0 items-center justify-center font-bold shadow-sm`}
      style={{ backgroundColor: primary, color: readableInk(primary) }}
    >
      {initialsOf(name)}
    </div>
  );
}
