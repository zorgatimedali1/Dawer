import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useT } from '@/hooks/use-t';

const FAQ_INDICES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Matches the `duration-240` collapse transition on the answer panel. */
const COLLAPSE_MS = 240;

/**
 * Landing FAQ: a single elevated card of expandable rows — one answer open at
 * a time, chevron rotation signalling the state. Questions/answers live in
 * the FR/EN landing dictionaries (faqQ1..faqQ10 / faqA1..faqA10).
 *
 * The open answer expands with the shared slide-down fade; closing collapses
 * its grid rows smoothly before the node is unmounted (so the height actually
 * animates instead of the page jumping).
 */
export function FaqSection() {
  const t = useT();
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  // The currently mounted answer: stays mounted while it collapses, then is
  // unmounted once the transition ends.
  const [renderedIndex, setRenderedIndex] = useState<number | null>(0);
  const collapseTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    },
    [],
  );

  const toggle = (index: number) => {
    if (collapseTimer.current !== null) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    if (openIndex === index) {
      setOpenIndex(null);
      collapseTimer.current = window.setTimeout(() => {
        setRenderedIndex(null);
        collapseTimer.current = null;
      }, COLLAPSE_MS);
    } else {
      setOpenIndex(index);
      setRenderedIndex(index);
    }
  };

  return (
    <section id="faq" className="relative scroll-mt-20">
      <div className="mx-auto max-w-3xl px-5 py-20 sm:px-8 sm:py-24">
        <h2 className="text-balance text-center text-[28px] font-semibold leading-[1.15] tracking-[-0.03em] text-ink sm:text-[36px]">
          {t.landing.faqTitle}
        </h2>

        <div className="mt-10 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-elevated shadow-card">
          {FAQ_INDICES.map((item, index) => {
            const open = openIndex === index;
            const rendered = renderedIndex === index;
            return (
              <div key={item}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`faq-panel-${item}`}
                  onClick={() => toggle(index)}
                  className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-[14.5px] font-medium text-ink transition-colors duration-180 ease-swift hover:text-brand-700 dark:hover:text-accent-bright sm:text-[15px]"
                >
                  {t.landing[`faqQ${item}` as keyof typeof t.landing] as string}
                  <ChevronDown
                    aria-hidden
                    className={cn(
                      'h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-180 ease-swift motion-reduce:transition-none',
                      open && 'rotate-180 text-brand-700 dark:text-accent-bright',
                    )}
                  />
                </button>
                {rendered ? (
                  <div
                    id={`faq-panel-${item}`}
                    aria-hidden={!open}
                    className={cn(
                      'grid transition-[grid-template-rows] duration-240 ease-swift motion-reduce:transition-none',
                      open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                    )}
                  >
                    <div className="overflow-hidden">
                      <p
                        className={cn(
                          'px-6 pb-5 text-[13.5px] leading-relaxed text-ink-muted',
                          open && 'animate-slide-down motion-reduce:animate-none',
                        )}
                      >
                        {t.landing[`faqA${item}` as keyof typeof t.landing] as string}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
