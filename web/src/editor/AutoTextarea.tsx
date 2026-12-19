import { useEffect, useLayoutEffect, useRef, type ComponentProps } from 'react';

/** A textarea that grows and shrinks with its text. `rows` sets the fewest lines it shows. */
export default function AutoTextarea({ ref, className, ...props }: ComponentProps<'textarea'>) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  function fit() {
    const area = own.current;
    if (!area) return;
    area.style.height = 'auto';
    // scrollHeight leaves out the border, which the height includes.
    area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`;
  }
  useLayoutEffect(fit, [props.value]);
  useEffect(() => {
    // A wider or narrower box wraps the text again. Only the width matters, so fitting cannot set it off again.
    let width = own.current!.offsetWidth;
    const watch = new ResizeObserver(() => {
      if (own.current!.offsetWidth === width) return;
      width = own.current!.offsetWidth;
      fit();
    });
    watch.observe(own.current!);
    return () => watch.disconnect();
  }, []);
  return <textarea rows={1} {...props} className={`auto-size${className ? ` ${className}` : ''}`} ref={node => {
    own.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) ref.current = node;
  }} />;
}
